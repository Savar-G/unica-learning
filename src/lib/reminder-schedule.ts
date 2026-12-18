const HOUR = 60 * 60_000;
export const START_AFTER_MS = 24 * HOUR;
export const START_FOLLOWUP_AFTER_MS = 72 * HOUR;
export const START_FOLLOWUP_GAP_MS = 48 * HOUR;
export const LATE_LIMIT_MS = 7 * 24 * HOUR;
export const START_WINDOW_MS = START_AFTER_MS + LATE_LIMIT_MS + START_FOLLOWUP_GAP_MS + LATE_LIMIT_MS;

export type StartKind = "start" | "start_followup";

export const followupDueAt = (createdAt: number, firstStartAt: number | null) =>
  Math.max(createdAt + START_FOLLOWUP_AFTER_MS, (firstStartAt ?? 0) + START_FOLLOWUP_GAP_MS);

export function startTurn(createdAt: number, firstStartAt: number | null, now: number): { kind: StartKind; dueAt: number } | null {
  const followupAt = followupDueAt(createdAt, firstStartAt);
  const turn = now >= followupAt ? { kind: "start_followup" as const, dueAt: followupAt } : { kind: "start" as const, dueAt: createdAt + START_AFTER_MS };
  return now - turn.dueAt <= LATE_LIMIT_MS ? turn : null;
}

export function nextStartReminder(createdAt: number, logged: { firstStartAt: number | null; followup: boolean }, now: number): { kind: StartKind; dueAt: number } | null {
  if (logged.followup) return null;
  const followupAt = followupDueAt(createdAt, logged.firstStartAt);
  if (logged.firstStartAt === null && now < followupAt) return { kind: "start", dueAt: createdAt + START_AFTER_MS };
  return now - followupAt <= LATE_LIMIT_MS ? { kind: "start_followup", dueAt: followupAt } : null;
}

const TEST_DOMAINS = /@(?:(?:[^@]+\.)?example\.(?:com|net|org)|[^@]+\.(?:test|invalid|example|localhost)|localhost)$/i;
export const canGetEmail = (email: string) => !TEST_DOMAINS.test(email.trim());
