import { costingFetch, openRouterClient, type OpenRouterProvider } from "@/lib/ai-openrouter";
import type { AiUsageTag } from "@/lib/ai-usage";
import { productKey } from "@/lib/ai-product-keys";
import { MARKING_ESCALATION_MODEL, MARKING_MODEL, type MarkingClientFactory, type MarkingFailure } from "@/lib/scan-marking";
import { markingFailure } from "@/lib/scan-marking-failure";
import models from "../../data/scan-marking-models.json";
import evaluationModels from "../../data/scan-marking-evaluation-models.json";

const terraRoute = { model: MARKING_MODEL, endpoint: "azure" };

type MarkingEnv = Readonly<Record<string, string | undefined>>;
function pinnedMarkingModel(env: MarkingEnv, route?: { model: string }) {
  const model = route?.model ?? (env.SCAN_MARKING_MODEL?.trim() || MARKING_MODEL);
  if (model === terraRoute.model) return terraRoute;
  return [...models, ...(route ? evaluationModels : [])].find((m) => m.model === model) ?? null;
}

export function markingClientReady(env: MarkingEnv = process.env): boolean {
  const pinned = pinnedMarkingModel(env);
  return !!productKey("marking", env) && !!pinned && !!productionRoute(pinned);
}

// External (Google Cloud ToS / OpenRouter): Google Cloud SST section 20(d) bars generative AI for under-18 services, and azure/us costs 10% more than azure/global.
export const MARKING_CLAUDE_ENDPOINTS: readonly string[] = ["anthropic", "azure/global"];
const GOOGLE_ENDPOINTS = ["google-vertex", "google-ai-studio"];
function productionRoute(pinned: { model: string; endpoint: string }): OpenRouterProvider | null {
  if (pinned.model.startsWith("anthropic/")) {
    return { only: [...MARKING_CLAUDE_ENDPOINTS], order: [...MARKING_CLAUDE_ENDPOINTS], allow_fallbacks: false, require_parameters: true, ignore: GOOGLE_ENDPOINTS };
  }
  if (GOOGLE_ENDPOINTS.some((g) => pinned.endpoint === g || pinned.endpoint.startsWith(`${g}/`))) return null;
  return { only: [pinned.endpoint], order: [pinned.endpoint], allow_fallbacks: false, require_parameters: true,
    ...(pinned.model === terraRoute.model ? { zdr: true, data_collection: "deny" } : {}),
    ignore: [`${pinned.endpoint}/flex`, `${pinned.endpoint}/priority`] };
}

export function markingEscalationClient(env: MarkingEnv = process.env, fetch?: typeof globalThis.fetch, usage?: AiUsageTag): MarkingClientFactory | undefined {
  if (env.SCAN_MARKING_ESCALATION !== "on") return undefined;
  const route = productionRoute({ model: MARKING_ESCALATION_MODEL, endpoint: "anthropic" });
  if (!route) return undefined;
  return markingAiClient(env, fetch, { model: MARKING_ESCALATION_MODEL, provider: route, maxRetries: 0 }, usage);
}

export function markingAiClient(env: Readonly<Record<string, string | undefined>> = process.env, fetch?: typeof globalThis.fetch, route?: { model: string; provider: OpenRouterProvider; maxRetries?: number }, usage?: AiUsageTag): MarkingClientFactory {
  return (beforeAttempt) => {
    if (usage && usage.feature !== "marking") return null;
    const binding = productKey("marking", env);
    if (!binding) return null;
    const pinned = pinnedMarkingModel(env, route);
    if (!pinned) return null;
    const model = pinned.model;
    const provider = route?.provider ?? productionRoute(pinned);
    if (!provider) return null;
    let cost: number | null = null, failure: MarkingFailure | null = null;
    const client = openRouterClient({
      ...binding, model, feature: "marking",
      provider, maxRetries: route?.maxRetries,
      fetch: costingFetch((usd) => { cost = Math.ceil(usd * 1_000_000); }, fetch),
      onErrorAnswer: (status, body, headers) => { failure = markingFailure(status, body, headers); },
      onRequest: async () => { await beforeAttempt(); cost = null; failure = null; },
      usage: { ...usage, feature: "marking" },
    });
    return client ? { client, costMicros: () => cost, failure: () => failure } : null;
  };
}
