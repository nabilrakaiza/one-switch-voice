# One-switch talker: starter kit

```
contracts.ts     all message + data formats (also copied to web/src/contracts.ts)
firmware/        ESP32-S3 code + Wokwi circuit (Engineer A), see firmware/README.md
web/             Next.js app (both engineers)
```

## Run the web app
```bash
cd web
npm install
cp .env.example .env.local      # paste an LLM key (optional: works without one, see below)
npm run dev                     # http://localhost:3000   (use Chrome)
```
- **Space** = switch press, **Backspace** = back, **H** = help. You can also click options.
- Header: pick who he's talking with and a **demo time** (07:00, 12:20, ...) to show the menu adapting.
- Partner side: turn on the mic (Chrome) or type what the partner said + Enter.
- `/results`: bar chart for the pitch (letter scanning vs fixed menu vs adaptive menu).

**Without an LLM key** it still works: sender mode speaks the menu sentence with persona details filled in,
and receiver mode suggests what he answered before to similar questions (RAG) plus Yes / No / Not sure.

## Connect the device
- Wokwi: set the same `DEVICE_ID` in `sketch.ino` and in the app header, start the simulation, click **MQTT**.
- Real board at the booth: plug in USB, click **USB** (Chrome / Edge), choose the port. No WiFi needed.

## Who works where
| Engineer A (device + scanning) | Engineer B (intelligence) |
|---|---|
| `firmware/*` | `src/lib/ranking.ts` (adaptive menu + shortcuts) |
| `src/lib/device.ts` (keyboard / MQTT / Web Serial) | `src/lib/rag.ts` (TF-IDF retrieval) |
| `src/components/Scanner.tsx` | `src/app/api/replies`, `src/app/api/phrase` (LLM prompts) |
| scanning timer + layout in `src/app/page.tsx` | `src/data/menu.json`, `persona.json`, `scripts/*` |

## Data + evaluation
```bash
npm run gen-logs   # regenerate src/data/logs.json from the routines in scripts/gen-logs.ts
npm run eval       # replays the last 3 days, prints the table, writes src/data/eval.json (used by /results)
```
Current numbers with the placeholder persona: adaptive menu **2.6 s** per message vs **6.1 s** fixed menu
vs **~168 s** letter scanning; a predicted shortcut was right **67%** of the time.
When the pitcher's persona is ready: edit `persona.json` + the ROUTINE / REPLIES lists, then re-run both scripts.

## Tuning
`src/lib/ranking.ts` > `TUNING` (time window, partner and previous-need boosts) and `SHORTCUT_THRESHOLD` in contracts.

## Not done yet (good next steps)
- Spell mode for "Something else" in sender mode
- Prefetching the next menu level / LLM phrasing while scanning
- Testing MQTT end to end with Wokwi (written to the contract, not run here)
