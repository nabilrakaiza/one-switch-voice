"use client";
/** Browser speech: text-to-speech (speechSynthesis) and speech-to-text (Web Speech API, Chrome). */

export function speak(text: string, onEnd?: () => void) {
  if (typeof window === "undefined" || !window.speechSynthesis) { onEnd?.(); return; }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1;
  const voices = window.speechSynthesis.getVoices();
  const v = voices.find((x) => /en-(GB|SG|AU|US)/.test(x.lang) && /male|daniel|google uk english male/i.test(x.name))
    ?? voices.find((x) => x.lang.startsWith("en"));
  if (v) u.voice = v;
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  window.speechSynthesis.speak(u);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Recognizer = { start: () => void; stop: () => void };

/**
 * Continuous recognition. onFinal fires once per finished partner sentence.
 * Chrome stops after silence, so we auto-restart while active.
 */
export function createRecognizer(
  onFinal: (text: string) => void,
  onInterim?: (text: string) => void,
  lang = "en-US",
  onBlocked?: () => void,   // mic permission denied: stops for good instead of restarting forever
): Recognizer | null {
  if (typeof window === "undefined") return null;
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SR) return null;
  const rec = new SR();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  let active = false;

  rec.onresult = (ev: any) => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) {
        const t = r[0].transcript.trim();
        if (t) onFinal(t);
      } else interim += r[0].transcript;
    }
    onInterim?.(interim);
  };
  rec.onend = () => { if (active) { try { rec.start(); } catch { /* already started */ } } };
  rec.onerror = (ev: any) => {
    if (ev?.error === "not-allowed" || ev?.error === "service-not-allowed") { active = false; onBlocked?.(); }
    // other errors (no-speech, network...): onend will restart
  };

  return {
    start: () => { active = true; try { rec.start(); } catch { /* already started */ } },
    stop: () => { active = false; rec.stop(); },
  };
}
