/*
 * One-switch AAC device firmware (ESP32-S3-DevKitC)
 * Works unchanged in Wokwi and on the real board.
 *
 * Talks to the web app with newline-delimited JSON (see contracts.ts):
 *   - always over Serial (115200)      -> Web Serial at the booth
 *   - over MQTT when WiFi is available -> Wokwi simulation
 *
 * Button logic (handled here, not in the app):
 *   press < 1.5 s      -> {"ev":"select"}
 *   hold 1.5 s .. 4 s  -> {"ev":"back"}   (sent on release)
 *   hold >= 4 s        -> {"ev":"help"}   (alarm starts on the device, works offline)
 *   any press while alarm is on -> stops alarm, {"ev":"help_clear"}
 *
 * Libraries (Wokwi: libraries.txt): PubSubClient, ArduinoJson (v7)
 * Servo uses raw LEDC (ESP32 core 3.x): ESP32Servo gave no pulses in Wokwi's ESP32-S3.
 */

#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

// ===================== CONFIG =====================
#define USE_WIFI 1                       // set 0 at the booth if you only use USB Web Serial

const char* WIFI_SSID = "Wokwi-GUEST";   // real board: your phone hotspot
const char* WIFI_PASS = "";
const char* MQTT_HOST = "broker.hivemq.com";
const uint16_t MQTT_PORT = 1883;
const char* DEVICE_ID = "wth26-aac-k7q2";         // CHANGE to something unique (public broker is shared!)
const char* FW_VERSION = "0.1";

// Pins (avoid strapping pins 0/3/45/46, USB 19/20, PSRAM 35-37)
const int PIN_SWITCH_MAIN = 4;
const int PIN_SWITCH_ALT  = 10;          // swappable sensor port (touch / tilt / knock module)
const int PIN_ENC_CLK = 5;
const int PIN_ENC_DT  = 6;
const int PIN_ENC_SW  = 7;               // encoder button also works as a select switch
const int PIN_SERVO   = 18;
const int PIN_LED_R = 15, PIN_LED_G = 16, PIN_LED_B = 17;
const int PIN_ALARM = 8;                 // active buzzer (help alarm)
const int PIN_TICK  = 9;                 // passive buzzer (scan tick)

// Active level of each input. Push button to GND with pull-up = active LOW.
// Kit touch sensor (TTP223) outputs HIGH when touched: set ALT_ACTIVE_LOW = false for it.
const bool MAIN_ACTIVE_LOW = true;
const bool ALT_ACTIVE_LOW  = true;

// Timings (ms)
const uint32_t DEBOUNCE_MS = 30;
const uint32_t BACK_MS = 1500;
const uint32_t HELP_MS = 4000;
const uint32_t BLINK_MS = 300;
const int SPEED_MIN = 600, SPEED_MAX = 2000, SPEED_STEP = 100;

const int FLAG_DOWN_DEG = 0, FLAG_UP_DEG = 90;

// ===================== STATE =====================
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

String topicEvents, topicCmd;
String serialLine;

bool lastRaw = false, stablePressed = false;
uint32_t lastRawChange = 0, pressStart = 0;
bool holdHandled = false;   // help already fired during this press
bool backCued = false;      // "release now = back" chirp already played
bool clearPress = false;    // this press started while the alarm was on

bool helpActive = false;
uint32_t helpStart = 0;
int lastBlinkPhase = -1;

enum LedMode { LED_IDLE, LED_SCANNING, LED_LISTENING, LED_WAITING, LED_HELP };
LedMode ledMode = LED_IDLE;

int scanSpeed = 1000;
int lastClk = HIGH;
bool speedDirty = false;
uint32_t lastSpeedSent = 0;

uint32_t lastMqttTry = 0;

// ===================== OUTPUT HELPERS =====================
void sendJson(JsonDocument& doc) {
  String out;
  serializeJson(doc, out);
  Serial.println(out);
  if (mqtt.connected()) mqtt.publish(topicEvents.c_str(), out.c_str());
}

void sendEvent(const char* ev) {
  JsonDocument doc;
  doc["ev"] = ev;
  sendJson(doc);
}

void sendHello() {
  JsonDocument doc;
  doc["ev"] = "hello";
  doc["fw"] = FW_VERSION;
  sendJson(doc);
}

