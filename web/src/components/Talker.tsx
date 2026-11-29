"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppCommand, CompleteResponse, DeviceEvent, KnowledgeAction, KnowledgeResponse, LogEntry, MenuNode, Persona, RepliesRequest, ScanOption } from "@/contracts";
import menuJson from "@/data/menu.json";
import seedLogsJson from "@/data/logs.json";
import { Scanner } from "@/components/Scanner";
import { AddKnowledgeQr } from "@/components/AddKnowledgeQr";
import { VirtualDevice } from "@/components/VirtualDevice";
import { ProfileCard } from "@/components/ProfileCard";
import { getVirtualDevice } from "@/lib/virtualDevice";
import { letterCost } from "@/lib/letterCost";
import { buildMenuOptions, leafProbabilities, parseMore, shortcuts } from "@/lib/ranking";
import { menuWithItems } from "@/lib/customItems";
import { fillSlots, findNode, localIso, makeContext, pathTo, shortcutLabel } from "@/lib/menu";
import { DEMO_DATE, SCENES } from "@/lib/demoScenes";
import { leafLabel, shortcutText, stepsToSay } from "@/lib/menuLabels";
import { guessPartnerFromHistory } from "@/lib/partnerGuess";
import { getDeviceLink, type LinkStatus } from "@/lib/device";
import { createRecognizer, speak, type Recognizer } from "@/lib/speech";
import { LETTER_ROWS, addSpace, applyWord, deleteLast, localPredict, personaVocab, splitText, tidySentence } from "@/lib/spell";

const menu = menuJson as MenuNode[];
const SEED_LOGS = seedLogsJson as LogEntry[]; // Ahmad demo history, only used for the demo persona
const NO_PERSONA: Persona = { name: "", summary: "", styleNotes: "", people: [], facts: [] };
const logsKey = (profileId: string) => (profileId === "demo" ? "aac-logs-v1" : `aac-logs-${profileId}`);
const KNOWLEDGE_POLL_MS = 3000;
const isSlot = (o: ScanOption | undefined) => o?.kind === "word" || o?.kind === "sentence";
const FIRST_OPTION_EXTRA_MS = 1500; // extra time on the first option of each new list (menu level, replies, spell)
const PRED_HOLD_MS = 1500; // spell mode: longest wait for the AI's predictions before scanning the local ones

type Mode = "idle" | "send" | "reply" | "spell" | "busy";
type SpellView = "main" | "edit" | number; // number = open letter row
type Turn = { who: "partner" | "me"; text: string };
type History = "week" | "day1"; // demo: start from a week of history, or as a brand-new user
type Learned = {
  at: string; label: string; context: string;
  before: number; after: number;           // probability it is the next message, before vs after learning
  stepsNow: number; stepsNext: number;     // scan steps to say it this time vs next time
  becameShortcut: boolean;
};
export type View = "demo" | "user"; // demo = presenter layout with the simulated device; user = what the user's tablet shows

// Demo helper: pretend it's a different time of day so judges see the menu adapt.
const TIME_PRESETS: [string, string][] = [
  ["real", "Real time"], ["7", "07:00 morning"], ["12.3", "12:20 lunch"], ["14", "14:00 afternoon"],
  ["19.3", "19:20 evening"], ["21.9", "21:55 night"],
];

/**
 * The talking screen. Two ways to show it:
 *   view="user" (route /)      what a real user's tablet shows: clean, carers reach setup through "Profile & setup"
 *   view="demo" (route /demo)  presenter layout for judges: simulated device, learning panels, history toggle, time presets
 * Both share the same live knowledge and history.
 */
