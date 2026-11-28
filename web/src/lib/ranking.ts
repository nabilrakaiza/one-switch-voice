/**
 * Adaptive menu ranking. Pure functions: used by the app AND by scripts/eval.ts.
 *
 * weight(log) = exp(-ageDays / HALF_LIFE)
 *             * timeKernel(|hour(log) - hour(now)|)          gaussian, sigma = 1 h (wraps at midnight)
 *             * (1 + PARTNER_BOOST * [same partner] + PREV_BOOST * [same previous intent])
 *
 * score(node)  = prior(default position) + sum of weight(log) over send logs whose path passes through node
 * P(leaf)      = sum weight(logs ending at leaf) / sum weight(all send logs)
 * shortcuts    = leaves with P >= SHORTCUT_THRESHOLD, best MAX_SHORTCUTS, shown first at the root
 */
import {
  MAX_OPTIONS, MAX_SHORTCUTS, SHORTCUT_THRESHOLD,
  type Context, type LogEntry, type MenuNode, type ScanOption,
} from "@/contracts";
import { childrenOf, findNode, shortcutLabel } from "./menu";

/** "More…" pages: level id "drink#more7" = drink's children from index 7 on. */
const MORE = "#more";
export function parseMore(level: string | null): { base: string; start: number } | null {
  const i = level?.lastIndexOf(MORE) ?? -1;
  if (!level || i < 0) return null;
  return { base: level.slice(0, i), start: Number(level.slice(i + MORE.length)) || 0 };
}

export const TUNING = {
  DECAY_DAYS: 7,
  TIME_SIGMA_H: 0.75,
  TIME_FLOOR: 0.05,      // logs at other times still count a little
  PARTNER_BOOST: 1.0,
  PREV_BOOST: 1.5,
  PRIOR: 0.3,            // keeps default order when there is no history
};

function hourOfIso(ts: string): number {
  const t = ts.split("T")[1] ?? "00:00:00";
  const [h, m] = t.split(":").map(Number);
  return h + (m || 0) / 60;
}

function ageDays(ts: string, now: Date): number {
  return Math.max(0, (now.getTime() - new Date(ts).getTime()) / 86_400_000);
}

export function logWeight(log: LogEntry, ctx: Context, now: Date): number {
  const decay = Math.exp(-ageDays(log.ts, now) / TUNING.DECAY_DAYS);
  let dh = Math.abs(hourOfIso(log.ts) - ctx.hour);
  dh = Math.min(dh, 24 - dh);
  const time = TUNING.TIME_FLOOR + Math.exp(-(dh * dh) / (2 * TUNING.TIME_SIGMA_H ** 2));
  const partner = ctx.partner && log.context.partner === ctx.partner ? TUNING.PARTNER_BOOST : 0;
  const prev = ctx.prevIntent && log.context.prevIntent === ctx.prevIntent ? TUNING.PREV_BOOST : 0;
  return decay * time * (1 + partner + prev);
}

function sendLogs(logs: LogEntry[], now: Date): LogEntry[] {
  // only past send-mode logs with a menu path
  return logs.filter((l) => l.mode === "send" && l.path.length > 0 && new Date(l.ts) <= now);
}

/** Children of parentId ordered by score (adaptive) or default order (static). */
export function rankedChildren(
  menu: MenuNode[], parentId: string | null, logs: LogEntry[], ctx: Context, now: Date, adaptive = true,
): MenuNode[] {
  const nodes = childrenOf(menu, parentId);
  if (!adaptive) return nodes;
  const sl = sendLogs(logs, now);
  const weights = sl.map((l) => logWeight(l, ctx, now));
  const scored = nodes.map((n, i) => {
    let s = TUNING.PRIOR * (1 - i / Math.max(1, nodes.length));
    sl.forEach((l, j) => { if (l.path.includes(n.id)) s += weights[j]; });
    return { n, s, i };
  });
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.map((x) => x.n);
}

/** Probability of each leaf being the next thing said, in this context. */
export function leafProbabilities(logs: LogEntry[], ctx: Context, now: Date): { id: string; p: number }[] {
  const sl = sendLogs(logs, now);
  const byLeaf = new Map<string, number>();
  let total = 0;
  sl.forEach((l) => {
    const w = logWeight(l, ctx, now);
    total += w;
    const leaf = l.path[l.path.length - 1];
    byLeaf.set(leaf, (byLeaf.get(leaf) ?? 0) + w);
  });
  if (total === 0) return [];
  return [...byLeaf.entries()].map(([id, w]) => ({ id, p: w / total })).sort((a, b) => b.p - a.p);
}

export function shortcuts(logs: LogEntry[], ctx: Context, now: Date): { id: string; p: number }[] {
  return leafProbabilities(logs, ctx, now).filter((x) => x.p >= SHORTCUT_THRESHOLD).slice(0, MAX_SHORTCUTS);
}

/** The list the scanner shows for a menu level. "Back" is appended by the caller (page) or here via withBack. */
export function buildMenuOptions(
  menu: MenuNode[], parentId: string | null, logs: LogEntry[], ctx: Context, now: Date,
  opts: { adaptive?: boolean; withBack?: boolean } = {},
): ScanOption[] {
  const adaptive = opts.adaptive ?? true;
  const out: ScanOption[] = [];
  if (!parentId && adaptive) {
    // only leaves that still exist (a removed custom item can still be in the history)
    for (const sc of shortcuts(logs, ctx, now).filter((x) => findNode(menu, x.id))) {
      out.push({ key: `sc:${sc.id}`, kind: "shortcut", label: shortcutLabel(menu, sc.id), nodeId: sc.id });
    }
  }
  // Too many children (personal items added)? Show the best ones plus "More…" instead of silently cutting.
  const more = parseMore(parentId);
  const base = more ? more.base : parentId;
  const start = more?.start ?? 0;
  const kids = rankedChildren(menu, base, logs, ctx, now, adaptive).slice(start);
  const room = MAX_OPTIONS - out.length;
  const overflow = base !== null && kids.length > room;
  for (const n of overflow ? kids.slice(0, room - 1) : kids.slice(0, room)) {
    out.push({ key: n.id, kind: n.children ? "category" : "leaf", label: n.label, nodeId: n.id });
  }
  if (overflow) {
    const next = `${base}${MORE}${start + room - 1}`;
    out.push({ key: next, kind: "category", label: "More…", nodeId: next });
  }
  if (opts.withBack ?? true) out.push({ key: "back", kind: "back", label: "Back" });
  return out;
}
