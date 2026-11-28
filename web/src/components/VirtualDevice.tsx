"use client";
/**
 * On-screen version of the one-switch device (the hardware design), driven by virtualDevice.ts.
 * Press and hold the big switch (or Space) exactly like the real one.
 */
import { useEffect, useMemo, useState } from "react";
import type { LedMode } from "@/contracts";
import { BACK_MS, HELP_MS, getVirtualDevice, type VirtualState } from "@/lib/virtualDevice";

const LED_COLOR: Record<LedMode, string> = {
  idle: "#3f3f46",
  scanning: "#3b82f6",
  listening: "#22c55e",
  waiting: "#eab308",
  help: "#ef4444",
};
const LED_NAME: Record<LedMode, string> = {
  idle: "off", scanning: "scanning", listening: "listening", waiting: "waiting", help: "help",
};

export function VirtualDevice({ scanMs }: { scanMs: number }) {
  const dev = useMemo(() => getVirtualDevice(), []);
  const [s, setS] = useState<VirtualState>(dev.state);
  const [held, setHeld] = useState(0);
  const [blink, setBlink] = useState(false);
  useEffect(() => dev.subscribe(setS), [dev]);

  // ↑ = faster, ↓ = slower (like turning the knob), not while typing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.key === "ArrowUp") { e.preventDefault(); dev.turnKnob(scanMs, -1); }
      if (e.key === "ArrowDown") { e.preventDefault(); dev.turnKnob(scanMs, 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dev, scanMs]);

  // hold progress ring while the switch is down
  useEffect(() => {
    if (!s.pressing) { setHeld(0); return; }
    let raf = 0;
    const loop = () => { setHeld(Date.now() - s.pressStart); raf = requestAnimationFrame(loop); };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [s.pressing, s.pressStart]);

  // buzzer pulses on every scan tick
  const [ticking, setTicking] = useState(false);
  useEffect(() => {
    if (!s.tickAt) return;
    setTicking(true);
    const id = setTimeout(() => setTicking(false), 120);
    return () => clearTimeout(id);
  }, [s.tickAt]);

  // help: LED blinks red
  useEffect(() => {
    if (!s.helpActive) { setBlink(false); return; }
    const id = setInterval(() => setBlink((b) => !b), 300);
    return () => clearInterval(id);
  }, [s.helpActive]);

  const ledColor = s.helpActive ? (blink ? LED_COLOR.help : LED_COLOR.idle) : LED_COLOR[s.led];
  const ring = Math.min(1, held / HELP_MS);
  const holdLabel = !s.pressing ? "" : s.helpActive && held < 300 ? "" : held >= HELP_MS ? "HELP" : held >= BACK_MS ? "release = back" : "release = select";

  return (
    <div className="rounded-2xl bg-white p-4 shadow">
      <div className="mb-12 flex items-center justify-between">
        <h3 className="font-semibold">Device <span className="font-normal text-zinc-400">(simulated hardware)</span></h3>
        <label className="flex items-center gap-1 text-xs text-zinc-500">
          <input type="checkbox" checked={s.sound} onChange={(e) => dev.setSound(e.target.checked)} /> sound
        </label>
      </div>

      <div className="flex gap-4">
        {/* the box */}
        <div className="relative flex-1 rounded-3xl bg-zinc-800 p-4 pt-14 text-zinc-300 shadow-inner">
          {/* flag on a servo */}
          <div className="absolute -top-12 right-4 h-16 w-16">
            <div
              className="absolute bottom-0 left-1/2 h-14 w-1 origin-bottom rounded bg-zinc-400 transition-transform duration-500"
              style={{ transform: `rotate(${s.flagUp ? 0 : -90}deg)` }}
            >
              <div className={`absolute left-1 top-0 h-6 w-9 rounded-sm ${s.helpActive ? "bg-red-500" : "bg-orange-400"}`} />
            </div>
          </div>
          <div className="absolute left-4 top-3 flex items-center gap-2 text-[11px] uppercase tracking-wide">
            <span className="inline-block h-4 w-4 rounded-full transition-colors"
              style={{ background: ledColor, boxShadow: ledColor !== LED_COLOR.idle ? `0 0 12px ${ledColor}` : "none" }} />
            {s.helpActive ? "help" : LED_NAME[s.led]}
          </div>

          <div className="flex items-end justify-between gap-3">
            {/* speed: ▲ = faster (less time on each option), ▼ = slower. The ↑ / ↓ keys do the same. */}
            <div className="flex items-center gap-2 text-[11px]">
              <div className="flex flex-col items-center">
                <div className="flex h-12 w-12 flex-col items-center justify-center rounded-full border-4 border-zinc-600 bg-zinc-900 leading-none text-white">
                  <span className="text-sm font-bold">{(scanMs / 1000).toFixed(1)}s</span>
                </div>
                <span className="mt-1">per option</span>
              </div>
              <div className="flex flex-col gap-1">
                <button className="flex items-center gap-1 rounded-md bg-zinc-700 px-2 py-0.5 hover:bg-zinc-600 disabled:opacity-40"
                  disabled={scanMs <= 600} onClick={() => dev.turnKnob(scanMs, -1)} title="Faster: less time on each option (↑ key)">▲ Faster</button>
                <button className="flex items-center gap-1 rounded-md bg-zinc-700 px-2 py-0.5 hover:bg-zinc-600 disabled:opacity-40"
                  disabled={scanMs >= 2000} onClick={() => dev.turnKnob(scanMs, 1)} title="Slower: more time on each option (↓ key)">▼ Slower</button>
              </div>
            </div>
            {/* buzzer */}
            <div className="flex flex-col items-center gap-1 text-[11px]">
              <div className={`h-8 w-8 rounded-full border-2 border-zinc-600 bg-zinc-900 transition-transform ${ticking || s.helpActive ? "scale-110 border-zinc-300" : ""}`}>
                <div className="m-auto mt-2 h-2.5 w-2.5 rounded-full bg-zinc-600" />
              </div>
              buzzer
            </div>
          </div>
        </div>

        {/* the big switch, on its own cable */}
        <div className="flex w-32 flex-col items-center justify-center gap-1">
          <div className="relative h-28 w-28">
            <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
              <circle cx="50" cy="50" r="46" fill="none" stroke="#e4e4e7" strokeWidth="6" />
              <circle cx="50" cy="50" r="46" fill="none" strokeWidth="6" strokeLinecap="round"
                stroke={held >= HELP_MS ? "#ef4444" : held >= BACK_MS ? "#f59e0b" : "#3b82f6"}
                strokeDasharray={`${ring * 289} 289`} />
              {/* marks at 1.5 s (back) and 4 s (help) */}
              <circle cx={50 + 46 * Math.cos((2 * Math.PI * BACK_MS) / HELP_MS)} cy={50 + 46 * Math.sin((2 * Math.PI * BACK_MS) / HELP_MS)} r="3" fill="#f59e0b" />
            </svg>
            <button
              onPointerDown={(e) => { e.preventDefault(); dev.down(); }}
              onPointerUp={() => dev.up()}
              onPointerLeave={() => dev.up()}
              className={`absolute inset-3 select-none rounded-full text-sm font-bold text-white shadow-lg transition-transform ${
                s.pressing ? "scale-95 bg-emerald-700" : "bg-emerald-500 hover:bg-emerald-600"
              }`}
            >
              SWITCH
            </button>
          </div>
          <span className="h-4 text-xs font-semibold text-zinc-600">{holdLabel}</span>
        </div>
      </div>

      <p className="mt-3 text-xs text-zinc-500">
        Tap = select · hold 1.5 s = back · hold 4 s = help alarm · <b>Space</b> works the same, <b>↑ ↓</b> change the speed. The sensor port can take a touch, tilt or knock sensor instead of the switch.
      </p>
    </div>
  );
}
