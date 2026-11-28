/**
 * Safety guard for sender-mode LLM phrasing.
 * The spoken sentence must mean exactly what the user picked, so we:
 *   1. never rephrase health / bathroom needs (speak the menu sentence as is)
 *   2. reject a rephrasing that names someone other than the partner
 *   3. reject a rephrasing that adds a symptom / body / medical word the base sentence didn't have
 * Any rejection falls back to the base sentence. Pure: used by /api/phrase.
 */
import type { Persona } from "@/contracts";

/** Node id prefixes that are always spoken exactly as written in menu.json. */
export const EXACT_PREFIXES = ["comfort", "bathroom"];

const RISKY_WORDS = [
  "pain", "painful", "hurt", "hurts", "hurting", "ache", "aches", "aching", "sore", "cramp", "cramps", "cramping",
  "chest", "head", "headache", "neck", "shoulder", "shoulders", "arm", "arms", "hand", "hands", "leg", "legs",
  "foot", "feet", "knee", "knees", "hip", "hips", "stomach", "tummy", "belly", "throat", "mouth", "eyes",
  "breath", "breathe", "breathing", "dizzy", "nausea", "nauseous", "sick", "vomit", "fever", "bleeding", "blood",
  "fell", "fall", "choke", "choking", "cough", "coughing", "medicine", "medication", "pill", "pills", "doctor",
  "hospital", "emergency", "ambulance", "toilet", "urgent",
];

export type GuardResult = { ok: true } | { ok: false; reason: string };

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z']+/g) ?? []);

export function mustSpeakExactly(nodeId: string): boolean {
  return EXACT_PREFIXES.some((p) => nodeId === p || nodeId.startsWith(p + "."));
}

/** Name tokens for everyone in the persona ("Dr Lim" -> "lim"), plus the user's own name. */
function nameTokens(persona: Persona): Map<string, string> {
  const m = new Map<string, string>(); // token -> person id
  for (const p of persona.people) {
    for (const t of p.name.toLowerCase().split(/\s+/)) if (t && !/^dr\.?$/.test(t)) m.set(t, p.id);
  }
  for (const t of persona.name.toLowerCase().split(/\s+/)) if (t) m.set(t, "self");
  return m;
}

export function checkPhrase(
  candidate: string,
  base: string,
  partnerId: string | null,
  persona: Persona,
): GuardResult {
  const out = words(candidate);
  const inBase = words(base);

  if (candidate.split(/\s+/).length > 20) return { ok: false, reason: "too long" };

  for (const [token, id] of nameTokens(persona)) {
    if (out.has(token) && !inBase.has(token) && id !== partnerId) {
      return { ok: false, reason: `names someone else: ${token}` };
    }
  }
  for (const w of RISKY_WORDS) {
    if (out.has(w) && !inBase.has(w)) return { ok: false, reason: `added risky word: ${w}` };
  }
  return { ok: true };
}
