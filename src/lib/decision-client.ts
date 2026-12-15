// The decision client (spec #850, #851): one interface for closed-question AI calls. A decision model reads text and
// images and answers typed questions (yes/no, choice, score) with probabilities and a confidence, not with text. The live
// adapter is OpenRouter's Decisions API (src/lib/decision-openrouter.ts); tests use the fake (src/lib/decision-client-fake.ts).
// Each caller supplies its owning feature. The central product map selects that product's dedicated key.
// Neither generic OPENROUTER_API_KEY nor DECISIONS_OPENROUTER_API_KEY enables a decision call.
// An error, a time-out or a safety block is never a pass. Each caller states what it does instead (spec #850).
// For the server and local scripts only. No "server-only" import so that its tests can run, as src/lib/ai-client.ts.
import { openRouterDecisionClient } from "@/lib/decision-openrouter";
import { livePriceGuard, withPriceGuard, type PriceGuard } from "@/lib/decision-price";
import { recordAiUsage, type AiUsageTag } from "@/lib/ai-usage";
import { keyIdentity } from "@/lib/ai-usage-context";
import { productKey } from "@/lib/ai-product-keys";

import { DECISION_DEFAULT_MODEL, decisionModelTerms, type DecisionClient } from "./decision-contract";
export * from "./decision-contract";

/**
 * The client, or null without an assigned feature and its unique product key. The model comes from `model`, else
 * DECISION_MODEL, else the default. A model that is not in DECISION_MODELS throws: it is never sent on an open route
 * or without a cost bound. Each request first passes the live price check (src/lib/decision-price.ts): once per process
 * and model, and again once a day. `priceGuard` replaces that check (tests).
 */
export function decisionClient(
  env: Readonly<Record<string, string | undefined>> = process.env,
  model?: string,
  hooks?: { fetch?: typeof globalThis.fetch; timeout?: number; maxRetries?: number; priceGuard?: PriceGuard; usage?: AiUsageTag },
): DecisionClient | null {
  const binding = productKey(hooks?.usage?.feature, env);
  if (!binding) return null;
  const id = model?.trim() || env.DECISION_MODEL?.trim() || DECISION_DEFAULT_MODEL;
  const { provider } = decisionModelTerms(id);
  const { priceGuard, usage, ...rest } = hooks ?? {};
  return withPriceGuard(openRouterDecisionClient({ ...binding, model: id, provider, ...rest,
    onUsage: (reading) => recordAiUsage(usage!, { provider: "openrouter", model: id, ...reading,
      keyAlias: binding.keyLabel, keyId: keyIdentity(binding.apiKey), costBasis: reading.costUsd === null ? "unknown" : "provider" }),
  }), priceGuard ?? livePriceGuard);
}
