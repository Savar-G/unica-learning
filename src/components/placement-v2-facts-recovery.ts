import type { FactsStepV2View, RunningFactsV2View } from "@/lib/assessment-v2-attempt/facts-step";
import type { FactAnswerBody } from "@/lib/assessment-v2-attempt/test-client";

type PendingAnswer = { kind: "answer"; position: number; answer: FactAnswerBody };
export type PendingFacts = PendingAnswer | { kind: "end" };
type CurrentFact = { view: RunningFactsV2View; fact: RunningFactsV2View["facts"][number] };

export type FactsRecovery =
  | (CurrentFact & { kind: "current"; notice: "end-not-applied" | null })
  | (CurrentFact & { kind: "retry-answer"; pending: PendingAnswer })
  | { kind: "stopped"; view: Extract<FactsStepV2View, { status: "ended" }>; notice: "answer-not-saved" | "answer-unconfirmed" | null }
  | { kind: "retry-read"; pending: PendingFacts | null }
  | { kind: "retry-start" };

/** A successful write needs no pending request. For an uncertain write, only a read can resolve it. */
export function recoverFacts(view: FactsStepV2View | null, pending: PendingFacts | null): FactsRecovery {
  if (!view) return { kind: "retry-read", pending };
  if (view.status === "not_started") return pending ? { kind: "retry-read", pending } : { kind: "retry-start" };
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
