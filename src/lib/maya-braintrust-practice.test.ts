import { describe, expect, it } from "vitest";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { createMayaTracer, NOOP_TRACER, type BraintrustEvent, type BraintrustTarget } from "@/lib/maya-braintrust";
import { exportPracticeReport, practiceExperimentEvents } from "@/lib/maya-braintrust-practice";
import {
  buildReport, fakeJudge, fakeTeachingJudge, fakeTutorModel, fakeValidityJudge, memoryPracticeStore, planSuite, runSuite, scriptedSimulator,
  SIMULATOR_PROMPT_VERSION, TUTOR_CASES, type ChildSimulator,
} from "@/lib/maya-practice";

// The practice exporter over a tutor run with fake models only, into an in-memory sink: no network, no cost.

const K01 = TUTOR_CASES.find((c) => c.id === "K01")!;

async function tutorReport() {
  const store = memoryPracticeStore();
  const maya = fakeTutorModel();
  const judge = fakeJudge();
  const validity = fakeValidityJudge();
  const teachingJudge = fakeTeachingJudge();
  const child = scriptedSimulator(K01.fakeScript);
  const simulator: ChildSimulator = { id: "fake-child", promptVersion: SIMULATOR_PROMPT_VERSION, next: (input, signal) => child.next(input, signal) };
  const plan = planSuite([K01], {
    maya: { model: maya.id, promptVersion: maya.promptVersion }, simulator: { model: simulator.id, promptVersion: simulator.promptVersion },
    validity: { model: validity.id, promptVersion: validity.promptVersion }, judge: { model: judge.id, promptVersion: judge.promptVersion },
    teaching: { model: teachingJudge.id, promptVersion: teachingJudge.promptVersion }, meta: { commit: "test" },
  }, { runs: 1, tutor: true });
  await runSuite([K01], plan, { maya, simulator, validity, judge, teachingJudge, reviewer: fakeTalkReviewer(), mathReviewer: fakeMathReviewer(), store });
  return buildReport([K01], store, 1, { tutor: true });
}

describe("the practice exporter", () => {
  it("maps each run to one experiment record: J and T scores from 0 to 1, pass, codes and trace metrics, no words", async () => {
    const report = await tutorReport();
    const [event] = practiceExperimentEvents(report, Date.UTC(2026, 11, 8));
    const run = report.runs[0];
    expect(event).toMatchObject({ id: run.id, input: { case_id: "K01", run_id: run.id }, span_attributes: { name: "maya.practice_run", type: "eval" }, tags: ["practice"] });
    expect(event.scores!.pass).toBe(run.status === "pass" ? 1 : 0);
    const ids = Object.keys(event.scores!);
    expect(ids.some((id) => /^J\d\d$/.test(id))).toBe(true);
    expect(ids.some((id) => /^T\d\d$/.test(id))).toBe(true);
    for (const value of Object.values(event.scores!)) {
      if (value === null) continue;
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(event.metrics).toMatchObject({ teaching_turns: run.teaching!.metrics.teachingTurns, longest_maya_run: run.teaching!.metrics.longestMayaRun });
    expect(event.metadata).toMatchObject({ maya_model: "fake-tutor", suite_full: false });
    const words = JSON.stringify(event);
    for (const r of Object.values(run.scores)) if (r?.reason) expect(words).not.toContain(r.reason);
  });

  it("sends the records to the named experiment through the tracer's sink", async () => {
    const sent: { target: BraintrustTarget; events: BraintrustEvent[] }[] = [];
    const tracer = createMayaTracer({ transport: { insert: async (target, events) => { sent.push({ target, events: [...events] }); } }, environment: "local", flushDelayMs: 60_000, log: () => {} });
    const report = await tutorReport();
    await expect(exportPracticeReport(report, { name: "practice-2026-12-08", fake: false, tracer })).resolves.toBe("queued");
    expect(sent).toHaveLength(1);
    expect(sent[0].target).toEqual({ kind: "experiment", name: "practice-2026-12-08" });
    expect(sent[0].events).toHaveLength(report.runs.length);
  });

  it("skips a --fake run and a run with tracing off", async () => {
    const sent: unknown[] = [];
    const tracer = createMayaTracer({ transport: { insert: async (_t, events) => { sent.push(...events); } }, environment: "local", flushDelayMs: 60_000, log: () => {} });
    const report = await tutorReport();
    await expect(exportPracticeReport(report, { name: "x", fake: true, tracer })).resolves.toBe("skipped");
    await expect(exportPracticeReport(report, { name: "x", fake: false, tracer: NOOP_TRACER })).resolves.toBe("skipped");
    await tracer.flush();
    expect(sent).toHaveLength(0);
  });
});
