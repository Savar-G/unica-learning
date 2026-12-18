import { startState, type Attempt } from "@/lib/assessment";
import { sendEmailOnce, type EmailMessage, type MailTransport, type SendLedger } from "@/lib/email-delivery";
import { LATE_LIMIT_MS, canGetEmail, startTurn } from "@/lib/reminder-schedule";
import type { LogKind, LogStatus, ReminderKind } from "@/lib/email-log-kinds";

export { LATE_LIMIT_MS, START_AFTER_MS, START_FOLLOWUP_AFTER_MS, START_FOLLOWUP_GAP_MS, START_WINDOW_MS } from "@/lib/reminder-schedule";

export const CONTINUE_AFTER_MS = 60 * 60_000;
export const MAX_SEND_ATTEMPTS = 3;

export { LOG_KINDS, LOG_STATUSES, REMINDER_KINDS, isReminderKind, type LogKind, type LogStatus, type ReminderKind } from "@/lib/email-log-kinds";

export interface LogEntry {
  id: string;
  kind: LogKind;
  parentId: string;
  childId: string | null;
  assessmentId: string | null;
  status: LogStatus | null;
  attempts: number;
  at: number;
}

export interface ReminderParent {
  id: string;
  email: string;
}

export interface ReminderChild {
  id: string;
  parentId: string;
  createdAt: number;
}

export type ReminderTest = Attempt & { childId: string };

export interface ReminderState {
  parents: readonly ReminderParent[];
  children: readonly ReminderChild[];
  tests: readonly ReminderTest[];
  log: readonly LogEntry[];
}

export interface DueReminder {
  kind: ReminderKind;
  parentId: string;
  childId: string;
  assessmentId: string | null;
  dueAt: number;
  retry: { logId: string; attempts: number } | null;
}

type RuleReminder = Omit<DueReminder, "retry">;

function ruleReminder(child: ReminderChild, tests: readonly ReminderTest[], now: number, firstStartAt: number | null): RuleReminder | null {
  if (tests.length === 0) {
    const turn = startTurn(child.createdAt, firstStartAt, now);
    return turn && now >= turn.dueAt ? { ...turn, parentId: child.parentId, childId: child.id, assessmentId: null } : null;
  }
  const screen = startState(tests, now);
  if (screen.kind === "resume") {
    const test = tests.find((t) => t.id === screen.attemptId)!;
    const dueAt = (test.lastAnswerAt ?? test.startedAt) + CONTINUE_AFTER_MS;
    if (now >= dueAt) return { kind: "continue", parentId: child.parentId, childId: child.id, assessmentId: test.id, dueAt };
  }
  if (screen.kind === "expired") {
    const test = tests.find((t) => t.id === screen.attemptId)!;
    const dueAt = test.resumeUntil;
    if (now >= dueAt && now - dueAt <= LATE_LIMIT_MS) return { kind: "come_back", parentId: child.parentId, childId: child.id, assessmentId: test.id, dueAt };
  }
  return null;
}

export interface ReminderStore<S extends ReminderState> {
  load(now: number): Promise<S>;
  ledger: SendLedger<DueReminder, string>;
}

export interface RunResult {
  due: number;
  sent: number;
  failed: number;
  busy: number;
  unknown: number;
}

export const RUN_LIMIT = 40;

export async function runReminders<S extends ReminderState>(
  store: ReminderStore<S>,
  now: number,
  deps: {
    message(reminder: DueReminder, unsubscribeToken: string, state: S): EmailMessage | null;
    newToken(): { token: string; hash: string };
    transport?: MailTransport;
    limit?: number;
  },
): Promise<RunResult> {
  const state = await store.load(now);
  const due = dueReminders(state, now);
  const result: RunResult = { due: due.length, sent: 0, failed: 0, busy: 0, unknown: 0 };
  for (const reminder of due.slice(0, deps.limit ?? RUN_LIMIT)) {
    const { token, hash } = deps.newToken();
    const message = deps.message(reminder, token, state);
    if (!message) {
      console.error("[reminders] email not built: parent, child or test not loaded", reminder.kind, reminder.assessmentId ?? reminder.childId);
      result.failed++;
      continue;
    }
    const outcome = await sendEmailOnce(store.ledger, reminder, message, { transport: deps.transport, claimFields: { unsubscribe_hash: hash } });
    if (outcome.status === "sent") result.sent++;
    else if (outcome.status === "refused") result.failed++;
    else if (outcome.status === "busy") result.busy++;
    else {
      console.error("[reminders] delivery unknown; the row stays claimed", reminder.kind, reminder.assessmentId ?? reminder.childId, outcome.error);
      result.unknown++;
    }
  }
  return result;
}

export function dueReminders(state: ReminderState, now: number): DueReminder[] {
  const unsubscribed = new Set(state.log.filter((e) => e.kind === "unsubscribe").map((e) => e.parentId));
  const reachable = new Set(state.parents.filter((p) => !unsubscribed.has(p.id) && canGetEmail(p.email)).map((p) => p.id));
  const due: DueReminder[] = [];
  for (const child of state.children) {
    if (!reachable.has(child.parentId)) continue;
    const firstStart = state.log.find((e) => e.kind === "start" && e.childId === child.id);
    const next = ruleReminder(child, state.tests.filter((t) => t.childId === child.id), now, firstStart?.at ?? null);
    if (!next) continue;
    const logged = state.log.find((e) => e.kind === next.kind && (next.assessmentId ? e.assessmentId === next.assessmentId : e.childId === next.childId));
    if (!logged) due.push({ ...next, retry: null });
    else if (logged.status === "failed" && logged.attempts < MAX_SEND_ATTEMPTS) due.push({ ...next, retry: { logId: logged.id, attempts: logged.attempts } });
  }
  return due.sort((a, b) => a.dueAt - b.dueAt);
}
