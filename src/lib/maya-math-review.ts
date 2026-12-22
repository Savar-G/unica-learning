import { hedged, withTimeLimit, type AiClient } from "@/lib/ai-client";
import { hedgeDelay } from "@/lib/maya-talk-review";
import { MATH_REVIEW_PROMPT_VERSION, MATH_REVIEW_SCHEMA, MATH_REVIEW_SYSTEM, readMathReview, type MathReviewInput, type MathReviewResult } from "@/lib/maya/math-review";
import { classifyError } from "@/lib/maya-trace";

export const MATH_REVIEW_DEFAULT_MODEL = "anthropic/claude-haiku-5.5";
export const MATH_REVIEW_RETRY_DEFAULT_MODEL = "anthropic/claude-sonnet-5.5";
export const MATH_REVIEW_REQUEST = { effort: "medium" as const, maxTokens: 1_500 };
export const MATH_REVIEW_HEDGE_MS = 3_500;
export const VOICE_MATH_REVIEW_HEDGE_MS = 3_200;
export const MATH_REVIEW_RETRY_REQUEST = { effort: "low" as const, maxTokens: 1_500 };

export interface MathReviewer<Input = MathReviewInput> {
  readonly id: string;
  readonly promptVersion: string;
  review(input: Input, signal: AbortSignal): Promise<MathReviewResult>;
  readonly retry?: MathReviewer<Input>;
}

type ReviewRequest = { effort: "minimal" | "low" | "medium"; maxTokens: number };

export function aiMathReviewer(client: AiClient, request: ReviewRequest = MATH_REVIEW_REQUEST, retry?: { client: AiClient; request?: ReviewRequest }): MathReviewer {
  return {
    id: client.model,
    promptVersion: MATH_REVIEW_PROMPT_VERSION,
    ...(retry ? { retry: aiMathReviewer(retry.client, retry.request ?? MATH_REVIEW_RETRY_REQUEST) } : {}),
    review: async (input, signal) =>
      readMathReview(await client.json(
        { name: "maya_math_review", system: MATH_REVIEW_SYSTEM, content: [{ type: "text", text: JSON.stringify(input) }], schema: MATH_REVIEW_SCHEMA as unknown as Record<string, unknown>, effort: request.effort, maxTokens: request.maxTokens },
        signal,
      )),
  };
}

const malformedResults = new WeakSet<MathReviewResult>();
export const fromMalformedAnswer = (r: MathReviewResult): boolean => malformedResults.has(r);
const MALFORMED_CODES = new Set(["bad_json", "schema_invalid"]);

export async function runMathReview<Input = MathReviewInput>(reviewer: MathReviewer<Input>, input: Input, ms: number, onError?: (e: unknown) => void, hedgeMs: number = MATH_REVIEW_HEDGE_MS, stop?: AbortSignal): Promise<MathReviewResult> {
  const once = (r: MathReviewer<Input>, signal: AbortSignal) => r.review(input, signal).catch((e: unknown) => {
    throw signal.aborted ? new Error("time is up") : e;
  });
  const hedgedOnce = (r: MathReviewer<Input>, signal: AbortSignal) => hedged(hedgeDelay(hedgeMs, ms), signal, (copy) => r.review(input, copy), (e) => MALFORMED_CODES.has(classifyError(e, "model").code)).catch((e: unknown) => {
    throw signal.aborted ? new Error("time is up") : e;
  });
  let retrying = false;
  const failed = (e: unknown): MathReviewResult => {
    const text = e instanceof Error ? e.message : "";
    const what = retrying ? "the second math review" : "the math review";
    const code = classifyError(e, "model").code;
    const result: MathReviewResult = { verdict: "unsure", reason: text === "time is up" ? `${what} did not answer in time` : `${what} call failed (${code})`, ...(retrying ? { retried: true as const } : {}) };
    if (text !== "time is up" && MALFORMED_CODES.has(code)) malformedResults.add(result);
    return result;
  };
  try {
    return await withTimeLimit(ms, async (limit) => {
      const signal = stop ? AbortSignal.any([limit, stop]) : limit;
      const first = await hedgedOnce(reviewer, signal);
      if (first.verdict !== "unsure" || first.malformed || !reviewer.retry || signal.aborted) {
        const result: MathReviewResult = { verdict: first.verdict, reason: first.reason, ...(first.retried ? { retried: true as const } : {}), ...(first.corrects ? { corrects: first.corrects } : {}) };
        if (first.malformed) malformedResults.add(result);
        return result;
      }
      retrying = true;
      try {
        const second = await once(reviewer.retry, signal);
        const result: MathReviewResult = { verdict: second.verdict, reason: second.reason, retried: true as const };
        if (second.malformed) malformedResults.add(result);
        return result;
      } catch (e) {
        if (signal.aborted) throw new Error("time is up");
        onError?.(e);
        return failed(e);
      }
    });
  } catch (e) {
    onError?.(e);
    return failed(e);
  }
}

export function fakeMathReviewer(answer: (input: MathReviewInput, call: number) => MathReviewResult | "throw" | "bad_json" | "hang" = () => ({ verdict: "true", reason: "all true" }), id = "fake-math-review"): MathReviewer & { requests: MathReviewInput[] } {
  const requests: MathReviewInput[] = [];
  return {
    id,
    promptVersion: MATH_REVIEW_PROMPT_VERSION,
    requests,
    review: (input, signal) => {
      requests.push(structuredClone(input));
      const a = answer(input, requests.length - 1);
      if (a === "throw") return Promise.reject(new Error("the fake math review failed"));
      if (a === "bad_json") return Promise.reject(new Error("The model's answer was not valid JSON."));
      if (a === "hang") return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
      return Promise.resolve(a);
    },
  };
}
