import {
  REVIEW_ERROR_TYPE_MAX,
  checkReportText,
  workReview,
  type Level,
  type ReportModel,
  type ReportTextProblem,
  type ReviewResult,
  type WorkReview,
} from "@/lib/assessment";
import { aiClient } from "@/lib/ai-client";
import type { AiUsageTag } from "@/lib/ai-usage";
import { aiWorkReviewer } from "@/lib/work-review-ai";
import { fakeReviewer } from "@/lib/work-review-fake";

export const REVIEW_MAX = 20;
export const REVIEW_CONCURRENCY = 4;
export const REVIEW_STAGE_MS = 120_000;
export const TEXT_STAGE_MS = 45_000;
const STORED_COMMENT_MAX = 2000;

export interface ReviewPiece {
  questionId: string;
  prompt: string;
  answer: string;
  rightAnswer: string;
  correct: boolean;
  level: Level;
  required: boolean;
  misconception: string | null;
  image: string | null;
  text: string | null;
}

export type ReviewInput = Omit<ReviewPiece, "questionId" | "required" | "image"> & {
  png: Uint8Array | null;
};

export interface WorkReviewer {
  readonly model: string;
  review(input: ReviewInput, signal: AbortSignal): Promise<ReviewResult>;
  reportText(model: ReportModel, signal: AbortSignal): Promise<string>;
}

export interface StoredReview extends WorkReview {
  score: number;
  model: string;
}

export interface ReviewStore {
  stored(): Promise<StoredReview[]>;
  save(reviews: StoredReview[]): Promise<void>;
  image(path: string): Promise<Uint8Array | null>;
}

export type AiOutcome =
  | { on: false }
  | {
      on: true;
      model: string;
      pieces: number;
      reviewed: number;
      sure: number;
      failed: number;
      skipped: number;
      saved: boolean;
      error?: string;
      text: { kept: true } | { kept: false; problem: ReportTextProblem | "failed"; detail: string };
    };

export function aiReviewer(env: Record<string, string | undefined> = process.env, usage?: AiUsageTag): WorkReviewer | null {
  if (usage && usage.feature !== "report" && usage.feature !== "work_review") return null;
  const fake = env.AI_REVIEW_FAKE;
  if (env.NODE_ENV !== "production" && (fake === "sure" || fake === "unsure")) return fakeReviewer({ mode: fake });
  const client = aiClient(env, undefined, { usage: { ...usage, feature: usage?.feature === "report" ? "report" : "work_review" } });
  return client ? aiWorkReviewer(client) : null;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// External (Node.js): attach a no-op catch handler so an eagerly started or raced promise rejecting before await does not trigger unhandledRejection.
function aborted(signal: AbortSignal): Promise<never> {
  const p = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new Error("time is up"));
    else signal.addEventListener("abort", () => reject(new Error("time is up")), { once: true });
  });
  p.catch(() => {});
  return p;
}

async function reviewAll(pieces: ReviewPiece[], reviewer: WorkReviewer, store: ReviewStore, ms: number): Promise<StoredReview[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const stop = aborted(controller.signal);
  const done: StoredReview[] = [];
  let next = 0;
  const one = async (piece: ReviewPiece) => {
    const png = piece.image ? await store.image(piece.image) : null;
    if (!png && !piece.text) throw new Error("the drawing could not be read");
    const { prompt, answer, rightAnswer, correct, level, misconception, text } = piece;
    const result = await reviewer.review({ prompt, answer, rightAnswer, correct, level, misconception, text, png }, controller.signal);
    const review = workReview(piece, result);
    const score = Number.isFinite(result.score) ? Math.round(Math.min(1, Math.max(0, result.score)) * 1000) / 1000 : 0;
    return { ...review, comment: review.comment.slice(0, STORED_COMMENT_MAX), score, model: reviewer.model.slice(0, 80) };
  };
  const worker = async () => {
    while (next < pieces.length && !controller.signal.aborted) {
      const piece = pieces[next++];
      try {
        done.push(await Promise.race([one(piece), stop]));
      } catch (e) {
        console.error("[ai] review failed", piece.questionId, message(e));
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(REVIEW_CONCURRENCY, pieces.length) }, worker));
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return done;
}

async function writeText(model: ReportModel, reviewer: WorkReviewer, ms: number): Promise<{ text: string } | { error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return { text: await Promise.race([reviewer.reportText(model, controller.signal), aborted(controller.signal)]) };
  } catch (e) {
    console.error("[ai] report text failed", message(e));
    return { error: message(e).slice(0, 200) };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function aiReport({
  reviewer,
  pieces: loadPieces,
  store,
  build,
  reviewMs = REVIEW_STAGE_MS,
  textMs = TEXT_STAGE_MS,
}: {
  reviewer: WorkReviewer | null;
  pieces: () => Promise<ReviewPiece[]>;
  store: ReviewStore;
  build: (workReviews: WorkReview[], reportText: string | null) => ReportModel;
  reviewMs?: number;
  textMs?: number;
}): Promise<{ model: ReportModel; ai: AiOutcome }> {
  if (!reviewer) return { model: build([], null), ai: { on: false } };

  let pieces: ReviewPiece[] = [];
  let stored: StoredReview[] = [];
  let error: string | undefined;
  try {
    [pieces, stored] = await Promise.all([loadPieces(), store.stored()]);
  } catch (e) {
    error = message(e).slice(0, 200);
    console.error("[ai] loading the work failed", error);
    [pieces, stored] = [[], []];
  }
  const have = new Set(stored.map((r) => r.questionId));
  const ordered = [...pieces.filter((p) => p.required), ...pieces.filter((p) => !p.required)];
  const todo = ordered.slice(0, REVIEW_MAX).filter((p) => !have.has(p.questionId));
  const fresh = todo.length > 0 ? await reviewAll(todo, reviewer, store, reviewMs) : [];
  let saved = true;
  if (fresh.length > 0) {
    try {
      await store.save(fresh);
    } catch (e) {
      saved = false;
      console.error("[ai] storing reviews failed", message(e));
    }
  }
  const reviews: WorkReview[] = [...stored, ...fresh].map(({ questionId, errorType, kind, comment, confidence }) => ({ questionId, errorType: errorType.slice(0, REVIEW_ERROR_TYPE_MAX), kind, comment, confidence }));

  const plain = build(reviews, null);
  const written = await writeText(plain, reviewer, textMs);
  const check = "text" in written ? checkReportText(plain, written.text) : null;
  const model = "text" in written && check?.ok ? build(reviews, written.text) : plain;
  return {
    model,
    ai: {
      on: true,
      model: reviewer.model,
      pieces: pieces.length,
      reviewed: reviews.length,
      sure: reviews.filter((r) => r.confidence === "high").length,
      failed: todo.length - fresh.length,
      skipped: Math.max(0, ordered.length - REVIEW_MAX),
      saved,
      ...(error ? { error } : {}),
      text: check?.ok ? { kept: true } : check ? { kept: false, problem: check.problem, detail: check.detail } : { kept: false, problem: "failed", detail: "error" in written ? written.error : "" },
    },
  };
}
