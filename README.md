# One-Switch Voice

**A talking device for people who can only press one button.**

People with late-stage ALS, locked-in syndrome or severe cerebral palsy often keep just one reliable movement: a finger twitch, a head tap, a blink on a sensor. Classic one-switch AAC (augmentative and alternative communication) makes them scan the alphabet letter by letter, so a simple *"Could I have some water?"* can take three minutes.

One-Switch Voice fixes this with an adaptive menu and AI prediction. It learns what the user usually says at that time of day and to that person, so the most likely message is often **the first thing highlighted**.

> Built at **What the Hack 2026** (SUTD), Human Intelligence track.

<!-- TODO: demo GIF or video here (press -> menu -> spoken sentence) -->

## How fast is it?

Replaying 43 messages from the last 3 days of a simulated user's week, at 1 second per scan step:

| Method | Avg time per message |
|---|---|
| Letter-by-letter scanning | ~168 s |
| Fixed phrase menu | 6.1 s |
| **One-Switch Voice (adaptive)** | **2.6 s** |

The predicted shortcut was the right message **67%** of the time. These numbers come from a synthetic persona and routine (`web/scripts/`), not real users yet.

## What it does

**Saying something (sender mode)**
- One press starts. Options are highlighted one at a time and a second press picks one.
- The top of the menu shows up to 2 **predicted shortcuts**, ranked by time of day, who they're talking to and what they just asked for.
- An LLM turns the picked phrase into a natural sentence in the user's own voice, then the app speaks it aloud.
- A **safety guard** blocks the AI from adding symptoms, body parts or people's names that weren't there. Health and bathroom requests are always spoken exactly as picked.

**Answering someone (receiver mode)**
- The partner talks (speech-to-text in Chrome) or types.
- The app suggests replies based on what the user answered to similar questions before (TF-IDF retrieval) plus LLM suggestions, with Yes / No / Not sure always available.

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
    UI --> RAG[Reply retrieval]
    UI --> SPELL[Spell + prediction]
    UI --> TTS[Speech out]
    STT[Partner speech in] --> UI
  end

  FW <-->|"JSON over USB Web Serial<br/>or MQTT over WiFi"| UI
  App -->|"/api/phrase, /api/replies, /api/complete"| LLM[Gemini Flash-Lite]
```

The device and app talk in newline-delimited JSON (`{"ev":"select"}`, `{"cmd":"flag","up":true}`), defined once in [`contracts.ts`](contracts.ts). At a booth or a bedside it runs over **USB with no WiFi**. MQTT is there for remote testing and the Wokwi simulator.

### Adaptive ranking

Every past message gets a weight, and options are sorted by their total weight:

```
weight = recency × time-of-day match × (1 + same partner + same previous need)
         exp(-age/7d)   gaussian, σ = 45 min    +1.0           +1.5
```

So their usual coffee floats up around 7am with the morning helper, *"I'm in some pain"* floats up when the physio is there, and *"thank you"* floats up right after a request. If an option scores above 20% it becomes a shortcut at the very top.

### Works without AI

With no API key (or no internet) everything still works. Phrases are spoken with persona details filled in, replies come from local retrieval, and spell mode uses local prediction. The LLM makes it nicer, not possible.

## Tech stack

| Part | Tech |
|---|---|
| Device | ESP32-S3, Arduino core 3.x, PubSubClient, ArduinoJson, raw LEDC servo control |
| Simulation | Wokwi |
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Device link | Web Serial API, MQTT over WebSockets (HiveMQ) |
| AI | Gemini 3.5 Flash-Lite through the OpenAI-compatible API (~1 to 2 s per call) |
| Speech | Web Speech API (speech synthesis + recognition) |

## Run it

```bash
cd web
npm install
cp .env.example .env.local   # optional: add a Gemini API key
npm run dev                  # http://localhost:3000, use Chrome
```

- **Space** = switch press, **Backspace** = back, **H** = help. You can also click options.
- In the header, pick who they're talking with and a demo time (07:00, 12:20, ...) to watch the menu adapt.
- `/results` shows the speed comparison chart.

**Connect the device**
- **Simulator:** open the circuit in Wokwi (see [`firmware/README.md`](firmware/README.md)), match the `DEVICE_ID`, press play, then click **MQTT** in the app.
- **Real board:** plug in USB, click **USB** in the app (Chrome or Edge) and pick the port.

**Re-run the evaluation**
```bash
npm run gen-logs   # regenerate a week of synthetic history
npm run eval       # replay the last 3 days, writes src/data/eval.json
```

## Project layout

```
contracts.ts        message + data formats shared by device and app
firmware/           ESP32-S3 sketch, Wokwi circuit, wiring notes
web/src/app/        UI (page.tsx) and API routes (phrase, replies, complete)
web/src/lib/        ranking, retrieval, spell prediction, safety guard, device link, speech
web/src/data/       menu, persona, usage logs, eval results
web/scripts/        synthetic log generator + evaluation
```

## What's next

- Test with real AAC users and their caregivers, and replace the synthetic persona with real (consented, local) history.
- Prefetch the next menu level and LLM phrasing while the user is still scanning.
- Run a small on-device or local model so nothing personal leaves the room.

## Team

Built by a team of 3 at What the Hack 2026.
