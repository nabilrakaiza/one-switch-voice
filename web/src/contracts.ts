/**
 * contracts.ts
 * The single source of truth for every message and data shape in the project.
 * Both engineers code against this file. Change it only after telling the team.
 */

/* =====================================================================
 * 1. TRANSPORT (ESP32 <-> web app)
 * ---------------------------------------------------------------------
 * Format: newline-delimited JSON. One message per line, ending in "\n".
 *
 * Wokwi simulation  -> MQTT over WiFi, public broker (broker.hivemq.com)
 *   device -> app : topic  "aac/dev1/events"
 *   app -> device : topic  "aac/dev1/cmd"
 *   (web app connects with mqtt.js to wss://broker.hivemq.com:8884/mqtt)
 *
 * Real board at the booth -> USB Web Serial, 115200 baud, same JSON lines.
 *
 * Keyboard fallback (no device): Space = select, Backspace = back, H = help
 * ===================================================================== */

/** Device -> app. The ESP32 decides press vs hold; the app never sees raw button states. */
export type DeviceEvent =
  | { ev: "hello"; fw: string }        // sent once on boot / reconnect, e.g. {"ev":"hello","fw":"0.1"}
  | { ev: "select" }                   // short press (< 1.5 s)
  | { ev: "back" }                     // hold 1.5 s to 4 s, sent on release
  | { ev: "help" }                     // hold >= 4 s, sent the moment 4 s is reached; device starts alarm itself
  | { ev: "help_clear" }               // any press while the alarm is on; device stops alarm itself
  | { ev: "speed"; ms: number };       // encoder turned; scan step in ms, clamped 600..2000, steps of 100

/** App -> device. */
export type AppCommand =
  | { cmd: "flag"; up: boolean }       // servo: up = 90 deg, down = 0 deg
  | { cmd: "led"; mode: LedMode }
  | { cmd: "tick" }                    // short click on passive buzzer, sent on every scan step
  | { cmd: "help_clear" };             // caregiver cleared the alarm from the app

/**
 * LED colours (the device owns the mapping):
 *   idle      -> off
 *   scanning  -> blue
 *   listening -> green   (mic is on: also tells the partner they are being heard)
 *   waiting   -> yellow  (user wants to talk, flag is up)
 *   help      -> red, blinking (device sets this itself on help)
 */
export type LedMode = "idle" | "scanning" | "listening" | "waiting" | "help";

/* =====================================================================
 * 2. MENU (sender mode tree)  file: data/menu.json  -> MenuNode[] (the top level)
 * ===================================================================== */

export interface MenuNode {
  id: string;            // dot path, unique: "drink", "drink.coffee", "drink.coffee.usual"
  label: string;         // shown on screen, max ~3 words: "The usual"
  utterance?: string;    // leaves only: base sentence, may contain {slots}
                         // e.g. "Could I have {usual_coffee} please?"
  children?: MenuNode[]; // categories only; a node has utterance OR children, never both
}
// "Back" is NOT in menu.json: the engine adds it to every list.
// "Something else" is added to receiver-mode reply lists (jumps to the sender menu).

/* =====================================================================
 * 3. SCAN OPTIONS  (the hand-off between Engineer B and Engineer A)
 * ---------------------------------------------------------------------
 * B's engine produces ScanOption[]; A's scanner renders and highlights it,
 * and reports the chosen option back via onSelect(option).
 * The scanner knows nothing about menus, ranking or LLMs.
 * ===================================================================== */

export type ScanKind =
  | "shortcut"        // predicted leaf promoted to the top: "Coffee, the usual?"
  | "category"        // opens children
  | "leaf"            // speaks a sentence
  | "reply"           // receiver mode suggestion
  | "something_else"  // jumps to sender menu root (from receiver mode)
  | "spell"           // spell mode: "Spell it" entry, letter rows, letters, space/delete, speak
  | "word"            // spell mode: predicted completion of the current word (text = the word)
  | "sentence"        // spell mode: predicted full message, speaks right away (text = the sentence)
  | "back";

export interface ScanOption {
  key: string;        // unique within the list, used for React keys
  kind: ScanKind;
  label: string;      // what the scanner shows
  nodeId?: string;    // for shortcut / category / leaf
  text?: string;      // for reply, and for shortcut/leaf once the sentence is ready
}

/** Max options per list incl. shortcuts, excl. back / something_else: keeps scans short. */
export const MAX_OPTIONS = 8;
export const MAX_SHORTCUTS = 2;
export const SHORTCUT_THRESHOLD = 0.2;

/* =====================================================================
 * 4. CONTEXT + LOG  file: data/logs.json -> LogEntry[]
 * Every spoken message creates one entry. Ranking and RAG read these.
 * ===================================================================== */

/** morning 05-11, afternoon 11-17, evening 17-21, night 21-05 (local time) */
export type TimeBucket = "morning" | "afternoon" | "evening" | "night";

export interface Context {
  timeBucket: TimeBucket;   // for display / prompts
  hour: number;             // 0-23.99 local, used by ranking (time-of-day kernel)
  partner: string | null;   // "nurse", "daughter", "physio", ... chosen in the app header, null = unknown
  prevIntent: string | null; // nodeId of the previous send-mode leaf, if any
}

