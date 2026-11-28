import evalJson from "@/data/eval.json";

type Summary = {
  messages: number; secPerStep: number; shortcutHitRate: number;
  letter: { steps: number; selections: number };
  fixed: { steps: number; selections: number };
  adaptive: { steps: number; selections: number };
};

export default function Results() {
  const s = (evalJson as { summary: Summary }).summary;
  const bars = [
    { name: "Letter-by-letter scanning", v: s.letter.steps, p: s.letter.selections, c: "bg-zinc-400" },
    { name: "Fixed menu", v: s.fixed.steps, p: s.fixed.selections, c: "bg-sky-400" },
    { name: "Our adaptive menu", v: s.adaptive.steps, p: s.adaptive.selections, c: "bg-amber-500" },
  ];
  const max = Math.max(...bars.map((b) => b.v));
  return (
    <main className="mx-auto max-w-3xl p-10">
      <h1 className="text-3xl font-bold">Time to say one message</h1>
      <p className="mt-2 text-zinc-600">
        Average over {s.messages} real-routine messages, replayed with only past data. One scan step = {s.secPerStep}s.
      </p>
      <div className="mt-8 flex flex-col gap-6">
        {bars.map((b) => (
          <div key={b.name}>
            <div className="mb-1 flex justify-between text-sm">
              <span className="font-semibold">{b.name}</span>
              <span>{(b.v * s.secPerStep).toFixed(1)} s · {b.p.toFixed(1)} presses</span>
            </div>
            <div className="h-8 rounded bg-zinc-100">
              <div className={`h-8 rounded ${b.c}`} style={{ width: `${Math.max(1.5, (b.v / max) * 100)}%` }} />
            </div>
          </div>
        ))}
      </div>
      <p className="mt-8 text-lg">
        <b>{(s.letter.steps / s.adaptive.steps).toFixed(0)}x</b> faster than spelling,{" "}
        <b>{(s.fixed.steps / s.adaptive.steps).toFixed(1)}x</b> faster than a fixed menu.{" "}
        A predicted shortcut at the top was right <b>{Math.round(s.shortcutHitRate * 100)}%</b> of the time.
      </p>
      <p className="mt-4 text-sm text-zinc-500">
        Note: menus only cover pre-set needs; spelling can say anything. That is why both stay available.
      </p>
      <a className="mt-6 inline-block underline" href="/">Back to app</a>
    </main>
  );
}
