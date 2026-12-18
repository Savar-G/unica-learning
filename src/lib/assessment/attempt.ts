import type { Table } from "@/lib/state-machine";

export const RESUME_HOURS = 24;
export const RETAKE_DAYS = 30;

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

export const ATTEMPT_STATUSES = ["in_progress", "completed", "expired"] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];
export type AttemptEvent = "finish" | "expire";
export const ATTEMPT_MOVES: Table<AttemptStatus, AttemptEvent> = {
  in_progress: { finish: "completed", expire: "expired" },
  completed: {},
  expired: {},
};

export interface Attempt {
  id: string;
  status: AttemptStatus;
  startedAt: number;
  lastAnswerAt: number | null;
  resumeUntil: number;
  completedAt: number | null;
  answeredAll?: boolean;
  insufficientEvidence?: boolean;
  unreliable?: boolean;
}

export function startAttempt(id: string, now: number): Attempt {
  return { id, status: "in_progress", startedAt: now, lastAnswerAt: null, resumeUntil: now + RESUME_HOURS * HOUR_MS, completedAt: null };
}

export type AttemptState = "open" | "expired" | "completed";

export function attemptState(attempt: Attempt, now: number): AttemptState {
  if (attempt.status !== "in_progress") return attempt.status;
  if (attempt.insufficientEvidence) return "expired";
  return attempt.answeredAll || now <= attempt.resumeUntil ? "open" : "expired";
}

export function recordAnswer(attempt: Attempt, now: number): Attempt {
  const state = attemptState(attempt, now);
  if (state !== "open") throw new Error(`The test is ${state}`);
  return { ...attempt, lastAnswerAt: now, resumeUntil: now + RESUME_HOURS * HOUR_MS };
}

export type StartState =
  | { kind: "start"; retake: boolean }
  | { kind: "resume"; attemptId: string; resumeUntil: number; afterBreak?: boolean }
  | {
      kind: "finish";
      attemptId: string;
      checkGrid?: boolean;
    }
  | { kind: "expired"; attemptId: string }
  | { kind: "wait"; completedAt: number; opensAt: number };

export function startState(attempts: readonly Attempt[], now: number): StartState {
  const open = attempts.find((a) => a.status === "in_progress" && attemptState(a, now) === "open");
  if (open?.answeredAll) return { kind: "finish", attemptId: open.id };
  if (open) return { kind: "resume", attemptId: open.id, resumeUntil: open.resumeUntil };

  const done = attempts.filter((a) => a.status === "completed" && a.completedAt !== null);
  const last = done.reduce<Attempt | null>((latest, a) => (!latest || a.completedAt! > latest.completedAt! ? a : latest), null);
  const lastDone = last?.completedAt ?? null;
  const retakeNow = last?.unreliable === true && !done.some((a) => a !== last && a.completedAt! > lastDone! - RETAKE_DAYS * DAY_MS);
  if (lastDone !== null && !retakeNow) {
    const opensAt = lastDone + RETAKE_DAYS * DAY_MS;
    if (now < opensAt) return { kind: "wait", completedAt: lastDone, opensAt };
  }

  const latest = attempts.reduce<Attempt | null>((last, a) => (!last || a.startedAt > last.startedAt ? a : last), null);
  if (latest && attemptState(latest, now) === "expired") return { kind: "expired", attemptId: latest.id };
  return { kind: "start", retake: lastDone !== null };
}

export type StartDecision =
  | { action: "resume"; attemptId: string }
  | { action: "create"; expire: string | null }
  | { action: "refuse"; error: "expired" }
  | { action: "refuse"; error: "retake_closed"; opensAt: number };

export function decideStart(attempts: readonly Attempt[], now: number, { restart }: { restart: boolean }): StartDecision {
  const state = startState(attempts, now);
  const stale = attempts.find((a) => a.status === "in_progress")?.id ?? null;
  switch (state.kind) {
    case "resume":
    case "finish":
      return { action: "resume", attemptId: state.attemptId };
    case "wait":
      return { action: "refuse", error: "retake_closed", opensAt: state.opensAt };
    case "expired":
      return restart ? { action: "create", expire: stale } : { action: "refuse", error: "expired" };
    case "start":
      return { action: "create", expire: stale };
  }
}
