// External (OpenRouter Alpha Decisions API): requires base64 image_url parts and plain strings in state, may return {type:'refusal'}, and Jev omits confidence on yes/no answers.
import { DecisionError, type DecisionAnswer, type DecisionClient, type DecisionErrorKind, type DecisionPart, type DecisionQuestion, type DecisionRequest, type DecisionResult } from "@/lib/decision-contract";
import { neverRan, neverSent } from "@/lib/openrouter-resend";

export const DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions";
export const DECISION_REQUEST_TIMEOUT_MS = 40_000;

function statePart(p: DecisionPart): unknown {
  if (p.type === "text") return p.text;
  return { type: "image_url", image_url: { url: `data:${p.mediaType};base64,${Buffer.from(p.data).toString("base64")}` } };
}

function question(q: DecisionQuestion): Record<string, unknown> {
  if (q.type === "noul") {
    const criteria = { ...(q.yes ? { true: q.yes } : {}), ...(q.no ? { false: q.no } : {}) };
    return { type: "noul", instructions: q.instructions, ...(Object.keys(criteria).length ? { criteria } : {}) };
  }
  if (q.type === "choice") return { type: "choice", instructions: q.instructions, criteria: { ...q.options } };
  return { type: "score", instructions: q.instructions, criteria: [...q.levels] };
}

export function decisionBody(model: string, provider: string, request: Pick<DecisionRequest, "input" | "questions">) {
  return {
    model,
    state: request.input.map(statePart),
    questions: Object.fromEntries(Object.entries(request.questions).map(([key, q]) => [key, question(q)])),
    provider: { only: [provider], order: [provider], allow_fallbacks: false, data_collection: "deny", zdr: true },
  };
}

class Retryable extends Error {
  constructor(readonly kind: DecisionErrorKind, message: string, readonly usd: number | null = null) {
    super(message);
  }
}

interface Body {
  error?: { code?: number | string; message?: string; metadata?: unknown };
  answers?: Record<string, unknown>;
  usage?: { cost?: unknown };
  provider?: unknown;
  id?: unknown;
}

const short = (s: unknown) => String(s ?? "").slice(0, 160);
const serverFailure = (status: number) => status === 408 || status === 429 || status >= 500;
const BLOCK_WORDS = /moderat|flagged|safety|content[ _-]?(?:policy|filter)|prohibited|blocked/i;
const probability = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;
const costOf = (body: Body | null) => {
  const cost = body?.usage?.cost;
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;
};

function readAnswer(key: string, q: DecisionQuestion, raw: unknown, usd: number | null): DecisionAnswer {
  const bad = (why: string) => new DecisionError("malformed", `the answer to ${short(key)} ${why}`, usd);
  if (!raw || typeof raw !== "object") throw bad("is missing");
  const a = raw as Record<string, unknown>;
  if (a.type === "refusal") throw new DecisionError("refused", `the model refused ${short(key)}`, usd);
  if (a.type !== q.type) throw bad(`is of type ${short(a.type)}, not ${q.type}`);
  if (a.confidence !== undefined && !probability(a.confidence)) throw bad("has a confidence that is not from 0 to 1");
  if (q.type === "noul") {
    if (!probability(a.noul)) throw bad("has no probability from 0 to 1");
    return { type: "noul", yes: a.noul, confidence: (a.confidence as number | undefined) ?? Math.max(a.noul, 1 - a.noul) };
  }
  const given = a.probabilities;
  if (!given || typeof given !== "object" || Array.isArray(given)) throw bad("has no probabilities");
  const probs = given as Record<string, unknown>;
  const keys = q.type === "choice" ? Object.keys(q.options) : q.levels.map((_, n) => String(n));
  if (Object.keys(probs).some((k) => !keys.includes(k))) throw bad(`has a probability for ${q.type === "choice" ? "an option" : "a level"} that was not asked`);
  if (!keys.every((k) => probability(probs[k]))) throw bad(`has no probability from 0 to 1 for each ${q.type === "choice" ? "option" : "level"}`);
  const p = probs as Record<string, number>;
  if (q.type === "choice") {
    if (typeof a.choice !== "string" || !keys.includes(a.choice)) throw bad("names an option that was not asked");
    return { type: "choice", choice: a.choice, probabilities: Object.fromEntries(keys.map((k) => [k, p[k]])), confidence: (a.confidence as number | undefined) ?? p[a.choice] };
  }
  if (typeof a.score !== "number" || !Number.isFinite(a.score) || a.score < 0 || a.score > keys.length - 1) throw bad("has a score outside the levels");
  const probabilities = keys.map((k) => p[k]);
  return { type: "score", score: a.score, probabilities, confidence: (a.confidence as number | undefined) ?? Math.max(...probabilities) };
}

