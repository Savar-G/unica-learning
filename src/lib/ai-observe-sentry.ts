import * as Sentry from "@sentry/nextjs";
import type { AiObserver } from "@/lib/ai-observe";
import type { OpenRouterUsage } from "@/lib/ai-openrouter";

export const sentryAiObserver: AiObserver = (o, run) => {
  return Sentry.startSpan({
    name: `chat ${o.model}`,
    op: "gen_ai.chat",
    attributes: {
      "gen_ai.operation.name": "chat",
      "gen_ai.provider.name": o.provider,
      "gen_ai.request.model": o.model,
      "gen_ai.agent.name": o.feature,
    },
  }, async (span) => {
    let input = 0, output = 0, cost = 0;
    const onUsage = (u: OpenRouterUsage) => {
      input += u.inputTokens ?? 0;
      output += u.outputTokens ?? 0;
      cost += u.costUsd ?? 0;
      span.setAttributes({ "gen_ai.usage.input_tokens": input, "gen_ai.usage.output_tokens": output, "gen_ai.usage.total_tokens": input + output, "gen_ai.cost.total_tokens": cost });
      const attributes = { feature: o.feature, model: o.model };
      if (u.costUsd !== null) Sentry.metrics.distribution("ai.cost", u.costUsd, { unit: "usd", attributes });
      Sentry.metrics.count("ai.tokens", (u.inputTokens ?? 0) + (u.outputTokens ?? 0), { attributes });
    };
    try {
      return await run(onUsage);
    } catch (e) {
      span.setStatus({ code: 2, message: e instanceof Error ? e.message.slice(0, 120) : "failed" });
      Sentry.metrics.count("ai.failures", 1, { attributes: { feature: o.feature, model: o.model } });
      throw e;
    }
  });
};
