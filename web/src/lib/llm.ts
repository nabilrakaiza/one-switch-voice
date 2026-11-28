/**
 * Minimal LLM client for any OpenAI-compatible chat endpoint
 * (OpenAI, Gemini's OpenAI-compatible endpoint, Groq, OpenRouter, ...).
 *
 * .env.local:
 *   LLM_API_KEY=...
 *   LLM_BASE_URL=https://api.openai.com/v1        (default)
 *   LLM_MODEL=gpt-4o-mini                         (any fast model)
 */
export async function chatJson<T>(system: string, user: string, timeoutMs = 4000): Promise<T | null> {
  const key = process.env.LLM_API_KEY;
  if (!key) return null;
  const base = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = process.env.LLM_MODEL || "gpt-4o-mini";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok) {
      console.error("LLM error", res.status, await res.text());
      return null;
    }
    const data = await res.json();
    const content: string = data.choices?.[0]?.message?.content ?? "";
    const json = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
    return JSON.parse(json) as T;
  } catch (e) {
    console.error("LLM call failed", e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
