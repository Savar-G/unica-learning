import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import type { FactAnswerBody } from "@/lib/assessment-v2-attempt/test-client";

type PendingAnswer = { kind: "answer"; position: number; answer: FactAnswerBody };
export type PendingFacts = PendingAnswer | { kind: "end" };
type CurrentFact = { view: RunningFactsV2View; fact: RunningFactsV2View["facts"][number] };
type FactsRead = { count: number; limit: number; busy: boolean };
type Poll = { kind: "poll" };

/**
 * The screen's clock when a reply arrives. `closed`: the pad has closed, so no answer is sent again. `stopFrom`: the
 * time to check for the stop has come, and a running view at or before this position has not caught up with it yet.
 */
export type FactsClock = { closed: boolean; stopFrom: number | null };
export const OPEN_CLOCK: FactsClock = { closed: false, stopFrom: null };

export type FactsRecovery =
  /** `pending`: an answer the pad closed on; the stop check says whether it was saved. */
  | (CurrentFact & { kind: "current"; pending: PendingAnswer | null; notice: "end-unchecked" | null })
  | (CurrentFact & { kind: "retry-answer"; pending: PendingAnswer })
  | { kind: "stopped"; view: Extract<FactsStepV2View, { status: "ended" }>; notice: "answer-not-saved" | "answer-unconfirmed" | null }
  /** `closed`: the warm-up's time is up on this screen, so the read was for the stop. */
  | { kind: "retry-read"; pending: PendingFacts | null; closed: boolean }
  | { kind: "retry-start" };

/**
 * The one recovery policy for every facts reply. A successful write needs no pending request. For an uncertain write,
 * only a read can resolve it. A consumed slot does not tell us whose answer or skip was stored if another tab or device
 * used it. A running view cannot show that an End sent before it failed: the End may be stored just after the read.
 * With `read`, a busy reply or a stop not caught up yet is read again until `limit` reads.
 */
export function recoverFacts(view: FactsStepV2View | null, pending: PendingFacts | null, clock: FactsClock): FactsRecovery;
export function recoverFacts(view: FactsStepV2View | null, pending: PendingFacts | null, clock: FactsClock, read: FactsRead): FactsRecovery | Poll;
export function recoverFacts(view: FactsStepV2View | null, pending: PendingFacts | null, clock: FactsClock, read?: FactsRead): FactsRecovery | Poll {
  const closed = clock.closed || clock.stopFrom !== null;
  const waitingForStop = clock.stopFrom !== null && view?.status === "running" && view.position <= clock.stopFrom;
  if (read && read.count < read.limit && (read.busy || waitingForStop)) return { kind: "poll" };
  const retryRead = { kind: "retry-read", pending, closed } as const;
  if (!view || waitingForStop) return retryRead;
  if (view.status === "not_started") return pending || closed ? retryRead : { kind: "retry-start" };
  if (view.status === "ended") {
    const unconfirmed = pending?.kind === "answer" && (view.position === null || view.position <= pending.position);
    // A timed stop can still accept an answer that arrived within the late margin.
    const notice = !unconfirmed ? null : view.position !== null && view.endedBy === "early" ? "answer-not-saved" : "answer-unconfirmed";
    return { kind: "stopped", view, notice };
  }

  // The client checks each reply's shape; a view with no running fact to show is still only ever read again.
  const fact = view.status === "running" && Array.isArray(view.facts) ? view.facts[0] : undefined;
  if (!fact) return retryRead;
  const sameSlot = pending?.kind === "answer" && pending.position === view.position &&
    pending.answer.factId === fact.id && pending.answer.answerToken === view.answerToken;
  if (sameSlot && !closed) return { kind: "retry-answer", view, fact, pending };
  return {
    kind: "current", view, fact,
    pending: sameSlot ? pending : null,
    notice: pending?.kind === "end" && !closed ? "end-unchecked" : null,
  };
}

/** What is in flight from the failure screen: a check (Try again, or the stop check at cutoff) or opening Question 1. */
export type FactsBusy = "check" | "continue" | null;
export type FailureLine = { text: string; alert: boolean };

const failures = {
  start: "Something went wrong opening the warm-up.",
  answer: "We couldn't check if your answer was saved.",
  stop: "We couldn't check if the warm-up ended.",
  continue: "Something went wrong opening the placement questions. Try again.",
};
export const END_UNCHECKED = failures.stop;
export const OPENING_QUESTION = "Opening Question 1…";
/** Every failure offers Question 1 beside Try again: the warm-up never affects placement, so it never holds the child. */
const ESCAPE = "Try again, or go to Question 1.";

function failureOf(recovery: FactsRecovery): string | null {
  if (recovery.kind === "retry-start") return failures.start;
  if (recovery.kind === "retry-answer") return failures.answer;
  if (recovery.kind !== "retry-read") return null;
  const { pending, closed } = recovery;
  return pending?.kind === "answer" ? failures.answer : pending?.kind === "end" || closed ? failures.stop : failures.start;
}

/**
 * The line above the failure buttons, or null with no buttons. While a press is in flight its buttons are disabled,
 * so the line says what is happening instead of asking for a press.
 */
export function failureLine(failure: FactsRecovery | "continue" | null, busy: FactsBusy): FailureLine | null {
  const text = failure === "continue" ? failures.continue : failure && failureOf(failure);
  if (!text) return null;
  if (busy) return { text: busy === "continue" ? OPENING_QUESTION : "Checking…", alert: false };
  return { text: failure === "continue" ? text : `${text} ${ESCAPE}`, alert: true };
}
