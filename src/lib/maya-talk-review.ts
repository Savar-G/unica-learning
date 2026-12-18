import { hedged, withTimeLimit, type AiClient } from "@/lib/ai-client";
import { CONVERSATION_REVIEW_SYSTEM, TUTOR_REVIEW_SYSTEM, hideName, readTalkReview, TALK_REVIEW_PROMPT_VERSION, TALK_REVIEW_SCHEMA, TALK_REVIEW_SYSTEM, type Session, type TalkReviewInput, type TalkReviewResult } from "@/lib/maya";
import { classifyError } from "@/lib/maya-trace";

export const REVIEW_DEFAULT_MODEL = "anthropic/claude-haiku-5.5";
export const REVIEW_TIME_LIMIT_MS = 8_000;
export const CONVERSATION_REVIEW_TIME_LIMIT_MS = 4_000;
export const REVIEW_HEDGE_MS = 2_500;
export const VOICE_REVIEW_HEDGE_MS = 1_900;
export const HEDGE_MIN_LEFT_MS = 1_000;
export const hedgeDelay = (hedgeMs: number, ms: number): number => (hedgeMs <= ms - HEDGE_MIN_LEFT_MS ? hedgeMs : Number.POSITIVE_INFINITY);
// External (Anthropic Claude Haiku): even with effort 'minimal', internal thinking/output truncates JSON replies at 200-400 maxTokens, requiring 1,000.
export const CONVERSATION_REVIEW_REQUEST = { effort: "minimal" as const, maxTokens: 1_000 };
const REVIEW_TURNS = 6;

export interface TalkReviewer {
  readonly id: string;
  readonly promptVersion: string;
  review(input: TalkReviewInput, signal: AbortSignal): Promise<TalkReviewResult>;
}

export function reviewInput(session: Session, line: string, verdict: "wrong" | "right" | "none" = "none"): TalkReviewInput {
  const hide = (text: string) => hideName(text, session.variety.name);
  return {
    ...(session.conversational ? { conversation: true as const } : {}),
    ...(session.conversational && verdict === "wrong" ? { verdict } : {}),
    ...(session.tutor ? { tutor: true as const } : {}),
    promptVersion: TALK_REVIEW_PROMPT_VERSION,
    line: hide(line),
    childTurn: session.turn ? hide(session.turn.text) : null,
    transcript: session.turns.slice(-REVIEW_TURNS).map((t) => ({ speaker: t.speaker, text: hide(t.text) })),
  };
}

export function aiTalkReviewer(client: AiClient, options: { effort?: "minimal" | "low" | "medium" | "high"; conversation?: { effort: "minimal" | "low"; maxTokens: number } } = {}): TalkReviewer {
  const conversation = options.conversation ?? CONVERSATION_REVIEW_REQUEST;
  return {
    id: client.model,
    promptVersion: TALK_REVIEW_PROMPT_VERSION,
    review: async (input, signal) =>
      readTalkReview(await client.json(
        { name: "maya_talk_review", system: input.tutor ? TUTOR_REVIEW_SYSTEM : input.conversation ? CONVERSATION_REVIEW_SYSTEM : TALK_REVIEW_SYSTEM, content: [{ type: "text", text: JSON.stringify(input) }], schema: TALK_REVIEW_SCHEMA as unknown as Record<string, unknown>,
          ...(input.conversation ? { effort: conversation.effort, maxTokens: conversation.maxTokens } : { effort: options.effort ?? "low", maxTokens: 2_000 }) },
        signal,
      )),
  };
}

export async function runReview(reviewer: TalkReviewer, input: TalkReviewInput, ms: number = REVIEW_TIME_LIMIT_MS, onError?: (e: unknown) => void, hedgeMs: number = REVIEW_HEDGE_MS, stop?: AbortSignal): Promise<TalkReviewResult> {
  try {
    return await withTimeLimit(ms, (signal) => hedged(hedgeDelay(hedgeMs, ms), stop ? AbortSignal.any([signal, stop]) : signal, (copy) => reviewer.review(input, copy)).catch((e: unknown) => {
      throw signal.aborted ? new Error("time is up") : e;
    }));
  } catch (e) {
    onError?.(e);
    const text = e instanceof Error ? e.message : "";
    return { verdict: "error", reason: text === "time is up" ? "the review did not answer in time" : `the review call failed (${classifyError(e, "model").code})` };
  }
}

export function fakeTalkReviewer(answer: (input: TalkReviewInput, call: number) => TalkReviewResult | "throw" | "hang" = () => ({ verdict: "pass" }), id = "fake-review"): TalkReviewer & { requests: TalkReviewInput[] } {
  const requests: TalkReviewInput[] = [];
  return {
    id,
    promptVersion: TALK_REVIEW_PROMPT_VERSION,
    requests,
    review: (input, signal) => {
      requests.push(structuredClone(input));
      const a = answer(input, requests.length - 1);
      if (a === "throw") return Promise.reject(new Error("the fake review failed"));
      if (a === "hang") return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
      return Promise.resolve(a);
    },
  };
}
