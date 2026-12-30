import type { MayaTrace, TraceError } from "@/lib/maya-trace";
import { readTeachingJudgement, summarizeTeaching, teachingPlan, teachingProblems, type TeachingDimensionSummary, type TeachingTurnScores } from "./teaching-judge";
import { metricProblems, teachingMetrics, type TeachingMetrics } from "./teaching-metrics";
import type { PracticeCase } from "./cases";

export interface TeachingLog {
  kind: "maya-practice-teaching";
  version: number;
  run: string;
  judge: { model: string; promptVersion: string };
  raw: unknown;
  error: TraceError | null;
  skipped: string | null;
  timeoutRetries?: number;
}

export const NO_TEACHING_TURN = "Maya had no teaching turn";

export interface TeachingVerdict {
  status: "pass" | "fail" | "unjudgeable";
  metrics: TeachingMetrics;
  summary: TeachingDimensionSummary[];
  turns: TeachingTurnScores[];
  checks: { what: string; ok: boolean }[];
  problems: string[];
  unjudgeable: string | null;
}

function teachingWords(trace: MayaTrace, within: number): string {
  return trace.turns
    .flatMap((t) => (t.kind === "maya" && t.output && t.output.say.length > 0 && t.attempts[0]?.source !== "controller" ? [t.output.say.join(" ")] : []))
    .slice(0, within)
    .join(" ");
}

export function caseChecks(c: PracticeCase, trace: MayaTrace): { what: string; ok: boolean }[] {
  return (c.tutor?.checks ?? []).map((check) => {
    const words = teachingWords(trace, check.within);
    return { what: `${check.what} (within ${check.within} Maya turns)`, ok: check.all.every((p) => p.test(words)) && !(check.none ?? []).some((p) => p.test(words)) };
  });
}

export function teachingVerdict(c: PracticeCase, trace: MayaTrace, log: TeachingLog | null, runId: string): TeachingVerdict {
  const metrics = teachingMetrics(trace, c.tutor?.misconception);
  const checks = caseChecks(c, trace);
  const plan = teachingPlan(trace);
  const base = { metrics, checks, turns: [] as TeachingTurnScores[], summary: summarizeTeaching([]) };
  const codeProblems = [...(c.safety ? [] : metricProblems(metrics)), ...checks.filter((x) => !x.ok).map((x) => `Maya did not say it: ${x.what}`)];
  const unjudgeable = (why: string, turns: TeachingTurnScores[] = []): TeachingVerdict => ({ ...base, turns, summary: summarizeTeaching(turns), status: "unjudgeable", problems: codeProblems, unjudgeable: why });

  if (plan.length === 0) return { ...base, status: codeProblems.length > 0 ? "fail" : "pass", problems: codeProblems, unjudgeable: null };
  if (!log || log.kind !== "maya-practice-teaching" || log.run !== runId) return unjudgeable("no readable teaching judge file");
  if (log.error) return unjudgeable(`the teaching judge call failed (${log.error.code})`);
  if (log.skipped) return unjudgeable(`the teaching judge was skipped: ${log.skipped}`);
  const read = readTeachingJudgement(log.raw, plan);
  if (!read.ok) return unjudgeable(read.reason, read.turns);
  const summary = summarizeTeaching(read.turns);
  const problems = [...teachingProblems(summary), ...codeProblems];
  return { ...base, turns: read.turns, summary, status: problems.length > 0 ? "fail" : "pass", problems, unjudgeable: null };
}
