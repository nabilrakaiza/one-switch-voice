/**
 * Who is probably with the user right now, from their history: Maria in the mornings, Nurul in the evenings.
 * Same weighting as the menu ranking (recent + same time of day), but over every logged message, both modes.
 * No clear evidence -> null: the app then shows "Unknown" instead of guessing.
 */
import type { LogEntry } from "@/contracts";
import { makeContext } from "./menu";
import { logWeight } from "./ranking";

export const PARTNER_GUESS = {
  MIN_EVIDENCE: 1.0, // total weight needed, about one recent message at this time of day
  MIN_SHARE: 0.6,    // the top person must account for 60%+ of it
};

export function guessPartnerFromHistory(
  logs: LogEntry[], now: Date, peopleIds: string[],
): { id: string; share: number } | null {
  const ctx = makeContext(now, null, null); // no partner / previous-request boosts: just recency and time of day
  const byPerson = new Map<string, number>();
  let total = 0;
  for (const l of logs) {
    const p = l.context.partner;
    if (!p || !peopleIds.includes(p) || new Date(l.ts) > now) continue;
    const w = logWeight(l, ctx, now);
    byPerson.set(p, (byPerson.get(p) ?? 0) + w);
    total += w;
  }
  if (total < PARTNER_GUESS.MIN_EVIDENCE) return null;
  const [id, w] = [...byPerson.entries()].sort((a, b) => b[1] - a[1])[0];
  const share = w / total;
  return share >= PARTNER_GUESS.MIN_SHARE ? { id, share } : null;
}
