import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import type { FactAnswerBody } from "@/lib/assessment-v2-attempt/test-client";

type PendingAnswer = { kind: "answer"; position: number; answer: FactAnswerBody };
export type PendingFacts = PendingAnswer | { kind: "end" };
type CurrentFact = { view: RunningFactsV2View; fact: RunningFactsV2View["facts"][number] };
type FactsRead = { stopFrom: number | null; count: number; limit: number; busy: boolean };
type Poll = { kind: "poll" };

export type FactsRecovery =
  | (CurrentFact & { kind: "current"; notice: "end-not-applied" | null })
  | (CurrentFact & { kind: "retry-answer"; pending: PendingAnswer })
  | { kind: "stopped"; view: Extract<FactsStepV2View, { status: "ended" }>; notice: "answer-not-saved" | "answer-unconfirmed" | null }
  | { kind: "retry-read"; pending: PendingFacts | null }
  | { kind: "retry-start" };

/**
 * A successful write needs no pending request. For an uncertain write, only a read can resolve it.
 * A consumed slot does not tell us whose answer or skip was stored if another tab or device used it.
 */
export function recoverFacts(view: FactsStepV2View | null, pending: PendingFacts | null): FactsRecovery;
export function recoverFacts(view: FactsStepV2View | null, pending: PendingFacts | null, read: FactsRead): FactsRecovery | Poll;
export function recoverFacts(view: FactsStepV2View | null, pending: PendingFacts | null, read?: FactsRead): FactsRecovery | Poll {
  const waitingForStop = read?.stopFrom != null && view?.status === "running" && view.position <= read.stopFrom && pending?.kind !== "end";
  if (read && read.count < read.limit && (read.busy || waitingForStop)) return { kind: "poll" };
  if (!view || waitingForStop) return { kind: "retry-read", pending };
  if (view.status === "not_started") return pending || read?.stopFrom != null ? { kind: "retry-read", pending } : { kind: "retry-start" };
  if (view.status === "ended") {
    const unconfirmed = pending?.kind === "answer" && (view.position === null || view.position <= pending.position);
    // A timed stop can still accept an answer that arrived within the late margin.
    const notice = !unconfirmed ? null : view.position !== null && view.endedBy === "early" ? "answer-not-saved" : "answer-unconfirmed";
    return { kind: "stopped", view, notice };
  }

  const fact = view.facts[0];
  if (!fact) return { kind: "retry-read", pending };
  if (pending?.kind === "answer" && pending.position === view.position &&
      pending.answer.factId === fact.id && pending.answer.answerToken === view.answerToken) {
    return { kind: "retry-answer", view, fact, pending };
  }
  return { kind: "current", view, fact, notice: pending?.kind === "end" ? "end-not-applied" : null };
}
