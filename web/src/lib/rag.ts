/**
 * Doc building + the TF-IDF fallback retriever (word overlap, instant, no model).
 * The main retriever is the vector store in vectorStore.ts; this one is used if the
 * embedding model can't load or is too slow.
 */
import type { Persona, RagDoc } from "@/contracts";
import { RAG_TOP_K } from "@/contracts";
import { itemFacts } from "@/lib/customItems";

const STOP = new Set(
  "a an the is are am was were be to of and or in on at for with do does did you your i me my it this that what how any some can could would will have has had please".split(" "),
);

function tokens(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t));
}

type Vec = Map<string, number>;

function tfidf(docsTokens: string[][]): { vecs: Vec[]; idf: Map<string, number> } {
  const df = new Map<string, number>();
  docsTokens.forEach((ts) => new Set(ts).forEach((t) => df.set(t, (df.get(t) ?? 0) + 1)));
  const N = docsTokens.length;
  const idf = new Map([...df.entries()].map(([t, d]) => [t, Math.log((N + 1) / (d + 1)) + 1]));
  const vecs = docsTokens.map((ts) => vectorize(ts, idf));
  return { vecs, idf };
}

function vectorize(ts: string[], idf: Map<string, number>): Vec {
  const v: Vec = new Map();
  ts.forEach((t) => v.set(t, (v.get(t) ?? 0) + 1));
  for (const [t, c] of v) v.set(t, c * (idf.get(t) ?? 1));
  return v;
}

function cosine(a: Vec, b: Vec): number {
  let dot = 0, na = 0, nb = 0;
  for (const [t, x] of a) { na += x * x; const y = b.get(t); if (y) dot += x * y; }
  for (const [, y] of b) nb += y * y;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function buildDocs(
  persona: Persona,
  exchanges: { partnerSaid: string; text: string; partner: string | null }[],
): RagDoc[] {
  const facts: RagDoc[] = [
    ...persona.facts.map((f): RagDoc => ({ id: f.id, source: "fact", text: f.text })),
    ...itemFacts(persona).map((text, i): RagDoc => ({ id: `item${i}`, source: "fact", text })),
  ];
  const ex: RagDoc[] = exchanges.map((e, i) => ({
    id: `ex${i}`,
    source: "exchange",
    text: `${e.partner ?? "Someone"}: "${e.partnerSaid}" -> Me: "${e.text}"`,
    embedText: e.partnerSaid, // match the new question against past questions
  }));
  return [...facts, ...ex];
}

/** Returns top-k facts and top-k past exchanges for the query. */
export function retrieve(query: string, docs: RagDoc[], k = RAG_TOP_K): { facts: RagDoc[]; exchanges: RagDoc[] } {
  if (!docs.length) return { facts: [], exchanges: [] };
  const { vecs, idf } = tfidf(docs.map((d) => tokens(d.text)));
  const q = vectorize(tokens(query), idf);
  const scored = docs.map((d, i) => ({ d, s: cosine(q, vecs[i]) }));
  const top = (src: RagDoc["source"]) => {
    const seen = new Set<string>();
    return scored
      .filter((x) => x.d.source === src && x.s > 0)
      .sort((a, b) => b.s - a.s)
      .filter((x) => !seen.has(x.d.text) && seen.add(x.d.text)) // drop repeated identical exchanges
      .slice(0, k)
      .map((x) => x.d);
  };
  return { facts: top("fact"), exchanges: top("exchange") };
}
