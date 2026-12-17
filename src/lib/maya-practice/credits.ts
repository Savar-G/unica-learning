// External (OpenRouter): GET /api/v1/credits returns cumulative total_credits and total_usage rather than remaining balance.
import { MARGIN } from "./cost";

export const CREDITS_URL = "https://openrouter.ai/api/v1/credits";
const TIME_LIMIT_MS = 15_000;

export const OPENROUTER_CONCURRENCY = 2;
export const DEFAULT_CONCURRENCY = 3;

export const practiceConcurrency = (provider: "openrouter" | "anthropic" | "subscription", fake: boolean) =>
  provider === "openrouter" && !fake ? OPENROUTER_CONCURRENCY : DEFAULT_CONCURRENCY;

export const inFlightNeed = (concurrency: number, largestRequestUsd: number) => concurrency * largestRequestUsd;

export interface CreditCheck {
  ok: boolean;
  estimateUsd: number;
  inFlightUsd: number;
  remainingUsd: number | null;
  message: string;
}

const usd = (x: number) => `USD ${x.toFixed(2)}`;
// External (OpenRouter): public models API encodes variable pricing as -1.
const isAmount = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

export function capProblem(estimateUsd: number, capUsd: number): string | null {
  if (!isAmount(estimateUsd) || !isAmount(capUsd)) return `The run is refused: the estimate (${usd(estimateUsd)}) or the cap (${usd(capUsd)}) is not a real amount. Check each model's price.`;
  return estimateUsd > capUsd ? `The estimate (${usd(estimateUsd)}) is above the cap (${usd(capUsd)}). Raise --max-usd or run fewer cases.` : null;
}

async function readRemaining(fetch: typeof globalThis.fetch, key: string): Promise<{ remaining: number } | { why: string }> {
  let res: Response;
  try {
    res = await fetch(CREDITS_URL, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIME_LIMIT_MS) });
  } catch {
    return { why: "no answer from OpenRouter" };
  }
  if (!res.ok) return { why: `OpenRouter answered ${res.status}` };
  let data: { data?: { total_credits?: unknown; total_usage?: unknown } };
  try {
    data = await res.json() as typeof data;
  } catch {
    return { why: "OpenRouter's answer was not JSON" };
  }
  const total = data?.data?.total_credits;
  const used = data?.data?.total_usage;
  if (!isAmount(total) || !isAmount(used)) return { why: "OpenRouter's answer had no credit amounts" };
  return { remaining: total - used };
}

export async function checkCredits(input: { fetch: typeof globalThis.fetch; key: string; estimateUsd: number; inFlightUsd: number }): Promise<CreditCheck> {
  const { estimateUsd, inFlightUsd } = input;
  const amounts = `estimate ${usd(estimateUsd)} (with its ${MARGIN} margin), in-flight need ${usd(inFlightUsd)}`;
  if (!isAmount(estimateUsd) || !isAmount(inFlightUsd)) {
    return { ok: false, estimateUsd, inFlightUsd, remainingUsd: null, message: `The run is refused: ${amounts} is not a real amount. Check each model's price.` };
  }
  const read = await readRemaining(input.fetch, input.key);
  if ("why" in read) {
    return { ok: false, estimateUsd, inFlightUsd, remainingUsd: null, message: `The run is refused: the credits could not be read (${read.why}). ${amounts}, remaining unknown.` };
  }
  const line = `${amounts}, remaining ${usd(read.remaining)}`;
  if (read.remaining < estimateUsd + inFlightUsd) {
    return { ok: false, estimateUsd, inFlightUsd, remainingUsd: read.remaining, message: `The run is refused: too little credit. ${line}. Add credit, or run fewer cases.` };
  }
  return { ok: true, estimateUsd, inFlightUsd, remainingUsd: read.remaining, message: `credit check passed: ${line}.` };
}
