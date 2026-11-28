/**
 * The person's own menu items: any number of favourites and phrases, beyond the fixed "usual" slots.
 * Shared by setup, the phone add page, the knowledge store and the main page (pure, no React).
 */
import type { CustomCategory, CustomItem, MenuNode, Persona } from "@/contracts";

export interface CategoryInfo {
  id: CustomCategory;
  label: string;          // in the forms
  prompt: string;         // what to type
  example: string;        // placeholder, written the way it's said
  sentence: (x: string) => string;
}

export const CUSTOM_CATEGORIES: CategoryInfo[] = [
  { id: "drink", label: "Drink", prompt: "Drink, as they'd ask for it", example: "a Milo", sentence: (x) => `Could I have ${x} please?` },
  { id: "eat", label: "Food", prompt: "Food, as they'd ask for it", example: "some chee cheong fun", sentence: (x) => `Could I have ${x} please?` },
  { id: "activity", label: "Activity", prompt: "Something to do together", example: "play mahjong", sentence: (x) => `Can we ${x}?` },
  { id: "people", label: "Something they say", prompt: "A whole sentence they often need", example: "Could you open the window?", sentence: (x) => x },
];

export const categoryInfo = (c: CustomCategory) => CUSTOM_CATEGORIES.find((x) => x.id === c)!;
export const isCategory = (c: unknown): c is CustomCategory => CUSTOM_CATEGORIES.some((x) => x.id === c);

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "item";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "a Milo" -> label "Milo", sentence "Could I have a Milo please?". A whole sentence stays as is. */
export function itemFromText(category: CustomCategory, text: string, utterance?: string): { label: string; utterance: string } {
  const t = text.replace(/\s+/g, " ").trim().replace(/[.?!]+$/, "");
  const said = utterance?.replace(/\s+/g, " ").trim();
  if (category === "people") {
    const sentence = said || cap(text.replace(/\s+/g, " ").trim());
    const ask = /^(could|can|would|will|do|does|did|is|are|am|what|where|when|why|how|who|shall|may)\b/i.test(sentence);
    const spoken = /[.?!]$/.test(sentence) ? sentence : `${sentence}${ask ? "?" : "."}`;
    const label = sentence.replace(/[.?!]+$/, "");
    return { label: label.length > 42 ? `${label.slice(0, 40)}…` : label, utterance: spoken };
  }
  const label = cap(t.replace(/^(a|an|some|my|the)\s+/i, ""));
  return { label, utterance: said || categoryInfo(category).sentence(t) };
}

export const itemId = (category: CustomCategory, label: string) => `${category}.my.${slug(label)}`;

/** The built-in menu plus the person's items, which go first in their category (they're personal). */
export function menuWithItems(menu: MenuNode[], items: CustomItem[] | undefined): MenuNode[] {
  if (!items?.length) return menu;
  return menu.map((cat) => {
    const mine = items.filter((i) => i.category === cat.id);
    if (!mine.length) return cat;
    return { ...cat, children: [...mine.map((i): MenuNode => ({ id: i.id, label: i.label, utterance: i.utterance })), ...(cat.children ?? [])] };
  });
}

/** Facts for RAG and prompts: "Favourite drink: Milo". */
export function itemFacts(persona: Persona): string[] {
  return (persona.items ?? []).map((i) =>
    i.category === "people" ? `Often says: "${i.utterance}"` : `Favourite ${categoryInfo(i.category).label.toLowerCase()}: ${i.label} ("${i.utterance}")`);
}
