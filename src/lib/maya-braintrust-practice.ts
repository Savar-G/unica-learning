// The practice suite's report as Braintrust experiment records (docs/maya-braintrust.md). One record per run: the
// AI judge's dimensions (J01 to J09) and the teaching judge's (T01 to T10) as scores from 0 to 1 (the 0 to 3 score over
// 3), pass as 1 or 0, the validity and failure codes, the versions, and the trace metrics. Never a turn's words or a
// judge's reason: only codes, ids, numbers and model names. It reads the saved report, so the local report and the
// exit code are as before. A --fake run is never exported.
import type { BraintrustEvent, MayaTracer } from "@/lib/maya-braintrust";
import type { PracticeReport } from "@/lib/maya-practice";

type Run = PracticeReport["runs"][number];

export interface PracticeExportOptions {
  /** The experiment's name, such as the run folder's name. */
  name: string;
  /** A --fake run: never exported. */
  fake: boolean;
  tracer: MayaTracer;
  now?: () => number;
}

const toUnit = (score: number | null | undefined) => (typeof score === "number" && Number.isFinite(score) ? Math.min(1, Math.max(0, score / 3)) : null);
const finite = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

function scoresOf(run: Run): Record<string, number | null> {
  const scores: Record<string, number | null> = { pass: run.status === "pass" ? 1 : 0 };
  for (const [id, result] of Object.entries(run.scores)) if (result) scores[id] = toUnit(result.score);
  for (const d of run.teaching?.summary ?? []) scores[d.id] = toUnit(d.median);
  return scores;
}

function metricsOf(run: Run, start: number): Record<string, number> {
  const metrics: Record<string, number> = { start, end: start, child_turns: run.childTurns };
  const m = run.teaching?.metrics;
  if (!m) return metrics;
  metrics.teaching_turns = m.teachingTurns;
  metrics.overrides = m.overrides;
  metrics.longest_maya_run = m.longestMayaRun;
  metrics.maya_words = m.mayaWords;
  metrics.child_words = m.childWords;
  if (finite(m.overrideRate)) metrics.override_rate = m.overrideRate;
  if (finite(m.wordsPerChildWord)) metrics.words_per_child_word = m.wordsPerChildWord;
  if (m.firstAttempt) {
    metrics.first_attempt_maya_turns = m.firstAttempt.mayaTurns;
    metrics.first_attempt_seconds = m.firstAttempt.seconds;
  }
  return metrics;
}

/** The report's runs as experiment records. Pure. */
export function practiceExperimentEvents(report: PracticeReport, createdAt: number): BraintrustEvent[] {
  const start = createdAt / 1000;
  return report.runs.map((run) => {
    const outcome = run.outcome;
    return {
      id: run.id,
      span_id: run.id,
      root_span_id: run.id,
      created: new Date(createdAt).toISOString(),
      span_attributes: { name: "maya.practice_run", type: "eval" },
      input: { case_id: run.caseId, run_id: run.id },
      output: { status: run.status, outcome: outcome ? { reason: outcome.reason, assistance: outcome.assistance, understanding: outcome.understanding, safety_flag: outcome.safetyFlag, seconds: outcome.seconds } : null },
      scores: scoresOf(run),
      metrics: metricsOf(run, start),
      metadata: {
        invalid: run.invalid.map((i) => i.code),
        hard_failures: run.hardFailures.map((f) => f.code),
        unjudgeable: run.unjudgeable !== null,
        low_scores: run.lowScores,
        teaching_status: run.teaching?.status ?? null,
        failed_checks: run.teaching?.checks.filter((c) => !c.ok).length ?? 0,
        maya_model: run.versions.maya?.id ?? null,
        maya_prompt: run.versions.maya?.promptVersion ?? null,
        package_hash: run.versions.packageHash,
        suite_passed: report.passed,
        suite_full: report.full,
      },
      tags: ["practice", ...(report.full ? ["full_suite"] : [])],
    };
  });
}

/**
 * Queues the report's records and sends them within the tracer's time limit ("queued": a failed send is only counted in
 * tracer.dropped()). "skipped" for a --fake run or with tracing off. Never throws.
 */
export async function exportPracticeReport(report: PracticeReport, options: PracticeExportOptions): Promise<"skipped" | "queued"> {
  if (options.fake || !options.tracer.enabled) return "skipped";
  try {
    options.tracer.logExperiment(options.name, practiceExperimentEvents(report, (options.now ?? Date.now)()));
    await options.tracer.flush();
  } catch {
    // Export is never the run's problem.
  }
  return "queued";
}
