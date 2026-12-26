const USD_PER_M: Readonly<Record<string, { input: number; output: number }>> = {
  "anthropic/claude-sonnet-5.5": { input: 2.5, output: 10 },
  "anthropic/claude-haiku-5.5": { input: 0.125, output: 0.5 },
};
const DEAREST_ROUTE = 1.1;
const CHARS_PER_TOKEN = 2;

export function stoppedCostUsd(body: unknown): number | null {
  if (typeof body !== "string") return null;
  let sent: { model?: unknown; max_tokens?: unknown };
  try { sent = JSON.parse(body) as typeof sent; } catch { return null; }
  const price = typeof sent?.model === "string" && Object.hasOwn(USD_PER_M, sent.model) ? USD_PER_M[sent.model] : null;
  if (!price || typeof sent.max_tokens !== "number" || !(sent.max_tokens > 0) || body.includes("\"image_url\"")) return null;
  return DEAREST_ROUTE * (Math.ceil(body.length / CHARS_PER_TOKEN) * price.input + sent.max_tokens * price.output) / 1_000_000;
}
