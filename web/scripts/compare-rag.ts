/**
 * Old vs new retrieval on reworded partner questions (none share many words with the logged ones).
 * For each query: the top past exchange from TF-IDF and from vector search, and whether it's the right one.
 *
 * Run: npm run compare-rag
 */
import { readFileSync } from "node:fs";
import type { LogEntry, Persona } from "../src/contracts";
import { buildDocs, retrieve } from "../src/lib/rag";
import { retrieveVector } from "../src/lib/vectorStore";

const persona: Persona = JSON.parse(readFileSync("src/data/persona.json", "utf8"));
const logs: LogEntry[] = JSON.parse(readFileSync("src/data/logs.json", "utf8"));
const exchanges = logs
  .filter((l) => l.mode === "reply" && l.partnerSaid)
  .map((l) => ({ partnerSaid: l.partnerSaid!, text: l.text, partner: l.context.partner }));
const docs = buildDocs(persona, exchanges);

// [reworded question, the logged question it should find]
const CASES: [string, string][] = [
  ["Did you have a good night?", "Good morning! Did you sleep well?"],
  ["Are you hungry?", "Do you want to eat now?"],
  ["Does anything hurt?", "Any pain today?"],
  ["Feeling tired, ready for bed?", "Do you want to sleep now?"],
  ["Shall we do your physio?", "Ready to start the exercises?"],
  ["Are you okay lying like that?", "Are you comfortable?"],
  ["Hi Pa, how was your day?", "Hi Pa, how was your day?"], // exact wording: both should get it
];

const asked = (d?: { text: string }) => d?.text.match(/"(.*?)" ->/)?.[1] ?? "(nothing)";

async function main() {
  let oldHits = 0, newHits = 0;
  const t0 = Date.now();
  await retrieveVector("warm up", docs); // first call loads the model + embeds the docs
  console.log(`model load + indexing ${docs.length} docs: ${Date.now() - t0} ms\n`);

  for (const [q, want] of CASES) {
    const oldTop = asked(retrieve(q, docs).exchanges[0]);
    const t = Date.now();
    const newTop = asked((await retrieveVector(q, docs)).exchanges[0]);
    const ms = Date.now() - t;
    oldHits += +(oldTop === want); newHits += +(newTop === want);
    console.log(`"${q}"`);
    console.log(`  TF-IDF: ${oldTop === want ? "OK " : "-- "} ${oldTop}`);
    console.log(`  vector: ${newTop === want ? "OK " : "-- "} ${newTop}   (${ms} ms)\n`);
  }
  console.log(`right past exchange on top: TF-IDF ${oldHits}/${CASES.length}, vector ${newHits}/${CASES.length}`);
}

main();
