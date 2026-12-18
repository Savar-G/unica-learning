import type { StartState } from "@/lib/assessment";

export const RESULT_LATE_MS = 3_600_000;

export const resultLate = (completedAt: number, now: number): boolean => now - completedAt > RESULT_LATE_MS;

export const reportLate = (state: StartState, report: string | undefined, now: number): boolean =>
  state.kind === "wait" && !report && resultLate(state.completedAt, now);

export const reportLateNow = (state: StartState, report: string | undefined): boolean => reportLate(state, report, Date.now());
