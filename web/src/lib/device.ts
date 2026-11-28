"use client";
/**
 * DeviceLink: one place for every input source.
 *   - Keyboard and the on-screen switch: see virtualDevice.ts (Space = the switch, hold works)
 *   - MQTT (Wokwi simulation): topics aac/<deviceId>/events and aac/<deviceId>/cmd
 *   - Web Serial (real board over USB, Chrome/Edge only)
 * The app only ever sees DeviceEvent and sends AppCommand (see contracts.ts).
 */
import type { AppCommand, DeviceEvent } from "@/contracts";

type Handler = (e: DeviceEvent) => void;
export type LinkStatus = { mqtt: "off" | "connecting" | "on"; serial: "off" | "on"; lastHello: string | null };

/* eslint-disable @typescript-eslint/no-explicit-any */
export class DeviceLink {
  private handlers = new Set<Handler>();
  private cmdHandlers = new Set<(c: AppCommand) => void>();
  private statusHandlers = new Set<(s: LinkStatus) => void>();
  private mqttClient: any = null;
  private serialWriter: any = null;
  private serialPort: any = null;
  private deviceId = "dev1";
  status: LinkStatus = { mqtt: "off", serial: "off", lastHello: null };

  onEvent(fn: Handler) { this.handlers.add(fn); return () => this.handlers.delete(fn); }
  /** Every command the app sends (the on-screen device mirrors them). */
  onCommand(fn: (c: AppCommand) => void) { this.cmdHandlers.add(fn); return () => this.cmdHandlers.delete(fn); }
  onStatus(fn: (s: LinkStatus) => void) { this.statusHandlers.add(fn); return () => this.statusHandlers.delete(fn); }

  private setStatus(p: Partial<LinkStatus>) {
    this.status = { ...this.status, ...p };
    this.statusHandlers.forEach((f) => f(this.status));
  }

  emit(e: DeviceEvent) {
    if (e.ev === "hello") this.setStatus({ lastHello: `fw ${e.fw} @ ${new Date().toLocaleTimeString()}` });
    this.handlers.forEach((h) => h(e));
  }

  private emitRaw(line: string) {
    try {
      const msg = JSON.parse(line);
      if (msg && typeof msg.ev === "string") this.emit(msg as DeviceEvent);
    } catch { /* ignore non-JSON lines (boot logs etc.) */ }
  }

  send(cmd: AppCommand) {
    this.cmdHandlers.forEach((h) => h(cmd));
    const line = JSON.stringify(cmd);
    if (this.mqttClient?.connected) this.mqttClient.publish(`aac/${this.deviceId}/cmd`, line);
    if (this.serialWriter) this.serialWriter.write(new TextEncoder().encode(line + "\n")).catch(() => {});
  }

  async connectMqtt(deviceId: string, url = "wss://broker.hivemq.com:8884/mqtt") {
    this.deviceId = deviceId;
    this.mqttClient?.end(true);
    this.setStatus({ mqtt: "connecting" });
    const mqtt = (await import("mqtt")).default;
    const client = mqtt.connect(url, { clientId: `aac-web-${Math.random().toString(16).slice(2, 10)}`, reconnectPeriod: 3000 });
    this.mqttClient = client;
    client.on("connect", () => {
      client.subscribe(`aac/${deviceId}/events`);
      this.setStatus({ mqtt: "on" });
    });
    client.on("close", () => this.setStatus({ mqtt: "off" }));
    client.on("message", (_topic: string, payload: Uint8Array) => this.emitRaw(new TextDecoder().decode(payload)));
  }

  disconnectMqtt() { this.mqttClient?.end(true); this.mqttClient = null; this.setStatus({ mqtt: "off" }); }

  async connectSerial() {
    const nav = navigator as any;
    if (!nav.serial) { alert("Web Serial needs Chrome or Edge on desktop."); return; }
    const port = await nav.serial.requestPort();
    await port.open({ baudRate: 115200 });
    this.serialPort = port;
    this.serialWriter = port.writable.getWriter();
    this.setStatus({ serial: "on" });
    const reader = port.readable.getReader();
    const dec = new TextDecoder();
    let buf = "";
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (line) this.emitRaw(line);
          }
        }
      } catch { /* port closed */ }
      this.serialWriter = null;
      this.setStatus({ serial: "off" });
    })();
  }
}

let singleton: DeviceLink | null = null;
export function getDeviceLink(): DeviceLink {
  if (!singleton) singleton = new DeviceLink();
  return singleton;
}
