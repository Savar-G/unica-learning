import { DecisionError, type DecisionAnswer, type DecisionClient, type DecisionRequest, type DecisionResult } from "@/lib/decision-client";

export function fakeDecisionClient({
  model = "typesafe/jev-1.14",
  answer,
  usd = 0,
}: {
  model?: string;
  answer: (request: DecisionRequest) => Record<string, DecisionAnswer> | Promise<Record<string, DecisionAnswer>>;
  usd?: number | null;
}): DecisionClient & { requests: DecisionRequest[] } {
  const requests: DecisionRequest[] = [];
  return {
    model,
    maxAttempts: 1,
    requests,
    async decide(request): Promise<DecisionResult> {
      if (request.beforeSend && await request.beforeSend().catch(() => false) !== true) throw new DecisionError("cancelled", "the caller stopped the request before it was sent");
      requests.push(request);
      return { answers: await answer(request), usd, unpricedAttempts: usd === null ? 1 : 0, costKnown: usd !== null, provider: "fake", id: null };
    },
  };
}

export const noul = (yes: number): DecisionAnswer => ({ type: "noul", yes, confidence: Math.max(yes, 1 - yes) });
