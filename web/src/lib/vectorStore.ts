/**
 * Vector RAG: local sentence embeddings (all-MiniLM-L6-v2, runs on the laptop CPU, no API)
 * stored in an in-process Orama vector database, searched with hybrid (vector + BM25 keyword) search.
 *
 * - Works offline once the model is downloaded (~23 MB, cached in web/.cache/models).
 * - Nothing the partner says leaves the machine.
 * - Each text is embedded once; embeddings are saved to web/.cache/embeddings.json so restarts are instant.
 * - Server only. If anything fails, the caller falls back to TF-IDF (rag.ts).
 */
import { create, insertMultiple, search, type Orama } from "@orama/orama";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RagDoc } from "@/contracts";
import { RAG_TOP_K } from "@/contracts";

const MODEL = "Xenova/all-MiniLM-L6-v2";
const DIM = 384;
const CACHE_DIR = path.join(process.cwd(), ".cache");
const EMB_FILE = path.join(CACHE_DIR, "embeddings.json");

/** Tuning: MiniLM cosine for related questions is ~0.4-0.7, unrelated ~0.1-0.25. */
export const VECTOR_TUNING = {
  similarity: 0.3,                          // min cosine for a vector hit
  hybridWeights: { text: 0.3, vector: 0.7 }, // keyword still helps for names / exact phrases
};

const schema = { source: "enum", text: "string", embedding: `vector[${DIM}]` } as const;
type Db = Orama<typeof schema>;
type Extractor = (texts: string[], opts: { pooling: "mean"; normalize: boolean }) => Promise<{ tolist(): number[][] }>;

interface Store {
  db: Db;
  ids: Set<string>;                 // doc ids already in the DB
  cache: Map<string, number[]>;     // embed text -> vector
  cacheLoaded: Promise<void>;
  extractor: Promise<Extractor> | null;
  saveTimer: ReturnType<typeof setTimeout> | null;
}

// One store per server process (survives Next dev hot reloads).
const g = globalThis as unknown as { __aacVectorStore?: Store };

function store(): Store {
  if (!g.__aacVectorStore) {
    const s: Store = {
      db: create({ schema }) as Db,
      ids: new Set(),
      cache: new Map(),
      cacheLoaded: Promise.resolve(),
      extractor: null,
      saveTimer: null,
    };
    s.cacheLoaded = readFile(EMB_FILE, "utf8")
      .then((raw) => { for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, number[]>)) s.cache.set(k, v); })
      .catch(() => { /* no cache yet */ });
    g.__aacVectorStore = s;
  }
  return g.__aacVectorStore;
}

function extractor(): Promise<Extractor> {
  const s = store();
  if (!s.extractor) {
    s.extractor = (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = path.join(CACHE_DIR, "models");
      return (await pipeline("feature-extraction", MODEL, { dtype: "q8" })) as unknown as Extractor;
    })();
    s.extractor.catch(() => { s.extractor = null; }); // allow a retry on the next request
  }
  return s.extractor;
}

/** Start loading the model in the background (call at route import so the first request is fast). */
export function warmUp(): void {
  extractor().catch((e) => console.warn("embedding model failed to load:", e?.message ?? e));
}

async function embed(texts: string[]): Promise<number[][]> {
  const s = store();
  await s.cacheLoaded;
  const missing = [...new Set(texts.filter((t) => !s.cache.has(t)))];
  if (missing.length) {
    const fe = await extractor();
    for (let i = 0; i < missing.length; i += 64) {
      const batch = missing.slice(i, i + 64);
      const vecs = (await fe(batch, { pooling: "mean", normalize: true })).tolist();
      batch.forEach((t, j) => s.cache.set(t, vecs[j].map((x) => Math.round(x * 1e5) / 1e5)));
    }
    scheduleSave();
  }
  return texts.map((t) => s.cache.get(t)!);
}

function scheduleSave() {
  const s = store();
  if (s.saveTimer) return;
  s.saveTimer = setTimeout(async () => {
    s.saveTimer = null;
    try {
      await mkdir(CACHE_DIR, { recursive: true });
      await writeFile(EMB_FILE, JSON.stringify(Object.fromEntries(s.cache)));
    } catch (e) { console.warn("could not save embeddings cache:", e); }
  }, 2000);
}

const docKey = (d: RagDoc) => createHash("sha1").update(`${d.source}\n${d.text}`).digest("hex").slice(0, 16);
const embedTextOf = (d: RagDoc) => d.embedText ?? d.text;

/** Add any docs the DB hasn't seen yet. */
async function upsert(docs: RagDoc[]): Promise<void> {
  const s = store();
  const fresh = docs.filter((d) => !s.ids.has(docKey(d)));
  const unique = [...new Map(fresh.map((d) => [docKey(d), d])).values()];
  if (!unique.length) return;
  const vecs = await embed(unique.map(embedTextOf));
  await insertMultiple(s.db, unique.map((d, i) => ({ id: docKey(d), source: d.source, text: d.text, embedding: vecs[i] })));
  unique.forEach((d) => s.ids.add(docKey(d)));
}

/**
 * Same contract as rag.ts retrieve(): top-k facts and top-k past exchanges for the query,
 * restricted to the docs passed in (the DB may also hold docs from earlier requests).
 */
export async function retrieveVector(
  query: string,
  docs: RagDoc[],
  k = RAG_TOP_K,
): Promise<{ facts: RagDoc[]; exchanges: RagDoc[]; scores: Record<string, number> }> {
  if (!docs.length || !query.trim()) return { facts: [], exchanges: [], scores: {} };
  await upsert(docs);
  const [qv] = await embed([query]);
  const byKey = new Map(docs.map((d) => [docKey(d), d]));
  const scores: Record<string, number> = {};

  const top = async (source: RagDoc["source"]) => {
    const res = await search(store().db, {
      mode: "hybrid",
      term: query,
      vector: { value: qv, property: "embedding" },
      similarity: VECTOR_TUNING.similarity,
      hybridWeights: VECTOR_TUNING.hybridWeights,
      where: { source: { eq: source } },
      limit: k * 6,
    });
    const seen = new Set<string>();
    const out: RagDoc[] = [];
    for (const h of res.hits) {
      const d = byKey.get(h.id);
      if (!d || seen.has(d.text)) continue; // not part of this request, or a repeated identical exchange
      seen.add(d.text);
      scores[d.text] = Math.round(h.score * 1000) / 1000;
      out.push(d);
      if (out.length >= k) break;
    }
    return out;
  };

  const [facts, exchanges] = await Promise.all([top("fact"), top("exchange")]);
  return { facts, exchanges, scores };
}
