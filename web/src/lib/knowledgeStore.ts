/**
 * Live knowledge about the person, editable while the app runs (server only).
 * Saved to web/.data/knowledge.json (git-ignored, stays on this laptop).
 * Starts empty: the app sends you to /setup, where you fill it in or load the Ahmad demo.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CustomItem, Knowledge, KnowledgeAction, Persona, PersonaFact } from "@/contracts";
import { categoryInfo, isCategory, itemFromText, itemId } from "@/lib/customItems";
import demoJson from "@/data/persona.json";
import { SLOT_FIELDS, SLOT_KEYS, withSlot } from "@/lib/slots";

export const DEMO_PERSONA = demoJson as Persona;

const DIR = process.env.KNOWLEDGE_DIR || path.join(process.cwd(), ".data");
const FILE = path.join(DIR, "knowledge.json");

const LIMITS = { text: 300, name: 60, facts: 300, people: 40, items: 80 };

const EMPTY: Knowledge = { persona: null, demo: false, profileId: "none", version: 0, updatedAt: new Date(0).toISOString() };

const g = globalThis as unknown as { __aacKnowledge?: { k: Knowledge | null; lock: Promise<unknown> } };
const state = (g.__aacKnowledge ??= { k: null, lock: Promise.resolve() });

export async function getKnowledge(): Promise<Knowledge> {
  if (!state.k) {
    try { state.k = JSON.parse(await readFile(FILE, "utf8")) as Knowledge; }
    catch { state.k = { ...EMPTY }; }
  }
  return state.k;
}

/** The persona the AI routes should use right now (the demo if nothing is set up yet). */
export async function currentPersona(): Promise<Persona> {
  return (await getKnowledge()).persona ?? DEMO_PERSONA;
}

export class KnowledgeError extends Error {}

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const slug = (name: string) => name.toLowerCase().replace(/^dr\.?\s+/, "dr ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "person";

/** Validate and normalise a persona coming from the setup form. */
export function sanitizePersona(p: Partial<Persona> | undefined): Persona {
  const name = clean(p?.name, LIMITS.name);
  if (!name) throw new KnowledgeError("A name is needed.");
  const ids = new Set<string>();
  const people = (p?.people ?? []).slice(0, LIMITS.people).flatMap((x) => {
    const n = clean(x?.name, LIMITS.name);
    if (!n) return [];
    let id = clean(x?.id, LIMITS.name) || slug(n);
    while (ids.has(id)) id += "-2";
    ids.add(id);
    return [{ id, name: n, relation: clean(x?.relation, LIMITS.text) || "someone they know" }];
  });
  const facts: PersonaFact[] = (p?.facts ?? []).slice(0, LIMITS.facts).flatMap((f) => {
    const text = clean(f?.text, LIMITS.text);
    if (!text) return [];
    const key = f?.slot?.key && SLOT_KEYS.has(f.slot.key) ? f.slot.key : null;
    const value = clean(f?.slot?.value, LIMITS.text);
    return [{ id: clean(f?.id, 40) || newId("f"), text, ...(key && value ? { slot: { key, value } } : {}), ...(f?.tags ? { tags: f.tags.slice(0, 5) } : {}) }];
  });
  const items = sanitizeItems(p?.items ?? []);
  return {
    name,
    summary: clean(p?.summary, 600) || `${name} cannot speak and uses one switch to talk.`,
    styleNotes: clean(p?.styleNotes, 400) || "Short and polite.",
    people,
    facts,
    ...(items.length ? { items } : {}),
  };
}

/** Valid category, non-empty label, unique ids (same thing twice in one category = one item). */
function sanitizeItems(raw: Partial<CustomItem>[]): CustomItem[] {
  const seen = new Set<string>();
  return raw.slice(0, LIMITS.items).flatMap((r) => {
    if (!isCategory(r?.category)) return [];
    const label = clean(r.label, LIMITS.name);
    const utterance = clean(r.utterance, LIMITS.text);
    if (!label || !utterance) return [];
    const id = itemId(r.category, label);
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ id, category: r.category, label, utterance }];
  });
}

/** Optional hook (set by the route, uses the LLM): does a free-text note change a usual, or add a new favourite? */
export type NoteDetector = (text: string, persona: Persona) => Promise<
  | { kind: "slot"; key: string; value: string }
  | { kind: "item"; category: CustomItem["category"]; text: string }
  | null
>;

/** Apply one change. Changes run one at a time and are saved before the call returns. */
export function applyAction(a: KnowledgeAction, detect?: NoteDetector): Promise<Knowledge> {
  const run = state.lock.then(async () => {
    const k = await getKnowledge();
    const next = await reduce(k, a, detect);
    next.version = k.version + 1;
    next.updatedAt = new Date().toISOString();
    await mkdir(DIR, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(next, null, 2));
    await rename(tmp, FILE); // atomic: a crash never leaves half a file
    state.k = next;
    return next;
  });
  state.lock = run.catch(() => {});
  return run;
}

