import type { RepliesRequest, RepliesResponse } from "@/contracts";
import { currentPersona } from "@/lib/knowledgeStore";
import { chatJson } from "@/lib/llm";
import { buildDocs, retrieve } from "@/lib/rag";
import { retrieveVector, warmUp } from "@/lib/vectorStore";

const FALLBACK = ["Yes", "No", "Not sure", "Can you repeat that?", "Give me a moment"];
const VECTOR_TIMEOUT_MS = Number(process.env.RAG_TIMEOUT_MS) || 2500;

warmUp(); // load the embedding model in the background as soon as the route is imported

/** GET /api/replies: no-op ping. The demo's "Reset demo" calls it so the model starts loading before the first question. */
export function GET() {
  warmUp();
  return Response.json({ ok: true });
}

/** Vector search (local embeddings + Orama), or TF-IDF if the model is missing / slow. */
async function retrieveBest(query: string, docs: ReturnType<typeof buildDocs>) {
  const t0 = Date.now();
  try {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("vector search timed out")), VECTOR_TIMEOUT_MS));
    const r = await Promise.race([retrieveVector(query, docs), timeout]);
    return { ...r, engine: "vector" as const, ms: Date.now() - t0 };
  } catch (e) {
    console.warn("vector RAG unavailable, using TF-IDF:", (e as Error).message);
    return { ...retrieve(query, docs), scores: {}, engine: "tfidf" as const, ms: Date.now() - t0 };
  }
}

export async function POST(req: Request) {
  const body = (await req.json()) as RepliesRequest;
  const persona = await currentPersona();
  const n = persona.name;
  const docs = buildDocs(persona, body.pastExchanges ?? []);
  const { facts, exchanges, engine, ms } = await retrieveBest(body.partnerSaid, docs);
  const who = persona.people.find((p) => p.id === body.context.partner);

  const system = `You write reply suggestions for ${persona.name}, who cannot speak and picks one reply with a single switch.
About ${n}: ${persona.summary}
How ${n} talks: ${persona.styleNotes}
Rules:
- Return JSON: {"replies":[{"text":"..."}]} with EXACTLY 5 replies.
- Most likely reply FIRST (${n} scans top to bottom, every position costs time).
- Max 12 words each, first person, in ${n}'s voice. Use real names and details from the facts.
- Cover different intents (e.g. yes / no / a detail / a question back), not 5 rephrasings.
- If past exchanges show what ${n} usually answers to a similar question, put that answer first.`;

  const user = `Context: ${body.context.timeBucket} (${body.context.hour.toFixed(1)}h), talking with: ${
    who ? `${who.name} (${who.relation})` : "unknown person"
  }
Relevant facts:
${facts.map((f) => `- ${f.text}`).join("\n") || "- (none)"}
Similar past exchanges:
${exchanges.map((e) => `- ${e.text}`).join("\n") || "- (none)"}
Recent conversation:
${(body.recentTurns ?? []).slice(-6).map((t) => `${t.who === "me" ? persona.name : "Partner"}: ${t.text}`).join("\n") || "(start)"}
Partner just said: "${body.partnerSaid}"`;

  const out = await chatJson<RepliesResponse>(system, user);
  const replies = out?.replies?.filter((r) => r?.text).slice(0, 5) ?? [];

  // No LLM (no key / timeout / bad JSON): still personal, using what they answered before to similar questions.
  const pastAnswers = exchanges.map((d) => body.pastExchanges[Number(d.id.slice(2))]?.text).filter(Boolean) as string[];
  const fallback = [...new Set([...pastAnswers, ...FALLBACK])].slice(0, 5);
  const final: RepliesResponse = {
    replies: replies.length >= 3 ? replies : fallback.map((text) => ({ text })),
  };
  return Response.json({ ...final, debug: { facts: facts.map((f) => f.text), exchanges: exchanges.map((e) => e.text), usedFallback: replies.length < 3, engine, ms } });
}
