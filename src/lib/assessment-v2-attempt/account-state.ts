// A child's v2 tests on the account pages (UNI-333). The v1 start state (src/lib/assessment/attempt.ts) knows only v1
// tests, so after the cut-over a parent coming back to /account would see "Start test" again and lose the way back to
// the v2 report, and "Start test" would open a second v2 attempt. These rules fold the child's own v2 attempts into the
// same start state, with the v1 rules: an open test comes first (an open v1 test still finishes on v1), then the 30-day
// wait after the newest completed test, whose report is the one shown. Pure: no database or clock.
import { RETAKE_DAYS, type StartState } from "@/lib/assessment";
import { reportPath } from "@/lib/report-view";
import { attemptPath } from "./test-client";

const DAY_MS = 24 * 60 * 60_000;

/** One of the family's own v2 attempts of a child (a row of assessment_v2_attempts), with times as epoch milliseconds. */
export interface V2ChildAttempt {
  id: string;
  childId: string;
  status: "in_progress" | "completed" | "expired";
  resumeUntil: number;
  completedAt: number | null;
}

/** Where the child's v2 state sends the parent: the open attempt, or the newest completed attempt's report. */
export type V2Route = { kind: "resume"; attemptId: string; path: string } | { kind: "report"; attemptId: string; completedAt: number; path: string };

/** The child's newest completed v2 attempt, with its report's path; null when it has none. */
export function newestV2Report(attempts: readonly V2ChildAttempt[], childId: string): { attemptId: string; completedAt: number; path: string } | null {
  let newest: V2ChildAttempt | null = null;
  for (const a of attempts) {
    if (a.childId !== childId || a.status !== "completed" || a.completedAt === null) continue;
    if (!newest || a.completedAt > newest.completedAt!) newest = a;
  }
  return newest ? { attemptId: newest.id, completedAt: newest.completedAt!, path: reportPath(newest.id) } : null;
}

/**
 * The child's start state with their v2 attempts folded in, and where a v2 attempt sends the parent; null keeps the v1
 * state as it is. `resumable`: the v2 gate is open for this parent, so an open v2 attempt can be answered at
 * /start/resume (otherwise it is left out, and nothing points at a page that would not open).
 * - An open v1 test (resume, finish) always comes first: it finishes on the v1 engine.
 * - An open v2 attempt inside its window: "Continue test", at /start/resume.
 * - The newest completed test is a v2 attempt from the last RETAKE_DAYS: the wait, with that attempt's report. A newer
 *   completed v1 test keeps its own wait.
 * - A v2 attempt completed longer ago: the next test is a retake ("Start test", with new questions).
 */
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

/** Whether any child has an open v2 attempt inside its window, so the page reads the v2 gate only when it matters. */
export const hasOpenV2 = (attempts: readonly V2ChildAttempt[], now: number): boolean =>
  attempts.some((a) => a.status === "in_progress" && now <= a.resumeUntil);

/** The account pages' view of the children's tests: v1 start states with each child's v2 attempts folded in. */
export interface AccountTestStates {
  states: Map<string, StartState>;
  /** Each child's newest completed v2 report, by child id. */
  v2Reports: Map<string, { path: string; completedAt: number }>;
}

/** Folds the children's v2 attempts into their v1 start states (withV2Attempts), child by child. */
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
