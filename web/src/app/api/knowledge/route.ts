import { networkInterfaces } from "node:os";
import type { KnowledgeAction, KnowledgeResponse } from "@/contracts";
import { applyAction, getKnowledge, KnowledgeError, type NoteDetector } from "@/lib/knowledgeStore";
import { isCategory } from "@/lib/customItems";
import { chatJson } from "@/lib/llm";
import { SLOT_FIELDS, SLOT_KEYS } from "@/lib/slots";

/** http://<this laptop's WiFi IP>:<port>, so a phone on the same network can open /add. */
function lanUrl(req: Request): string | null {
  const host = req.headers.get("host") ?? "";
  const port = host.split(":")[1] ?? "3000";
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) return `http://${a.address}:${port}`;
    }
  }
  return null;
}

/**
 * Does a caregiver's note change a usual, or add a new favourite?
 *   "She prefers teh tarik now"    -> usual_coffee = "a teh tarik"
 *   "She loves Milo"               -> new drink "a Milo"
 *   "Physio moved to Wednesdays"   -> null (stays a plain fact)
 */
const detectNote: NoteDetector = async (text, persona) => {
  const current = SLOT_FIELDS.map((f) => {
    const v = persona.facts.find((x) => x.slot?.key === f.key)?.slot?.value;
    return `- ${f.key}: ${f.label}. Used in "${f.sentence}"${v ? `, now "${v}"` : ""}`;
  }).join("\n");
  const out = await chatJson<{ kind?: string | null; key?: string | null; value?: string | null; category?: string | null; text?: string | null }>(
    `A caregiver is adding a note about ${persona.name}. Decide what it is:
1. It CHANGES one of these usuals (their one go-to choice):
${current}
   -> {"kind":"slot","key":"<key>","value":"<new value, fits the blank, e.g. \"a teh tarik\">"}
2. It names a NEW specific thing they like or often want (a drink, a food, or an activity), not replacing a usual:
   -> {"kind":"item","category":"drink"|"eat"|"activity","text":"<fits the blank>"}
   drink/eat: fits "Could I have ___ please?", e.g. "a Milo", "some chee cheong fun".
   activity: fits "Can we ___?" and starts with a plain verb, e.g. "play mahjong", "watch the birds at the park" (never "watching ...").
3. Anything else (schedules, health, history, people):
   -> {"kind":null}
Return only that JSON. If unsure, use 3.`,
    `Note: "${text}"`,
    5000, // not time-critical (a caregiver can wait), and a miss just saves it as a plain fact
  );
  console.info("note check:", JSON.stringify(text), "->", JSON.stringify(out));
  if (out?.kind === "slot" && out.key && SLOT_KEYS.has(out.key) && out.value) return { kind: "slot", key: out.key, value: out.value };
  if (out?.kind === "item" && isCategory(out.category) && out.category !== "people" && out.text) return { kind: "item", category: out.category, text: out.text };
  return null;
};

export async function GET(req: Request) {
  return Response.json({ ...(await getKnowledge()), lanUrl: lanUrl(req) } satisfies KnowledgeResponse);
}

export async function POST(req: Request) {
  let body: KnowledgeAction;
  try { body = (await req.json()) as KnowledgeAction; }
  catch { return Response.json({ error: "Bad JSON" }, { status: 400 }); }
  try {
    const k = await applyAction(body, detectNote);
    return Response.json({ ...k, lanUrl: lanUrl(req) } satisfies KnowledgeResponse);
  } catch (e) {
    if (e instanceof KnowledgeError) return Response.json({ ...(await getKnowledge()), lanUrl: lanUrl(req), error: e.message }, { status: 400 });
    throw e;
  }
}
