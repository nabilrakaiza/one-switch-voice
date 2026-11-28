"use client";
/**
 * What the system knows about the user before day one: set up once by family or a carer.
 * Live from /api/knowledge (edited on /setup or from a phone on /add): the same data the ranking, the phrasing AI and spell mode use).
 */
import type { Persona } from "@/contracts";
import { categoryInfo } from "@/lib/customItems";

const GROUPS: [string, string][] = [
  ["added", "Added recently"], ["favourite", "Favourites"], ["routine", "Daily routine"], ["food", "Food & drink"], ["hobby", "Likes"],
  ["medical", "Health"], ["family", "Family"], ["life", "Life story"],
];

export function ProfileCard({ persona, compact = false }: { persona: Persona; compact?: boolean }) {
  const used = new Set<string>();
  const groups = GROUPS.map(([tag, title]) => {
    const facts = persona.facts.filter((f) => !used.has(f.id) && f.tags?.includes(tag));
    facts.forEach((f) => used.add(f.id));
    return { title, facts };
  });
  // facts with no known tag (e.g. typed in on /setup) still show
  const rest = persona.facts.filter((f) => !used.has(f.id));
  if (rest.length) groups.push({ title: "Other", facts: rest });
  const shown = groups.filter((g) => g.facts.length);

  return (
    <div className="rounded-2xl bg-white p-4 shadow">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-200 text-xl font-bold text-amber-900">
          {persona.name.charAt(0)}
        </div>
        <div>
          <h3 className="font-semibold">About {persona.name}</h3>
          <p className="text-xs text-zinc-500">Set up once by family or a carer. Used for predictions, phrasing and spelling.</p>
        </div>
      </div>
      <p className="mt-3 text-sm">{persona.summary}</p>
      <p className="mt-1 text-sm text-zinc-600"><b>How {persona.name} talks:</b> {persona.styleNotes}</p>

      <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">People</p>
      <div className="mt-1 flex flex-wrap gap-1">
        {persona.people.map((p) => (
          <span key={p.id} className="rounded-full bg-sky-50 px-2 py-0.5 text-xs text-sky-900">
            <b>{p.name}</b> · {p.relation}
          </span>
        ))}
      </div>

      {!!persona.items?.length && (
        <>
          <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">Favourites and phrases ({persona.items.length})</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {persona.items.map((i) => (
              <span key={i.id} className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-900" title={i.utterance}>
                <span className="text-emerald-700">{categoryInfo(i.category).label}:</span> {i.label}
              </span>
            ))}
          </div>
        </>
      )}

      {compact ? (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-zinc-400">
            Habits and facts ({persona.facts.length})
          </summary>
          <FactGroups groups={shown} />
        </details>
      ) : (
        <FactGroups groups={shown} />
      )}
    </div>
  );
}

function FactGroups({ groups }: { groups: { title: string; facts: Persona["facts"] }[] }) {
  return (
    <div className="mt-2 grid gap-3 sm:grid-cols-2">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">{g.title}</p>
          <ul className="mt-1 list-disc pl-4 text-sm">
            {g.facts.map((f) => <li key={f.id}>{f.text}</li>)}
          </ul>
        </div>
      ))}
    </div>
  );
}