async function reduce(k: Knowledge, a: KnowledgeAction, detect?: NoteDetector): Promise<Knowledge> {
  switch (a.action) {
    case "setup": {
      const persona = sanitizePersona(a.persona);
      // editing the same person (same name) keeps their history, including the demo's seed logs
      const same = !!k.persona && k.persona.name === persona.name;
      return {
        ...k, persona, demo: same && k.demo, profileId: same ? k.profileId : randomUUID(),
        lastChange: same ? `Updated ${persona.name}'s setup` : `Set up ${persona.name}`,
      };
    }
    case "loadDemo":
      return { ...k, persona: structuredClone(DEMO_PERSONA), demo: true, profileId: "demo", lastChange: "Loaded the Ahmad demo" };
    case "reset":
      return { ...EMPTY, version: k.version, lastChange: "Cleared everything" };
  }

  const p = k.persona;
  if (!p) throw new KnowledgeError("Set up the person first.");

  switch (a.action) {
    case "addFact": {
      const text = clean(a.text, LIMITS.text);
      if (!text) throw new KnowledgeError("Type something first.");
      if (p.facts.length >= LIMITS.facts) throw new KnowledgeError("Too many facts.");
      const found = detect ? await detect(text, p).catch(() => null) : null;
      if (found?.kind === "item" && isCategory(found.category) && clean(found.text, LIMITS.name)) {
        return addItem(k, p, found.category, found.text, undefined, `from note: "${text}"`);
      }
      const slot = found?.kind === "slot" ? found : null;
      if (slot && SLOT_KEYS.has(slot.key) && clean(slot.value, LIMITS.text)) {
        const label = SLOT_FIELDS.find((f) => f.key === slot.key)!.label;
        return {
          ...k,
          persona: { ...p, facts: withSlot(p.facts, slot.key, clean(slot.value, LIMITS.text), () => newId("f")) },
          lastChange: `Updated ${label.toLowerCase()}: ${slot.value}`,
        };
      }
      return { ...k, persona: { ...p, facts: [...p.facts, { id: newId("f"), text, tags: ["added"] }] }, lastChange: `Added: "${text}"` };
    }
    case "setSlot": {
      if (!SLOT_KEYS.has(a.key)) throw new KnowledgeError("Unknown favourite.");
      const value = clean(a.value, LIMITS.text);
      const label = SLOT_FIELDS.find((f) => f.key === a.key)!.label;
      return {
        ...k,
        persona: { ...p, facts: withSlot(p.facts, a.key, value, () => newId("f")) },
        lastChange: value ? `Updated ${label.toLowerCase()}: ${value}` : `Cleared ${label.toLowerCase()}`,
      };
    }
    case "addPerson": {
      const name = clean(a.name, LIMITS.name);
      if (!name) throw new KnowledgeError("A name is needed.");
      if (p.people.length >= LIMITS.people) throw new KnowledgeError("Too many people.");
      let id = slug(name);
      while (p.people.some((x) => x.id === id)) id += "-2";
      const relation = clean(a.relation, LIMITS.text) || "someone they know";
      return { ...k, persona: { ...p, people: [...p.people, { id, name, relation }] }, lastChange: `Added ${name} (${relation})` };
    }
    case "addItem": {
      if (!isCategory(a.category)) throw new KnowledgeError("Pick a category.");
      if (!clean(a.label, LIMITS.name)) throw new KnowledgeError("Type the favourite first.");
      return addItem(k, p, a.category, a.label, a.utterance);
    }
    case "removeItem": {
      const it = p.items?.find((x) => x.id === a.id);
      return { ...k, persona: { ...p, items: (p.items ?? []).filter((x) => x.id !== a.id) }, lastChange: it ? `Removed ${it.label}` : k.lastChange };
    }
    case "removeFact": {
      const f = p.facts.find((x) => x.id === a.id);
      return { ...k, persona: { ...p, facts: p.facts.filter((x) => x.id !== a.id) }, lastChange: f ? `Removed: "${f.text}"` : k.lastChange };
    }
    case "removePerson": {
      const x = p.people.find((y) => y.id === a.id);
      return { ...k, persona: { ...p, people: p.people.filter((y) => y.id !== a.id) }, lastChange: x ? `Removed ${x.name}` : k.lastChange };
    }
  }
  throw new KnowledgeError("Unknown action.");
}

function addItem(k: Knowledge, p: Persona, category: CustomItem["category"], text: string, utterance?: string, why?: string): Knowledge {
  const items = p.items ?? [];
  if (items.length >= LIMITS.items) throw new KnowledgeError("Too many favourites.");
  const { label, utterance: said } = itemFromText(category, clean(text, LIMITS.text), clean(utterance, LIMITS.text) || undefined);
  const item: CustomItem = { id: itemId(category, label), category, label: clean(label, LIMITS.name), utterance: clean(said, LIMITS.text) };
  const rest = items.filter((x) => x.id !== item.id); // same thing again = update it
  const where = categoryInfo(category).label;
  return {
    ...k,
    persona: { ...p, items: [...rest, item] },
    lastChange: `Added to ${where}: ${item.label}${why ? ` (${why})` : ""}`,
  };
}
