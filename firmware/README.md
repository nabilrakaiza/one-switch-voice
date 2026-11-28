# Firmware (Engineer A)

## Run in Wokwi
1. Go to wokwi.com, New Project, choose **ESP32-S3** (Arduino).
2. Replace `sketch.ino` and `diagram.json` with these files.
3. Add a file named `libraries.txt` with the contents of ours (PubSubClient, ArduinoJson).
4. Change `DEVICE_ID` in `sketch.ino` to something unique (e.g. `wth26-yourteam`). The broker is public and shared.
5. Press play. The serial monitor shows `{"ev":"hello","fw":"0.1"}`.

## Test without the web app
- Green button: tap = `select`, hold 1.5 s = `back`, hold 4 s = `help` (red blink + alarm). Tap again to clear.
- Yellow button = the swappable sensor port (same behaviour).
- Encoder: turn to change scan speed (`speed` events), press = select.
- Send commands by typing in the serial monitor, e.g. `{"cmd":"flag","up":true}` or `{"cmd":"led","mode":"waiting"}`.
- MQTT: open the HiveMQ web client (hivemq.com/demos/websocket-client), subscribe to `aac/<DEVICE_ID>/events`,
  publish JSON commands to `aac/<DEVICE_ID>/cmd`.

## Real board (Sunday)
- Arduino IDE: board **ESP32S3 Dev Module**, PSRAM **OPI PSRAM**, Flash Size **16MB** (per the organiser slides).
- If upload over USB fails: Tools > Upload Mode > UART0 / Hardware CDC.
- Install the same 2 libraries from the Library Manager (PubSubClient, ArduinoJson).
- Needs ESP32 Arduino core **3.x** (Boards Manager) for `ledcAttach`. The servo uses raw LEDC, no Servo library.
- Which USB port: the DevKitC has two USB-C ports. `Serial` goes to the **COM / UART** port by default.
  If you plug into the **USB** (native) port instead, set Tools > USB CDC On Boot > **Enabled**, or Web Serial sees nothing.
  Quick check: open the Arduino Serial Monitor at 115200, press reset, you should see `{"ev":"hello",...}`.
- Booth: set `USE_WIFI 0` and use Web Serial over USB (no WiFi needed).
  To use WiFi instead, put your phone hotspot in `WIFI_SSID` / `WIFI_PASS`.
- Wiring is identical to `diagram.json`: switch to GPIO 4 and GND, alt sensor to GPIO 10,
  encoder CLK/DT/SW 5/6/7, servo signal 18 (power from 5V), RGB LED 15/16/17 via 220 ohm, alarm buzzer 8, tick buzzer 9.
- Kit touch sensor (TTP223) outputs HIGH when touched: set `ALT_ACTIVE_LOW = false` and power it from 3V3.
