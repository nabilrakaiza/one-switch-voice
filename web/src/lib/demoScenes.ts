/**
 * The scripted demo, told as Ahmad's first week: set up, day 1, the family teaches it,
 * it learns his habits, a week later, someone asks him something, help.
 * One click per scene sets the time, partner and history and starts that scene from a
 * clean session, so every rehearsal behaves the same.
 *
 * Demo times use a fixed date (the day after the simulated week in data/logs.json), so
 * recency weights, and so the menu order, never drift between rehearsal and stage.
 * The step counts in the cues were checked against the ranking with that date.
 */
import type { KnowledgeAction } from "@/contracts";

export const DEMO_DATE = { year: 2026, month: 10, day: 28 }; // 28 Nov 2026 (month is 0-based)

export type Scene = {
  id: string;
  title: string;          // short, shown in the stepper
  history: "week" | "day1";
  time: string;           // a time preset value: hours as a decimal, "7" = 07:00, "10" = 10:00
  partner: string;        // persona person id
  cue: string;            // what the presenter does / says
  expect?: string;        // what the audience should see
  partnerLine?: string;   // one click makes the partner say this
  phone?: { label: string; action: KnowledgeAction }; // one click does what a family member's phone would
  showProfile?: boolean;
  compare?: boolean;      // show Day 1 vs one week later, side by side
};

export const SCENES: Scene[] = [
  {
    id: "setup", title: "Setup", history: "day1", time: "7", partner: "maria", showProfile: true,
    cue: "Ahmad is 58 and has ALS. He can only press one switch with his right thumb. His family fills in who he is once: people, routine, favourites.",
    expect: "Everything here makes the menu sound like him.",
  },
  {
    id: "day1", title: "Day 1", history: "day1", time: "7", partner: "maria",
    cue: "His first morning. Maria asks if he wants coffee. Press once, then Drink › Coffee › The usual.",
    expect: "Nothing learned yet: a plain menu, three levels deep. It still says his usual “kopi o kosong”, from the setup.",
  },
  {
    id: "family", title: "Family teaches it", history: "week", time: "10", partner: "maria",
    phone: { label: "📱 Nurul's phone: “Papa likes bananas now”", action: { action: "setSlot", key: "usual_snack", value: "a banana" } },
    cue: "Nurul learns her father now prefers bananas. She sends it from her phone (scan the QR, or click below). Then press once and open Eat.",
    expect: "“Snack · kueh lapis” becomes “Snack · banana”. No retraining, a few seconds.",
  },
  {
    id: "habit", title: "It learns", history: "week", time: "10", partner: "maria",
    cue: "Mid-morning, Ahmad asks for a banana: Eat › Snack. Then ask again the same way.",
    expect: "Steps to say it: 8, then 3, then it is the first option on the screen.",
  },
  {
    id: "week", title: "One week later", history: "week", time: "7", partner: "maria", compare: true,
    cue: "Same morning, same helper, one week later. Press once.",
    expect: "His usual coffee is the first option: one press instead of three levels.",
  },
  {
    id: "reply", title: "Someone asks", history: "week", time: "19.3", partner: "nurul",
    partnerLine: "Pa, how did today go?",
    cue: "Evening, Nurul visits. Turn on the mic below and Nurul asks out loud: “Pa, how did today go?” Then pick a reply.",
    expect: "His past answers to “Hi Pa, how was your day?” come first, even though the words are different.",
  },
  {
    id: "help", title: "Help", history: "week", time: "19.3", partner: "nurul",
    cue: "Hold the switch for 4 seconds. Then tap once to clear.",
    expect: "Alarm, red light and the flag go up. It works even if the laptop is off.",
  },
];
