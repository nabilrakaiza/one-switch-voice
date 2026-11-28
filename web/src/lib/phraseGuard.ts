/**
 * Safety guard for sender-mode LLM phrasing.
 * The spoken sentence must mean exactly what the user picked, so we:
 *   1. never rephrase health / bathroom needs (speak the menu sentence as is)
 *   2. reject a rephrasing that names someone other than the partner
 *   3. reject a rephrasing that adds a symptom / body / medical word the base sentence didn't have
 *   4. reject meaning drift: every content word of the base must survive ("tired", "iced", the dish),
 *      and at most 1 new word may appear (style particles and words quoted in styleNotes don't count)
 * Any rejection falls back to the base sentence. Pure: used by lib/phrase.ts.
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

/** Grammar, politeness and paraphrase words: free to add or drop. */
const FREE = new Set(`i i'm im i'd id i'll me my mine myself you your you're we us our let let's lets it it's its
a an the some any this that these those there here
is are am was be been do does did have has had having get got give gimme need want would like could can will may might
please pls thanks thank to for of in on at with and or but so if then also just now soon right now again
very really too much bit little while lot okay ok yes no not sure maybe
go going come put play turn take bring make watch see let's one something
that's thats what's there's here's you're we're they're don't dont can't cant won't isn't`.split(/\s+/));

/** Spoken particles / interjections that only add tone. */
const PARTICLES = new Set("lah la leh lor hor ah meh sia ya ye oh ooh aiyo aiyoh aiya aiyah wah haha hehe hmm eh ehh alamak".split(" "));

/** Style words the caregiver quoted in styleNotes: "calls everyone 'boss'" -> boss. */
function styleWords(persona: Persona): Set<string> {
  return new Set([...persona.styleNotes.matchAll(/['"‘’“”]([^'"‘’“”]{1,20})['"‘’“”]/g)]
    .flatMap((m) => m[1].toLowerCase().match(/[a-z']+/g) ?? []));
}

const stem = (w: string) => w.replace(/'s$/, "").replace(/(ing|ed|es|s)$/, "").slice(0, 5);
const MAX_NEW_WORDS = 1; // real rephrasings add 0-1 words; dialect drift adds 2+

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

  // Meaning drift. Names of the partner / user are fine to add (addressing someone).
  const names = new Set(nameTokens(persona).keys());
  const style = styleWords(persona);
  const free = (w: string) => FREE.has(w) || PARTICLES.has(w) || style.has(w) || names.has(w);
  const outStems = new Set([...out].map(stem));
  const baseStems = new Set([...inBase].map(stem));
  const dropped = [...inBase].filter((w) => !free(w) && !outStems.has(stem(w)));
  if (dropped.length) return { ok: false, reason: `dropped: ${dropped.join(", ")}` };
  const added = [...out].filter((w) => !free(w) && !baseStems.has(stem(w)));
  if (added.length > MAX_NEW_WORDS) return { ok: false, reason: `added: ${added.join(", ")}` };
  return { ok: true };
}
