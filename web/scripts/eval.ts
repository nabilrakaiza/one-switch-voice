/**
 * Evaluation: how many scan steps does each method need for the same messages?
 * Replays the last 3 days of logs (25-27 Nov). For every message the adaptive menu
 * only sees logs from BEFORE that moment (online, no peeking).
 *
 * Run: npx tsx scripts/eval.ts   -> prints a table and writes src/data/eval.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { LogEntry, MenuNode } from "../src/contracts";
import { buildMenuOptions } from "../src/lib/ranking";

const menu: MenuNode[] = JSON.parse(readFileSync("src/data/menu.json", "utf8"));
const logs: LogEntry[] = JSON.parse(readFileSync("src/data/logs.json", "utf8"));
const TEST_FROM = "2026-11-25"; // replay the last 3 days, train on everything before each message
const SEC_PER_STEP = 1;

// Row-column letter scanning on a 6x6 board, most frequent letters top-left (a generous baseline).
const BOARD = " etaoinshrdlcumwfgypbvkjxqz.,?'!0123".split("");
function letterCost(text: string): { steps: number; selections: number } {
  let steps = 0, selections = 0;
  for (const ch of text.toLowerCase()) {
    const i = BOARD.indexOf(ch);
    if (i < 0) continue;
    steps += Math.floor(i / 6) + 1 + (i % 6) + 1; // scan rows, then columns
    selections += 2;
  }
  steps += 1; selections += 1; // "speak" key
  return { steps, selections };
}

function menuCost(target: LogEntry, history: LogEntry[], adaptive: boolean) {
  const now = new Date(target.ts);
  const ctx = target.context;
  const leaf = target.path[target.path.length - 1];
  const root = buildMenuOptions(menu, null, history, ctx, now, { adaptive, withBack: false });
  const sc = root.findIndex((o) => o.kind === "shortcut" && o.nodeId === leaf);
  if (sc >= 0) return { steps: sc + 1, selections: 1, shortcut: true };
  let steps = 0, selections = 0, parent: string | null = null;
  for (const id of target.path) {
    const opts = buildMenuOptions(menu, parent, history, ctx, now, { adaptive, withBack: false });
    const i = opts.findIndex((o) => o.nodeId === id && o.kind !== "shortcut");
    steps += i + 1; selections += 1; parent = id;
  }
  return { steps, selections, shortcut: false };
}

const test = logs.filter((l) => l.mode === "send" && l.ts >= TEST_FROM);
const rows = test.map((t) => {
  const history = logs.filter((l) => l.ts < t.ts);
  return {
    time: t.ts.slice(11, 16), text: t.text,
    letter: letterCost(t.text), fixed: menuCost(t, history, false), adaptive: menuCost(t, history, true),
  };
});

const avg = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0) / rows.length;
const summary = {
  messages: rows.length,
  secPerStep: SEC_PER_STEP,
  letter: { steps: avg((r) => r.letter.steps), selections: avg((r) => r.letter.selections) },
  fixed: { steps: avg((r) => r.fixed.steps), selections: avg((r) => r.fixed.selections) },
  adaptive: { steps: avg((r) => r.adaptive.steps), selections: avg((r) => r.adaptive.selections) },
  shortcutHitRate: rows.filter((r) => r.adaptive.shortcut).length / rows.length,
};

console.table(rows.map((r) => ({ time: r.time, message: r.text.slice(0, 42), letter: r.letter.steps, fixed: r.fixed.steps, adaptive: r.adaptive.steps, shortcut: r.adaptive.shortcut ? "yes" : "" })));
const f = (x: number) => x.toFixed(1);
console.log(`\nAverage per message over ${rows.length} messages from ${TEST_FROM} to 27 Nov (${SEC_PER_STEP}s per scan step):`);
console.log(`  letter scanning : ${f(summary.letter.steps)} steps (~${f(summary.letter.steps * SEC_PER_STEP)} s), ${f(summary.letter.selections)} presses`);
console.log(`  fixed menu      : ${f(summary.fixed.steps)} steps (~${f(summary.fixed.steps * SEC_PER_STEP)} s), ${f(summary.fixed.selections)} presses`);
console.log(`  adaptive menu   : ${f(summary.adaptive.steps)} steps (~${f(summary.adaptive.steps * SEC_PER_STEP)} s), ${f(summary.adaptive.selections)} presses`);
console.log(`  shortcut hit rate: ${(summary.shortcutHitRate * 100).toFixed(0)}%`);
console.log(`  speed-up vs letters: ${f(summary.letter.steps / summary.adaptive.steps)}x, vs fixed menu: ${f(summary.fixed.steps / summary.adaptive.steps)}x`);

writeFileSync("src/data/eval.json", JSON.stringify({ summary, rows }, null, 1));
