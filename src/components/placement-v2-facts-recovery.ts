import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import type { FactAnswerBody } from "@/lib/assessment-v2-attempt/test-client";

export type PendingAnswer = { kind: "answer"; position: number; answer: FactAnswerBody };
export type PendingFacts = PendingAnswer | { kind: "end" };
type CurrentFact = { view: RunningFactsV2View; fact: RunningFactsV2View["facts"][number] };
type FactsRead = { count: number; limit: number; busy: boolean };
type Poll = { kind: "poll" };

type StoppedNotice = "answer-not-saved" | "answer-unconfirmed";

export type FactsClock = { closed: boolean; stopFrom: number | null };
export const OPEN_CLOCK: FactsClock = { closed: false, stopFrom: null };

export const FACTS_AHEAD_LIMIT = 5;
export type QueuedAnswer = { position: number; answer: Omit<FactAnswerBody, "answerToken">; waitingSince: number };
export type FactsAhead = { view: RunningFactsV2View; queue: readonly QueuedAnswer[] };

export function unsavedAnswers(view: FactsStepV2View, queue: readonly QueuedAnswer[]): readonly QueuedAnswer[] {
  if (view.status === "not_started") return queue;
  const left = queue.filter(({ position }) => view.position === null || position >= view.position);
  if (view.status === "ended") return left;
  return left.every(({ position, answer }, i) => position === view.position + i && answer.factId === view.facts[i]?.id) ? left : [];
}

export function nextToSend({ view, queue }: FactsAhead): PendingAnswer | null {
  const [first] = queue;
  return first ? { kind: "answer", position: first.position, answer: { ...first.answer, answerToken: view.answerToken } } : null;
}

export function shownFact({ view, queue }: FactsAhead) {
  const next = queue.length < FACTS_AHEAD_LIMIT ? view.facts[queue.length] : undefined;
  if (next || queue.length === 0) return { fact: next, position: view.position + queue.length, waiting: null };
  const last = queue[queue.length - 1];
  return { fact: view.facts[queue.length - 1], position: last.position, waiting: last.answer.response };
}

export type FactsRecovery =
  | (CurrentFact & { kind: "current"; pending: PendingAnswer | null; notice: "end-unchecked" | null })
  | (CurrentFact & { kind: "retry-answer"; pending: PendingAnswer })
  | { kind: "stopped"; view: Extract<FactsStepV2View, { status: "ended" }>; notice: StoppedNotice | null }
  | { kind: "retry-read"; pending: PendingFacts | null; closed: boolean }
  | { kind: "retry-start" };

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
    const notice = !unconfirmed ? null : view.position !== null && view.endedBy === "early" ? "answer-not-saved" : "answer-unconfirmed";
    return { kind: "stopped", view, notice };
  }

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

export type FactsBusy = "save" | "check" | "continue" | null;
export type FailureLine = { text: string; alert: boolean };

const failures = {
  start: "Something went wrong opening the warm-up.",
  answer: "We couldn't check if your answer was saved.",
  answers: "We couldn't check if your answers were saved.",
  stop: "We couldn't check if the warm-up ended.",
  continue: "Something went wrong opening the placement questions. Try again.",
};
export const END_UNCHECKED = failures.stop;
export const STILL_SAVING = "We can't save your answers right now. Keep going. We're trying again.";
export const WAIT_FOR_SAVING = "We can't save your answers right now. Wait here. We're trying again.";
export const OPENING_QUESTION = "Opening Question 1…";
const ESCAPE = "Try again, or go to Question 1.";

function failureOf(recovery: FactsRecovery, unsaved: number): string | null {
  const answer = unsaved > 1 ? failures.answers : failures.answer;
  if (recovery.kind === "retry-start") return failures.start;
  if (recovery.kind === "retry-answer") return answer;
  if (recovery.kind !== "retry-read") return null;
  const { pending, closed } = recovery;
  return pending?.kind === "answer" ? answer : pending?.kind === "end" || closed ? failures.stop : failures.start;
}

export function failureLine(failure: FactsRecovery | "continue" | null, busy: FactsBusy, unsaved = 1): FailureLine | null {
  const text = failure === "continue" ? failures.continue : failure && failureOf(failure, unsaved);
  if (!text) return null;
  if (busy) return { text: busy === "continue" ? OPENING_QUESTION : "Checking…", alert: false };
  return { text: failure === "continue" ? text : `${text} ${ESCAPE}`, alert: true };
}

export function stoppedLine(notice: StoppedNotice, unsaved: number): string {
  if (unsaved > 1) return notice === "answer-not-saved" ? `Your last ${unsaved} answers weren't saved.` : `We couldn't check if your last ${unsaved} answers were saved.`;
  return notice === "answer-not-saved" ? "Your last answer wasn't saved." : "We couldn't check if your last answer was saved.";
}
