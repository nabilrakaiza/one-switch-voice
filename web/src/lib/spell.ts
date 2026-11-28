/**
 * Spell mode helpers (pure, no React): letter rows, text editing, and the
 * instant local word prediction used before / instead of the LLM.
 */
import type { Persona } from "@/contracts";

/** Letter rows, most frequent English letters first, so common letters cost fewer scan steps. */
export const LETTER_ROWS = ["ETAOIN", "SRHLDU", "CMFYWGP", "BVKXJQZ"];

/** Words before the cursor, and the partial word being typed ("" right after a space). */
export function splitText(text: string): { done: string[]; partial: string } {
  const endsWithSpace = text === "" || /\s$/.test(text);
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (endsWithSpace) return { done: parts, partial: "" };
  return { done: parts.slice(0, -1), partial: parts[parts.length - 1] };
}

/** Replace the partial word with a chosen word, then add a space. */
export function applyWord(text: string, word: string): string {
  const { done } = splitText(text);
  return [...done, word].join(" ") + " ";
}

export function deleteLast(text: string): string {
  return text.slice(0, -1);
}

export function addSpace(text: string): string {
  return text === "" || /\s$/.test(text) ? text : text + " ";
}

// ~200 frequent words for everyday requests (frequency order matters: earlier = ranked higher).
const COMMON = `i you the to a and is it my me can please want not no yes what do in that this have be
for on with are at so but if we he she they your how when where why who will just like go get
need help now later today tomorrow tonight morning afternoon evening night time some more less
water food eat drink tea coffee hot cold tired sleep bed rest sit up down turn move change
pain hurt back head leg arm hand feel feeling good bad okay fine better worse sorry thank thanks
love miss happy sad bored angry scared worried funny call phone come here there home out outside
inside room door window light fan tv music song watch listen read open close wait stop again
see look find bring take give put tell ask talk say know think remember forget mean understand
very really too much little bit all any every one two three first next last same different
again also still only already then because about from of by after before soon long short
toilet wash bath shower clean teeth hair clothes blanket pillow chair wheelchair doctor nurse
medicine appointment family friend wife daughter son visit news weather rain sun walk garden
lunch dinner breakfast snack hungry thirsty full sugar milk juice porridge rice noodles
was did does had has am been would could should let lets im dont cant its thats`.split(/\s+/);

/** Words the user is likely to need that a generic list misses: names, foods, hobbies from the persona. */
export function personaVocab(persona: Persona): string[] {
  const out = new Set<string>();
  for (const p of persona.people) for (const t of p.name.split(/\s+/)) if (!/^dr\.?$/i.test(t)) out.add(t);
  const text = [persona.summary, ...persona.facts.map((f) => `${f.text} ${f.slot?.value ?? ""}`), ...(persona.items ?? []).map((i) => i.label)].join(" ");
  for (const w of text.match(/[A-Za-z][A-Za-z']+/g) ?? []) {
    if (w.length >= 3 && !COMMON.includes(w.toLowerCase())) out.add(w);
  }
  return [...out];
}

const STARTERS = ["I", "Can", "Please"];
const NEXT = ["to", "the", "you", "a", "my", "please"];

/**
 * Instant local predictions: up to n words.
 * - right after a space: a few very common starters / next words
 * - mid-word: prefix matches, common words first, persona words mixed in from the 2nd letter
 */
export function localPredict(text: string, vocab: string[], n = 3): string[] {
  const { done, partial } = splitText(text);
  if (!partial) return (done.length === 0 ? STARTERS : NEXT).slice(0, n);
  const p = partial.toLowerCase();
  const common = COMMON.filter((w) => w.startsWith(p) && w !== p);
  const mine = vocab.filter((w) => w.toLowerCase().startsWith(p) && w.toLowerCase() !== p);
  // persona words are specific: rank them first once 2+ letters narrow things down
  const merged = p.length >= 2 ? [...mine, ...common] : [...common, ...mine];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of merged) {
    const k = w.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); out.push(w);
    if (out.length >= n) break;
  }
  return out;
}

/** Does `word` complete the partial word being typed? (case-insensitive) */
export function fitsPartial(word: string, partial: string): boolean {
  return word.toLowerCase().startsWith(partial.toLowerCase()) && /^[A-Za-z][A-Za-z'.-]*$/.test(word);
}

/** Does `sentence` keep exactly the words typed so far (and extend the partial one)? */
export function fitsTyped(sentence: string, text: string): boolean {
  const { done, partial } = splitText(text);
  const words = sentence.trim().split(/\s+/).map((w) => w.toLowerCase().replace(/[^a-z']/g, ""));
  if (words.length <= done.length) return false;
  for (let i = 0; i < done.length; i++) {
    if (words[i] !== done[i].toLowerCase().replace(/[^a-z']/g, "")) return false;
  }
  return !partial || words[done.length].startsWith(partial.toLowerCase());
}

/** Display / speech tidy-up for predicted sentences: "i want to go" -> "I want to go". */
export function tidySentence(s: string): string {
  const t = s.trim().replace(/\bi\b/g, "I").replace(/\bi'(m|ll|ve|d)\b/g, "I'$1");
  return t.charAt(0).toUpperCase() + t.slice(1);
}
