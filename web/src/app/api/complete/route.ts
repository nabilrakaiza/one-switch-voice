import type { CompleteRequest, CompleteResponse } from "@/contracts";
import { itemFacts } from "@/lib/customItems";
import { currentPersona } from "@/lib/knowledgeStore";
import { chatJson } from "@/lib/llm";
import { fitsPartial, fitsTyped, splitText } from "@/lib/spell";

export async function POST(req: Request) {
  const body = (await req.json()) as CompleteRequest;
  const persona = await currentPersona();
  const n = persona.name;
  const text = body.text ?? "";
  const { done, partial } = splitText(text);
  const wantSentence = done.length >= 2;
  const who = persona.people.find((p) => p.id === body.context.partner);

  const system = `You predict what ${n} is typing. ${n} cannot speak and spells letter by letter with ONE switch, so every correct guess saves a lot of time.
About ${n}: ${persona.summary}
How ${n} talks: ${persona.styleNotes}
Facts:
${[...persona.facts.map((f) => f.text), ...itemFacts(persona)].map((t) => `- ${t}`).join("\n")}
Return JSON {"words":["...","...","..."]${wantSentence ? `,"sentence":"..."` : ""}}.
- words: the 3 most likely ${partial ? `completions of the unfinished last word "${partial}" (each MUST start with "${partial}")` : "NEXT words"}, most likely first, one word each.${
    wantSentence
      ? `\n- sentence: the single most likely full message. It MUST start with exactly the words already typed, in the same order, then finish the thought. Max 15 words, first person, in ${n}'s voice, normal capitalization.`
      : ""
  }`;

  const user = `Talking with: ${who ? `${who.name} (${who.relation})` : "unknown"}. Time: ${body.context.timeBucket}.
Recent conversation:
${(body.recentTurns ?? []).slice(-6).map((t) => `${t.who === "me" ? persona.name : "Partner"}: ${t.text}`).join("\n") || "(none)"}
Typed so far: "${text}"`;

  const out = await chatJson<{ words?: unknown; sentence?: unknown }>(system, user, 2500);

  // Validate: only keep predictions that really continue what was typed.
  const words = (Array.isArray(out?.words) ? out.words : [])
    .filter((w): w is string => typeof w === "string")
    .map((w) => w.trim())
    .filter((w) => (partial ? fitsPartial(w, partial) && w.toLowerCase() !== partial.toLowerCase() : /^[A-Za-z][A-Za-z'.-]*$/.test(w)))
    .filter((w, i, a) => a.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i)
    .slice(0, 3);
  const s = typeof out?.sentence === "string" ? out.sentence.trim() : "";
  const sentence = wantSentence && s && s.split(/\s+/).length <= 18 && fitsTyped(s, text) ? s : null;

  return Response.json({ words, sentence } satisfies CompleteResponse);
}
