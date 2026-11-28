/**
 * "Favourites": the slots that make menu sentences personal ("Could I have {usual_coffee} please?").
 * Shared by the setup screen, the phone add page and the knowledge store. Keys match menu.json.
 */
import type { Persona, PersonaFact } from "@/contracts";

export interface SlotField {
  key: string;
  label: string;        // what the form asks
  example: string;      // placeholder, written the way it is said in the sentence
  sentence: string;     // the menu sentence it fills, shown as a hint
  fact: (v: string) => string; // fact text for RAG and the LLM
}

export const SLOT_FIELDS: SlotField[] = [
  { key: "usual_coffee", label: "Usual coffee or tea", example: "a kopi o kosong", sentence: "Could I have ___ please?", fact: (v) => `Usual coffee or tea: ${v}` },
  { key: "usual_juice", label: "Usual cold drink", example: "some orange juice", sentence: "Could I have ___ please?", fact: (v) => `Usual cold drink: ${v}` },
  { key: "usual_lunch", label: "Usual lunch", example: "my chicken porridge", sentence: "Could I have ___ please?", fact: (v) => `Usual lunch: ${v}` },
  { key: "usual_snack", label: "Favourite snack", example: "some kueh lapis", sentence: "Could I have ___ please?", fact: (v) => `Favourite snack: ${v}` },
  { key: "favorite_show", label: "Favourite TV show", example: "the Liverpool highlights", sentence: "Could you put on ___?", fact: (v) => `Favourite TV show: ${v}` },
  { key: "favorite_music", label: "Favourite music", example: "P. Ramlee songs", sentence: "Could you play some ___?", fact: (v) => `Favourite music: ${v}` },
  { key: "daughter_name", label: "Person to call first", example: "Nurul", sentence: "Could you call ___ for me?", fact: (v) => `The person to call first is ${v}` },
  { key: "pain_spot", label: "Where pain usually is", example: "It's my lower back", sentence: "I'm in some pain. ___.", fact: (v) => `Pain is usually here: ${v}` },
];

export const SLOT_KEYS = new Set(SLOT_FIELDS.map((f) => f.key));

export function slotValue(persona: Persona | null, key: string): string {
  return persona?.facts.find((f) => f.slot?.key === key)?.slot?.value ?? "";
}

/** Set or clear one favourite. Keeps an existing fact's id (and its wording if only the value changes). */
export function withSlot(facts: PersonaFact[], key: string, value: string, newId: () => string): PersonaFact[] {
  const field = SLOT_FIELDS.find((f) => f.key === key);
  if (!field) return facts;
  const v = value.trim();
  const i = facts.findIndex((f) => f.slot?.key === key);
  if (!v) return i < 0 ? facts : facts.filter((_, j) => j !== i);
  if (i >= 0 && facts[i].slot?.value === v) return facts; // unchanged: keep the original wording
  const fact: PersonaFact = { id: i < 0 ? newId() : facts[i].id, text: field.fact(v), slot: { key, value: v }, tags: ["favourite"] };
  return i < 0 ? [...facts, fact] : facts.map((f, j) => (j === i ? fact : f));
}
