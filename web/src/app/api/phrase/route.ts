import type { PhraseRequest } from "@/contracts";
import { currentPersona } from "@/lib/knowledgeStore";
import { rephrase } from "@/lib/phrase";

export async function POST(req: Request) {
  const body = (await req.json()) as PhraseRequest;
  const { text, debug } = await rephrase(
    await currentPersona(), body.nodeId, body.baseUtterance, body.context.partner, body.context.timeBucket,
  );
  if (debug.rejected) console.warn("phrase guard rejected:", JSON.stringify(debug.rejected), "->", debug.reason);
  return Response.json({ text, debug });
}
