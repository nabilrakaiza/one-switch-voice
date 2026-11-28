/**
 * Sender-mode rephrasing: the menu sentence -> a natural sentence in the person's voice.
 * Shared by /api/phrase and scripts/eval-phrase.ts. Never throws: falls back to the base sentence.
 */
import type { Persona, TimeBucket } from "@/contracts";
import { chatJson } from "@/lib/llm";
import { checkPhrase, mustSpeakExactly } from "@/lib/phraseGuard";

export type PhraseDebug = { source: "llm" | "base"; reason?: string; rejected?: string };

export function phrasePrompt(persona: Persona, base: string, partnerId: string | null, timeBucket: TimeBucket) {
  const n = persona.name;
  const who = persona.people.find((p) => p.id === partnerId);
  const system = `You rewrite one sentence for ${n}, who cannot speak. ${persona.summary}
How ${n} talks: ${persona.styleNotes}
Return JSON {"text":"..."}: ONE natural sentence, max 15 words, that says EXACTLY what the base sentence says.
It is spoken aloud by a text-to-speech voice, so anyone in the room must understand it.
Rules:
- Same message: nothing added, nothing removed. No new questions, feelings, reasons, conditions or details.
- Keep every key word: the item, the person, the activity and any feeling in the base sentence (e.g. keep "iced", "tired", "kopi c siew dai" exactly).
- Sound like ${n} really talks: casual and natural, and shorter is good (e.g. "Could I have an iced coffee please?" -> "Iced coffee please, lah."). Don't just copy the base sentence.
- Style: plain English, plus at most ONE short style word or particle from how ${n} talks (like "lah"). Never whole phrases in another language or dialect.
- ${who ? `${n} is talking to ${who.name}. If you address anyone, address ONLY "${who.name}".` : `You don't know who ${n} is talking to: do not address anyone by name.`}
- Never mention any other person.
- Never add symptoms, body parts, places, times, amounts or any detail that is not in the base sentence.
- If unsure, return the base sentence unchanged.`;
  const user = `Base sentence: "${base}"
Time: ${timeBucket}.`;
  return { system, user };
}

export async function rephrase(
  persona: Persona, nodeId: string, base: string, partnerId: string | null, timeBucket: TimeBucket,
): Promise<{ text: string; debug: PhraseDebug }> {
  // Health / bathroom needs are spoken exactly as picked: no LLM.
  if (mustSpeakExactly(nodeId)) return { text: base, debug: { source: "base", reason: "exact node" } };

  const { system, user } = phrasePrompt(persona, base, partnerId, timeBucket);
  const out = await chatJson<{ text?: string }>(system, user, 3000);
  const candidate = out?.text?.trim();
  if (!candidate) return { text: base, debug: { source: "base", reason: "no llm" } };

  const check = checkPhrase(candidate, base, partnerId, persona);
  if (!check.ok) return { text: base, debug: { source: "base", reason: check.reason, rejected: candidate } };
  return { text: candidate, debug: { source: "llm" } };
}
