import { networkInterfaces } from "node:os";
import type { KnowledgeAction, KnowledgeResponse } from "@/contracts";
import { applyAction, getKnowledge, KnowledgeError, type SlotDetector } from "@/lib/knowledgeStore";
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

/** "He prefers teh tarik now" -> { key: "usual_coffee", value: "a teh tarik" }. Plain facts -> null. */
const detectSlot: SlotDetector = async (text, persona) => {
  const current = SLOT_FIELDS.map((f) => {
    const v = persona.facts.find((x) => x.slot?.key === f.key)?.slot?.value;
    return `- ${f.key}: ${f.label}. Used in "${f.sentence}"${v ? `, now "${v}"` : ""}`;
  }).join("\n");
  const out = await chatJson<{ key?: string | null; value?: string | null }>(
    `A caregiver is adding a note about ${persona.name}. Decide if it CHANGES one of these favourites:
${current}
Return JSON {"key": "<key>" or null, "value": "<new value>" or null}.
- Only pick a key if the note clearly sets or changes that favourite. Otherwise key = null.
- value must fit the blank in the sentence, written like the examples (e.g. "a teh tarik", "my fish soup", "Nurul").`,
    `Note: "${text}"`,
    5000, // not time-critical (a caregiver can wait), and a miss just saves it as a plain fact
  );
  console.info("favourite check:", JSON.stringify(text), "->", JSON.stringify(out));
  return out?.key && SLOT_KEYS.has(out.key) && out.value ? { key: out.key, value: out.value } : null;
};

export async function GET(req: Request) {
  return Response.json({ ...(await getKnowledge()), lanUrl: lanUrl(req) } satisfies KnowledgeResponse);
}

export async function POST(req: Request) {
  let body: KnowledgeAction;
  try { body = (await req.json()) as KnowledgeAction; }
  catch { return Response.json({ error: "Bad JSON" }, { status: 400 }); }
  try {
    const k = await applyAction(body, detectSlot);
    return Response.json({ ...k, lanUrl: lanUrl(req) } satisfies KnowledgeResponse);
  } catch (e) {
    if (e instanceof KnowledgeError) return Response.json({ ...(await getKnowledge()), lanUrl: lanUrl(req), error: e.message }, { status: 400 });
    throw e;
  }
}
