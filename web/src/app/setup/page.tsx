"use client";
import { useEffect, useState } from "react";
import type { CustomCategory, KnowledgeAction, KnowledgeResponse, Persona, PersonaFact } from "@/contracts";
import { CUSTOM_CATEGORIES, categoryInfo, itemFromText, itemId } from "@/lib/customItems";
import { SLOT_FIELDS, slotValue, withSlot } from "@/lib/slots";

type PersonRow = { id: string; name: string; relation: string };
type ItemRow = { category: CustomCategory; text: string; sentence: string };
const emptyItem = (category: CustomCategory = "drink"): ItemRow => ({ category, text: "", sentence: "" });

const newId = () => `f${crypto.randomUUID().slice(0, 8)}`;

/** Where to go after setup: the screen that sent you here (only our own two screens). */
function nextPage(): string {
  const next = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("next");
  return next === "/demo" ? "/demo" : "/";
}

async function post(a: KnowledgeAction): Promise<KnowledgeResponse> {
  const res = await fetch("/api/knowledge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) });
  return res.json();
}

/** First screen for a new person: who they are, who's around them, their favourites, anything else. */
export default function Setup() {
  const [loaded, setLoaded] = useState<KnowledgeResponse | null>(null);
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [style, setStyle] = useState("");
  const [people, setPeople] = useState<PersonRow[]>([{ id: "", name: "", relation: "" }]);
  const [slots, setSlots] = useState<Record<string, string>>({});
  const [items, setItems] = useState<ItemRow[]>([emptyItem()]);
  const [other, setOther] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [next, setNext] = useState("/"); // read from the URL after mount (the page is prerendered)
  useEffect(() => setNext(nextPage()), []);

  const fill = (k: KnowledgeResponse) => {
    setLoaded(k);
    const p = k.persona;
    if (!p) return;
    setName(p.name); setSummary(p.summary); setStyle(p.styleNotes);
    setPeople(p.people.length ? p.people.map((x) => ({ ...x })) : [{ id: "", name: "", relation: "" }]);
    setSlots(Object.fromEntries(SLOT_FIELDS.map((f) => [f.key, slotValue(p, f.key)])));
    setItems(p.items?.length
      ? p.items.map((i) => ({ category: i.category, text: i.category === "people" ? i.utterance : i.label, sentence: i.category === "people" ? "" : i.utterance }))
      : [emptyItem()]);
    setOther(p.facts.filter((f) => !f.slot).map((f) => f.text).join("\n"));
  };

  useEffect(() => {
    fetch("/api/knowledge", { cache: "no-store" }).then((r) => r.json()).then(fill).catch(() => setError("Can't reach the app server."));
  }, []);

  const buildPersona = (): Persona => {
    const prev = loaded?.persona?.facts ?? [];
    // favourites: keep existing slot facts (and their ids / wording), then apply the form values
    let facts: PersonaFact[] = prev.filter((f) => f.slot);
    for (const f of SLOT_FIELDS) facts = withSlot(facts, f.key, slots[f.key] ?? "", newId);
    // other facts: one per line, keeping ids of lines that didn't change
    const lines = other.split("\n").map((l) => l.trim()).filter(Boolean);
    const plain = lines.map((text) => prev.find((f) => !f.slot && f.text === text) ?? { id: newId(), text });
    return {
      name: name.trim(), summary: summary.trim(), styleNotes: style.trim(),
      people: people.filter((p) => p.name.trim()).map((p) => ({ id: p.id, name: p.name.trim(), relation: p.relation.trim() })),
      facts: [...facts, ...plain],
      items: items.filter((r) => r.text.trim()).map((r) => {
        const { label, utterance } = itemFromText(r.category, r.text, r.sentence.trim() || undefined);
        return { id: itemId(r.category, label), category: r.category, label, utterance };
      }),
    };
  };

  const start = async () => {
    setError("");
    if (!name.trim()) { setError("Add their name first."); return; }
    setSaving(true);
    const k = await post({ action: "setup", persona: buildPersona() }).catch(() => null);
    setSaving(false);
    if (!k || k.error) { setError(k?.error ?? "Couldn't save. Is the app server running?"); return; }
    window.location.href = next;
  };

  const loadDemo = async () => {
    setSaving(true);
    const k = await post({ action: "loadDemo" }).catch(() => null);
    setSaving(false);
    if (k?.persona) window.location.href = next;
    else setError("Couldn't load the demo.");
  };

  const editing = !!loaded?.persona;
  const input = "w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base focus:border-blue-500 focus:outline-none";

  return (
    <div className="min-h-screen bg-zinc-100 px-4 py-8 text-zinc-900">
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <header>
          <p className="text-sm font-semibold uppercase tracking-wide text-blue-700">One-switch talker</p>
          <h1 className="mt-1 text-3xl font-bold">{editing ? `Edit ${loaded?.persona?.name}'s setup` : "Who is this for?"}</h1>
          <p className="mt-2 text-zinc-600">
            Tell the app about the person using the switch. Everything here makes the menu, replies and predictions sound like them.
            Only the name is required, and anyone can add more later from a phone. It stays on this laptop.
          </p>
          {!editing && (
            <button onClick={loadDemo} disabled={saving} className="mt-4 rounded-xl border-2 border-dashed border-zinc-400 px-4 py-2 text-zinc-700 hover:bg-white">
              Just trying it? Load the demo person (Ahmad, 58, ALS)
            </button>
          )}
        </header>

        <Section n={1} title="About them">
          <Field label="Name" required>
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ahmad" />
          </Field>
          <Field label="About them" hint="Condition, what they can still move, where they live, anything a new carer should know.">
            <textarea className={input} rows={3} value={summary} onChange={(e) => setSummary(e.target.value)}
              placeholder="58, has ALS. Can't speak or use his hands, presses a switch with his right thumb. Lives in Tampines with his wife." />
          </Field>
          <Field label="How they like to talk" hint="Tone, words they use, things they dislike.">
            <textarea className={input} rows={2} value={style} onChange={(e) => setStyle(e.target.value)}
              placeholder="Short and polite, dry humour, says 'lah' with family, hates being rushed." />
          </Field>
        </Section>

        <Section n={2} title="People around them" sub="These become the 'Talking with' choices, so replies use the right name.">
          {people.map((p, i) => (
            <div key={i} className="flex gap-2">
              <input className={`${input} w-2/5`} value={p.name} placeholder="Name"
                onChange={(e) => setPeople((ps) => ps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input className={input} value={p.relation} placeholder="Relation, e.g. wife / physio on Tuesdays"
                onChange={(e) => setPeople((ps) => ps.map((x, j) => (j === i ? { ...x, relation: e.target.value } : x)))} />
              <button aria-label="Remove" className="rounded-xl px-3 text-zinc-400 hover:bg-zinc-200"
                onClick={() => setPeople((ps) => (ps.length > 1 ? ps.filter((_, j) => j !== i) : [{ id: "", name: "", relation: "" }]))}>✕</button>
            </div>
          ))}
          <button className="self-start rounded-xl px-3 py-1 text-blue-700 hover:bg-blue-50"
            onClick={() => setPeople((ps) => [...ps, { id: "", name: "", relation: "" }])}>+ Add person</button>
        </Section>

        <Section n={3} title="Their usuals" sub="Their one go-to choice for each. These fill built-in menu sentences, so write them the way they'd be said.">
          <div className="grid gap-3 sm:grid-cols-2">
            {SLOT_FIELDS.map((f) => (
              <Field key={f.key} label={f.label} hint={`"${f.sentence}"`}>
                <input className={input} value={slots[f.key] ?? ""} placeholder={f.example}
                  onChange={(e) => setSlots((s) => ({ ...s, [f.key]: e.target.value }))} />
              </Field>
            ))}
          </div>
        </Section>

        <Section n={4} title="More favourites and phrases" sub="As many as you like. Each one becomes its own menu option, and the menu learns which ones they pick.">
          {items.map((r, i) => {
            const info = categoryInfo(r.category);
            const preview = r.text.trim() ? itemFromText(r.category, r.text).utterance : info.sentence(info.example);
            const set = (patch: Partial<ItemRow>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <div key={i} className="flex flex-col gap-2 rounded-2xl border border-zinc-200 p-3">
                {/* phone: category + ✕ on one line, the item below; wider: all on one line */}
                <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <select className={`${input} !w-auto flex-1 sm:flex-none`} value={r.category} onChange={(e) => set({ category: e.target.value as CustomCategory })}>
                    {CUSTOM_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                  <input className={`${input} order-last sm:order-none sm:flex-1`} value={r.text} placeholder={info.example} aria-label={info.prompt} onChange={(e) => set({ text: e.target.value })} />
                  <button aria-label="Remove" className="rounded-xl px-3 text-zinc-400 hover:bg-zinc-200"
                    onClick={() => setItems((xs) => (xs.length > 1 ? xs.filter((_, j) => j !== i) : [emptyItem()]))}>✕</button>
                </div>
                {r.category !== "people" && (
                  <input className={`${input} text-sm`} value={r.sentence} placeholder={`Says: ${preview}`} aria-label="Sentence it says (optional)"
                    onChange={(e) => set({ sentence: e.target.value })} />
                )}
              </div>
            );
          })}
          <button className="self-start rounded-xl px-3 py-1 text-blue-700 hover:bg-blue-50"
            onClick={() => setItems((xs) => [...xs, emptyItem(xs[xs.length - 1]?.category)])}>+ Add favourite</button>
        </Section>

        <Section n={5} title="Anything else" sub="One fact per line. Routines, health, history, what they enjoy.">
          <textarea className={input} rows={5} value={other} onChange={(e) => setOther(e.target.value)}
            placeholder={"Takes medicine at 8am and 8pm\nPhysio on Tuesdays, finds it tiring\nWas a bus captain for 25 years"} />
        </Section>

        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-red-700">{error}</p>}

        <div className="sticky bottom-4 flex items-center gap-3 rounded-2xl bg-white p-3 shadow-lg">
          <button onClick={start} disabled={saving} className="flex-1 rounded-xl bg-blue-600 px-6 py-3 text-lg font-semibold text-white hover:bg-blue-700 disabled:opacity-50 sm:flex-none">
            {saving ? "Saving…" : editing ? "Save and go back" : "Start"}
          </button>
          {editing && <a href={next} className="rounded-xl px-4 py-3 text-zinc-600 hover:bg-zinc-100">Cancel</a>}
        </div>
        {editing && (
          <button className="self-center rounded-xl px-4 py-2 text-sm text-red-700 hover:bg-red-50"
            onClick={async () => { if (confirm("Clear everything and start over with a new person?")) { await post({ action: "reset" }); window.location.reload(); } }}>
            Start over with someone new
          </button>
        )}
      </div>
    </div>
  );
}

function Section({ n, title, sub, children }: { n: number; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-3xl bg-white p-6 shadow">
      <div>
        <h2 className="text-xl font-semibold"><span className="mr-2 text-blue-600">{n}</span>{title}</h2>
        {sub && <p className="text-sm text-zinc-500">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}{required && <span className="text-red-600"> *</span>}</span>
      {children}
      {hint && <span className="text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}
