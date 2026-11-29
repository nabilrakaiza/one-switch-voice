# One-Switch Voice

**A talking device for people who can only press one button.**

People with late-stage ALS, locked-in syndrome or severe cerebral palsy often keep just one reliable movement: a finger twitch, a head tap, a blink on a sensor. Classic one-switch AAC (augmentative and alternative communication) makes them scan the alphabet letter by letter, so a simple *"Could I have some water?"* can take three minutes.

One-Switch Voice fixes this with an adaptive menu and AI prediction. It learns what the user usually says at that time of day and to that person, so the most likely message is often **the first thing highlighted**.

> Built at **What the Hack 2026** (SUTD), Human Intelligence track.

[![Watch the demo on YouTube](https://img.youtube.com/vi/oJOvlbH4TZM/hqdefault.jpg)](https://www.youtube.com/watch?v=oJOvlbH4TZM)

▶ **[Watch the demo video](https://www.youtube.com/watch?v=oJOvlbH4TZM)**

## How fast is it?

Replaying 43 messages from the last 3 days of a simulated user's week, at 1 second per scan step:

| Method | Avg time per message |
|---|---|
| Letter-by-letter scanning | ~168 s |
| Fixed phrase menu | 6.1 s |
| **One-Switch Voice (adaptive)** | **2.6 s** |

The predicted shortcut was the right message **67%** of the time. These numbers come from a synthetic persona and routine (`web/scripts/`), not real users yet.

## What it does

**Two screens**
- **`/` is the product**: what the person using the switch sees on their tablet. Big, clean, nothing else. Family and carers reach setup, pairing the switch and adding knowledge through **Profile & setup**.
- **`/demo` is for judges**: the same screen in a tablet frame, next to a **simulated device** (LED, servo flag, buzzer, speed knob, big switch) that follows the firmware's timings, plus panels that show the learning: a "Learned" toast with the before/after chance, a Day 1 / After 1 week toggle, why the menu is in this order, and the speed against letter scanning.
- Both read the same knowledge and history, so you can run `/demo` on the laptop and `/` on a tablet side by side.

**Getting started for anyone (setup + live knowledge)**
- The first screen asks **who this is for**: their name, how they talk, the people around them, their usuals (usual coffee, lunch, music...), **as many favourites and phrases as you like** ("a Milo", "play mahjong", "Could you open the window?") and anything else. Only the name is required. Or load the demo person in one click.
- Each favourite becomes **its own menu option** in its category, and the adaptive ranking learns it like any built-in item. When a category gets too full, the menu shows the 7 most likely plus "More…", so nothing is dropped.
- While it runs, **anyone nearby can add knowledge from their phone**: scan the QR code on the main screen and type "Physio moved to Wednesdays" or add a new night nurse. The app picks it up within 3 seconds.
- The LLM sorts what people type: "She prefers teh tarik now" updates her usual coffee, "She loves soya bean milk" adds a new drink to the menu, and "Physio moved to Wednesdays" stays a note.
- Everything stays in one file on the laptop (`web/.data/knowledge.json`).

**Saying something (sender mode)**
- One press starts. Options are highlighted one at a time and a second press picks one.
- The top of the menu shows up to 2 **predicted shortcuts**, ranked by time of day, who they're talking to and what they just asked for.
- An LLM turns the picked phrase into a natural sentence in the user's own voice, then the app speaks it aloud.
- A **safety guard** makes sure the spoken sentence means exactly what was picked. It blocks added symptoms, body parts or other people's names, and catches **meaning drift**: every key word must survive ("iced", "tired", the dish) and at most one new word may appear, so a strong style like "mixes in Hokkien" can't turn "iced coffee" into "iced coffee, no sugar". Anything rejected is spoken as the plain menu sentence. Health and bathroom requests are always spoken exactly as picked. `npm run eval-phrase` checks every menu sentence for 3 different personas.

**Answering someone (receiver mode)**
- The partner talks (speech-to-text in Chrome) or types.
- The app suggests replies based on what the user answered to similar questions before (**vector RAG**, see below) plus LLM suggestions, with Yes / No / Not sure always available.

**Spelling anything else (spell mode)**
- Letter rows are ordered by frequency (ETAOIN first), so common letters take fewer steps.
- 3 prediction slots fill instantly from a local word list and the user's personal vocabulary (names, foods, places), then get upgraded in place by the LLM.
- After 2 words, the top slot becomes a **full predicted sentence** that's spoken on select.

**The hardware**
- ESP32-S3 with a big switch, plus a swappable sensor port (touch, tilt, knock) for whatever movement the user still has.
- Tap = select, hold 1.5 s = back (with a chirp so they know), hold 4 s = **help alarm** (red light, buzzer, flag up).
- A servo **flag** raises when they want to talk, so people in the room know to look.
- A rotary encoder sets the scan speed. An RGB LED shows the state (scanning, listening, waiting).

## Architecture

```mermaid
flowchart LR
  subgraph Device["ESP32-S3 device"]
    SW[Switch / sensor] --> FW[Firmware]
    ENC[Speed knob] --> FW
    FW --> FLAG[Servo flag]
    FW --> LED[RGB LED + buzzers]
  end

  subgraph App["Next.js web app (laptop / tablet)"]
    UI[Scanner UI] --> RANK[Adaptive ranking]
    UI --> RAG["Vector RAG<br/>(local embeddings + Orama)"]
    UI --> SPELL[Spell + prediction]
    UI --> TTS[Speech out]
    STT[Partner speech in] --> UI
  end

  FW <-->|"JSON over USB Web Serial<br/>or MQTT over WiFi"| UI
  App -->|"/api/phrase, /api/replies, /api/complete"| LLM[Gemini Flash-Lite]
  PHONE["Caregiver's phone<br/>(/add page)"] -->|"/api/knowledge"| App
```

The device and app talk in newline-delimited JSON (`{"ev":"select"}`, `{"cmd":"flag","up":true}`), defined once in [`contracts.ts`](contracts.ts). At a booth or a bedside it runs over **USB with no WiFi**. MQTT is there for remote testing and the Wokwi simulator.

### Adaptive ranking

Every past message gets a weight, and options are sorted by their total weight:

```
weight = recency × time-of-day match × (1 + same partner + same previous need)
         exp(-age/7d)   gaussian, σ = 45 min    +1.0           +1.5
```

So their usual coffee floats up around 7am with the morning helper, *"I'm in some pain"* floats up when the physio is there, and *"thank you"* floats up right after a request. If an option scores above 20% it becomes a shortcut at the very top.

### Vector RAG (on-device)

When the partner asks something, the app looks up how the user answered **similar** questions before and gives those to the LLM (and uses them directly if there's no LLM).

- **Embeddings:** all-MiniLM-L6-v2 runs locally through transformers.js (384 dimensions, ~23 MB, ~2 ms per query on a laptop CPU). Nothing the partner says leaves the machine.
- **Vector database:** [Orama](https://orama.com), in-process inside the Next.js server, with **hybrid search** (70% vector, 30% BM25 keyword) so names and exact phrases still count.
- Past questions are embedded once and cached to disk. If the model can't load, it falls back to TF-IDF automatically.

It matches meaning, not just words. On reworded partner questions (`npm run compare-rag`), the right past answer comes out on top **6 of 7** times, vs **2 of 7** with TF-IDF:

| Partner says | Finds the past exchange |
|---|---|
| "Does anything hurt?" | "Any pain today?" |
| "Shall we do your physio?" | "Ready to start the exercises?" |
| "Feeling tired, ready for bed?" | "Do you want to sleep now?" |

### Works without AI

With no API key (or no internet) everything still works. Phrases are spoken with persona details filled in, replies come from local vector retrieval, and spell mode uses local prediction. The LLM makes it nicer, not possible.

## Tech stack

| Part | Tech |
|---|---|
| Device | ESP32-S3, Arduino core 3.x, PubSubClient, ArduinoJson, raw LEDC servo control |
| Simulation | Wokwi |
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Device link | Web Serial API, MQTT over WebSockets (HiveMQ) |
| AI | Gemini 3.5 Flash-Lite through the OpenAI-compatible API (~1 to 2 s per call) |
| Retrieval | transformers.js (all-MiniLM-L6-v2, local), Orama vector database, hybrid search |
| Speech | Web Speech API (speech synthesis + recognition) |

## Run it

```bash
cd web
npm install
cp .env.example .env.local   # optional: add a Gemini API key
npm run dev                  # http://localhost:3000 (user screen), /demo (for judges), use Chrome
```

- The first time, you land on **setup**: fill in the person, or click "Load the demo person" (Ahmad, with a week of history). Setup takes you back to the screen you came from.
- **Space** works like the switch: tap = select, hold 1.5 s = back, hold 4 s = help. You can also click options.
- On `/demo`, the scenes set who they're talking with and the time; **Controls** lets you change them by hand.
- **+ Add knowledge** shows a QR code for `/add`. Phones need to be on the same WiFi (a phone hotspot works).
- **Edit setup** changes the person later. Each person keeps their own history.
- `/results` shows the speed comparison chart.

**Run the scripted demo**
- Open http://localhost:3000/demo in Chrome and click **↺ Reset demo**. It clears everything and opens the setup form, where you click *Load the demo person* (or fill it in).
- Step through the 7 scenes with the header buttons or the **← →** keys: Setup, Day 1, Family teaches it (a phone changes his favourite snack to banana), It learns (8 steps, then 3, then the first option), One week later (Day 1 vs a week of use, side by side), Someone asks, Help. The dark card on the right says what to do and what to look for.
- Every scene starts clean on a fixed demo date, so it plays out the same way every time. Refreshing the page restarts the current scene.
- **User screen ↗** (top right) opens `/`, only what Ahmad's tablet shows, with a Profile & setup screen for carers.
- Speed: **▲ Faster / ▼ Slower** on the simulated device, or the **↑ ↓** keys.

**Connect the device**
- **Simulator:** open the circuit in Wokwi (see [`firmware/README.md`](firmware/README.md)), match the `DEVICE_ID`, press play, then click **MQTT** in the app.
- **Real board:** plug in USB, click **USB** in the app (Chrome or Edge) and pick the port.

**Re-run the evaluation**
```bash
npm run gen-logs   # regenerate a week of synthetic history
npm run eval       # replay the last 3 days, writes src/data/eval.json
npm run compare-rag  # TF-IDF vs vector retrieval on reworded questions
```

The first run downloads the embedding model (~23 MB) into `web/.cache/`. Do this once before going offline.

## Project layout

```
contracts.ts        message + data formats shared by device and app
firmware/           ESP32-S3 sketch, Wokwi circuit, wiring notes
web/src/app/        UI (page.tsx), setup/, add/ (phone page), API routes (phrase, replies, complete, knowledge)
web/src/lib/        ranking, knowledge store, vector store + TF-IDF fallback, spell prediction, safety guard, device link, speech
web/src/data/       menu, persona, usage logs, eval results
web/scripts/        synthetic log generator, evaluation, RAG comparison
```

## What's next

- Test with real AAC users and their caregivers, and replace the synthetic persona with real (consented, local) history.
- Prefetch the next menu level and LLM phrasing while the user is still scanning.
- Run a small on-device or local model so nothing personal leaves the room.
- A PIN or approval step on the phone page (today anyone on the same WiFi can add knowledge).

## Team

Built by a team of 3 at What the Hack 2026.
