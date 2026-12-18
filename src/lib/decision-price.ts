import { DecisionError, decisionModelTerms, type DecisionClient } from "@/lib/decision-contract";

export const ENDPOINTS_URL = (model: string) => `https://openrouter.ai/api/v1/models/${model}/endpoints`;
export const PRICE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;
export const PRICE_RETRY_MS = 60 * 1000;
export const PRICE_CHECK_TIMEOUT_MS = 2_000;
const UNUSED_PRICES = new Set(["web_search", "discount"]);

export type PriceVerdict =
  | { ok: true }
  | { ok: false; reason: "above" | "unbounded" | "missing" | "unreadable"; detail: string };

const perMillion = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n * 1e6 : null;
};

export function priceVerdict(model: string, body: unknown): PriceVerdict {
  const terms = decisionModelTerms(model);
  const endpoints = (body as { data?: { endpoints?: unknown } } | null)?.data?.endpoints;
  if (!Array.isArray(endpoints)) return { ok: false, reason: "unreadable", detail: "no endpoint list" };
  const endpoint = endpoints.find((e) => e && typeof e === "object" && (e as { tag?: unknown }).tag === terms.provider) as { pricing?: Record<string, unknown> } | undefined;
  if (!endpoint) return { ok: false, reason: "missing", detail: `no ${terms.provider} endpoint` };
  const pricing = endpoint.pricing;
  if (!pricing || typeof pricing !== "object") return { ok: false, reason: "unreadable", detail: "no pricing" };
  const prompt = perMillion(pricing.prompt), completion = perMillion(pricing.completion);
  if (prompt === null || completion === null) return { ok: false, reason: "unreadable", detail: "no prompt or completion price" };
  // External (IEEE 754): 1e-9 epsilon accounts for floating-point scaling noise (0.000000042 * 1e6 !== 0.042).
  if (prompt > terms.promptUsdPerM + 1e-9) return { ok: false, reason: "above", detail: `prompt ${prompt} > ${terms.promptUsdPerM} per million` };
  if (completion > terms.completionUsdPerM + 1e-9) return { ok: false, reason: "above", detail: `completion ${completion} > ${terms.completionUsdPerM} per million` };
  for (const [key, value] of Object.entries(pricing)) {
    if (key === "prompt" || key === "completion" || UNUSED_PRICES.has(key)) continue;
    const n = perMillion(value);
    if (n === null) return { ok: false, reason: "unreadable", detail: `price ${key}` };
    if (n > 0) return { ok: false, reason: "unbounded", detail: `a ${key} price the cost bound does not count` };
  }
  return { ok: true };
}

export async function checkDecisionPrice(model: string, o: { fetch?: typeof globalThis.fetch; signal?: AbortSignal } = {}): Promise<PriceVerdict> {
  const fetch = o.fetch ?? globalThis.fetch;
  try {
    const signal = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(PRICE_CHECK_TIMEOUT_MS)]) : AbortSignal.timeout(PRICE_CHECK_TIMEOUT_MS);
    const res = await fetch(ENDPOINTS_URL(model), { signal, headers: { accept: "application/json" } });
    if (!res.ok) return { ok: false, reason: "unreadable", detail: `HTTP ${res.status}` };
    return priceVerdict(model, await res.json());
  } catch (e) {
    return { ok: false, reason: "unreadable", detail: String(e instanceof Error ? e.name : e).slice(0, 80) };
  }
}

export type PriceGuard = (model: string, signal?: AbortSignal) => Promise<void>;

export function priceGuard(o: { fetch?: typeof globalThis.fetch; now?: () => number; ttlMs?: number; retryMs?: number } = {}): PriceGuard {
  const now = o.now ?? Date.now;
  const held = new Map<string, { verdict: Promise<PriceVerdict>; until: number }>();
  return async (model, signal) => {
    let entry = held.get(model);
    if (!entry || now() >= entry.until) {
      const at = now();
      const verdict = checkDecisionPrice(model, { fetch: o.fetch });
      entry = { verdict, until: at + (o.ttlMs ?? PRICE_CHECK_TTL_MS) };
      held.set(model, entry);
      void verdict.then((v) => { if (!v.ok && held.get(model) === entry) entry!.until = at + (o.retryMs ?? PRICE_RETRY_MS); });
    }
    const verdict = signal ? await Promise.race([entry.verdict, new Promise<never>((_, reject) => {
      if (signal.aborted) reject(new DecisionError("timeout", "time is up"));
      signal.addEventListener("abort", () => reject(new DecisionError("timeout", "time is up")), { once: true });
    })]) : await entry.verdict;
    if (!verdict.ok) throw new DecisionError("price", `the live price of ${model} was not checked as at or below the pinned price (${verdict.reason}: ${verdict.detail})`);
  };
}

export const livePriceGuard: PriceGuard = priceGuard();

export function withPriceGuard(client: DecisionClient, guard: PriceGuard): DecisionClient {
  return {
    model: client.model,
    maxAttempts: client.maxAttempts,
    ready: (signal) => guard(client.model, signal),
    async decide(request) {
      await guard(client.model, request.signal);
      return client.decide(request);
    },
  };
}
