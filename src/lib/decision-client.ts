import { openRouterDecisionClient } from "@/lib/decision-openrouter";
import { livePriceGuard, withPriceGuard, type PriceGuard } from "@/lib/decision-price";
import { recordAiUsage, type AiUsageTag } from "@/lib/ai-usage";
import { keyIdentity } from "@/lib/ai-usage-context";
import { productKey } from "@/lib/ai-product-keys";

import { DECISION_DEFAULT_MODEL, decisionModelTerms, type DecisionClient } from "./decision-contract";
export * from "./decision-contract";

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
