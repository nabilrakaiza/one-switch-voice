"use client";
import type { ScanOption } from "@/contracts";

/** A picture per top-level menu category, like the symbols on AAC boards. */
const ICONS: Record<string, string> = {
  drink: "🥤", eat: "🍲", comfort: "🛏️", bathroom: "🚿", activity: "🎵", people: "💬",
};

function iconFor(o: ScanOption): string | null {
  if (o.nodeId) return ICONS[o.nodeId.split(".")[0]] ?? null;
  if (o.key === "spell") return "⌨️";
  if (o.kind === "something_else") return "💭";
  if (o.kind === "back") return "↩";
  return null;
}

const TAG: Partial<Record<ScanOption["kind"], string>> = {
  shortcut: "★ Predicted",
  sentence: "★ Say it",
};

/** Presentational: the page owns the highlight timer and the selection logic. */
export function Scanner({
  options, highlight, onPick, dwellMs, big = false,
}: { options: ScanOption[]; highlight: number; onPick: (i: number) => void; dwellMs?: number; big?: boolean }) {
  return (
    <ol className={`flex flex-col ${big ? "gap-3" : "gap-2"}`}>
      {options.map((o, i) => {
        const on = i === highlight;
        const predicted = o.kind === "shortcut" || o.kind === "sentence";
        const quiet = o.kind === "back" || o.kind === "something_else";
        const letters = o.key.startsWith("row:") || o.key.startsWith("letter:");
        const icon = iconFor(o);
        const look = on
          ? "border-blue-600 bg-blue-600 text-white shadow-lg ring-4 ring-blue-200 scale-[1.015]"
          : predicted
            ? "border-amber-300 bg-amber-50 text-zinc-900"
            : quiet
              ? "border-transparent bg-zinc-100 text-zinc-500"
              : "border-zinc-200 bg-white text-zinc-900";
        return (
          <li key={o.key}>
            <button
              onClick={() => onPick(i)}
              className={`relative flex w-full items-center gap-4 overflow-hidden rounded-2xl border-2 text-left font-semibold transition-all duration-150 ${
                big ? "px-7 py-5 text-3xl" : quiet ? "px-5 py-2 text-lg" : "px-5 py-3 text-xl"
              } ${letters ? "font-mono tracking-[0.3em]" : ""} ${look}`}
            >
              {icon && <span className={`shrink-0 ${big ? "text-3xl" : "text-2xl"}`} aria-hidden>{icon}</span>}
              <span className="min-w-0 flex-1">{o.label}</span>
              {TAG[o.kind] && !o.key.includes("#more") && (
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide ${on ? "bg-white/20 text-white" : "bg-amber-200 text-amber-900"}`}>
                  {TAG[o.kind]}
                </span>
              )}
              {o.kind === "category" && <span className={`shrink-0 ${on ? "text-white" : "text-zinc-400"}`}>›</span>}
              {/* how long until the highlight moves on */}
              {on && dwellMs && (
                <span key={`${o.key}-${highlight}`} className="absolute bottom-0 left-0 h-1.5 bg-white/70"
                  style={{ animation: `dwell ${dwellMs}ms linear forwards` }} />
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
