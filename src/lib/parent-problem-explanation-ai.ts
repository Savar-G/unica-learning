import { aiClient } from "@/lib/ai-client";
import type { AiUsageTag } from "@/lib/ai-usage";
import { EXPLANATION_MAX_BYTES, EXPLANATION_MAX_TOKENS, EXPLANATION_MODEL, type ExplanationClientFactory } from "@/lib/parent-problem-explanation";

export function explanationAiClient(env: Readonly<Record<string, string | undefined>> = process.env,
  base: typeof globalThis.fetch = globalThis.fetch, usage?: AiUsageTag): ExplanationClientFactory {
  return beforeAttempt => {
    if (usage && usage.feature !== "explain") return null;
    let cost: number | null = null;
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (typeof init?.body !== "string") throw new Error("explanation_body");
      const body = JSON.parse(init.body);
      if (body.model !== EXPLANATION_MODEL || body.max_tokens !== EXPLANATION_MAX_TOKENS || body.stream !== false
        || body.reasoning?.effort !== "low" || body.provider?.require_parameters !== true) throw new Error("explanation_bounds");
      const text = JSON.stringify({ ...body, provider: { ...body.provider, only: ["anthropic"], allow_fallbacks: false,
        max_price: { prompt: 1, completion: 3, request: 0 } }, usage: { include: true } });
      if (Buffer.byteLength(text, "utf8") > EXPLANATION_MAX_BYTES) throw new Error("explanation_input_limit");
      const response = await base(url, { ...init, body: text });
      try {
        const data = JSON.parse(await response.clone().text());
        const usage = data.usage;
        if (data.model === EXPLANATION_MODEL && usage && typeof usage.cost === "number" && Number.isFinite(usage.cost)
          && usage.cost >= 0 && Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens >= 0
          && Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens >= 0) {
          const micros = Math.ceil(usage.cost * 1_000_000);
          if (Number.isSafeInteger(micros)) cost = micros;
        }
      } catch { }
      return response;
    };
    const client = aiClient(env, EXPLANATION_MODEL, { fetch, usage: { ...usage, feature: "explain" }, onRequest: async () => { try { await beforeAttempt(); } finally { cost = null; } } });
    return client ? { client, costMicros: () => cost } : null;
  };
}

export function explanationAvailable(env: Readonly<Record<string, string | undefined>> = process.env, base: typeof globalThis.fetch = globalThis.fetch): boolean {
  return explanationAiClient(env, base)(async () => {}) !== null;
}
