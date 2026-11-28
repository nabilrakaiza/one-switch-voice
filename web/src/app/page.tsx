"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppCommand, CompleteResponse, DeviceEvent, KnowledgeResponse, LogEntry, MenuNode, Persona, RepliesRequest, ScanOption } from "@/contracts";
import menuJson from "@/data/menu.json";
import seedLogsJson from "@/data/logs.json";
import { Scanner } from "@/components/Scanner";
import { AddKnowledgeQr } from "@/components/AddKnowledgeQr";
import { buildMenuOptions, leafProbabilities, parseMore } from "@/lib/ranking";
import { menuWithItems } from "@/lib/customItems";
import { fillSlots, findNode, localIso, makeContext, pathTo, shortcutLabel } from "@/lib/menu";
import { getDeviceLink, type LinkStatus } from "@/lib/device";
import { createRecognizer, speak, type Recognizer } from "@/lib/speech";
import { LETTER_ROWS, addSpace, applyWord, deleteLast, localPredict, personaVocab, splitText, tidySentence } from "@/lib/spell";

const menu = menuJson as MenuNode[];
const SEED_LOGS = seedLogsJson as LogEntry[]; // Ahmad demo history, only used for the demo persona
const NO_PERSONA: Persona = { name: "", summary: "", styleNotes: "", people: [], facts: [] };
const logsKey = (profileId: string) => (profileId === "demo" ? "aac-logs-v1" : `aac-logs-${profileId}`);
const KNOWLEDGE_POLL_MS = 3000;

type Mode = "idle" | "send" | "reply" | "spell" | "busy";
type SpellView = "main" | "edit" | number; // number = open letter row
type Turn = { who: "partner" | "me"; text: string };

// Demo helper: pretend it's a different time of day so judges see the menu adapt.
const TIME_PRESETS: [string, string][] = [
  ["real", "Real time"], ["7", "07:00 morning"], ["12.3", "12:20 lunch"], ["14", "14:00 afternoon"],
  ["19.3", "19:20 evening"], ["21.9", "21:55 night"],
];

