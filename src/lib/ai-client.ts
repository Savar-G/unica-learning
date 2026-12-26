import { openRouterClient, type OpenRouterProvider } from "@/lib/ai-openrouter";
import type { AiUsageTag } from "@/lib/ai-usage";
import { productKey } from "@/lib/ai-product-keys";

export const AI_DEFAULT_MODEL = "anthropic/claude-sonnet-5.5";
export const AI_SOLVE_DEFAULT_MODEL = "anthropic/claude-haiku-5.5";

export type AiPart =
  | { type: "text"; text: string; cache?: true }
  | { type: "image"; mediaType: "image/png" | "image/jpeg" | "image/webp"; data: Uint8Array };

export interface AiJsonRequest {
  name: string;
  system: string;
  content: AiPart[];
  schema: Record<string, unknown>;
  effort?: "none" | "minimal" | "low" | "medium" | "high";
  onText?: (soFar: string) => void;
  maxTokens?: number;
  cacheSystem?: true;
  onCost?: (usd: number, estimated?: true) => void;
}

export interface AiClient {
  readonly model: string;
  withUsage?(owner: Pick<AiUsageTag, "parentId" | "childId" | "source">): AiClient;
  json(request: AiJsonRequest, signal: AbortSignal): Promise<unknown>;
}

// External (Google Cloud ToS / OpenRouter): Google Cloud Service Specific Terms section 20(d) prohibit its generative AI in services likely used by under-18s, and OpenRouter offers Claude ZDR only on Vertex/Bedrock where Bedrock lacks structured output.
export const NO_GOOGLE_PROVIDER: OpenRouterProvider = { ignore: ["google-vertex", "google-ai-studio"], require_parameters: true };

export function aiClient(env: Readonly<Record<string, string | undefined>> = process.env, model?: string, hooks?: { fetch?: typeof globalThis.fetch; onRequest?: () => Promise<void>; usage?: AiUsageTag; provider?: OpenRouterProvider }): AiClient | null {
  const binding = productKey(hooks?.usage?.feature, env);
  if (!binding) return null;
  const chosen = model?.trim() || env.AI_MODEL?.trim() || AI_DEFAULT_MODEL;
  const { usage: tag, provider, ...rest } = hooks ?? {};
  const make = (usage: AiUsageTag): AiClient => ({
    ...openRouterClient({ ...binding, model: chosen, ...rest, provider: provider ?? NO_GOOGLE_PROVIDER, feature: usage.feature, usage }),
    withUsage: (owner) => make({ ...usage, parentId: owner.parentId, childId: owner.childId, source: usage.source ?? owner.source }),
  });
  return make(tag!);
}

export function hedged<T>(delayMs: number, signal: AbortSignal, request: (signal: AbortSignal) => Promise<T>, isAnswer: (e: unknown) => boolean = () => false): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const copies: AbortController[] = [];
    let settled = false;
    let running = 0;
    let firstError: { e: unknown } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      for (const c of copies) c.abort();
    };
    const onAbort = () => {
      if (settled) return;
      end();
      reject(new Error("aborted"));
    };
    const start = () => {
      const c = new AbortController();
      copies.push(c);
      running++;
      let p: Promise<T>;
      try { p = request(c.signal); } catch (e) { p = Promise.reject(e); }
      p.then(
        (v) => {
          running--;
          if (settled) return;
          end();
          resolve(v);
        },
        (e: unknown) => {
          running--;
          if (settled) return;
          firstError ??= { e };
          if (!isAnswer(e) && running > 0) return;
          end();
          reject(isAnswer(e) ? e : firstError.e);
        },
      );
    };
    if (signal.aborted) { reject(new Error("aborted")); return; }
    signal.addEventListener("abort", onAbort, { once: true });
    start();
    if (Number.isFinite(delayMs) && !settled) {
      timer = setTimeout(() => {
        timer = undefined;
        if (!settled) start();
      }, delayMs);
    }
  });
}

export async function withTimeLimit<T>(ms: number, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("time is up"));
    }, ms);
  });
  try {
    return await Promise.race([request(controller.signal), timeUp]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
