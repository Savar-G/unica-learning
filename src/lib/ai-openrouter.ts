// External (OpenRouter): provider training opt-out is an account-level setting rather than a per-request parameter.
import type { AiClient, AiJsonRequest, AiPart } from "@/lib/ai-client";
import { recordAiUsage, type AiUsageTag, type AiFeature } from "@/lib/ai-usage";
import { keyAlias, keyIdentity, type AiKeyAlias } from "@/lib/ai-usage-context";
import { noteFenced } from "@/lib/ai-fenced";
import { openRouterJsonOutput } from "@/lib/ai-openrouter-schema";
import { observeAiCall } from "@/lib/ai-observe";
import { neverRan, neverSent } from "@/lib/openrouter-resend";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const AI_REQUEST_TIMEOUT_MS = 120_000;
const MAX_TOKENS = 16_000;

const EPHEMERAL = { type: "ephemeral" } as const;

function part(p: AiPart) {
  if (p.type === "text") return { type: "text", text: p.text, ...(p.cache ? { cache_control: EPHEMERAL } : {}) };
  return { type: "image_url", image_url: { url: `data:${p.mediaType};base64,${Buffer.from(p.data).toString("base64")}` } };
}

export interface OpenRouterProvider {
  only?: string[];
  order?: string[];
  allow_fallbacks?: boolean;
  require_parameters: true;
  ignore?: string[];
  zdr?: true;
  data_collection?: "deny";
}

function body(model: string, request: AiJsonRequest, provider?: OpenRouterProvider) {
  const output = openRouterJsonOutput(model, request);
  return {
    model,
    stream: request.onText !== undefined,
    max_tokens: request.maxTokens ?? MAX_TOKENS,
    messages: [
      { role: "system", content: request.cacheSystem ? [{ type: "text", text: output.system, cache_control: EPHEMERAL }] : output.system },
      // External (OpenRouter): multimodal API requires text parts to precede image parts in message content.
      { role: "user", content: request.content.map(part) },
    ],
    ...(output.response_format ? { response_format: output.response_format } : {}),
    provider: provider ?? { require_parameters: true },
    usage: { include: true },
    ...(request.effort && request.effort !== "none" ? { reasoning: { effort: request.effort, exclude: true } } : {}),
  };
}

class Retryable extends Error {}

interface ErrorBody {
  code?: number | string;
  message?: string;
}
export interface OpenRouterUsage {
  id: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}
interface Completion {
  id?: unknown;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown } | null;
  error?: ErrorBody;
  choices?: {
    finish_reason?: string | null;
    native_finish_reason?: string | null;
    error?: ErrorBody;
    message?: { content?: unknown; refusal?: string | null };
  }[];
}

const tokens = (n: unknown) => (typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null);
function usageOf(data: Completion): OpenRouterUsage | null {
  const u = data.usage;
  if (!u || typeof u !== "object") return null;
  const cost = typeof u.cost === "number" && Number.isFinite(u.cost) && u.cost >= 0 ? u.cost : null;
  return { id: typeof data.id === "string" && data.id ? data.id : null, inputTokens: tokens(u.prompt_tokens), outputTokens: tokens(u.completion_tokens), costUsd: cost };
}

const short = (s: unknown) => String(s ?? "").slice(0, 160);

const ONE_FENCE = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```$/i;

function readOutput(content: string, strict: boolean): unknown {
  try {
    return JSON.parse(content);
  } catch {
  }
  const inside = strict ? null : ONE_FENCE.exec(content.trim())?.[1];
  if (inside !== undefined && inside !== null && !inside.includes("```")) {
    try {
      const value: unknown = JSON.parse(inside);
      noteFenced(value);
      return value;
    } catch {
    }
  }
  throw new Error("the output is not valid JSON");
}

const reportCost = (cost: unknown, onCost?: (usd: number) => void) => {
  if (onCost && typeof cost === "number" && Number.isFinite(cost) && cost >= 0) onCost(cost);
};

async function readStream(res: Response, strict: boolean, onText: (soFar: string) => void, onUsage?: (u: OpenRouterUsage) => void, onCost?: (usd: number) => void): Promise<unknown> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("no output");
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let finish: string | null = null;
  let native: string | null = null;
  let used: OpenRouterUsage | null = null;
  const report = () => {
    if (used && onUsage) { try { onUsage(used); } catch { } }
    used = null;
  };
  const take = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (data === "" || data === "[DONE]") return;
    let chunk: Completion & { choices?: { delta?: { content?: unknown; refusal?: string | null } }[] };
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    used = usageOf(chunk) ?? used;
    if (chunk.error) throw new Error(`OpenRouter error ${short(chunk.error.code)}: ${short(chunk.error.message)}`);
    reportCost((chunk as { usage?: { cost?: unknown } }).usage?.cost, onCost);
    const choice = chunk.choices?.[0] as (NonNullable<Completion["choices"]>[number] & { delta?: { content?: unknown; refusal?: string | null } }) | undefined;
    if (!choice) return;
    if (choice.error) throw new Error(`OpenRouter error ${short(choice.error.code)}: ${short(choice.error.message)}`);
    if (choice.delta?.refusal) throw new Error("the model refused");
    if (typeof choice.delta?.content === "string" && choice.delta.content !== "") {
      content += choice.delta.content;
      onText(content);
    }
    if (choice.finish_reason) finish = choice.finish_reason;
    if (choice.native_finish_reason) native = choice.native_finish_reason;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      let at = buffer.indexOf("\n");
      while (at !== -1) {
        take(buffer.slice(0, at).replace(/\r$/, ""));
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf("\n");
      }
      if (done) break;
    }
    if (buffer) take(buffer);
  } finally { report(); }
  if (native === "refusal") throw new Error("the model refused");
  if (finish !== "stop") throw new Error(`the model stopped: ${short(finish)} (${short(native)})`);
  if (!content.trim()) throw new Error("no output");
  return readOutput(content, strict);
}