function failure(status: number, body: Body | null, raw: string, usd: number | null): DecisionError | Retryable {
  const message = body?.error?.message ?? raw;
  const text = `OpenRouter answered ${status}: ${short(message)}`;
  if (neverRan(status, body)) return new Retryable("unavailable", text, usd);
  if (serverFailure(status)) return new DecisionError(status === 408 ? "timeout" : "unavailable", text, usd);
  return new DecisionError(BLOCK_WORDS.test(message) ? "blocked" : "unavailable", text, usd);
}

async function once(fetch: typeof globalThis.fetch, init: RequestInit, request: DecisionRequest, timeout: number, onUsage?: (usage: { costUsd: number | null; generationId: string | null }) => void): Promise<Omit<DecisionResult, "unpricedAttempts" | "costKnown">> {
  let res: Response;
  try {
    res = await fetch(DECISIONS_URL, { ...init, signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeout)]) });
  } catch (e) {
    if (request.signal.aborted) throw new DecisionError("timeout", "time is up");
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    if (timedOut) throw new DecisionError("timeout", `OpenRouter did not answer in time (${timeout} ms)`);
    const error = `OpenRouter could not be reached: ${short(e instanceof Error ? e.message : e)}`;
    throw neverSent(e) ? new Retryable("unavailable", error) : new DecisionError("unavailable", error);
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    if (request.signal.aborted) throw new DecisionError("timeout", "time is up");
    throw new DecisionError("unavailable", "OpenRouter's answer was cut off");
  }
  let body: Body | null = null;
  try {
    body = JSON.parse(text) as Body;
  } catch {
    body = null;
  }
  const usd = costOf(body);
  if (body && (usd !== null || typeof body.id === "string")) {
    try { onUsage?.({ costUsd: usd, generationId: typeof body.id === "string" ? body.id : null }); } catch { }
  }
  if (!res.ok) throw failure(res.status, body, text, usd);
  if (!body || typeof body !== "object") throw new DecisionError("malformed", "OpenRouter answered 200 with a body that is not JSON");
  if (body.error) {
    const message = `${short(body.error.message)} ${JSON.stringify(body.error.metadata ?? "")}`;
    throw new DecisionError(BLOCK_WORDS.test(message) ? "blocked" : "unavailable", `OpenRouter error ${short(body.error.code)}: ${short(body.error.message)}`, usd);
  }
  if (!body.answers || typeof body.answers !== "object") throw new DecisionError("malformed", "OpenRouter answered with no answers", usd);
  const answers: Record<string, DecisionAnswer> = {};
  for (const [key, q] of Object.entries(request.questions)) answers[key] = readAnswer(key, q, body.answers[key], usd);
  return { answers, usd, provider: typeof body.provider === "string" ? body.provider : null, id: typeof body.id === "string" ? body.id : null };
}

export function openRouterDecisionClient({
  apiKey,
  model,
  provider,
  fetch = globalThis.fetch,
  maxRetries = 1,
  timeout = DECISION_REQUEST_TIMEOUT_MS,
  onUsage,
}: {
  apiKey: string;
  model: string;
  provider: string;
  fetch?: typeof globalThis.fetch;
  maxRetries?: number;
  timeout?: number;
  onUsage?: (usage: { costUsd: number | null; generationId: string | null }) => void;
}): DecisionClient {
  return {
    model,
    maxAttempts: maxRetries + 1,
    async decide(request) {
      if (!Object.keys(request.questions).length) throw new DecisionError("malformed", "a decision needs at least one question");
      const init: RequestInit = {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "x-openrouter-title": "Unica Learning" },
        body: JSON.stringify(decisionBody(model, provider, request)),
      };
      let charged: number | null = null;
      let unpriced = 0;
      const count = (usd: number | null) => {
        if (usd === null) unpriced++;
        else charged = (charged ?? 0) + usd;
      };
      for (let attempt = 0; ; attempt++) {
        if (request.signal.aborted) throw new DecisionError("timeout", "time is up", charged, unpriced);
        if (request.beforeSend) {
          const go = await request.beforeSend().catch(() => false);
          if (go !== true) throw new DecisionError("cancelled", "the caller stopped the request before it was sent", charged, unpriced);
          if (request.signal.aborted) throw new DecisionError("timeout", "time is up", charged, unpriced);
        }
        try {
          const result = await once(fetch, init, request, timeout, onUsage);
          count(result.usd);
          return { ...result, usd: charged, unpricedAttempts: unpriced, costKnown: unpriced === 0 };
        } catch (e) {
          if (!(e instanceof DecisionError) && !(e instanceof Retryable)) {
            count(null);
            throw new DecisionError("unavailable", String(e instanceof Error ? e.message : e).slice(0, 160), charged, unpriced);
          }
          count(e.usd);
          if (e instanceof DecisionError) throw new DecisionError(e.kind, e.message, charged, unpriced);
          if (attempt >= maxRetries || request.signal.aborted) throw new DecisionError(request.signal.aborted ? "timeout" : e.kind, e.message, charged, unpriced);
        }
      }
    },
  };
}