void sendSpeed() {
  JsonDocument doc;
  doc["ev"] = "speed";
  doc["ms"] = scanSpeed;
  sendJson(doc);
}

void writeRgb(bool r, bool g, bool b) {
  digitalWrite(PIN_LED_R, r ? HIGH : LOW);
  digitalWrite(PIN_LED_G, g ? HIGH : LOW);
  digitalWrite(PIN_LED_B, b ? HIGH : LOW);
}

void applyLed() {
  if (helpActive) return;  // help blink owns the LED
  switch (ledMode) {
    case LED_IDLE:      writeRgb(false, false, false); break;
    case LED_SCANNING:  writeRgb(false, false, true);  break;
    case LED_LISTENING: writeRgb(false, true,  false); break;
    case LED_WAITING:   writeRgb(true,  true,  false); break;  // yellow
    case LED_HELP:      writeRgb(true,  false, false); break;
  }
}

// Servo via raw LEDC: 50 Hz, 14-bit, 500..2400 us pulse for 0..180 deg
const int SERVO_HZ = 50, SERVO_BITS = 14;
void setFlag(bool up) {
  uint32_t us = map(up ? FLAG_UP_DEG : FLAG_DOWN_DEG, 0, 180, 500, 2400);
  ledcWrite(PIN_SERVO, us * ((1 << SERVO_BITS) - 1) / 20000);
}

// ===================== HELP ALARM =====================
void startHelp() {
  helpActive = true;
  helpStart = millis();
  lastBlinkPhase = -1;
  setFlag(true);
  sendEvent("help");
}

void stopHelp() {
  helpActive = false;
  noTone(PIN_ALARM);
  digitalWrite(PIN_ALARM, LOW);
  applyLed();
}

void updateHelp(uint32_t now) {
  if (!helpActive) return;
  int phase = ((now - helpStart) / BLINK_MS) % 2;
  if (phase == lastBlinkPhase) return;
  lastBlinkPhase = phase;
  if (phase == 0) { writeRgb(true, false, false); tone(PIN_ALARM, 2200); }
  else            { writeRgb(false, false, false); noTone(PIN_ALARM); }
}

// ===================== COMMANDS (from app) =====================
LedMode parseLedMode(const char* m) {
  if (!m) return LED_IDLE;
  if (!strcmp(m, "scanning"))  return LED_SCANNING;
  if (!strcmp(m, "listening")) return LED_LISTENING;
  if (!strcmp(m, "waiting"))   return LED_WAITING;
  if (!strcmp(m, "help"))      return LED_HELP;
  return LED_IDLE;
}

void handleCommand(const char* json) {
  JsonDocument doc;
  if (deserializeJson(doc, json)) return;  // ignore malformed lines
  const char* cmd = doc["cmd"];
  if (!cmd) return;

  if (!strcmp(cmd, "flag")) {
    setFlag(doc["up"] | false);
  } else if (!strcmp(cmd, "led")) {
    ledMode = parseLedMode(doc["mode"]);
    applyLed();
  } else if (!strcmp(cmd, "tick")) {
    if (!helpActive) tone(PIN_TICK, 3000, 15);
  } else if (!strcmp(cmd, "help_clear")) {
    if (helpActive) { stopHelp(); sendEvent("help_clear"); }
  }
}

void onMqttMessage(char* topic, byte* payload, unsigned int len) {
  String s;
  s.reserve(len);
  for (unsigned int i = 0; i < len; i++) s += (char)payload[i];
  handleCommand(s.c_str());
}

void readSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (serialLine.length()) handleCommand(serialLine.c_str());
      serialLine = "";
    } else if (serialLine.length() < 256) {
      serialLine += c;
    }
  }
}

// ===================== SWITCH =====================
bool readRawPressed() {
  bool mainP = digitalRead(PIN_SWITCH_MAIN) == (MAIN_ACTIVE_LOW ? LOW : HIGH);
  bool altP  = digitalRead(PIN_SWITCH_ALT)  == (ALT_ACTIVE_LOW  ? LOW : HIGH);
  bool encP  = digitalRead(PIN_ENC_SW) == LOW;
  return mainP || altP || encP;
}

void onPressStart(uint32_t now) {
  pressStart = now;
  holdHandled = false;
  backCued = false;
  clearPress = helpActive;
}