export function Talker({ view }: { view: View }) {
  const link = useMemo(() => getDeviceLink(), []);
  const virtual = useMemo(() => getVirtualDevice(), []);
  const setupHref = view === "demo" ? "/setup?next=/demo" : "/setup"; // setup comes back to the screen you came from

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
        if (!k.persona) { window.location.replace(setupHref); return; }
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
  // Demo persona only: "week" = the simulated week of history + what was said here,
  // "day1" = a brand-new user, only what was said here (kept in its own store).
  // Any other profile only has its own history, so the toggle does not apply.
  const [history, setHistory] = useState<History>("week");
  useEffect(() => { if (localStorage.getItem("aac-history") === "day1") setHistory("day1"); }, []);
  const day1 = !!know?.demo && history === "day1";
  const storeKey = day1 ? `${LS_KEY}-day1` : LS_KEY;
  const [userLogs, setUserLogs] = useState<LogEntry[]>([]);
  useEffect(() => {
    if (!profileId) return;
    try { setUserLogs(JSON.parse(localStorage.getItem(storeKey) || "[]")); } catch { setUserLogs([]); }
  }, [profileId, storeKey]);
  const logs = useMemo(() => [...(know?.demo && !day1 ? SEED_LOGS : []), ...userLogs], [userLogs, know?.demo, day1]);
  const switchHistory = (h: History) => { setHistory(h); setLearned([]); try { localStorage.setItem("aac-history", h); } catch { /* ignore */ } };
  const resetLogs = () => { localStorage.removeItem(storeKey); setUserLogs([]); setLearned([]); };

  // what the ranking learned from each message said in this session
  const [learned, setLearned] = useState<Learned[]>([]);
  const [learnedToast, setLearnedToast] = useState<Learned | null>(null);
  useEffect(() => {
    if (!learnedToast) return;
    const id = setTimeout(() => setLearnedToast(null), 5000);
    return () => clearTimeout(id);
  }, [learnedToast]);

  // ---------- settings ----------
  const [partner, setPartnerState] = useState<string | null>(null);
  // Who set the partner: a person (dropdown) or a demo scene wins over guesses; "words" = what the partner said;
  // "history" = who is usually there at this time. No evidence -> Unknown (null), never a blind guess.
  const partnerSource = useRef<"manual" | "scene" | "words" | "history" | null>(null);
  const setPartner = (id: string | null, source: "manual" | "scene" | "words" | "history" | null) => {
    partnerSource.current = id ? source : null;
    setPartnerState(id);
  };
  // keep the partner valid when people are added or removed
  useEffect(() => {
    if (!know?.persona) return;
    const ids = know.persona.people.map((p) => p.id);
    setPartnerState((cur) => (cur && ids.includes(cur) ? cur : null));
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
  // Spell mode: after each letter, show a short loading state until the AI's predictions arrive
  // (max PRED_HOLD_MS), then the list with the final suggestions, so labels never change while scanned.
  const [predHold, setPredHold] = useState(false);
  const holdFor = useRef<string | null>(null);
  // An answer that arrives after the hold timed out waits until the highlight has left the suggestions.
  const lateSwap = useRef<{ text: string; apply: () => void } | null>(null);
  const modeRef = useRef<Mode>("idle");
  useEffect(() => { hiRef.current = hi; }, [hi]);
  const optionsRef = useRef<ScanOption[]>([]);
  useEffect(() => { optionsRef.current = options; }, [options]);
  // a late prediction answer is applied as soon as the highlight moves off the suggestion slots
  useEffect(() => {
    const late = lateSwap.current;
    if (!late) return;
    if (modeRef.current !== "spell" || spellRef.current.view !== "main" || spellRef.current.text !== late.text) { lateSwap.current = null; return; }
    if (!isSlot(options[hi])) { lateSwap.current = null; late.apply(); }
  }, [hi, options]);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  const vocab = useMemo(() => personaVocab(persona), [persona]);
  const fullMenu = useMemo(() => menuWithItems(menu, persona.items), [persona]); // built-in menu + their own items

  // A demo time is always on the same fixed date, so the menu order is identical every rehearsal.
  const now = useCallback(() => {
    if (timePreset === "real") return new Date();
    const h = parseFloat(timePreset);
    return new Date(DEMO_DATE.year, DEMO_DATE.month, DEMO_DATE.day, Math.floor(h), Math.round((h % 1) * 60), 0, 0);
  }, [timePreset]);
  const ctx = useCallback(() => makeContext(now(), partner, prevIntent.current), [now, partner]);

  // Who is usually here now (from history). Only fills an empty or guessed partner, never one a person picked.
  useEffect(() => {
    if (!know?.persona || partnerSource.current === "manual" || partnerSource.current === "scene" || partnerSource.current === "words") return;
    const g = guessPartnerFromHistory(logs, now(), know.persona.people.map((p) => p.id));
    setPartner(g?.id ?? null, g ? "history" : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [know?.profileId, know?.version, logs, timePreset]);

  const cmd = useCallback((c: AppCommand) => link.send(c), [link]);

  // ---------- scanning timer ----------
  // The first option of every new list stays highlighted longer (FIRST_OPTION_EXTRA_MS), so it isn't missed
  // while the eyes are still finding the new list. After that, each step takes scanMs.
  const freshList = useRef(true);
  const dwellNow = hi === 0 && freshList.current ? scanMs + FIRST_OPTION_EXTRA_MS : scanMs;
  useEffect(() => {
    if ((mode !== "send" && mode !== "reply" && mode !== "spell") || options.length === 0 || help || predHold) return;
    const id = setTimeout(() => {
      freshList.current = false;
      setHi((h) => (h + 1) % options.length);
      metrics.current.steps += 1;
      link.send({ cmd: "tick" });
    }, dwellNow);
    return () => clearTimeout(id);
  }, [mode, options, scanMs, help, link, predHold, hi, dwellNow]);

  // ---------- helpers ----------
  const startMessage = () => { metrics.current = { steps: 0, presses: 0, start: Date.now() }; };
  const showList = (opts: ScanOption[]) => {
    holdFor.current = null; setPredHold(false); lateSwap.current = null; // a new list cancels any wait for spell predictions
    freshList.current = true; // its first option gets the longer first dwell
    setOptions(opts); setHi(0); metrics.current.steps += 1;
  };
  const menuOptions = (parent: string | null) => {
    // show his own favourite in the label: "Snack · banana", "Eat: banana?"
    const opts = buildMenuOptions(fullMenu, parent, logs, ctx(), now()).map((o) =>
      o.kind === "shortcut" ? { ...o, label: shortcutText(fullMenu, persona, o.nodeId!) }
        : o.kind === "leaf" ? { ...o, label: leafLabel(fullMenu, persona, o.nodeId!, o.label) } : o);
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
      try { localStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const sayAndLog = (text: string, logMode: "send" | "reply", path: string[], said: string | null) => {
    const m = metrics.current;
    const ms = Date.now() - m.start;
    const d = now();
    const c = ctx();
    const entry: LogEntry = {
      id: crypto.randomUUID(), ts: localIso(d), mode: logMode, context: c, path,
      partnerSaid: said, text, steps: m.steps, presses: m.presses, durationMs: ms,
    };
    addLog(entry);
    // How much more likely is this message the next time the menu opens (same time and partner,
    // and this message as the previous request), before vs after learning from it?
    const leaf = path[path.length - 1];
    if (logMode === "send" && leaf) {
      const next = { ...c, prevIntent: leaf };
      const p = (L: LogEntry[]) => leafProbabilities(L, next, d).find((x) => x.id === leaf)?.p ?? 0;
      const isShortcut = (L: LogEntry[]) => shortcuts(L, next, d).some((x) => x.id === leaf);
      const who = persona.people.find((x) => x.id === c.partner)?.name;
      const item: Learned = {
        at: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        label: shortcutText(fullMenu, persona, leaf).replace(/\?$/, ""),
        context: `${c.timeBucket}${who ? `, with ${who}` : ""}`,
        before: p(logs), after: p([...logs, entry]),
        stepsNow: stepsToSay(fullMenu, logs, c, d, leaf), stepsNext: stepsToSay(fullMenu, [...logs, entry], next, d, leaf),
        becameShortcut: !isShortcut(logs) && isShortcut([...logs, entry]),
      };
      // Day 1 has almost no history, so one message already looks "learned": not worth showing.
      if (!day1) {
        setLearned((l) => [item, ...l].slice(0, 20));
        setLearnedToast(item);
      }
    }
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

  const releaseHold = (text: string) => {
    if (holdFor.current !== text) return; // a newer letter already took over
    holdFor.current = null;
    setPredHold(false);
  };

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
    if (!pred) { releaseHold(text); return; }
    predCache.current.set(text, pred);
    const s = spellRef.current;
    if (modeRef.current !== "spell" || s.view !== "main" || s.text !== text) return; // stale
    const fresh = slotOptions(text, pred);
    const apply = () => setOptions((prev) => {
      const next = [...prev];
      fresh.forEach((o, i) => {
        if (next[i]?.kind !== "word" && next[i]?.kind !== "sentence") return;
        // Safety net: if the highlighted label still changes, ignore presses for 400 ms.
        if (i === hiRef.current && next[i].label !== o.label) swapGuardUntil.current = Date.now() + 400;
        next[i] = o;
      });
      return next;
    });
    if (holdFor.current === text) {
      apply();              // on time: swap while the highlight waits on slot 1,
      releaseHold(text);    // then the scan starts on the final labels (same render)
    } else if (isSlot(optionsRef.current[hiRef.current])) {
      lateSwap.current = { text, apply }; // late, and he's scanning the suggestions: swap once he's past them
    } else {
      apply();              // late, but he's on the letters: the next pass shows the better words
    }
  };

  const showSpellMain = (text: string) => {
    spellRef.current = { text, view: "main" };
    setSpellText(text);
    const cached = predCache.current.get(text) ?? null;
    showList(spellMainOptions(text, cached));
    if (!cached) {
      holdFor.current = text;
      setPredHold(true);
      setTimeout(() => releaseHold(text), PRED_HOLD_MS); // AI slow or offline: scan the local guesses
    }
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
      // their words made it clear who is speaking ("Hi Pa" -> his daughter): switch, and say why
      const sp = data.speaker as { id: string; reason: string } | null | undefined;
      const spName = sp && persona.people.find((p) => p.id === sp.id)?.name;
      if (sp && spName && sp.id !== partner) {
        setPartner(sp.id, "words");
        setToast(`Talking with ${spName} (they said “${sp.reason}”)`);
      }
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
        else if (mode === "spell" && (predHold || Date.now() < swapGuardUntil.current)) return; // loading, or a label just changed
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
    const offK = virtual.attachKeyboard();
    return () => { offE(); offS(); offK(); };
  }, [link, virtual]);

  /** Mic on/off. quiet = no alert when the browser can't do speech recognition (used for auto-start). */
  const setMic = (on: boolean, quiet = false) => {
    if (on && !recRef.current) {
      recRef.current = createRecognizer((t) => { setInterim(""); void partnerRef.current(t); }, setInterim, "en-US", () => {
        setListening(false); listeningRef.current = false;
        setToast("The microphone is blocked. Allow it in Chrome (the icon in the address bar), then unmute.");
      });
      if (!recRef.current) { if (!quiet) alert("Speech recognition needs Chrome. Use the text box instead."); return; }
    }
    if (!recRef.current) return;
    setListening(on); listeningRef.current = on;
    if (on) recRef.current.start(); else recRef.current.stop();
    if (modeRef.current === "idle") cmd({ cmd: "led", mode: on ? "listening" : "idle" });
  };
  const toggleListening = () => setMic(!listeningRef.current);

  // On the user's own screen the mic is on by default: the partner just talks, and the green
  // light tells them they're heard. Muting is remembered. The demo screen keeps it manual.
  const micRef = useRef(setMic);
  useEffect(() => { micRef.current = setMic; });
  const micStarted = useRef(false);
  useEffect(() => {
    if (view !== "user" || !know?.persona || micStarted.current) return;
    micStarted.current = true;
    if (localStorage.getItem("aac-mic-muted") !== "1") micRef.current(true, true);
  }, [view, know?.persona]);
  const toggleMute = () => {
    const on = !listeningRef.current;
    try { localStorage.setItem("aac-mic-muted", on ? "0" : "1"); } catch { /* ignore */ }
    setMic(on);
  };

  const clearHelp = () => { setHelp(false); cmd({ cmd: "help_clear" }); };

  // ---------- scripted demo (lib/demoScenes.ts) ----------
  const [scene, setScene] = useState(0);

  /** Start a scene from a clean session: its time, partner and history, nothing said yet. */
  const applyScene = (i: number) => {
    // Scenes rewrite the time and clear the session history: only ever for the sample profile,
    // never for a real person (the ← → keys reach this too, not just the stepper buttons).
    if (!know?.demo) return;
    const idx = Math.max(0, Math.min(SCENES.length - 1, i));
    const s = SCENES[idx];
    if (help) clearHelp();
    setScene(idx);
    try { localStorage.setItem("aac-scene", String(idx)); localStorage.setItem("aac-history", s.history); } catch { /* ignore */ }
    setHistory(s.history);
    setTimePreset(s.time);
    setPartner(s.partner, "scene");
    localStorage.removeItem(s.history === "day1" ? `${LS_KEY}-day1` : LS_KEY);
    setUserLogs([]);
    prevIntent.current = null;
    partnerSaid.current = null;
    setLearned([]); setLearnedToast(null); setTurns([]); setLastMsg(null); setRagDebug(null); setTyped("");
    toIdle();
  };

  /** Start over: no profile (so the app opens the setup form), no history, scene 1, reply model loading. */
  const resetDemo = async () => {
    // With a real person loaded this erases their profile (knowledge is shared with /), so ask first.
    if (know && !know.demo && !window.confirm(`This removes ${persona.name}'s profile and starts the demo with the sample profile. Continue?`)) return;
    void fetch("/api/replies", { method: "GET" }).catch(() => {}); // loads the route, which starts loading the embedding model
    for (const k of ["aac-logs-v1", "aac-logs-v1-day1"]) localStorage.removeItem(k);
    try { localStorage.setItem("aac-scene", "0"); } catch { /* ignore */ }
    try {
      await fetch("/api/knowledge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reset" }) });
      window.location.href = setupHref; // comes back to /demo after "Load the demo person"
    } catch { applyScene(0); } // server unreachable: just restart the scene
  };

  /** Do what a family member's phone (/add) would do, and show it right away. */
  const sendFromPhone = async (action: KnowledgeAction) => {
    try {
      const k = (await (await fetch("/api/knowledge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) })).json()) as KnowledgeResponse;
      if (!k.persona) return;
      versionRef.current = k.version;
      setKnow(k);
      if (k.lastChange) setToast(k.lastChange);
    } catch { /* keep going */ }
  };

  // ← / → move between scenes (not while typing)
  const sceneRef = useRef(applyScene);
  useEffect(() => { sceneRef.current = applyScene; });
  // On load with the sample profile, start the scene we were on (clean), so a refresh is a clean retry.
  const sceneStarted = useRef(false);
  useEffect(() => {
    if (view !== "demo" || !know?.demo || sceneStarted.current) return;
    sceneStarted.current = true;
    sceneRef.current(Number(localStorage.getItem("aac-scene") || 0));
  }, [know?.demo]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (view !== "demo") return;
      if (e.key === "ArrowRight") sceneRef.current(Number(localStorage.getItem("aac-scene") || 0) + 1);
      if (e.key === "ArrowLeft") sceneRef.current(Number(localStorage.getItem("aac-scene") || 0) - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------- derived ----------
  // Time-dependent values are computed only in the browser (never during prerender).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const predictions = useMemo(
    () => (mounted ? leafProbabilities(logs, makeContext(now(), partner, prevIntent.current), now()).filter((x) => findNode(fullMenu, x.id)).slice(0, 5) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [logs, now, partner, mode, mounted, fullMenu],
  );
  const [setupOpen, setSetupOpen] = useState(false);
  const crumbLevel = parseMore(level)?.base ?? level;
  const crumbs = crumbLevel
    ? pathTo(fullMenu, crumbLevel).map((id) => findNode(fullMenu, id)?.label).join(" › ") + (crumbLevel !== level ? " › More" : "")
    : "";

  if (!know) {
    return <div className="flex min-h-screen items-center justify-center bg-zinc-100 text-xl text-zinc-500">Loading…</div>;
  }

  // "Why this order": the context the ranking uses right now
  const ctxNow = mounted ? now() : null;
  const partnerInfo = persona.people.find((p) => p.id === partner);
  const prevLabel = prevIntent.current ? pathTo(fullMenu, prevIntent.current).map((id) => findNode(fullMenu, id)?.label).join(" › ") : null;
  const timeChip = ctxNow ? `${ctxNow.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${makeContext(ctxNow, null, null).timeBucket}` : "";
  const chips = ctxNow ? [
    timeChip,
    partnerInfo ? `with ${partnerInfo.name}` : "with: not sure",
    ...(prevLabel ? [`after: ${prevLabel}`] : []),
  ] : [];

  // speed vs letter-by-letter scanning, at the current scan speed
  const lettersSec = lastMsg ? (letterCost(lastMsg.text).steps * scanMs) / 1000 : 0;
  const oursSec = lastMsg ? lastMsg.ms / 1000 : 0;
  const fmtSec = (s: number) => (s >= 90 ? `${(s / 60).toFixed(1)} min` : `${s.toFixed(1)} s`);

  const demo = view === "demo";
  const big = !demo;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const sc = know.demo ? SCENES[scene] : null;

  const learnedList = (max: number) => (
    <ul className="flex flex-col gap-1 text-sm">
      {learned.length === 0 && <li className="text-zinc-400">Nothing new yet. Say something and watch it learn.</li>}
      {learned.slice(0, max).map((l, i) => (
        <li key={i} className="flex items-center gap-2">
          <span className="truncate"><b>{l.label}</b> <span className="text-zinc-500">· {l.context}</span></span>
          <span className="ml-auto shrink-0 font-mono text-xs">
            {l.stepsNow} → <b className="text-emerald-700">{l.stepsNext}</b> steps
          </span>
        </li>
      ))}
    </ul>
  );

  const deviceSetup = (
    <div className="flex flex-col gap-2">
      <label className="text-xs text-zinc-500">Device ID (firmware)
        <input className="mt-1 w-full rounded-lg border px-2 py-1 text-sm text-zinc-900" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
      </label>
      <button className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-white" onClick={() => link.connectSerial()}>Connect by USB · {status.serial}</button>
      <button className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-white" onClick={() => link.connectMqtt(deviceId)}>Connect by WiFi (MQTT) · {status.mqtt}</button>
      {status.lastHello && <span className="text-xs text-emerald-700">device {status.lastHello}</span>}
    </div>
  );

  // ---------- the user's screen (same in both views) ----------
  const screen = (
    <div className={`flex flex-col ${big ? "mx-auto w-full max-w-4xl p-8" : "h-full p-5"}`}>
      {/* status line, like the top of a tablet app */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h2 className={`font-bold text-zinc-800 ${big ? "text-2xl" : "text-lg"}`}>
          {mode === "idle" && "Ready"}
          {mode === "send" && (crumbs ? crumbs : "I want to say…")}
          {mode === "reply" && <>Reply to <span className="font-normal text-zinc-500">“{partnerSaid.current}”</span></>}
          {mode === "spell" && "Spelling"}
          {mode === "busy" && "One moment…"}
        </h2>
        <div className="ml-auto flex flex-wrap justify-end gap-1">
          {chips.map((c) => <span key={c} className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600">{c}</span>)}
        </div>
      </div>

      {mode === "idle" && (
        <div className="flex flex-1 flex-col gap-4">
          <button onClick={() => link.emit({ ev: "select" })}
            className={`flex flex-1 flex-col items-center justify-center gap-3 rounded-3xl bg-gradient-to-b from-blue-50 to-white text-zinc-700 ring-1 ring-blue-100 transition hover:ring-blue-300 ${big ? "min-h-96 text-5xl" : "min-h-64 text-3xl"}`}>
            <span className={`flex items-center justify-center rounded-full bg-blue-600 text-white shadow-lg ${big ? "h-28 w-28 text-5xl" : "h-20 w-20 text-4xl"}`}>●</span>
            <span className="font-semibold">Press the switch to talk</span>
            <span className="text-base text-zinc-500">or someone can speak to {persona.name}</span>
          </button>
          {lastMsg && (
            <div className={`rounded-3xl bg-zinc-900 px-6 py-5 text-white ${big ? "text-3xl" : "text-2xl"}`}>
              <p className="text-xs font-bold uppercase tracking-widest text-zinc-400">{persona.name} said</p>
              <p className="mt-1 font-semibold">“{lastMsg.text}”</p>
              {demo && lettersSec > 0 && (
                <p className="mt-3 text-sm text-zinc-300">
                  <b className="text-white">{fmtSec(oursSec)}</b> with {lastMsg.presses} presses · letter-by-letter scanning ≈ {fmtSec(lettersSec)}
                  {lettersSec > oursSec && <b className="ml-2 rounded-full bg-amber-400 px-2 py-0.5 text-zinc-900">{Math.round(lettersSec / Math.max(oursSec, 0.1))}× faster</b>}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {mode === "busy" && (
        <div className={`flex flex-1 items-center justify-center text-center text-zinc-500 ${big ? "min-h-96 text-4xl" : "min-h-64 text-2xl"}`}>
          <span className="animate-pulse">{busyText}</span>
        </div>
      )}
      {mode === "spell" && (
        <div className="mb-3 min-h-14 rounded-2xl bg-zinc-900 px-5 py-3 font-mono text-2xl text-white">
          {spellText}<span className="animate-pulse">_</span>
        </div>
      )}
      {/* spell mode, right after a letter: a short loading state instead of guesses that would change */}
      {mode === "spell" && predHold && (
        <div className={`flex flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed border-zinc-300 text-zinc-500 ${big ? "h-96 text-4xl" : "h-72 text-2xl"}`}
          role="status" aria-live="polite">
          <span className="h-10 w-10 animate-spin rounded-full border-4 border-zinc-300 border-t-blue-500" />
          Thinking of words…
        </div>
      )}
      {(mode === "send" || mode === "reply" || (mode === "spell" && !predHold)) && (
        <Scanner options={options} highlight={hi} dwellMs={dwellNow} big={big}
          onPick={(i) => { setHi(i); handleSelect(i); }} />
      )}
    </div>
  );

  const helpBanner = help && (
    <div className="flex items-center justify-between bg-red-600 px-6 py-3 text-2xl font-bold text-white">
      <span className="animate-pulse">🚨 {persona.name} needs help</span>
      <button className="rounded-xl bg-white px-4 py-2 text-lg text-red-700" onClick={clearHelp}>I&apos;m here (clear)</button>
    </div>
  );

  const knowledgeToast = toast && (
    <div className="fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-2xl bg-sky-700 px-6 py-3 text-lg text-white shadow-xl">
      ✓ {toast}
    </div>
  );

  const ragCard = ragDebug && (
    <details className="rounded-2xl bg-white p-4 text-xs shadow" open={sc?.id === "reply"}>
                <summary className="cursor-pointer text-sm font-semibold">
                  Why these replies · {ragDebug.engine === "vector" ? "vector search" : "TF-IDF"}{ragDebug.ms != null && `, ${ragDebug.ms} ms`}
                </summary>
                <p className="mt-2 font-semibold">Similar past exchanges</p>
                <ul className="mb-2 list-disc pl-4">{ragDebug.exchanges.map((f, i) => <li key={i}>{f}</li>)}</ul>
                <p className="font-semibold">Facts</p>
                <ul className="list-disc pl-4">{ragDebug.facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
              </details>
  );

  // Day 1 vs one week later, same moment: what opens first, and how far away his usual coffee is
  const compareCard = (() => {
    if (!ctxNow) return null;
    const c = makeContext(ctxNow, partner, null);
    const top = (L: LogEntry[]) => buildMenuOptions(fullMenu, null, L, c, ctxNow, { withBack: false }).slice(0, 3)
      .map((o) => (o.kind === "shortcut" ? shortcutText(fullMenu, persona, o.nodeId!) : o.label));
    const leaf = "drink.coffee.usual";
    const cols = [
      { title: "Day 1", items: top([]), steps: stepsToSay(fullMenu, [], c, ctxNow, leaf), tone: "bg-zinc-100" },
      { title: "One week later", items: top(SEED_LOGS), steps: stepsToSay(fullMenu, SEED_LOGS, c, ctxNow, leaf), tone: "bg-amber-50 ring-1 ring-amber-300" },
    ];
    return (
      <div className="rounded-2xl bg-white p-4 shadow">
        <h3 className="font-semibold">Day 1 vs one week later</h3>
        <p className="mb-3 text-xs text-zinc-500">{timeChip}, with {partnerInfo?.name ?? "someone"}: the first options when he presses the switch</p>
        <div className="grid grid-cols-2 gap-3">
          {cols.map((col) => (
            <div key={col.title} className={`rounded-xl p-3 ${col.tone}`}>
              <p className="text-xs font-bold uppercase tracking-wide text-zinc-500">{col.title}</p>
              <ol className="mt-2 flex flex-col gap-1 text-sm">
                {col.items.map((t, i) => <li key={i} className={i === 0 ? "font-semibold" : "text-zinc-600"}>{i + 1}. {t}</li>)}
              </ol>
              <p className="mt-3 text-xs text-zinc-600">His usual coffee: <b className="text-zinc-900">{col.steps} {col.steps === 1 ? "step" : "steps"}</b></p>
            </div>
          ))}
        </div>
      </div>
    );
  })();

  const micButton = (
    <button onClick={toggleListening}
      className={`rounded-full px-3 py-1 text-sm font-medium text-white ${listening ? "bg-emerald-600" : "bg-zinc-500"}`}>
      🎤 {listening ? "Listening" : "Mic off"}
    </button>
  );

  // ---------- user view: only what the user's own tablet would show ----------
  if (!demo) {
    return (
      <div className="flex min-h-screen flex-col bg-zinc-100 text-zinc-900">
        <header className="flex items-center gap-3 bg-white px-6 py-3 text-sm shadow-sm">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-200 font-bold text-amber-900">{persona.name.charAt(0)}</span>
          <span className="text-lg font-bold">{persona.name}</span>
          <div className="ml-auto flex items-center gap-3">
            {interim && <span className="max-w-xs truncate italic text-zinc-500">“{interim}…”</span>}
            {/* who is with him right now: the partner taps their own name (he doesn't spend switch presses on it) */}
            <label className="flex items-center gap-1 rounded-full bg-zinc-100 py-1 pl-3 pr-1 text-zinc-600">
              With:
              <select className="rounded-full bg-white px-2 py-0.5 font-semibold text-zinc-900" value={partner ?? ""}
                onChange={(e) => setPartner(e.target.value || null, "manual")} aria-label="Who is talking with him">
                <option value="">Someone else</option>
                {persona.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <button onClick={toggleMute} title={listening ? "The mic is on: whoever is with him can just talk" : "The mic is muted"}
              className={`rounded-full px-3 py-1 text-sm font-medium ${listening ? "bg-emerald-600 text-white" : "bg-zinc-200 text-zinc-700"}`}>
              {listening ? "🎤 Listening · Mute" : "🔇 Muted · Unmute"}
            </button>
            <button className="rounded-full border px-3 py-1 text-zinc-600 hover:bg-zinc-50" onClick={() => setSetupOpen(true)}>Profile &amp; setup</button>
          </div>
        </header>
        {helpBanner}
        {knowledgeToast}
        <main className="flex flex-1 items-stretch">{screen}</main>

        {/* for family / carers: what it knows, what it learned, and pairing the switch */}
        {setupOpen && (
          <div className="fixed inset-0 z-30 overflow-auto bg-black/40 p-6" onClick={() => setSetupOpen(false)}>
            <div className="mx-auto flex max-w-3xl flex-col gap-4" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between text-white">
                <h2 className="text-xl font-bold">Profile &amp; setup <span className="font-normal text-white/70">for family and carers</span></h2>
                <div className="flex items-center gap-2">
                  <AddKnowledgeQr lanUrl={know.lanUrl ?? null} />
                  <a className="rounded-full bg-white/90 px-4 py-1 text-zinc-900" href={setupHref}>Edit profile</a>
                  <button className="rounded-full bg-white px-4 py-1 text-zinc-900" onClick={() => setSetupOpen(false)}>Done</button>
                </div>
              </div>
              <ProfileCard persona={persona} />
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl bg-white p-4 shadow">
                  <h3 className="mb-1 font-semibold">Learned recently</h3>
                  <p className="mb-2 text-xs text-zinc-500">How likely each message is next time, in the same situation.</p>
                  {learnedList(10)}
                </div>
                <div className="rounded-2xl bg-white p-4 shadow">
                  <h3 className="mb-2 font-semibold">Switch</h3>
                  {deviceSetup}
                  <p className="mt-2 text-xs text-zinc-500">Tap = select · hold 1.5 s = back · hold 4 s = help alarm</p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------- demo view: scenes + the user's screen + the simulated device + what the AI is doing ----------
  return (
    <div className="flex h-screen flex-col bg-zinc-100 text-zinc-900">
      <header className="flex items-center gap-4 border-b bg-white px-5 py-2.5 text-sm">
        <span className="flex items-center gap-2 text-base font-bold">
          <span className="h-3 w-3 rounded-full bg-blue-600" /> One-Switch Voice
        </span>

        {/* scene stepper: ← / → keys work too */}
        {know.demo ? (
          <nav className="flex items-center gap-1">
            {SCENES.map((s, i) => (
              <button key={s.id} onClick={() => applyScene(i)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  i === scene ? "bg-zinc-900 text-white" : i < scene ? "bg-zinc-200 text-zinc-700" : "bg-zinc-100 text-zinc-500 hover:bg-zinc-200"
                }`}>
                {i + 1}. {s.title}
              </button>
            ))}
          </nav>
        ) : (
          <span className="text-zinc-500">Live profile: {persona.name}</span>
        )}

        <div className="ml-auto flex items-center gap-2">
          <button className="rounded-full border px-3 py-1 font-medium text-zinc-700 hover:bg-zinc-50" onClick={() => void resetDemo()}
            title="Back to scene 1 with the sample profile and no session history">
            ↺ Reset demo
          </button>
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-full border px-3 py-1 text-zinc-700 hover:bg-zinc-50">
              Controls {status.serial === "on" || status.mqtt === "on" ? "· device ●" : ""}
            </summary>
            <div className="absolute right-0 z-40 mt-2 flex w-80 flex-col gap-3 rounded-2xl border bg-white p-4 shadow-xl">
              <label className="flex items-center justify-between gap-2">Talking with
                <select className="rounded-lg border px-2 py-1" value={partner ?? ""} onChange={(e) => setPartner(e.target.value || null, "manual")}>
                  <option value="">Unknown</option>
                  {persona.people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.relation.split(",")[0]})</option>)}
                </select>
              </label>
              <label className="flex items-center justify-between gap-2">Time
                <select className="rounded-lg border px-2 py-1" value={timePreset} onChange={(e) => setTimePreset(e.target.value)}>
                  {!TIME_PRESETS.some(([v]) => v === timePreset) && <option value={timePreset}>{timeChip}</option>}
                  {TIME_PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              {know.demo && (
                <div className="flex items-center justify-between gap-2">History
                  <div className="flex overflow-hidden rounded-full border text-xs">
                    {([["day1", "Day 1"], ["week", "After 1 week"]] as [History, string][]).map(([h, l]) => (
                      <button key={h} onClick={() => switchHistory(h)}
                        className={`px-3 py-1 ${history === h ? "bg-amber-500 font-semibold text-white" : "bg-white text-zinc-600 hover:bg-zinc-50"}`}>{l}</button>
                    ))}
                  </div>
                </div>
              )}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={useLlmPhrasing} onChange={(e) => setUseLlmPhrasing(e.target.checked)} /> AI phrasing
              </label>
              <div className="flex items-center gap-2 border-t pt-3">
                <a className="rounded-lg border px-3 py-1 text-zinc-700 hover:bg-zinc-50" href={setupHref}>Edit setup</a>
                <AddKnowledgeQr lanUrl={know.lanUrl ?? null} />
              </div>
              <div className="border-t pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">Real device</p>
                {deviceSetup}
              </div>
              <div className="flex gap-3 border-t pt-3 text-xs text-zinc-500">
                <a className="underline" href="/results">Results chart</a>
                <button className="underline" onClick={resetLogs}>Clear this history</button>
                <span className="ml-auto">{logs.length} logs</span>
              </div>
            </div>
          </details>
          {/* the real product screen, e.g. on a tablet next to the laptop; same knowledge and history */}
          <a className="rounded-full bg-zinc-900 px-3 py-1 text-white" href="/" target="_blank" rel="noreferrer">User screen ↗</a>
        </div>
      </header>

      {helpBanner}
      {knowledgeToast}


      <main className="grid min-h-0 flex-1 gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_420px]">
        {/* the user's tablet */}
        <section className="flex min-h-0 flex-col">
          <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-hidden rounded-[2.25rem] border-[12px] border-zinc-900 bg-white shadow-2xl">
            <div className="min-h-0 flex-1 overflow-auto">{screen}</div>
          </div>
          <p className="mt-2 text-center text-xs text-zinc-400">{persona.name}&apos;s tablet · Space = the switch (hold works) · ← → = scenes</p>
        </section>

        {/* presenter panel */}
        <aside className="flex min-h-0 flex-col gap-4 overflow-auto pb-4">
          {sc && (
            <div className="rounded-2xl bg-zinc-900 p-4 text-white shadow">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-widest text-zinc-400">
                <span>Scene {scene + 1} of {SCENES.length}</span>
                <span className="flex gap-1">
                  <button className="rounded-full bg-white/10 px-2 py-0.5 hover:bg-white/20 disabled:opacity-30" disabled={scene === 0} onClick={() => applyScene(scene - 1)}>←</button>
                  <button className="rounded-full bg-white/10 px-2 py-0.5 hover:bg-white/20 disabled:opacity-30" disabled={scene === SCENES.length - 1} onClick={() => applyScene(scene + 1)}>→</button>
                </span>
              </div>
              <h2 className="mt-1 text-xl font-bold">{sc.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-zinc-200">{sc.cue}</p>
              {sc.expect && <p className="mt-2 text-sm text-amber-300">Look for: {sc.expect}</p>}
              {sc.phone && (
                <button className="mt-3 w-full rounded-xl bg-white px-3 py-2 text-left text-sm font-semibold text-zinc-900 hover:bg-zinc-100"
                  onClick={() => void sendFromPhone(sc.phone!.action)}>
                  {sc.phone.label}
                </button>
              )}
              {sc.id === "setup" && (
                <a className="mt-3 block w-full rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold text-white hover:bg-white/20" href={setupHref}>
                  Show the setup form →
                </a>
              )}
              {sc.partnerLine && (
                <div className="mt-3 flex flex-col gap-2">
                  {/* the real way: the partner just speaks (Chrome speech recognition) */}
                  <button onClick={toggleListening}
                    className={`w-full rounded-xl px-3 py-2 text-left text-sm font-semibold ${listening ? "bg-emerald-500 text-white" : "bg-white text-zinc-900 hover:bg-zinc-100"}`}>
                    🎤 {listening ? `Listening… ${partnerInfo?.name ?? "the partner"} can speak now` : "Turn on the mic"}
                  </button>
                  {listening && interim && <p className="rounded-lg bg-white/10 px-3 py-1.5 text-sm italic text-zinc-200">“{interim}…”</p>}
                  {/* fallback if the mic or the internet is not cooperating */}
                  <button className="w-full rounded-xl bg-white/10 px-3 py-1.5 text-left text-xs text-zinc-300 hover:bg-white/20 disabled:opacity-50"
                    disabled={mode !== "idle"} onClick={() => void onPartnerSaid(sc.partnerLine!)}>
                    No mic? Send “{sc.partnerLine}” as {partnerInfo?.name ?? "the partner"}
                  </button>
                </div>
              )}
            </div>
          )}
          {!know.demo && (
            <div className="rounded-2xl bg-white p-4 text-sm shadow">
              The scenes use the sample profile (Ahmad). <button className="font-semibold underline" onClick={() => void resetDemo()}>Load it</button> to run the demo.
            </div>
          )}

          {learnedToast && (
            <div className="rounded-2xl bg-emerald-700 px-5 py-3 text-white shadow-lg">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-200">Learned</p>
              <p className="text-lg font-semibold">{learnedToast.label}</p>
              <p className="text-sm">
                Steps to say it: {learnedToast.stepsNow} → <b>{learnedToast.stepsNext}</b>
                {learnedToast.stepsNext === 1 && learnedToast.stepsNow > 1 ? " · now the first option!" : learnedToast.becameShortcut ? " · now a shortcut at the top" : ""}
              </p>
              <p className="text-xs text-emerald-200">Chance it&apos;s next ({learnedToast.context}): {pct(learnedToast.before)} → {pct(learnedToast.after)}</p>
            </div>
          )}

          {sc?.id === "reply" && ragCard}
          {sc?.showProfile && <ProfileCard persona={persona} compact />}
          {sc?.compare && compareCard}

          <VirtualDevice scanMs={scanMs} />

          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="flex items-baseline justify-between">
              <h3 className="font-semibold">Why this order</h3>
              <span className="text-xs text-zinc-400">{history === "day1" && know.demo ? "Day 1: no history" : `${logs.length} past messages`}</span>
            </div>
            <div className="my-2 flex flex-wrap gap-1">
              {chips.map((c) => <span key={c} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">{c}</span>)}
            </div>
            <ul className="flex flex-col gap-1 text-sm">
              {predictions.slice(0, 4).map((p) => (
                <li key={p.id} className="grid grid-cols-[1fr_auto] items-center gap-x-2">
                  <span className="truncate">{shortcutText(fullMenu, persona, p.id).replace(/\?$/, "")}</span>
                  <span className="w-9 text-right text-xs text-zinc-500">{pct(p.p)}</span>
                  <div className="col-span-2 h-1.5 rounded-full bg-zinc-100">
                    <div className="h-1.5 rounded-full bg-amber-400" style={{ width: `${Math.max(2, p.p * 100)}%` }} />
                  </div>
                </li>
              ))}
              {predictions.length === 0 && <li className="text-zinc-400">No history yet, so the menu uses its default order.</li>}
            </ul>
            {learned.length > 0 && (
              <>
                <p className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-400">Learned this scene</p>
                {learnedList(3)}
              </>
            )}
          </div>

          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-semibold">Conversation</h3>
              {micButton}
            </div>
            {interim && <p className="mb-2 text-sm italic text-zinc-500">{interim}…</p>}
            <form onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { void onPartnerSaid(typed.trim()); setTyped(""); } }}>
              <input className="w-full rounded-xl border px-3 py-2 text-sm" placeholder={`Type what ${partnerInfo?.name ?? "the partner"} says + Enter`}
                value={typed} onChange={(e) => setTyped(e.target.value)} />
            </form>
            {turns.length > 0 && (
              <ul className="mt-3 flex max-h-40 flex-col gap-1.5 overflow-auto text-sm">
                {turns.map((t, i) => (
                  <li key={i} className={`max-w-[85%] rounded-2xl px-3 py-1.5 ${t.who === "me" ? "self-end bg-blue-600 text-white" : "self-start bg-zinc-100 text-zinc-800"}`}>
                    {t.text}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {sc?.id !== "reply" && ragCard}
        </aside>
      </main>
    </div>
  );
}
