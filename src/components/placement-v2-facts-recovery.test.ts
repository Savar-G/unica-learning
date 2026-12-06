import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { FactsStepV2View } from "@/lib/assessment-v2-attempt/facts-step";
import { recoverFacts, type PendingFacts } from "./placement-v2-facts-recovery";

const position = fc.nat(599);
const factAt = (position: number) => ({ id: `f${position}-2p6`, a: 2, op: "+" as const, b: 6 });
const tokenAt = (position: number) => `token-${position}`;

const pairs = fc.record({ position, answered: position, elapsedMs: fc.nat(119_999) }).chain((sample) => {
  const { position, elapsedMs } = sample;
  const progress = { seconds: 120, position, answered: Math.min(position, sample.answered), elapsedMs };
  const view = fc.oneof(
    fc.constant(null),
    fc.constant<FactsStepV2View>({ status: "not_started", seconds: 120 }),
    fc.constant<FactsStepV2View>({ ...progress, status: "running", remainingMs: 120_000 - elapsedMs, facts: [factAt(position), factAt(position + 1)], answerToken: tokenAt(position) }),
    fc.constant<FactsStepV2View>({ ...progress, status: "ended", endedBy: "early" }),
    fc.constant<FactsStepV2View>({ ...progress, status: "ended", endedBy: "time", elapsedMs: 120_000 }),
    fc.constant<FactsStepV2View>({ status: "ended", endedBy: "early", elapsedMs: 0, seconds: 120, answered: 0, position: null }),
  );
  const pending = fc.oneof(
    fc.constant(null),
    fc.constant<PendingFacts>({ kind: "end" }),
    fc.record({
      position: fc.oneof(fc.constant(position), fc.nat(599)),
      sameFact: fc.boolean(), sameToken: fc.boolean(), response: fc.nat(999), browserMs: fc.nat(120_000),
    }).map(({ position, sameFact, sameToken, response, browserMs }): PendingFacts => ({
      kind: "answer", position,
      answer: {
        factId: sameFact ? factAt(position).id : "different-fact",
        answerToken: sameToken ? tokenAt(position) : "different-token",
        response: String(response), browserMs,
      },
    })),
  );
  return fc.tuple(view, pending);
});

describe("recoverFacts", () => {
  it("only unlocks the server's current fact and opens it when the pending identity differs", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending);
      if (recovery.kind === "current") {
        expect(view?.status).toBe("running");
        if (view?.status === "running") {
          expect(recovery.view).toBe(view);
          expect(recovery.fact).toBe(view.facts[0]);
        }
      }
      if (view?.status === "running" && pending?.kind === "answer" &&
          (view.position !== pending.position || view.answerToken !== pending.answer.answerToken || view.facts[0].id !== pending.answer.factId)) {
        expect(recovery.kind).toBe("current");
      }
    }), { numRuns: 500 });
  });

  it("only reports a missing answer when an early stop proves its position was never consumed", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending);
      const missing = view?.status === "ended" && view.endedBy === "early" && pending?.kind === "answer" && view.position !== null && view.position <= pending.position;
      expect(recovery.kind === "stopped" && recovery.notice === "answer-not-saved").toBe(missing);
      if (view?.status === "ended" && pending?.kind === "answer" && view.position !== null && view.position > pending.position) {
        expect(recovery).toEqual({ kind: "stopped", view, notice: null });
      }
    }), { numRuns: 500 });
  });

  it("retries the exact submitted answer only while the position, fact and token are current", () => {
    fc.assert(fc.property(pairs, ([view, pending]) => {
      const recovery = recoverFacts(view, pending);
      const sameFact = view?.status === "running" && pending?.kind === "answer" && view.position === pending.position &&
        view.facts[0].id === pending.answer.factId && view.answerToken === pending.answer.answerToken;
      expect(recovery.kind === "retry-answer").toBe(sameFact);
      if (recovery.kind === "retry-answer") expect(recovery.pending).toBe(pending);
    }), { numRuns: 500 });
  });
});
