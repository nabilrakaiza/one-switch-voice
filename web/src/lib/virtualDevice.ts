"use client";
/**
 * VirtualDevice: an on-screen copy of the ESP32 firmware (firmware/sketch.ino).
 * Same timings, same events, same reactions to commands, so a demo without the
 * board behaves exactly like the real one-switch device:
 *   press < 1.5 s      -> {"ev":"select"}
 *   hold 1.5 s .. 4 s  -> {"ev":"back"}   (chirp at 1.5 s, sent on release)
 *   hold >= 4 s        -> {"ev":"help"}   (alarm, flag up)
 *   any press while the alarm is on -> {"ev":"help_clear"}
 * The keyboard Space bar drives this switch too (press and hold like the real one).
 */
import type { AppCommand, LedMode } from "@/contracts";
import { getDeviceLink, type DeviceLink } from "./device";

export const BACK_MS = 1500;
export const HELP_MS = 4000;
const BLINK_MS = 300;

export type VirtualState = {
  flagUp: boolean;
  led: LedMode;
  helpActive: boolean;
  pressing: boolean;
  pressStart: number;
  tickAt: number;   // last scan tick, for the buzzer animation
  sound: boolean;
};

class VirtualDevice {
  state: VirtualState = { flagUp: false, led: "idle", helpActive: false, pressing: false, pressStart: 0, tickAt: 0, sound: true };
  private listeners = new Set<(s: VirtualState) => void>();
  private clearPress = false;
  private holdHandled = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private alarm: ReturnType<typeof setInterval> | null = null;
  private audio: AudioContext | null = null;

  constructor(private link: DeviceLink) {
    link.onCommand((c) => this.onCommand(c));
  }

  subscribe(fn: (s: VirtualState) => void) {
    this.listeners.add(fn);
    fn(this.state);
    return () => { this.listeners.delete(fn); };
  }

  private set(p: Partial<VirtualState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((f) => f(this.state));
  }

  setSound(on: boolean) {
    this.set({ sound: on });
    if (!on) this.stopAlarmSound();
    else if (this.state.helpActive) this.startAlarmSound();
  }

  // ---------- switch ----------
  down() {
    if (this.state.pressing) return;
    this.unlockAudio();
    const now = Date.now();
    this.clearPress = this.state.helpActive;
    this.holdHandled = false;
    this.set({ pressing: true, pressStart: now });
    if (this.clearPress) return;
    this.timers.push(setTimeout(() => { if (!this.state.helpActive) this.beep(1200, 60, 0.12); }, BACK_MS));
    this.timers.push(setTimeout(() => { this.holdHandled = true; this.startHelp(); }, HELP_MS));
  }

  up() {
    if (!this.state.pressing) return;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    const dur = Date.now() - this.state.pressStart;
    this.set({ pressing: false });
    if (this.clearPress) { this.stopHelp(); this.link.emit({ ev: "help_clear" }); return; }
    if (this.holdHandled) return;
    this.link.emit({ ev: dur >= BACK_MS ? "back" : "select" });
  }

  /** Speed knob: one detent = 100 ms, same range as the firmware. */
  turnKnob(currentMs: number, dir: 1 | -1) {
    const ms = Math.min(2000, Math.max(600, currentMs + dir * 100));
    this.link.emit({ ev: "speed", ms });
  }

  // ---------- help alarm ----------
  private startHelp() {
    this.set({ helpActive: true, flagUp: true });
    if (this.state.sound) this.startAlarmSound();
    this.link.emit({ ev: "help" });
  }

  private stopHelp() {
    this.stopAlarmSound();
    this.set({ helpActive: false });
  }

  private startAlarmSound() {
    this.stopAlarmSound();
    let on = true;
    this.beep(2200, BLINK_MS, 0.06);
    this.alarm = setInterval(() => { on = !on; if (on) this.beep(2200, BLINK_MS, 0.06); }, BLINK_MS);
  }

  private stopAlarmSound() {
    if (this.alarm) clearInterval(this.alarm);
    this.alarm = null;
  }

  // ---------- commands from the app (same as handleCommand in the firmware) ----------
  private onCommand(c: AppCommand) {
    switch (c.cmd) {
      case "flag": this.set({ flagUp: c.up }); break;
      case "led": this.set({ led: c.mode }); break;
      case "tick":
        if (!this.state.helpActive) { this.set({ tickAt: Date.now() }); this.beep(2400, 12, 0.02); }
        break;
      case "help_clear":
        if (this.state.helpActive) { this.stopHelp(); this.link.emit({ ev: "help_clear" }); }
        break;
    }
  }

  // ---------- sound ----------
  private unlockAudio() {
    if (typeof window === "undefined") return;
    if (!this.audio) this.audio = new AudioContext();
    if (this.audio.state === "suspended") void this.audio.resume();
  }

  private beep(freq: number, ms: number, gain: number) {
    if (!this.state.sound || !this.audio) return;
    const t = this.audio.currentTime;
    const osc = this.audio.createOscillator();
    const g = this.audio.createGain();
    osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    osc.connect(g).connect(this.audio.destination);
    osc.start(t);
    osc.stop(t + ms / 1000 + 0.02);
  }

  // ---------- keyboard: Space is the switch (hold works), H = help shortcut for the presenter ----------
  attachKeyboard(): () => void {
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
    };
    const onDown = (e: KeyboardEvent) => {
      if (typing(e)) return;
      if (e.code === "Space") { e.preventDefault(); if (!e.repeat) this.down(); }
      else if (e.code === "Backspace") { e.preventDefault(); this.link.emit({ ev: "back" }); }
      else if (e.key.toLowerCase() === "h" && !this.state.helpActive) this.startHelp();
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing(e)) { e.preventDefault(); this.up(); }
    };
    const onBlur = () => this.up();
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }
}

let singleton: VirtualDevice | null = null;
export function getVirtualDevice(): VirtualDevice {
  if (!singleton) singleton = new VirtualDevice(getDeviceLink());
  return singleton;
}
export type { VirtualDevice };
