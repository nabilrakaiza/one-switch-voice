"use client";
import type { ScanOption } from "@/contracts";

const KIND_STYLE: Record<ScanOption["kind"], string> = {
  shortcut: "border-amber-400 bg-amber-50 text-amber-950",
  category: "border-sky-300 bg-sky-50 text-sky-950",
  leaf: "border-emerald-300 bg-emerald-50 text-emerald-950",
  reply: "border-violet-300 bg-violet-50 text-violet-950",
  something_else: "border-zinc-300 bg-zinc-50 text-zinc-700",
  spell: "border-indigo-300 bg-indigo-50 text-indigo-950 tracking-widest",
  word: "border-teal-300 bg-teal-50 text-teal-950",
  sentence: "border-amber-400 bg-amber-50 text-amber-950",
  back: "border-zinc-300 bg-zinc-100 text-zinc-600",
};

const KIND_TAG: Partial<Record<ScanOption["kind"], string>> = {
  shortcut: "predicted",
  category: "more",
  word: "word",
  sentence: "say it",
};

/** Presentational: the page owns the highlight timer and the selection logic. */
export function Scanner({
  options, highlight, onPick, dwellMs, big = false, pending = false,
}: { options: ScanOption[]; highlight: number; onPick: (i: number) => void; dwellMs?: number; big?: boolean; pending?: boolean }) {
  return (
    <ol className={`flex flex-col ${big ? "gap-4" : "gap-3"}`}>
      {options.map((o, i) => {
        const on = i === highlight;
        const waiting = pending && (o.kind === "word" || o.kind === "sentence"); // AI suggestions on their way
        return (
          <li key={o.key}>
            <button
              onClick={() => onPick(i)}
              className={`relative w-full overflow-hidden rounded-2xl border-2 text-left font-semibold transition-all ${big ? "px-8 py-6 text-4xl" : "px-6 py-4 text-2xl"} ${KIND_STYLE[o.kind]} ${
                on ? "scale-[1.02] ring-8 ring-blue-500 shadow-xl" : "opacity-60"
              } ${waiting ? "animate-pulse" : ""}`}
            >
              {/* how long until the highlight moves on */}
              {on && dwellMs && (
                <span key={`${o.key}-${highlight}`} className="absolute bottom-0 left-0 h-1.5 bg-blue-500"
                  style={{ animation: `dwell ${dwellMs}ms linear forwards` }} />
              )}
              <span>{o.label}</span>
              {KIND_TAG[o.kind] && !o.key.includes("#more") && (
                <span className="ml-3 rounded-full bg-black/10 px-2 py-0.5 align-middle text-sm font-medium">{KIND_TAG[o.kind]}</span>
              )}
              {o.kind === "category" && <span className="float-right">›</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
