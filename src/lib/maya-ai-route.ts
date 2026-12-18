import { aiClient, type AiClient } from "@/lib/ai-client";
import type { OpenRouterProvider } from "@/lib/ai-openrouter";
import { featureProduct } from "@/lib/ai-product-keys";

// External (Google Cloud ToS / OpenRouter): Google Cloud SST section 20(d) bars generative AI for under-18 services, and azure/us costs 10% more than azure/global.

export const MAYA_PROVIDER: OpenRouterProvider = {
  // External (OpenRouter): omitting response_format removes implicit provider filtering and allows AWS/Bedrock routing unless providers are explicitly allowlisted.
  only: ["anthropic", "azure"],
  order: ["azure", "anthropic"],
  require_parameters: true,
};

export function mayaAiClient(env: Readonly<Record<string, string | undefined>> = process.env, model?: string, hooks?: Omit<NonNullable<Parameters<typeof aiClient>[2]>, "provider">): AiClient | null {
  const usage = hooks?.usage ?? { feature: "maya" as const };
  if (featureProduct(usage.feature) !== "maya") return null;
  return aiClient(env, model, { ...hooks, usage, provider: MAYA_PROVIDER });
}
