import type { PhraseRequest, PhraseResponse } from "@/contracts";
import { currentPersona } from "@/lib/knowledgeStore";
import { chatJson } from "@/lib/llm";
import { checkPhrase, mustSpeakExactly } from "@/lib/phraseGuard";

export async function POST(req: Request) {
  const body = (await req.json()) as PhraseRequest;
  const persona = await currentPersona();
  const n = persona.name;
  const base = body.baseUtterance;
  const who = persona.people.find((p) => p.id === body.context.partner);

  // Health / bathroom needs are spoken exactly as picked: no LLM.
  if (mustSpeakExactly(body.nodeId)) {
    return Response.json({ text: base, debug: { source: "base", reason: "exact node" } });
  }

  const system = `You rewrite one sentence for ${persona.name}, who cannot speak. ${persona.summary}
How ${n} talks: ${persona.styleNotes}
Return JSON {"text":"..."}: ONE natural sentence, max 15 words, same meaning as the base sentence.
Rules:
- ${who ? `${n} is talking to ${who.name}. If you address anyone, address ONLY "${who.name}".` : `You don't know who ${n} is talking to: do not address anyone by name.`}
- Never mention any other person.
- Never add symptoms, body parts, places, times, amounts or any detail that is not in the base sentence.
- If unsure, return the base sentence unchanged.`;

  const user = `Base sentence: "${base}"
Time: ${body.context.timeBucket}.`;

  const out = await chatJson<PhraseResponse>(system, user, 3000);
  const candidate = out?.text?.trim();
  if (!candidate) return Response.json({ text: base, debug: { source: "base", reason: "no llm" } });

  const check = checkPhrase(candidate, base, body.context.partner, persona);
  if (!check.ok) {
    console.warn("phrase guard rejected:", JSON.stringify(candidate), "->", check.reason);
    return Response.json({ text: base, debug: { source: "base", reason: check.reason, rejected: candidate } });
  }
  return Response.json({ text: candidate, debug: { source: "llm" } });
}
