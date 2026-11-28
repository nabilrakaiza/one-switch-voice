import type { Context, MenuNode, Persona, TimeBucket } from "@/contracts";

/** morning 05-11, afternoon 11-17, evening 17-21, night 21-05 */
export function timeBucket(hour: number): TimeBucket {
  if (hour >= 5 && hour < 11) return "morning";
  if (hour >= 11 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

export function hourOf(date: Date): number {
  return date.getHours() + date.getMinutes() / 60;
}

export function makeContext(date: Date, partner: string | null, prevIntent: string | null): Context {
  const hour = hourOf(date);
  return { hour, timeBucket: timeBucket(hour), partner, prevIntent };
}

/** Local ISO string without timezone, e.g. "2026-11-28T07:05:00" */
export function localIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function findNode(menu: MenuNode[], id: string): MenuNode | undefined {
  for (const n of menu) {
    if (n.id === id) return n;
    if (n.children) {
      const f = findNode(n.children, id);
      if (f) return f;
    }
  }
  return undefined;
}

/** Path of ids from root to the node, e.g. ["drink","drink.coffee","drink.coffee.usual"] */
export function pathTo(menu: MenuNode[], id: string): string[] {
  const parts = id.split(".");
  return parts.map((_, i) => parts.slice(0, i + 1).join(".")).filter((pid) => findNode(menu, pid));
}

export function allLeaves(menu: MenuNode[]): MenuNode[] {
  const out: MenuNode[] = [];
  const walk = (ns: MenuNode[]) => ns.forEach((n) => (n.children ? walk(n.children) : out.push(n)));
  walk(menu);
  return out;
}

export function childrenOf(menu: MenuNode[], parentId: string | null): MenuNode[] {
  if (!parentId) return menu;
  return findNode(menu, parentId)?.children ?? [];
}

/** Replace {slot} with persona fact values. Unknown slots are removed cleanly. */
export function fillSlots(utterance: string, persona: Persona): string {
  const slots = new Map(persona.facts.filter((f) => f.slot).map((f) => [f.slot!.key, f.slot!.value]));
  return utterance
    .replace(/\{(\w+)\}/g, (_, k) => slots.get(k) ?? "")
    .replace(/\s+([.,?!])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** "Coffee: The usual" style label for shortcuts */
export function shortcutLabel(menu: MenuNode[], leafId: string): string {
  const leaf = findNode(menu, leafId);
  const parts = leafId.split(".");
  // nearest existing ancestor ("drink.my.milo" -> "drink", since "drink.my" isn't a menu node)
  let parent: MenuNode | undefined;
  for (let i = parts.length - 1; i > 0 && !parent; i--) parent = findNode(menu, parts.slice(0, i).join("."));
  if (!leaf) return leafId;
  return parent ? `${parent.label}: ${leaf.label}?` : `${leaf.label}?`;
}
