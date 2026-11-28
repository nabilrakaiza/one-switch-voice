"use client";
import { useEffect, useState } from "react";
import type { CustomCategory, KnowledgeAction, KnowledgeResponse } from "@/contracts";
import { CUSTOM_CATEGORIES, categoryInfo, itemFromText } from "@/lib/customItems";
import { SLOT_FIELDS, slotValue } from "@/lib/slots";

/** Phone page (open from the QR code): anyone around the person can add knowledge while the app runs. */
export default function Add() {
  const [k, setK] = useState<KnowledgeResponse | null>(null);
  const [fact, setFact] = useState("");
  const [person, setPerson] = useState({ name: "", relation: "" });
  const [slotKey, setSlotKey] = useState(SLOT_FIELDS[0].key);
  const [slotVal, setSlotVal] = useState("");
  const [itemCat, setItemCat] = useState<CustomCategory>("drink");
  const [itemText, setItemText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () => fetch("/api/knowledge", { cache: "no-store" }).then((r) => r.json()).then(setK).catch(() => setMsg({ ok: false, text: "Can't reach the app. Same WiFi as the laptop?" }));
  useEffect(() => { void load(); }, []);

  const send = async (a: KnowledgeAction, after?: () => void) => {
    setBusy(true); setMsg(null);
    try {
      const res = (await (await fetch("/api/knowledge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) })).json()) as KnowledgeResponse;
      setK(res);
      if (res.error) setMsg({ ok: false, text: res.error });
      else { setMsg({ ok: true, text: res.lastChange ?? "Saved" }); after?.(); }
    } catch { setMsg({ ok: false, text: "Couldn't save. Same WiFi as the laptop?" }); }
    setBusy(false);
  };

  const p = k?.persona;
  const input = "w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base focus:border-emerald-600 focus:outline-none";
  const btn = "rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white disabled:opacity-50";

  if (k && !p) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-6 text-center">
        <p className="text-lg text-zinc-600">Nobody is set up yet. Open the app on the laptop first.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-100 px-4 py-6 text-zinc-900">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <header>
          <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">One-switch talker</p>
          <h1 className="text-2xl font-bold">{p ? `Tell the app about ${p.name}` : "Loading…"}</h1>
          <p className="text-sm text-zinc-600">It&apos;s used right away for replies and predictions on the laptop.</p>
        </header>

        {msg && (
          <p className={`rounded-xl px-4 py-3 ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            {msg.ok ? "✓ " : ""}{msg.text}
          </p>
        )}

        <section className="flex flex-col gap-3 rounded-3xl bg-white p-5 shadow">
          <h2 className="text-lg font-semibold">Something to know</h2>
          <textarea className={input} rows={3} value={fact} onChange={(e) => setFact(e.target.value)}
            placeholder={p ? `e.g. Physio moved to Wednesdays, or ${p.name} prefers teh tarik now` : ""} />
          <button className={btn} disabled={busy || !fact.trim()} onClick={() => send({ action: "addFact", text: fact }, () => setFact(""))}>
            {busy ? "Saving…" : "Add"}
          </button>
          <p className="text-xs text-zinc-500">If it&apos;s about a favourite (&quot;loves Milo&quot;, &quot;prefers teh tarik now&quot;), the menu updates too.</p>
        </section>

        <section className="flex flex-col gap-3 rounded-3xl bg-white p-5 shadow">
          <h2 className="text-lg font-semibold">Add a favourite</h2>
          <p className="-mt-2 text-xs text-zinc-500">It becomes its own option in the menu.</p>
          <select className={input} value={itemCat} onChange={(e) => setItemCat(e.target.value as CustomCategory)}>
            {CUSTOM_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <input className={input} value={itemText} onChange={(e) => setItemText(e.target.value)}
            placeholder={`${categoryInfo(itemCat).prompt}, e.g. ${categoryInfo(itemCat).example}`} />
          {itemText.trim() && <p className="text-sm text-zinc-600">Will say: <b>&ldquo;{itemFromText(itemCat, itemText).utterance}&rdquo;</b></p>}
          <button className={btn} disabled={busy || !itemText.trim()} onClick={() => send({ action: "addItem", category: itemCat, label: itemText }, () => setItemText(""))}>
            Add favourite
          </button>
        </section>

        <section className="flex flex-col gap-3 rounded-3xl bg-white p-5 shadow">
          <h2 className="text-lg font-semibold">Someone new around</h2>
          <input className={input} value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} placeholder="Name, e.g. Priya" />
          <input className={input} value={person.relation} onChange={(e) => setPerson({ ...person, relation: e.target.value })} placeholder="Who they are, e.g. new night nurse" />
          <button className={btn} disabled={busy || !person.name.trim()} onClick={() => send({ action: "addPerson", ...person }, () => setPerson({ name: "", relation: "" }))}>
            Add person
          </button>
        </section>

        <section className="flex flex-col gap-3 rounded-3xl bg-white p-5 shadow">
          <h2 className="text-lg font-semibold">Change a usual</h2>
          <select className={input} value={slotKey} onChange={(e) => { setSlotKey(e.target.value); setSlotVal(""); }}>
            {SLOT_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
          <input className={input} value={slotVal} onChange={(e) => setSlotVal(e.target.value)}
            placeholder={slotValue(p ?? null, slotKey) || SLOT_FIELDS.find((f) => f.key === slotKey)!.example} />
          <p className="text-xs text-zinc-500">Used in &quot;{SLOT_FIELDS.find((f) => f.key === slotKey)!.sentence}&quot;</p>
          <button className={btn} disabled={busy || !slotVal.trim()} onClick={() => send({ action: "setSlot", key: slotKey, value: slotVal }, () => setSlotVal(""))}>
            Update
          </button>
        </section>

        {p && (
          <section className="flex flex-col gap-2 rounded-3xl bg-white p-5 shadow">
            <h2 className="text-lg font-semibold">What the app knows</h2>
            <p className="text-xs text-zinc-500">{p.people.length} people · {(p.items ?? []).length} favourites · {p.facts.length} facts. Tap ✕ to remove.</p>
            <ul className="flex flex-col divide-y">
              {p.people.map((x) => (
                <li key={x.id} className="flex items-center gap-2 py-2">
                  <span className="flex-1"><b>{x.name}</b> <span className="text-zinc-500">· {x.relation}</span></span>
                  <button aria-label={`Remove ${x.name}`} className="rounded-lg px-3 py-1 text-zinc-400 hover:bg-zinc-100" disabled={busy}
                    onClick={() => send({ action: "removePerson", id: x.id })}>✕</button>
                </li>
              ))}
              {[...(p.items ?? [])].reverse().map((it) => (
                <li key={it.id} className="flex items-center gap-2 py-2">
                  <span className="flex-1 text-sm"><span className="mr-1 rounded bg-emerald-50 px-1.5 py-0.5 text-xs text-emerald-800">{categoryInfo(it.category).label}</span> {it.label}</span>
                  <button aria-label={`Remove ${it.label}`} className="rounded-lg px-3 py-1 text-zinc-400 hover:bg-zinc-100" disabled={busy}
                    onClick={() => send({ action: "removeItem", id: it.id })}>✕</button>
                </li>
              ))}
              {[...p.facts].reverse().slice(0, 12).map((f) => (
                <li key={f.id} className="flex items-center gap-2 py-2">
                  <span className="flex-1 text-sm">{f.text}</span>
                  <button aria-label="Remove fact" className="rounded-lg px-3 py-1 text-zinc-400 hover:bg-zinc-100" disabled={busy}
                    onClick={() => send({ action: "removeFact", id: f.id })}>✕</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