export interface LogEntry {
  id: string;               // uuid
  ts: string;               // ISO local time, "2026-11-28T07:05:00"
  mode: "send" | "reply";
  context: Context;
  path: string[];           // send mode: node ids root -> leaf; reply mode: []
  partnerSaid: string | null; // reply mode: transcript of the partner; send mode: null
  text: string;             // the sentence actually spoken
  steps: number;            // total scan steps until done (the metric)
  presses: number;          // total selects
  durationMs: number;
}

/* =====================================================================
 * 5. PERSONA  file: data/persona.json
 * ===================================================================== */

export interface Persona {
  name: string;
  summary: string;          // 2-3 sentences: condition, what they can move, how they like to talk
  styleNotes: string;       // e.g. "short, polite, a bit of dry humour, says 'lah' with family"
  people: { id: string; name: string; relation: string }[]; // ids match Context.partner
  facts: PersonaFact[];
  items?: CustomItem[];     // their own menu items ("Milo", "Mahjong with friends"), added in setup or from a phone
}

/** A personal menu item, shown in its category next to the built-in ones (id: "drink.my.milo"). */
export interface CustomItem {
  id: string;
  category: CustomCategory;
  label: string;            // what the scanner shows: "Milo"
  utterance: string;        // what is spoken: "Could I have a Milo please?"
}
export type CustomCategory = "drink" | "eat" | "activity" | "people";

export interface PersonaFact {
  id: string;
  text: string;             // one fact per entry: "Takes kopi o kosong every morning"
  slot?: { key: string; value: string }; // fills {key} in utterances: { key: "usual_coffee", value: "a kopi o kosong" }
  tags?: string[];          // "food", "medical", "family", "routine"
}

/** Live knowledge: set up on /setup, added to mid-run from /add (any phone on the same WiFi). */
export interface Knowledge {
  persona: Persona | null;  // null = not set up yet, the app sends you to /setup
  demo: boolean;            // true = the Ahmad demo persona (uses the seed logs)
  profileId: string;        // new id per setup, so each person's logs are kept apart
  version: number;          // +1 on every change, the app polls it
  updatedAt: string;
  lastChange?: string;      // human-readable, e.g. 'Added fact: "Physio moved to Wednesdays"'
}

/** POST /api/knowledge */
export type KnowledgeAction =
  | { action: "setup"; persona: Persona }
  | { action: "loadDemo" }
  | { action: "addFact"; text: string }
  | { action: "setSlot"; key: string; value: string }
  | { action: "addPerson"; name: string; relation: string }
  | { action: "addItem"; category: CustomCategory; label: string; utterance?: string }
  | { action: "removeItem"; id: string }
  | { action: "removeFact"; id: string }
  | { action: "removePerson"; id: string }
  | { action: "reset" };

/** GET /api/knowledge and every POST answer */
export interface KnowledgeResponse extends Knowledge {
  lanUrl: string | null;    // http://192.168.x.x:3000 for the QR code, null if not on a network
  error?: string;
}

/* =====================================================================
 * 6. RAG
 * Two in-memory collections, cosine similarity, no vector DB.
 * ===================================================================== */

export interface RagDoc {
  id: string;
  source: "fact" | "exchange";
  text: string;             // fact: fact.text | exchange: 'Partner: "<partnerSaid>" -> Me: "<text>"'
  embedText?: string;       // what gets embedded (exchange: just the partner's question), defaults to text
}

export const RAG_TOP_K = 5;

/* =====================================================================
 * 7. LLM I/O  (always ask for JSON, validate, fall back on failure)
 * ===================================================================== */

/** Receiver mode: POST /api/replies */
export interface RepliesRequest {
  partnerSaid: string;
  recentTurns: { who: "partner" | "me"; text: string }[]; // last 6 turns max
  context: Context;
  pastExchanges: { partnerSaid: string; text: string; partner: string | null }[]; // reply-mode logs, last 300 max; server retrieves top-k
}
export interface RepliesResponse {
  replies: { text: string }[]; // exactly 5, most likely first, max 12 words each, in the user's voice
  // Who is speaking, only when their words make it clear ("Hi Pa" -> the daughter). null = no evidence, keep the current partner.
  speaker?: { id: string; reason: string } | null;
}
// Fallback if the LLM fails or takes > 4 s: ["Yes", "No", "Not sure", "Can you repeat that?", "Give me a moment"]

/** Spell mode: POST /api/complete  (word + sentence prediction while spelling) */
export interface CompleteRequest {
  text: string;             // everything typed so far, may end mid-word ("i want to see dr li")
  context: Context;
  recentTurns: { who: "partner" | "me"; text: string }[]; // last 6 turns max
}
export interface CompleteResponse {
  words: string[];          // up to 3 completions of the last partial word (or next words if text ends with a space)
  sentence: string | null;  // full message starting with the typed words, only once 2+ words are typed
}
// Fallback: local prefix matches from lib/spell.ts, no sentence.

/** Sender mode: POST /api/phrase  (turn a chosen leaf into a natural sentence) */
export interface PhraseRequest {
  nodeId: string;
  baseUtterance: string;    // slots already filled from persona facts
  context: Context;
}
export interface PhraseResponse {
  text: string;             // one sentence, addressed to the partner if known
}
// Fallback: speak baseUtterance as is.
