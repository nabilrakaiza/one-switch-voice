/**
 * Synthetic usage logs for the persona: one week (Sat 21 - Fri 27 Nov 2026).
 * Run: npx tsx scripts/gen-logs.ts   -> writes src/data/logs.json
 *
 * Edit ROUTINE / REPLIES below to match the pitcher's persona, then re-run.
 */
import { writeFileSync, readFileSync } from "node:fs";
import type { LogEntry, MenuNode, Persona } from "../src/contracts";
import { fillSlots, findNode, pathTo, allLeaves, timeBucket, localIso } from "../src/lib/menu";

const menu: MenuNode[] = JSON.parse(readFileSync("src/data/menu.json", "utf8"));
const persona: Persona = JSON.parse(readFileSync("src/data/persona.json", "utf8"));

// deterministic RNG so everyone gets the same data
let seed = 20261128;
const rand = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(xs: [T, number][]): T => { let r = rand() * xs.reduce((s, x) => s + x[1], 0); for (const [v, w] of xs) { if ((r -= w) <= 0) return v; } return xs[0][0]; };

type Days = "all" | "physio" | "nonphysio";
// [hour, partner, leafId, probability, days]
const ROUTINE: [number, string, string, number, Days][] = [
  [7.0, "maria", "drink.coffee.usual", 0.9, "all"],
  [7.4, "maria", "bathroom.teeth", 0.6, "all"],
  [7.7, "maria", "bathroom.wash", 0.5, "all"],
  [8.0, "maria", "comfort.medicine", 0.6, "all"],
  [9.5, "siti", "activity.music", 0.5, "all"],
  [10.5, "daniel", "comfort.pain", 0.5, "physio"],
  [10.5, "siti", "activity.outside", 0.3, "nonphysio"],
  [11.5, "siti", "drink.water", 0.6, "all"],
  [12.5, "siti", "eat.lunch", 0.85, "all"],
  [14.0, "siti", "comfort.reposition", 0.75, "all"],
  [14.5, "siti", "activity.rest", 0.5, "all"],
  [15.5, "siti", "drink.juice", 0.5, "all"],
  [15.8, "siti", "eat.snack", 0.4, "all"],
  [16.5, "siti", "activity.outside", 0.35, "all"],
  [19.0, "nurul", "people.good", 0.4, "all"],
  [19.3, "nurul", "activity.tv", 0.7, "all"],
  [20.0, "siti", "comfort.medicine", 0.5, "all"],
  [21.0, "nurul", "people.love", 0.5, "all"],
  [21.2, "nurul", "people.thanks", 0.3, "all"],
  [22.0, "siti", "activity.bed", 0.8, "all"],
];

// [hour, partner, partnerSaid, [[reply, weight]...], probability, days]
const REPLIES: [number, string, string, [string, number][], number, Days][] = [
  [7.1, "maria", "Good morning! Did you sleep well?", [["Yes, slept well, thanks Maria", 0.6], ["Not really, my back hurt", 0.3], ["So-so lah", 0.1]], 0.8, "all"],
  [10.6, "daniel", "Any pain today?", [["A bit in my lower back", 0.6], ["No, I'm okay today", 0.3], ["Yes, my shoulders are stiff", 0.1]], 1, "physio"],
  [10.8, "daniel", "Ready to start the exercises?", [["Yes, let's go", 0.7], ["Give me five minutes", 0.3]], 0.9, "physio"],
  [12.4, "siti", "Do you want to eat now?", [["Yes please, I'm hungry", 0.6], ["Later, not hungry yet", 0.4]], 0.7, "all"],
  [15.0, "siti", "Are you comfortable?", [["Yes, I'm fine", 0.5], ["Can you move me a bit?", 0.5]], 0.5, "all"],
  [19.1, "nurul", "Hi Pa, how was your day?", [["Good day, a bit tired", 0.5], ["Quiet day, watched the Liverpool highlights", 0.3], ["Better now that you're here", 0.2]], 0.85, "all"],
  [21.8, "siti", "Do you want to sleep now?", [["Yes, I'm tired", 0.6], ["Not yet, five more minutes", 0.4]], 0.7, "all"],
];

const NOISE_PER_DAY = 3;
const leaves = allLeaves(menu);
const partners = persona.people.map((p) => p.id).filter((p) => p !== "doctor");

function staticCost(path: string[]): number {
  // steps with the fixed default menu: position + 1 at each level
  let parent: MenuNode[] = menu, steps = 0;
  for (const id of path) {
    const i = parent.findIndex((n) => n.id === id);
    steps += i + 1;
    parent = parent[i]?.children ?? [];
  }
  return steps;
}

const logs: LogEntry[] = [];
let prevIntent: string | null = null;
let n = 0;

for (let day = 0; day < 7; day++) {
  const date = new Date(2026, 10, 21 + day); // 21 Nov 2026 (Sat) .. 27 Nov (Fri)
  const dow = date.getDay(); // 2 = Tue, 4 = Thu
  const physio = dow === 2 || dow === 4;
  const ok = (d: Days) => d === "all" || (d === "physio" ? physio : !physio);

  type Ev = { hour: number; make: () => void };
  const evs: Ev[] = [];

  for (const [hour, partner, leafId, p, days] of ROUTINE) {
    if (!ok(days) || rand() > p) continue;
    const h = hour + (rand() - 0.5) * 0.5; // +-15 min jitter
    evs.push({ hour: h, make: () => pushSend(date, h, partner, leafId) });
  }
  for (let k = 0; k < NOISE_PER_DAY; k++) {
    const h = 8 + rand() * 14;
    const leaf = leaves[Math.floor(rand() * leaves.length)];
    const partner = partners[Math.floor(rand() * partners.length)];
    evs.push({ hour: h, make: () => pushSend(date, h, partner, leaf.id) });
  }
  for (const [hour, partner, said, answers, p, days] of REPLIES) {
    if (!ok(days) || rand() > p) continue;
    const h = hour + (rand() - 0.5) * 0.3;
    evs.push({ hour: h, make: () => pushReply(date, h, partner, said, pick(answers)) });
  }
  evs.sort((a, b) => a.hour - b.hour).forEach((e) => e.make());
}

function at(date: Date, hour: number): Date {
  const d = new Date(date);
  d.setHours(Math.floor(hour), Math.floor((hour % 1) * 60), Math.floor(rand() * 60));
  return d;
}

function pushSend(date: Date, hour: number, partner: string, leafId: string) {
  const node = findNode(menu, leafId)!;
  const d = at(date, hour);
  const path = pathTo(menu, leafId);
  const steps = staticCost(path);
  logs.push({
    id: `g${n++}`, ts: localIso(d), mode: "send",
    context: { timeBucket: timeBucket(hour), hour, partner, prevIntent },
    path, partnerSaid: null, text: fillSlots(node.utterance!, persona),
    steps, presses: path.length, durationMs: steps * 1000,
  });
  prevIntent = leafId;
}

function pushReply(date: Date, hour: number, partner: string, said: string, text: string) {
  const d = at(date, hour);
  const steps = 1 + Math.floor(rand() * 3);
  logs.push({
    id: `g${n++}`, ts: localIso(d), mode: "reply",
    context: { timeBucket: timeBucket(hour), hour, partner, prevIntent },
    path: [], partnerSaid: said, text, steps, presses: 1, durationMs: steps * 1000,
  });
}

writeFileSync("src/data/logs.json", JSON.stringify(logs, null, 1));
const s = logs.filter((l) => l.mode === "send").length;
console.log(`wrote ${logs.length} logs (${s} send, ${logs.length - s} reply) to src/data/logs.json`);
