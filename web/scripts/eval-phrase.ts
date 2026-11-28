/**
 * Meaning-drift check for sender-mode rephrasing.
 * Every menu sentence that goes through the LLM, for 3 personas with different styles.
 * Prints what would be spoken, and what the guard rejected (and why).
 *
 * Run: npm run eval-phrase            (needs LLM_API_KEY in .env.local; ~70 calls, ~5 min on the free tier)
 * Writes the rows to $EVAL_OUT if set (JSON), for before/after comparisons.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { MenuNode, Persona } from "../src/contracts";
import { allLeaves, fillSlots } from "../src/lib/menu";
import { rephrase } from "../src/lib/phrase";
import { mustSpeakExactly } from "../src/lib/phraseGuard";

const menu: MenuNode[] = JSON.parse(readFileSync("src/data/menu.json", "utf8"));
const ahmad: Persona = JSON.parse(readFileSync("src/data/persona.json", "utf8"));

const slot = (key: string, value: string, i: number) => ({ id: `s${i}`, text: `${key}: ${value}`, slot: { key, value } });

const meiLing: Persona = {
  name: "Mei Ling",
  summary: "72, had a stroke, cannot speak, presses a switch with her left hand. Lives in Bishan with her son.",
  styleNotes: "Warm, a bit cheeky, mixes in Hokkien words.",
  people: [{ id: "wei-jie", name: "Wei Jie", relation: "son" }, { id: "dr-tan", name: "Dr Tan", relation: "GP" }],
  facts: [
    slot("usual_coffee", "a kopi c siew dai", 1), slot("usual_juice", "barley water", 2), slot("usual_lunch", "my fish soup", 3),
    slot("usual_snack", "some ang ku kueh", 4), slot("favorite_show", "the Channel 8 drama", 5), slot("favorite_music", "Teresa Teng songs", 6),
    slot("daughter_name", "Chloe", 7), slot("pain_spot", "It's my left shoulder", 8),
  ],
};

const bala: Persona = {
  name: "Bala",
  summary: "66, retired school teacher with Parkinson's, speech is very hard now, uses a foot switch.",
  styleNotes: "Very chatty and loves a joke, mixes in Tamil words like 'appa' and 'seri', calls everyone 'boss'.",
  people: [{ id: "kavitha", name: "Kavitha", relation: "wife" }, { id: "arun", name: "Arun", relation: "son" }],
  facts: [
    slot("usual_coffee", "a teh halia", 1), slot("usual_juice", "some lime juice", 2), slot("usual_lunch", "my thosai", 3),
    slot("usual_snack", "some murukku", 4), slot("favorite_show", "the cricket", 5), slot("favorite_music", "old Ilaiyaraaja songs", 6),
    slot("daughter_name", "Arun", 7), slot("pain_spot", "It's my knees", 8),
  ],
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const err = console.error;
  console.error = (...a: unknown[]) => err(String(a[0]).startsWith("LLM error") ? `${a[0]} ${a[1]} (retrying)` : a.join(" ")); // 429 bodies are huge
  const leaves = allLeaves(menu).filter((n) => !mustSpeakExactly(n.id));
  const rows: { persona: string; id: string; base: string; spoken: string; source: string; reason?: string; rejected?: string }[] = [];
  for (const persona of [ahmad, meiLing, bala]) {
    const partner = persona.people[0].id;
    console.log(`\n=== ${persona.name} (talking to ${persona.people[0].name}) ===`);
    for (const leaf of leaves) {
      const base = fillSlots(leaf.utterance ?? leaf.label, persona);
      let r = await rephrase(persona, leaf.id, base, partner, "morning");
      for (let tries = 0; r.debug.reason === "no llm" && tries < 3; tries++) { await sleep(20000); r = await rephrase(persona, leaf.id, base, partner, "morning"); }
      rows.push({ persona: persona.name, id: leaf.id, base, spoken: r.text, source: r.debug.source, reason: r.debug.reason, rejected: r.debug.rejected });
      const tag = r.debug.source === "llm" ? "LLM " : r.debug.rejected ? "REJ " : "BASE";
      console.log(`${tag} ${leaf.id.padEnd(24)} ${base}\n     -> ${r.debug.rejected ? `${r.debug.rejected}   [${r.debug.reason}]` : r.text}`);
      await sleep(4200); // free tier: 15 requests per minute
    }
  }
  const n = rows.length, llm = rows.filter((r) => r.source === "llm").length, rej = rows.filter((r) => r.rejected).length;
  console.log(`\n${n} sentences: ${llm} rephrased, ${rej} rejected by the guard, ${n - llm - rej} no LLM answer`);
  if (process.env.EVAL_OUT) writeFileSync(process.env.EVAL_OUT, JSON.stringify(rows, null, 2));
}

main();
