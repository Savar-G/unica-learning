import type { AiClient } from "@/lib/ai-client";
import { SubscriptionUnavailable } from "@/lib/ai-claude-cli";
import { WorkbookAiUnavailable } from "@/lib/workbook-ai-unavailable";

export type AiProvider = "subscription" | "api";
export const AI_PROVIDERS: readonly AiProvider[] = ["subscription", "api"];

export interface AiCallRecord {
  id?: string;
  requests?: number;
  name: string;
  provider: AiProvider;
  model: string;
  outcome: "started" | "answered" | "failed" | "unavailable";
  ms: number;
  usd: number | null;
  note: string | null;
}

export interface ProviderGate {
  off: Partial<Record<AiProvider, string>>;
}

export const newGate = (): ProviderGate => ({ off: {} });

const API_DOWN = /OpenRouter answered (401|402|403|408|429|5\d\d)|OpenRouter could not be reached/;
const API_LASTING = /OpenRouter answered (401|402|403)/;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const note = (e: unknown) => message(e).slice(0, 300);

export interface FallbackOptions {
  primary: AiProvider;
  singleDispatch?: boolean;
  subscription: AiClient | null;
  api: ((onCost: (usd: number) => void, onRequest: () => Promise<void>, onDispatch: () => void) => AiClient) | null;
  model: string;
  gate?: ProviderGate;
  onCall?: (record: AiCallRecord) => unknown | Promise<unknown>;
  onStart?: (record: AiCallRecord) => unknown | Promise<unknown>;
  onExclude?: (provider: AiProvider, reason: string) => unknown | Promise<unknown>;
  now?: () => number;
}

export function fallbackAiClient(o: FallbackOptions): AiClient {
  const gate = o.gate ?? newGate();
  const now = o.now ?? (() => Date.now());
  const order: AiProvider[] = o.primary === "subscription" ? ["subscription", "api"] : ["api", "subscription"];
  const subscriptionModel = o.subscription?.model ?? o.model;
  const canUse = (provider: AiProvider) => (provider === "subscription" ? !!o.subscription : !!o.api) && !gate.off[provider];
  return {
    model: o.model,
    async json(request, signal) {
      const usable = order.filter(canUse);
      if (usable.length === 0) {
        const why = AI_PROVIDERS.flatMap((p) => (gate.off[p] ? [`${p === "subscription" ? "the subscription" : "the API"}: ${gate.off[p]}`] : []));
        throw new WorkbookAiUnavailable(`No AI provider can take the call${why.length ? ` (${why.join("; ")})` : ""}.`);
      }
      for (let i = 0; i < usable.length; i++) {
        const provider = usable[i];
        if (gate.off[provider]) continue;
        const last = i === usable.length - 1;
        if (signal.aborted) throw new Error("time is up");
        const started = now();
        const id = o.onStart ? crypto.randomUUID() : undefined;
        let usd: number | null = provider === "subscription" ? 0 : null;
        let model = subscriptionModel;
        let requests: number | undefined = o.onStart ? (provider === "api" ? 0 : 1) : undefined;
        const entry = (outcome: AiCallRecord["outcome"], detail: string | null): AiCallRecord => ({
          ...(id ? { id } : {}), ...(requests === undefined ? {} : { requests }),
          name: request.name, provider, model, outcome, ms: now() - started, usd, note: detail,
        });
        const beforeRequest = async () => {
          if (signal.aborted) throw new Error("time is up");
          await o.onStart?.(entry("started", null));
          if (signal.aborted) throw new Error("time is up");
        };
        const client = provider === "subscription" ? o.subscription! : o.api!((c) => { usd = (usd ?? 0) + c; }, beforeRequest, () => { requests = (requests ?? 0) + 1; });
        model = client.model;
        await o.onStart?.(entry("started", null));
        if (signal.aborted) throw new Error("time is up");
        if (gate.off[provider]) continue;
        let out: unknown;
        let error: unknown;
        let failed = false;
        try {
          out = await client.json(request, signal);
        } catch (e) {
          failed = true;
          error = e;
        }
        if (!failed) {
          await o.onCall?.(entry("answered", null));
          return out;
        }
        const down = !signal.aborted && (provider === "subscription" ? error instanceof SubscriptionUnavailable : API_DOWN.test(message(error)));
        const lasting = down && (provider === "subscription" ? (error as SubscriptionUnavailable).lasting : API_LASTING.test(message(error)));
        if (lasting) {
          gate.off[provider] = note(error);
          await o.onExclude?.(provider, note(error));
        }
        await o.onCall?.(entry(down ? "unavailable" : "failed", signal.aborted ? "time is up" : note(error)));
        if (!down || o.singleDispatch) throw error;
        if (last) {
          const other = provider === "subscription" ? "the API (no API key, or it is off for this run)" : "the subscription (none here, or it is off for this run)";
          const retryable = order.some(canUse);
          const reason = `${message(error)}; ${retryable ? "a configured provider can be retried" : `no fallback: ${other}`}`;
          if (!retryable) throw new WorkbookAiUnavailable(reason);
          throw new Error(reason);
        }
      }
      if (order.some(canUse)) throw new Error("No AI provider answered; a configured provider can be retried.");
      throw new WorkbookAiUnavailable("No AI provider answered.");
    },
  };
}
