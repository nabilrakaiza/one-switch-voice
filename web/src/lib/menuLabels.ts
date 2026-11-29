/**
 * Presentation helpers for the menu: show the person's own favourite in the label
 * ("Snack · banana" instead of "Snack"), and count how many scan steps a message takes.
 */
import type { Context, LogEntry, MenuNode, Persona } from "@/contracts";
import { buildMenuOptions, parseMore } from "./ranking";
import { findNode, pathTo } from "./menu";
import { slotValue } from "./slots";

/** "a kopi o kosong" -> "kopi o kosong", "my chicken porridge" -> "chicken porridge" */
function bare(v: string): string {
  return v.replace(/^(a|an|some|my|the)\s+/i, "").replace(/^it's\s+/i, "").trim();
}

/** The favourite a leaf's sentence uses, if any: "Could I have {usual_snack} please?" -> "banana". */
export function favouriteFor(menu: MenuNode[], persona: Persona, nodeId: string): string | null {
  const key = findNode(menu, nodeId)?.utterance?.match(/\{(\w+)\}/)?.[1];
  const v = key ? bare(slotValue(persona, key)) : "";
  return v || null;
}

/** Label for a menu leaf, with the favourite it will say. */
export function leafLabel(menu: MenuNode[], persona: Persona, nodeId: string, label: string): string {
  const fav = favouriteFor(menu, persona, nodeId);
  return fav ? `${label} · ${fav}` : label;
}

/** Label for a predicted shortcut: "Eat: banana?" (or "Eat: Snack?" when there is no favourite). */
export function shortcutText(menu: MenuNode[], persona: Persona, nodeId: string): string {
  const parts = nodeId.split(".");
  // nearest existing ancestor: "drink.my.milo" -> "Drink" ("drink.my" isn't a menu node)
  let parent: MenuNode | undefined;
  for (let i = parts.length - 1; i > 0 && !parent; i--) parent = findNode(menu, parts.slice(0, i).join("."));
  const what = favouriteFor(menu, persona, nodeId) ?? findNode(menu, nodeId)?.label ?? nodeId;
  return parent ? `${parent.label}: ${what}?` : `${what}?`;
}

/** Scan steps to reach a leaf from the top of the menu (1 = the first option is a shortcut to it). Same rule as scripts/eval.ts. */
export function stepsToSay(menu: MenuNode[], logs: LogEntry[], ctx: Context, now: Date, leaf: string): number {
  const root = buildMenuOptions(menu, null, logs, ctx, now, { withBack: false });
  const sc = root.findIndex((o) => o.kind === "shortcut" && o.nodeId === leaf);
  if (sc >= 0) return sc + 1;
  let steps = 0;
  let parent: string | null = null;
  for (const id of pathTo(menu, leaf)) {
    // the item may sit on a "More…" page when a category has more than 8 options: count the hop
    for (let level: string | null = parent; ;) {
      const opts = buildMenuOptions(menu, level, logs, ctx, now, { withBack: false });
      const i = opts.findIndex((o) => o.nodeId === id && o.kind !== "shortcut");
      if (i >= 0) { steps += i + 1; break; }
      const more = opts.findIndex((o) => parseMore(o.nodeId ?? null));
      if (more < 0) return steps; // not reachable from here (shouldn't happen)
      steps += more + 1;
      level = opts[more].nodeId!;
    }
    parent = id;
  }
  return steps;
}