export type OnErrorAnswer = (status: number, body: string, headers: Headers) => void;
async function once(fetch: typeof globalThis.fetch, init: RequestInit, signal: AbortSignal, timeout: number, strict: boolean, onDispatch?: () => void, onUsage?: (u: OpenRouterUsage) => void, onText?: (soFar: string) => void, onCost?: (usd: number) => void, onErrorAnswer?: OnErrorAnswer): Promise<unknown> {
  let res: Response;
  try {
    const options = { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]) };
    onDispatch?.();
    res = await fetch(OPENROUTER_URL, options);
  } catch (e) {
    if (signal.aborted) throw new Error("time is up");
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    const error = timedOut ? `OpenRouter did not answer in time (${timeout} ms)` : `OpenRouter could not be reached: ${short(e instanceof Error ? e.message : e)}`;
    throw neverSent(e) ? new Retryable(error) : new Error(error);
  }
  if (onText && res.ok && (res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    try {
      return await readStream(res, strict, onText, onUsage, onCost);
    } catch (e) {
      if (signal.aborted) throw new Error("time is up");
      throw e;
    }
  }
  const text = await res.text().catch(() => "");
  let data: Completion | null = null;
  try {
    data = JSON.parse(text) as Completion;
  } catch {
    data = null;
  }
  reportCost((data as { usage?: { cost?: unknown } } | null)?.usage?.cost, onCost);
  if (!res.ok) {
    try { onErrorAnswer?.(res.status, text, res.headers); } catch { }
    const error = `OpenRouter answered ${res.status}: ${short(data?.error?.message ?? text)}`;
    throw neverRan(res.status, data) ? new Retryable(error) : new Error(error);
  }
  if (!data) throw new Error("OpenRouter answered 200 with a body that is not JSON");
  const used = usageOf(data);
  if (used && onUsage) {
    try { onUsage(used); } catch { }
  }
  // External (OpenRouter): reports mid-flight upstream errors inside an HTTP 200 JSON body rather than a non-2xx status.
  if (data.error) throw new Error(`OpenRouter error ${short(data.error.code)}: ${short(data.error.message)}`);
  const choice = data.choices?.[0];
  if (!choice) throw new Error("OpenRouter answered with no choices");
  if (choice.error) throw new Error(`OpenRouter error ${short(choice.error.code)}: ${short(choice.error.message)}`);
  if (choice.message?.refusal) throw new Error("the model refused");
  if (choice.native_finish_reason === "refusal") throw new Error("the model refused");
  if (choice.finish_reason !== "stop") throw new Error(`the model stopped: ${short(choice.finish_reason)} (${short(choice.native_finish_reason)})`);
  const content = choice.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("no output");
  return readOutput(content, strict);
}

export function openRouterClient({
  apiKey,
  model,
  fetch = globalThis.fetch,
  maxRetries = 1,
  timeout = AI_REQUEST_TIMEOUT_MS,
  onRequest,
  onDispatch,
  onUsage,
  onErrorAnswer,
  provider,
  feature = "other",
  usage,
  keyLabel,
}: {
  apiKey: string;
  model: string;
  fetch?: typeof globalThis.fetch;
  maxRetries?: number;
  timeout?: number;
  onRequest?: () => Promise<void>;
  onDispatch?: () => void;
  onUsage?: (usage: OpenRouterUsage) => void;
  onErrorAnswer?: OnErrorAnswer;
  provider?: OpenRouterProvider;
  feature?: string;
  usage?: AiUsageTag;
  keyLabel?: AiKeyAlias;
}): AiClient {
  return {
    model,
    async json(request, signal) {
      const sent = body(model, request, provider);
      const init: RequestInit = {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "x-openrouter-title": "Unica Learning" },
        body: JSON.stringify(sent),
      };
      const strict = "response_format" in sent;
      return observeAiCall({ model, feature, provider: "openrouter" }, async (observe) => {
        const used = (u: OpenRouterUsage) => {
          recordAiUsage(usage ?? { feature: feature as AiFeature }, {
            provider: "openrouter", model, inputTokens: u.inputTokens, outputTokens: u.outputTokens,
            costUsd: u.costUsd, generationId: u.id, keyAlias: keyLabel ?? keyAlias(apiKey), keyId: keyIdentity(apiKey), costBasis: "provider",
          });
          observe(u); onUsage?.(u);
        };
        for (let attempt = 0; ; attempt++) {
          if (signal.aborted) throw new Error("time is up");
          await onRequest?.();
          if (signal.aborted) throw new Error("time is up");
          try {
            return await once(fetch, init, signal, timeout, strict, onDispatch, used, request.onText, request.onCost, onErrorAnswer);
          } catch (e) {
            if (!(e instanceof Retryable) || attempt >= maxRetries || signal.aborted) throw e instanceof Retryable ? new Error(e.message) : e;
          }
        }
      });
    },
  };
}

export function costingFetch(onCost: (usd: number) => void, base: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    let body = init?.body;
    if (typeof body === "string") {
      try {
        body = JSON.stringify({ ...JSON.parse(body), usage: { include: true } });
      } catch {
      }
    }
    const res = await base(input, { ...init, body });
    try {
      const cost = (JSON.parse(await res.clone().text()) as { usage?: { cost?: unknown } }).usage?.cost;
      if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) onCost(cost);
    } catch {
    }
    return res;
  };
}