void onPressEnd(uint32_t now) {
  uint32_t dur = now - pressStart;
  if (clearPress) {              // press used to silence the alarm
    stopHelp();
    sendEvent("help_clear");
    return;
  }
  if (holdHandled) return;       // help already fired during this hold
  if (dur >= BACK_MS) sendEvent("back");
  else                sendEvent("select");
}

void updateSwitch(uint32_t now) {
  bool raw = readRawPressed();
  if (raw != lastRaw) { lastRaw = raw; lastRawChange = now; }
  if (now - lastRawChange >= DEBOUNCE_MS && raw != stablePressed) {
    stablePressed = raw;
    if (stablePressed) onPressStart(now);
    else               onPressEnd(now);
  }
  // Low chirp at 1.5 s so the user knows "release now = back"
  if (stablePressed && !backCued && !clearPress && !helpActive && now - pressStart >= BACK_MS) {
    backCued = true;
    tone(PIN_TICK, 1200, 60);
  }
  if (stablePressed && !holdHandled && !clearPress && now - pressStart >= HELP_MS) {
    holdHandled = true;
    startHelp();
  }
}

// ===================== ENCODER (scan speed) =====================
void updateEncoder(uint32_t now) {
  int clk = digitalRead(PIN_ENC_CLK);
  if (clk != lastClk && clk == LOW) {
    bool clockwise = digitalRead(PIN_ENC_DT) == HIGH;
    // clockwise = faster scanning = shorter step
    scanSpeed += clockwise ? -SPEED_STEP : SPEED_STEP;
    scanSpeed = constrain(scanSpeed, SPEED_MIN, SPEED_MAX);
    speedDirty = true;
  }
  lastClk = clk;
  if (speedDirty && now - lastSpeedSent >= 150) {
    speedDirty = false;
    lastSpeedSent = now;
    sendSpeed();
  }
}

// ===================== NETWORK =====================
void updateNetwork(uint32_t now) {
#if USE_WIFI
  if (WiFi.status() != WL_CONNECTED) return;
  if (!mqtt.connected()) {
    if (now - lastMqttTry < 3000) return;
    lastMqttTry = now;
    String clientId = String("aac-") + DEVICE_ID + "-" + String((uint32_t)esp_random(), HEX);
    if (mqtt.connect(clientId.c_str())) {
      mqtt.subscribe(topicCmd.c_str());
      sendHello();
    }
    return;
  }
  mqtt.loop();
#endif
}

// ===================== SETUP / LOOP =====================
void setup() {
  Serial.begin(115200);

  pinMode(PIN_SWITCH_MAIN, MAIN_ACTIVE_LOW ? INPUT_PULLUP : INPUT_PULLDOWN);
  pinMode(PIN_SWITCH_ALT,  ALT_ACTIVE_LOW  ? INPUT_PULLUP : INPUT_PULLDOWN);
  pinMode(PIN_ENC_CLK, INPUT_PULLUP);
  pinMode(PIN_ENC_DT,  INPUT_PULLUP);
  pinMode(PIN_ENC_SW,  INPUT_PULLUP);
  pinMode(PIN_LED_R, OUTPUT);
  pinMode(PIN_LED_G, OUTPUT);
  pinMode(PIN_LED_B, OUTPUT);
  pinMode(PIN_ALARM, OUTPUT);
  pinMode(PIN_TICK, OUTPUT);
  lastClk = digitalRead(PIN_ENC_CLK);

  ledcAttach(PIN_SERVO, SERVO_HZ, SERVO_BITS);
  setFlag(false);
  applyLed();

  topicEvents = String("aac/") + DEVICE_ID + "/events";
  topicCmd    = String("aac/") + DEVICE_ID + "/cmd";

#if USE_WIFI
  WiFi.mode(WIFI_STA);
  if (!strcmp(WIFI_SSID, "Wokwi-GUEST")) WiFi.begin(WIFI_SSID, WIFI_PASS, 6);  // Wokwi needs channel 6
  else                                   WiFi.begin(WIFI_SSID, WIFI_PASS);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
  mqtt.setSocketTimeout(2);   // don't freeze the switch for long if the broker is slow
  mqtt.setKeepAlive(15);
#endif

  sendHello();  // Serial only at this point
}

void loop() {
  uint32_t now = millis();
  readSerial();
  updateSwitch(now);
  updateEncoder(now);
  updateHelp(now);
  updateNetwork(now);
  delay(2);
}