export default function Home() {
  const link = useMemo(() => getDeviceLink(), []);

  // ---------- live knowledge (set up on /setup, added to from /add on any phone) ----------
  const [know, setKnow] = useState<KnowledgeResponse | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const versionRef = useRef(-1);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const k = (await (await fetch("/api/knowledge", { cache: "no-store" })).json()) as KnowledgeResponse;
        if (!alive) return;
        if (!k.persona) { window.location.replace("/setup"); return; }
        if (k.version !== versionRef.current) {
          if (versionRef.current >= 0 && k.lastChange) setToast(k.lastChange); // changed while running
          versionRef.current = k.version;
          setKnow(k);
        }
      } catch { /* server busy or offline: keep what we have */ }
    };
    void load();
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, KNOWLEDGE_POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(id);
  }, [toast]);
  const persona = know?.persona ?? NO_PERSONA;
  const profileId = know?.profileId ?? "";
  const LS_KEY = logsKey(profileId);

  // ---------- data ----------
  const [userLogs, setUserLogs] = useState<LogEntry[]>([]);
  useEffect(() => {
    if (!profileId) return;
    try { setUserLogs(JSON.parse(localStorage.getItem(logsKey(profileId)) || "[]")); } catch { setUserLogs([]); }
  }, [profileId]);
  const logs = useMemo(() => [...(know?.demo ? SEED_LOGS : []), ...userLogs], [userLogs, know?.demo]);

  // ---------- settings ----------
  const [partner, setPartner] = useState<string | null>(null);
  // keep the partner valid when people are added or removed (default: the first person)
  useEffect(() => {
    if (!know?.persona) return;
    const ids = know.persona.people.map((p) => p.id);
    setPartner((cur) => (cur && ids.includes(cur) ? cur : ids[0] ?? null));
  }, [know]);
  const [timePreset, setTimePreset] = useState("real");
  const [scanMs, setScanMs] = useState(1200);
  const [useLlmPhrasing, setUseLlmPhrasing] = useState(true);
  const [deviceId, setDeviceId] = useState("wth26-aac-k7q2");

  // ---------- conversation state ----------
  const [mode, setMode] = useState<Mode>("idle");
  const [level, setLevel] = useState<string | null>(null);
  const [options, setOptions] = useState<ScanOption[]>([]);
  const [hi, setHi] = useState(0);
  const [help, setHelp] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busyText, setBusyText] = useState("");
  const [lastMsg, setLastMsg] = useState<{ text: string; steps: number; presses: number; ms: number } | null>(null);
  const [ragDebug, setRagDebug] = useState<{ facts: string[]; exchanges: string[]; usedFallback: boolean; engine?: string; ms?: number } | null>(null);
  const [status, setStatus] = useState<LinkStatus>(link.status);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [typed, setTyped] = useState("");
  const [spellText, setSpellText] = useState("");

  const prevIntent = useRef<string | null>(null);
  const metrics = useRef({ steps: 0, presses: 0, start: 0 });
  const partnerSaid = useRef<string | null>(null);
  const recRef = useRef<Recognizer | null>(null);
  const listeningRef = useRef(false);
  // spell mode: refs so async prediction results can check they are still relevant
  const spellRef = useRef<{ text: string; view: SpellView }>({ text: "", view: "main" });
  const predCache = useRef(new Map<string, CompleteResponse>());
  const hiRef = useRef(0);
  const swapGuardUntil = useRef(0); // ignore switch presses right after the highlighted label changed
  const modeRef = useRef<Mode>("idle");
  useEffect(() => { hiRef.current = hi; }, [hi]);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  const vocab = useMemo(() => personaVocab(persona), [persona]);
  const fullMenu = useMemo(() => menuWithItems(menu, persona.items), [persona]); // built-in menu + their own items

  const now = useCallback(() => {
    const d = new Date();
    if (timePreset !== "real") {
      const h = parseFloat(timePreset);
      d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
    }
    return d;
  }, [timePreset]);
  const ctx = useCallback(() => makeContext(now(), partner, prevIntent.current), [now, partner]);

  const cmd = useCallback((c: AppCommand) => link.send(c), [link]);

  // ---------- scanning timer ----------
  useEffect(() => {
    if ((mode !== "send" && mode !== "reply" && mode !== "spell") || options.length === 0 || help) return;
    const id = setInterval(() => {
      setHi((h) => (h + 1) % options.length);
      metrics.current.steps += 1;
      link.send({ cmd: "tick" });
    }, scanMs);
    return () => clearInterval(id);
  }, [mode, options, scanMs, help, link]);

  // ---------- helpers ----------
  const startMessage = () => { metrics.current = { steps: 0, presses: 0, start: Date.now() }; };
  const showList = (opts: ScanOption[]) => { setOptions(opts); setHi(0); metrics.current.steps += 1; };
  const menuOptions = (parent: string | null) => {
    const opts = buildMenuOptions(fullMenu, parent, logs, ctx(), now());
    if (parent) return opts;
    const i = opts.findIndex((o) => o.kind === "back"); // "Spell it" goes last, just above Back
    opts.splice(i < 0 ? opts.length : i, 0, { key: "spell", kind: "spell", label: "Spell it…" });
    return opts;
  };

  const toIdle = () => {
    setMode("idle"); setOptions([]); setLevel(null); setBusyText(""); setSpellText("");
    cmd({ cmd: "flag", up: false });
    cmd({ cmd: "led", mode: listeningRef.current ? "listening" : "idle" });
  };

  const addLog = (entry: LogEntry) => {
    setUserLogs((prev) => {
      const next = [...prev, entry];
      try { localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const sayAndLog = (text: string, logMode: "send" | "reply", path: string[], said: string | null) => {
    const m = metrics.current;
    const ms = Date.now() - m.start;
    const d = now();
    addLog({
      id: crypto.randomUUID(), ts: localIso(d), mode: logMode, context: ctx(), path,
      partnerSaid: said, text, steps: m.steps, presses: m.presses, durationMs: ms,
    });
    setTurns((t) => [...t, { who: "me" as const, text }].slice(-12));
    setLastMsg({ text, steps: m.steps, presses: m.presses, ms });
    if (listeningRef.current) recRef.current?.stop();          // don't transcribe our own voice
    speak(text, () => { if (listeningRef.current) recRef.current?.start(); });
  };

  // ---------- sender mode ----------
  const enterSend = (fromReply = false) => {
    if (!fromReply) startMessage();
    setMode("send"); setLevel(null);
    showList(menuOptions(null));
    cmd({ cmd: "flag", up: true });
    cmd({ cmd: "led", mode: "scanning" });
  };

  const finishSend = async (nodeId: string) => {
    const node = findNode(fullMenu, nodeId);
    if (!node) return;
    const base = fillSlots(node.utterance ?? node.label, persona);
    setMode("busy"); setBusyText(base); setOptions([]);
    let text = base;
    if (useLlmPhrasing) {
      try {
        const res = await fetch("/api/phrase", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId, baseUtterance: base, context: ctx() }),
        });
        text = (await res.json()).text || base;
      } catch { /* fall back to base */ }
    }
    sayAndLog(text, "send", pathTo(fullMenu, nodeId), null);
    prevIntent.current = nodeId;
    toIdle();
  };

  // ---------- spell mode ----------
  // Prediction slots (1 sentence + 2 words, or 3 words). The slot COUNT comes from the instant local
  // predictions, so when the LLM answers we only swap labels in place: the list never jumps.
  const slotOptions = (text: string, pred: CompleteResponse | null): ScanOption[] => {
    const local = localPredict(text, vocab, 3);
    // persona words (names, foods...) that fit 2+ typed letters beat generic LLM guesses
    const partial = splitText(text).partial.toLowerCase();
    const mine = partial.length >= 2 ? vocab.filter((w) => w.toLowerCase().startsWith(partial) && w.toLowerCase() !== partial) : [];
    const words = [...mine, ...(pred?.words ?? []), ...local]
      .filter((w, i, a) => a.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i);
    const out: ScanOption[] = [];
    if (pred?.sentence && local.length > 0) {
      const t = tidySentence(pred.sentence);
      out.push({ key: "sentence", kind: "sentence", label: t, text: t });
    }
    for (const w of words) {
      if (out.length >= local.length) break;
      out.push({ key: `word:${w.toLowerCase()}`, kind: "word", label: w, text: w });
    }
    return out;
  };

  const spellMainOptions = (text: string, pred: CompleteResponse | null): ScanOption[] => [
    ...slotOptions(text, pred),
    ...(text.trim() ? [{ key: "speak", kind: "spell", label: "Speak it ▶" } as ScanOption] : []),
    ...LETTER_ROWS.map((r, i): ScanOption => ({ key: `row:${i}`, kind: "spell", label: r.split("").join(" ") })),
    { key: "edit", kind: "spell", label: "Space · ⌫ Delete" },
    { key: "back", kind: "back", label: "Back" },
  ];

  const fetchPredictions = async (text: string) => {
    if (predCache.current.has(text)) return;
    let pred: CompleteResponse | null = null;
    try {
      const res = await fetch("/api/complete", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, context: ctx(), recentTurns: turns.slice(-6) }),
      });
      pred = await res.json();
    } catch { /* keep local predictions */ }
    if (!pred) return;
    predCache.current.set(text, pred);
    const s = spellRef.current;
    if (modeRef.current !== "spell" || s.view !== "main" || s.text !== text) return; // stale
    const fresh = slotOptions(text, pred);
    setOptions((prev) => {
      const next = [...prev];
      fresh.forEach((o, i) => {
        if (next[i]?.kind !== "word" && next[i]?.kind !== "sentence") return;
        // Changing the label under the highlight is ok: the scan timer restarts (full dwell on the
        // new label), and presses in the next 400 ms are ignored so he never picks something unseen.
        if (i === hiRef.current && next[i].label !== o.label) swapGuardUntil.current = Date.now() + 400;
        next[i] = o;
      });
      return next;
    });
  };

  const showSpellMain = (text: string) => {
    spellRef.current = { text, view: "main" };
    setSpellText(text);
    showList(spellMainOptions(text, predCache.current.get(text) ?? null));
    void fetchPredictions(text);
  };

  const enterSpell = () => {
    predCache.current.clear();
    setMode("spell"); modeRef.current = "spell";
    showSpellMain("");
  };

  const speakSpelled = (text: string) => {
    const t = text.trim();
    if (!t) return;
    sayAndLog(t.charAt(0).toUpperCase() + t.slice(1), "send", [], null); // his own words: no LLM rephrasing
    toIdle();
  };

  const handleSpell = (opt: ScanOption) => {
    const s = spellRef.current;
    if (opt.kind === "word") return showSpellMain(applyWord(s.text, opt.text!));
    if (opt.kind === "sentence") return speakSpelled(opt.text!);
    const k = opt.key;
    if (k === "speak") return speakSpelled(s.text);
    if (k.startsWith("row:")) {
      const r = Number(k.slice(4));
      spellRef.current = { ...s, view: r };
      showList([
        ...LETTER_ROWS[r].split("").map((c): ScanOption => ({ key: `letter:${c}`, kind: "spell", label: c })),
        { key: "back", kind: "back", label: "Back" },
      ]);
      return;
    }
    if (k.startsWith("letter:")) return showSpellMain(s.text + k.slice(7).toLowerCase());
    if (k === "edit") {
      spellRef.current = { ...s, view: "edit" };
      showList([
        { key: "space", kind: "spell", label: "␣ Space" },
        { key: "delete", kind: "spell", label: "⌫ Delete" },
        { key: "back", kind: "back", label: "Back" },
      ]);
      return;
    }
    if (k === "space") return showSpellMain(addSpace(s.text));
    if (k === "delete") return showSpellMain(deleteLast(s.text));
  };

  // ---------- receiver mode ----------
  const onPartnerSaid = async (text: string) => {
    setTurns((t) => [...t, { who: "partner" as const, text }].slice(-12));
    if (mode === "send" || mode === "spell" || mode === "busy") return; // user is busy composing; keep the turn only
    partnerSaid.current = text;
    setMode("busy"); setBusyText("Thinking of replies…"); setOptions([]);
    startMessage();
    cmd({ cmd: "led", mode: "scanning" });
    const body: RepliesRequest = {
      partnerSaid: text,
      recentTurns: [...turns, { who: "partner" as const, text }].slice(-6),
      context: ctx(),
      pastExchanges: logs.filter((l) => l.mode === "reply" && l.partnerSaid).slice(-300)
        .map((l) => ({ partnerSaid: l.partnerSaid!, text: l.text, partner: l.context.partner })),
    };
    let replies: { text: string }[] = [];
    try {
      const res = await fetch("/api/replies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      replies = data.replies ?? [];
      setRagDebug(data.debug ?? null);
    } catch { replies = ["Yes", "No", "Not sure", "Can you repeat that?", "Give me a moment"].map((t) => ({ text: t })); }
    setMode("reply"); setBusyText("");
    showList([
      ...replies.map((r, i): ScanOption => ({ key: `r${i}`, kind: "reply", label: r.text, text: r.text })),
      { key: "else", kind: "something_else", label: "Say something else" },
      { key: "back", kind: "back", label: "Back" },
    ]);
  };

  // ---------- selection ----------
  const goBack = () => {
    if (mode === "spell") {
      if (spellRef.current.view !== "main") showSpellMain(spellRef.current.text); // close row / edit list
      else { setMode("send"); setLevel(null); showList(menuOptions(null)); }      // leave spell mode
      return;
    }
    if (mode === "send" && level) {
      const more = parseMore(level); // a "More…" page goes back to its category
      const parent = more ? more.base : level.includes(".") ? level.split(".").slice(0, -1).join(".") : null;
      setLevel(parent);
      showList(menuOptions(parent));
    } else toIdle();
  };

  const handleSelect = (i: number) => {
    const opt = options[i];
    if (!opt) return;
    metrics.current.presses += 1;
    switch (opt.kind) {
      case "category": setLevel(opt.nodeId!); showList(menuOptions(opt.nodeId!)); break;
      case "leaf":
      case "shortcut": void finishSend(opt.nodeId!); break;
      case "reply": sayAndLog(opt.text!, "reply", [], partnerSaid.current); toIdle(); break;
      case "something_else": enterSend(true); break;
      case "spell": if (mode === "send") enterSpell(); else handleSpell(opt); break;
      case "word":
      case "sentence": handleSpell(opt); break;
      case "back": goBack(); break;
    }
  };

  // ---------- device events (latest-closure refs) ----------
  const onEvent = (e: DeviceEvent) => {
    switch (e.ev) {
      case "select":
        if (help) return;
        if (mode === "idle") { enterSend(); metrics.current.presses = 1; } // the wake-up press counts
        else if (mode === "spell" && Date.now() < swapGuardUntil.current) return; // label just changed
        else if (mode === "send" || mode === "reply" || mode === "spell") handleSelect(hi);
        break;
      case "back":
        if (mode === "send" || mode === "reply" || mode === "spell") { metrics.current.presses += 1; goBack(); }
        break;
      case "help": setHelp(true); speak("I need help, please come."); break;
      case "help_clear": setHelp(false); break;
      case "speed": setScanMs(e.ms); break;
    }
  };
  const eventRef = useRef(onEvent);
  const partnerRef = useRef(onPartnerSaid);
  useEffect(() => { eventRef.current = onEvent; partnerRef.current = onPartnerSaid; });

  useEffect(() => {
    const offE = link.onEvent((e) => eventRef.current(e));
    const offS = link.onStatus(setStatus);
    const offK = link.attachKeyboard();
    return () => { offE(); offS(); offK(); };
  }, [link]);

  const toggleListening = () => {
    if (!recRef.current) {
      recRef.current = createRecognizer((t) => { setInterim(""); void partnerRef.current(t); }, setInterim);
      if (!recRef.current) { alert("Speech recognition needs Chrome. Use the text box instead."); return; }
    }
    const next = !listening;
    setListening(next); listeningRef.current = next;
    if (next) recRef.current.start(); else recRef.current.stop();
    if (mode === "idle") cmd({ cmd: "led", mode: next ? "listening" : "idle" });
  };

  const clearHelp = () => { setHelp(false); cmd({ cmd: "help_clear" }); };

  // ---------- derived ----------
  // Time-dependent values are computed only in the browser (never during prerender).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const predictions = useMemo(
    () => (mounted ? leafProbabilities(logs, makeContext(now(), partner, prevIntent.current), now()).filter((x) => findNode(fullMenu, x.id)).slice(0, 5) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [logs, now, partner, mode, mounted, fullMenu],
  );
  const crumbLevel = parseMore(level)?.base ?? level;
  const crumbs = crumbLevel
    ? pathTo(fullMenu, crumbLevel).map((id) => findNode(fullMenu, id)?.label).join(" › ") + (crumbLevel !== level ? " › More" : "")
    : "";

  if (!know) {
    return <div className="flex min-h-screen items-center justify-center bg-zinc-100 text-xl text-zinc-500">Loading…</div>;
  }

  return (
    <div className="min-h-screen bg-zinc-100 text-zinc-900">
      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-2xl bg-emerald-700 px-6 py-3 text-lg text-white shadow-xl">
          ✓ {toast}
        </div>
      )}
      {/* ---------- top bar ---------- */}
      <header className="flex flex-wrap items-center gap-3 border-b bg-white px-6 py-3 text-sm">
        <span className="text-lg font-bold">One-switch talker</span>
        <span className="text-zinc-500">for {persona.name}{know?.demo && " (demo)"}</span>
        <a className="rounded border px-2 py-1 text-zinc-600 hover:bg-zinc-50" href="/setup">Edit setup</a>
        <AddKnowledgeQr lanUrl={know?.lanUrl ?? null} />
        <label className="ml-4">Talking with{" "}
          <select className="rounded border px-2 py-1" value={partner ?? ""} onChange={(e) => setPartner(e.target.value || null)}>
            <option value="">Unknown</option>
            {persona.people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.relation.split(",")[0]})</option>)}
          </select>
        </label>
        <label>Time{" "}
          <select className="rounded border px-2 py-1" value={timePreset} onChange={(e) => setTimePreset(e.target.value)}>
            {TIME_PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label>Scan{" "}
          <input type="range" min={600} max={2000} step={100} value={scanMs} onChange={(e) => setScanMs(+e.target.value)} />{" "}
          {(scanMs / 1000).toFixed(1)}s
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={useLlmPhrasing} onChange={(e) => setUseLlmPhrasing(e.target.checked)} /> LLM phrasing
        </label>
        <div className="ml-auto flex items-center gap-2">
          <input className="w-24 rounded border px-2 py-1" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} title="DEVICE_ID in firmware" />
          <button className="rounded bg-zinc-800 px-3 py-1 text-white" onClick={() => link.connectMqtt(deviceId)}>
            MQTT: {status.mqtt}
          </button>
          <button className="rounded bg-zinc-800 px-3 py-1 text-white" onClick={() => link.connectSerial()}>
            USB: {status.serial}
          </button>
          {status.lastHello && <span className="text-xs text-emerald-700">device {status.lastHello}</span>}
        </div>
      </header>

      {help && (
        <div className="flex items-center justify-between bg-red-600 px-6 py-4 text-2xl font-bold text-white">
          <span>🚨 {persona.name} needs help</span>
          <button className="rounded-lg bg-white px-4 py-2 text-lg text-red-700" onClick={clearHelp}>I&apos;m here (clear)</button>
        </div>
      )}

      <main className="grid gap-6 p-6 lg:grid-cols-[1fr_380px]">
        {/* ---------- scanner ---------- */}
        <section className="rounded-3xl bg-white p-6 shadow">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              {mode === "idle" && "Waiting"}
              {mode === "send" && `I want to say… ${crumbs && "· " + crumbs}`}
              {mode === "reply" && `Reply to: “${partnerSaid.current}”`}
              {mode === "spell" && "Spelling"}
              {mode === "busy" && "Working"}
            </h2>
            <span className="text-xs text-zinc-400">Space = press · Backspace = back · H = help</span>
          </div>

          {mode === "idle" && (
            <button onClick={() => link.emit({ ev: "select" })}
              className="flex h-72 w-full flex-col items-center justify-center rounded-2xl border-4 border-dashed border-zinc-300 text-3xl text-zinc-500 hover:bg-zinc-50">
              Press the switch to talk
              <span className="mt-2 text-base">(or a partner can speak / type on the right)</span>
            </button>
          )}
          {mode === "busy" && <div className="flex h-72 items-center justify-center text-3xl text-zinc-500">{busyText}</div>}
          {mode === "spell" && (
            <div className="mb-4 min-h-16 rounded-2xl bg-zinc-900 px-5 py-4 font-mono text-3xl text-white">
              {spellText}<span className="animate-pulse">_</span>
            </div>
          )}
          {(mode === "send" || mode === "reply" || mode === "spell") && (
            <Scanner options={options} highlight={hi} onPick={(i) => { setHi(i); handleSelect(i); }} />
          )}

          {lastMsg && (
            <div className="mt-6 rounded-xl bg-zinc-50 p-4 text-sm text-zinc-600">
              Last said: <b className="text-zinc-900">“{lastMsg.text}”</b> · {lastMsg.steps} scan steps · {lastMsg.presses} presses · {(lastMsg.ms / 1000).toFixed(1)}s
            </div>
          )}
        </section>

        {/* ---------- side panel ---------- */}
        <aside className="flex flex-col gap-4">
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-semibold">Partner</h3>
              <button onClick={toggleListening}
                className={`rounded-full px-3 py-1 text-sm text-white ${listening ? "bg-emerald-600" : "bg-zinc-500"}`}>
                🎤 {listening ? "Listening" : "Mic off"}
              </button>
            </div>
            {interim && <p className="mb-2 text-sm italic text-zinc-500">{interim}…</p>}
            <form onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { void onPartnerSaid(typed.trim()); setTyped(""); } }}>
              <input className="w-full rounded border px-3 py-2" placeholder="Type what the partner said + Enter"
                value={typed} onChange={(e) => setTyped(e.target.value)} />
            </form>
          </div>

          <div className="rounded-2xl bg-white p-4 shadow">
            <h3 className="mb-2 font-semibold">Conversation</h3>
            <ul className="flex max-h-56 flex-col gap-1 overflow-auto text-sm">
              {turns.length === 0 && <li className="text-zinc-400">Nothing yet</li>}
              {turns.map((t, i) => (
                <li key={i} className={t.who === "me" ? "text-right text-blue-800" : "text-zinc-700"}>
                  <b>{t.who === "me" ? persona.name : "Partner"}:</b> {t.text}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl bg-white p-4 shadow">
            <h3 className="mb-2 font-semibold">What {persona.name} probably wants now</h3>
            <ul className="text-sm">
              {predictions.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <div className="h-2 rounded bg-amber-400" style={{ width: `${Math.round(p.p * 150)}px` }} />
                  <span>{shortcutLabel(fullMenu, p.id)}</span>
                  <span className="ml-auto text-zinc-400">{Math.round(p.p * 100)}%</span>
                </li>
              ))}
            </ul>
          </div>

          {ragDebug && (
            <div className="rounded-2xl bg-white p-4 text-xs shadow">
              <h3 className="mb-1 text-sm font-semibold">Why these replies (RAG{ragDebug.engine && `: ${ragDebug.engine === "vector" ? "vector search" : "TF-IDF"}, ${ragDebug.ms} ms`}){ragDebug.usedFallback && " · fallback used"}</h3>
              <p className="font-semibold">Facts</p>
              <ul className="mb-2 list-disc pl-4">{ragDebug.facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
              <p className="font-semibold">Similar past exchanges</p>
              <ul className="list-disc pl-4">{ragDebug.exchanges.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
          )}

          <div className="flex gap-3 text-xs text-zinc-500">
            <a className="underline" href="/results">Results chart</a>
            <button className="underline" onClick={() => { localStorage.removeItem(LS_KEY); setUserLogs([]); }}>Reset history</button>
            <span>{logs.length} logs</span>
          </div>
        </aside>
      </main>
    </div>
  );
}
