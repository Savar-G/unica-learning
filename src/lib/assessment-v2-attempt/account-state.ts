import { RETAKE_DAYS, type StartState } from "@/lib/assessment";
import { reportPath } from "@/lib/report-view";
import { attemptPath } from "./test-client";

const DAY_MS = 24 * 60 * 60_000;

export interface V2ChildAttempt {
  id: string;
  childId: string;
  status: "in_progress" | "completed" | "expired";
  resumeUntil: number;
  completedAt: number | null;
}

export type V2Route = { kind: "resume"; attemptId: string; path: string } | { kind: "report"; attemptId: string; completedAt: number; path: string };

export function newestV2Report(attempts: readonly V2ChildAttempt[], childId: string): { attemptId: string; completedAt: number; path: string } | null {
  let newest: V2ChildAttempt | null = null;
  for (const a of attempts) {
    if (a.childId !== childId || a.status !== "completed" || a.completedAt === null) continue;
    if (!newest || a.completedAt > newest.completedAt!) newest = a;
  }
  return newest ? { attemptId: newest.id, completedAt: newest.completedAt!, path: reportPath(newest.id) } : null;
}

export function withV2Attempts(
  v1: StartState,
  attempts: readonly V2ChildAttempt[],
  childId: string,
  now: number,
  { resumable }: { resumable: boolean },
): { state: StartState; route: V2Route | null } | null {
  if (v1.kind === "resume" || v1.kind === "finish") return null;
  const open = resumable && attempts.find((a) => a.childId === childId && a.status === "in_progress" && now <= a.resumeUntil);
  if (open) return { state: { kind: "resume", attemptId: open.id, resumeUntil: open.resumeUntil }, route: { kind: "resume", attemptId: open.id, path: attemptPath(open.id) } };
  const report = newestV2Report(attempts, childId);
  if (!report) return null;
  if (v1.kind === "wait" && v1.completedAt >= report.completedAt) return null;
  const opensAt = report.completedAt + RETAKE_DAYS * DAY_MS;
  if (now < opensAt) return { state: { kind: "wait", completedAt: report.completedAt, opensAt }, route: { kind: "report", ...report } };
  return v1.kind === "start" && !v1.retake ? { state: { kind: "start", retake: true }, route: null } : null;
}

export const hasOpenV2 = (attempts: readonly V2ChildAttempt[], now: number): boolean =>
  attempts.some((a) => a.status === "in_progress" && now <= a.resumeUntil);

export interface AccountTestStates {
  states: Map<string, StartState>;
  v2Reports: Map<string, { path: string; completedAt: number }>;
}

export function foldV2States(
  childIds: readonly string[],
  v1: ReadonlyMap<string, StartState>,
  attempts: readonly V2ChildAttempt[],
  now: number,
  { resumable }: { resumable: boolean },
): AccountTestStates {
  const states = new Map(v1);
  const v2Reports: AccountTestStates["v2Reports"] = new Map();
  for (const childId of childIds) {
    const merged = withV2Attempts(states.get(childId) ?? { kind: "start", retake: false }, attempts, childId, now, { resumable });
    if (merged) states.set(childId, merged.state);
    const report = newestV2Report(attempts, childId);
    if (report) v2Reports.set(childId, { path: report.path, completedAt: report.completedAt });
  }
  return { states, v2Reports };
}
