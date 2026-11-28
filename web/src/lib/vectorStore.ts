/**
 * Vector RAG: local sentence embeddings (all-MiniLM-L6-v2, runs on the laptop CPU, no API)
 * stored in an in-process Orama vector database, searched with hybrid (vector + BM25 keyword) search.
 *
 * - Works offline once the model is downloaded (~23 MB, cached in web/.cache/models).
 * - Nothing the partner says leaves the machine.
 * - Each text is embedded once; embeddings are saved to web/.cache/embeddings.json so restarts are instant.
 * - Server only. If anything fails, the caller falls back to TF-IDF (rag.ts).
 */
import { create, getByID, insert, search, type Orama } from "@orama/orama";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RagDoc } from "@/contracts";
import { RAG_TOP_K } from "@/contracts";

// Env overrides exist mainly to test the TF-IDF fallback (bad model name, empty cache dir).
const MODEL = process.env.RAG_EMBED_MODEL || "Xenova/all-MiniLM-L6-v2";
const DIM = 384;
const CACHE_DIR = process.env.RAG_CACHE_DIR || path.join(process.cwd(), ".cache");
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
  loadFailedAt: number;             // after a failed model load, don't retry for a while (flaky WiFi at the booth)
  saveTimer: ReturnType<typeof setTimeout> | null;
  upsertLock: Promise<void>;        // upserts run one at a time (concurrent requests would insert the same doc twice)
}

// One store per server process (survives Next dev hot reloads). Bump STORE_VERSION when Store changes shape,
// so a hot reload builds a fresh store instead of reusing an old one missing the new fields.
const STORE_VERSION = 2;
const g = globalThis as unknown as { __aacVectorStore?: Store & { version?: number } };

function store(): Store {
  if (g.__aacVectorStore?.version !== STORE_VERSION) {
    const s: Store = {
      db: create({ schema }) as Db,
      ids: new Set(),
      cache: new Map(),
      cacheLoaded: Promise.resolve(),
      extractor: null,
      loadFailedAt: 0,
      saveTimer: null,
      upsertLock: Promise.resolve(),
    };
    s.cacheLoaded = readFile(EMB_FILE, "utf8")
      .then((raw) => { for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, number[]>)) s.cache.set(k, v); })
      .catch(() => { /* no cache yet */ });
    g.__aacVectorStore = Object.assign(s, { version: STORE_VERSION });
  }
  return g.__aacVectorStore;
}

const RETRY_AFTER_MS = 60_000;

function extractor(): Promise<Extractor> {
  const s = store();
  if (!s.extractor && Date.now() - s.loadFailedAt < RETRY_AFTER_MS) {
    return Promise.reject(new Error("embedding model failed recently, retrying in a minute"));
  }
  if (!s.extractor) {
    s.extractor = (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = path.join(CACHE_DIR, "models");
      return (await pipeline("feature-extraction", MODEL, { dtype: "q8" })) as unknown as Extractor;
    })();
    s.extractor.catch(() => { s.extractor = null; s.loadFailedAt = Date.now(); }); // retry after the cooldown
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

/** Add any docs the DB hasn't seen yet. Serialized, and idempotent per doc, so a failed or
 *  timed-out request can never leave the DB in a state where later inserts keep failing. */
function upsert(docs: RagDoc[]): Promise<void> {
  const s = store();
  const run = s.upsertLock.then(async () => {
    const fresh = [...new Map(docs.filter((d) => !s.ids.has(docKey(d))).map((d) => [docKey(d), d])).values()];
    if (!fresh.length) return;
    const vecs = await embed(fresh.map(embedTextOf));
    for (const [i, d] of fresh.entries()) {
      const id = docKey(d);
      if (!getByID(s.db, id)) await insert(s.db, { id, source: d.source, text: d.text, embedding: vecs[i] });
      s.ids.add(id);
    }
  });
  s.upsertLock = run.catch(() => { /* next upsert still runs */ });
  return run;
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
