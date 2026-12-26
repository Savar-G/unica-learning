import "server-only";
import { signupPauseAt, signupPauseCutoff } from "@/lib/signup-pause-server";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import { oldestChildRegion } from "@/lib/family-time";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { adaptiveAnsweredAll, bandFor, testLength, type Grade, type Route, type Stage3Route } from "@/lib/assessment";
import { toAttempt, type AttemptRow } from "@/lib/assessment-store";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { saveEmailCopy } from "@/lib/email-copies";
import type { EmailMessage, SendLedger } from "@/lib/email-delivery";
import { reminderEmail } from "@/lib/reminder-email";
import {
  LATE_LIMIT_MS,
  MAX_SEND_ATTEMPTS,
  START_AFTER_MS,
  START_WINDOW_MS,
  type DueReminder,
  type ReminderChild,
  type ReminderParent,
  type ReminderState,
  type ReminderStore,
  type ReminderTest,
} from "@/lib/reminders";
import { hashToken, startPath } from "@/lib/sign-in-link";

export interface LoadedParent extends ReminderParent {
  province?: string | null;
  country?: string | null;
  subdivision?: string | null;
  name: string;
  postal: string | null;
  timeZone?: string | null;
}
export interface LoadedChild extends ReminderChild {
  firstName: string;
  grade: Grade;
  province?: string | null;
}
export type LoadedTest = ReminderTest & { answered: number };
export interface LoadedState extends ReminderState {
  parents: LoadedParent[];
  children: LoadedChild[];
  tests: LoadedTest[];
}

const iso = (ms: number) => new Date(ms).toISOString();
const SLACK_MS = 60 * 60_000;
const CHUNK = 100;

type Page<T> = PromiseLike<{ data: T[] | null; count: number | null; error: { message: string } | null }>;
type ChunkQuery<T> = Page<T> & { order(column: "id"): { range(from: number, to: number): Page<T> } };

async function inChunks<T extends { id: string }>(ids: readonly string[], read: (chunk: string[]) => ChunkQuery<T>, concurrency = 1): Promise<T[]> {
  const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK));
  async function readChunk(chunk: string[]) {
    const { data, count, error } = await read(chunk);
    if (error) throw new Error(error.message);
    if (!data || count === null || !Number.isSafeInteger(count) || count < data.length || !data.length && count !== 0) throw new Error("incomplete row read");
    if (count === data.length) return data;
    return readCountedPages((from, to) => read(chunk).order("id").range(from, to));
  }
  const out: T[] = [];
  for (let i = 0; i < chunks.length; i += concurrency) {
    const pages = await Promise.all(chunks.slice(i, i + concurrency).map(readChunk));
    for (const rows of pages) out.push(...rows);
  }
  if (new Set(out.map((row) => row.id)).size !== out.length) throw new Error("duplicate row read");
  return out;
}

const loadError = (what: string) => (error: Error): never => { throw new Error(`${what}: ${error.message}`, { cause: error }); };

type TestRow = AttemptRow & { child_id: string; grade: number; route: Route | null; stage3_route: Stage3Route | null };

export function reminderStore(admin: SupabaseClient<Database>): ReminderStore<LoadedState> {
  return {
    async load(now) {
      const [open, fresh] = await Promise.all([
        readCountedPages((from, to) => admin.from("assessments").select("child_id", { count: "exact" })
          .in("status", ["in_progress", "expired"]).gte("resume_until", iso(now - LATE_LIMIT_MS - SLACK_MS))
          .order("id").range(from, to)).catch(loadError("reminder load")),
        readCountedPages((from, to) => admin.from("children").select("id", { count: "exact" })
          .lte("created_at", iso(now - START_AFTER_MS + SLACK_MS))
          .gte("created_at", iso(now - START_WINDOW_MS - SLACK_MS))
          .order("id").range(from, to)).catch(loadError("reminder load")),
      ]);
      const childIds = [...new Set([...open.map((r) => r.child_id), ...fresh.map((r) => r.id)])];

      const [childRows, testRows] = await Promise.all([
        inChunks(childIds, (ids) => admin.from("children").select("id, parent_id, first_name, grade, province, created_at", { count: "exact" }).in("id", ids)),
        inChunks(childIds, (ids) => admin.from("assessments").select("id, child_id, grade, route, stage3_route, status, started_at, last_answer_at, resume_until, completed_at", { count: "exact" }).in("child_id", ids)),
      ]);
      const parentIds = [...new Set(childRows.map((c) => c.parent_id))];
      const [parentRows, logRows, tests, familyChildren] = await Promise.all([
        inChunks(parentIds, (ids) => admin.from("parents").select("id, name, email, postal, time_zone, created_at", { count: "exact" }).in("id", ids)),
        inChunks(parentIds, (ids) => admin.from("email_log").select("id, created_at, kind, parent_id, child_id, assessment_id, status, attempts", { count: "exact" }).in("parent_id", ids)),
        loadedTests(admin, testRows),
        inChunks(parentIds, (ids) => admin.from("children").select("id, parent_id, province, country, subdivision, created_at", { count: "exact" })
          .in("parent_id", ids)).catch(loadError("family children load")),
      ]);
      const cutoff = signupPauseCutoff();
      const reachableParents = parentRows.filter((p) => signupPauseAt(cutoff, p.created_at) === "open");
      return {
        parents: reachableParents.map((p) => ({ id: p.id, name: p.name, email: p.email, postal: p.postal, timeZone: p.time_zone, ...oldestChildRegion(familyChildren.filter((c) => c.parent_id === p.id)) })),
        children: childRows.map((c) => ({ id: c.id, parentId: c.parent_id, firstName: c.first_name, grade: c.grade as Grade, province: c.province, createdAt: Date.parse(c.created_at) })),
        tests,
        log: logRows.map((e) => ({ id: e.id, kind: e.kind, parentId: e.parent_id, childId: e.child_id, assessmentId: e.assessment_id, status: e.status, attempts: e.attempts, at: Date.parse(e.created_at) })),
      };
    },

    ledger: emailLogLedger(admin),
  };
}

export function emailLogLedger(admin: SupabaseClient<Database>): SendLedger<DueReminder, string> {
  return {
    async claim(r, { unsubscribe_hash }) {
      if (r.retry) {
        const { data, error } = await admin.from("email_log")
          .update({ status: "claimed", attempts: r.retry.attempts + 1, unsubscribe_hash, error: null })
          .eq("id", r.retry.logId).eq("status", "failed").eq("attempts", r.retry.attempts).lt("attempts", MAX_SEND_ATTEMPTS)
          .select("id");
        if (error) throw new Error(`claim retry: ${error.message}`);
        return data?.[0]?.id ?? null;
      }
      const { data, error } = await admin.from("email_log")
        .insert({ parent_id: r.parentId, child_id: r.childId, assessment_id: r.assessmentId, kind: r.kind, status: "claimed", attempts: 1, unsubscribe_hash })
        .select("id").single();
      if (error?.code === "23505") return null;
      if (error) throw new Error(`claim: ${error.message}`);
      return data.id;
    },

    async sent(logId, emailId) {
      const { error } = await admin.from("email_log").update({ status: "sent", sent_at: new Date().toISOString(), email_id: emailId.slice(0, 100), error: null }).eq("id", logId);
      if (error) console.error("[reminders] sent mark failed; the row stays claimed", logId, error.message);
    },

    async refused(logId, message) {
      const { error } = await admin.from("email_log").update({ status: "failed", error: message.slice(0, 500) }).eq("id", logId);
      if (error) console.error("[reminders] failed mark failed; the row stays claimed", logId, error.message);
    },

    async unknown(logId, message) {
      const { error } = await admin.from("email_log").update({ error: message.slice(0, 500) }).eq("id", logId);
      if (error) console.error("[reminders] unknown mark failed; the row stays claimed", logId, error.message);
    },

    keepCopy: (logId, r, copy) => saveEmailCopy(admin, { emailLogId: logId }, r.parentId, copy),
  };
}

async function completionOf(admin: SupabaseClient<Database>, row: TestRow, answered: number, unfinishedAdaptive: boolean): Promise<{ answeredAll: boolean; insufficientEvidence?: true }> {
  const band = bandFor(row.grade as Grade).length;
  if (!row.route) return { answeredAll: answered >= band };
  if (unfinishedAdaptive) return { answeredAll: false };
  const { data, error } = await admin.from("assessments").select("test").eq("id", row.id).maybeSingle();
  if (error) throw new Error(`test load: ${error.message}`);
  if (!data?.test) return { answeredAll: answered >= band };
  const adaptive = data.test.adaptive;
  return adaptive ? { answeredAll: adaptiveAnsweredAll(adaptive, answered),
    ...(adaptive.complete === true && adaptive.sufficientEvidence === false ? { insufficientEvidence: true as const } : {}) }
    : { answeredAll: answered >= testLength(data.test, row.route, row.stage3_route) };
}

async function answerCount(admin: SupabaseClient<Database>, id: string): Promise<number> {
  const { count, error } = await admin.from("answers").select("id", { count: "exact", head: true }).eq("assessment_id", id);
  if (error) throw new Error(`answers count: ${error.message}`);
  if (count === null || !Number.isSafeInteger(count) || count < 0) throw new Error("answers count: missing or invalid count");
  return count;
}

async function loadedTests(admin: SupabaseClient<Database>, rows: TestRow[]): Promise<LoadedTest[]> {
  const ids = rows.filter((row) => row.status === "in_progress").map((row) => row.id);
  const progress = await inChunks(ids, (chunk) => admin.from("assessments")
    .select("id, child_id, status, completed_at, last_answer_at, resume_until, route, stage3_route, answers(count), complete:test->adaptive->complete", { count: "exact" })
    .in("id", chunk), 4).catch(loadError("answers count"));
  const byId = new Map(progress.map((entry) => [entry.id, entry]));
  return Promise.all(rows.map(async (original) => {
    const entry = byId.get(original.id);
    if (entry && entry.child_id !== original.child_id) throw new Error("answers count: assessment changed child");
    const row = entry ? { ...original, ...entry } : original;
    if (row.status !== "in_progress") return { ...toAttempt(row), childId: row.child_id, answered: 0 };
    const count = Array.isArray(entry?.answers) && entry.answers.length === 1 ? entry.answers[0]?.count : undefined;
    const counted = typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
    const answered = counted ? count : await answerCount(admin, row.id);
    const completion = await completionOf(admin, row, answered, counted && entry?.complete === false);
    return { ...toAttempt(row, completion.answeredAll), ...(completion.insufficientEvidence ? { insufficientEvidence: true } : {}), childId: row.child_id, answered };
  }));
}

export const reminderLinks = (origin: string, r: DueReminder, token: string) => ({
  url: `${origin}${startPath(r.childId)}?reminder=${r.kind}${r.assessmentId ? `&a=${r.assessmentId}` : ""}`,
  unsubscribeUrl: `${origin}/unsubscribe?t=${token}`,
  oneClickUrl: `${origin}/api/unsubscribe?t=${token}`,
});

export function reminderMessage(r: DueReminder, token: string, state: LoadedState, origin: string): EmailMessage | null {
  const parent = state.parents.find((p) => p.id === r.parentId);
  const child = state.children.find((c) => c.id === r.childId);
  const test = state.tests.find((t) => t.id === r.assessmentId);
  if (!parent || !child) return null;

  const links = reminderLinks(origin, r, token);
  const common = { parentName: parent.name, childName: child.firstName, url: links.url, unsubscribeUrl: links.unsubscribeUrl, postal: parent.postal, timeZone: parent.timeZone, country: parent.country, subdivision: parent.subdivision, province: parent.province };
  let email: ReturnType<typeof reminderEmail>;
  if (r.kind === "continue") {
    if (!test) return null;
    email = reminderEmail({ ...common, kind: "continue", answered: test.answered, resumeUntil: test.resumeUntil });
  } else {
    email = reminderEmail({ ...common, kind: r.kind });
  }

  return {
    sender: { to: "parent", from: "results-founders" },
    to: parent.email,
    replyTo: SUPPORT_EMAIL,
    subject: email.subject,
    text: email.text,
    html: email.html,
    headers: { "List-Unsubscribe": `<${links.oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

export type UnsubscribeState = "subscribed" | "unsubscribed" | "unknown";
export type UnsubscribeScope = "reminders" | "maya" | "monthly";

const OFF_KIND: Record<UnsubscribeScope, "unsubscribe" | "maya_unsubscribe" | "monthly_summary_unsubscribe"> = { reminders: "unsubscribe", maya: "maya_unsubscribe", monthly: "monthly_summary_unsubscribe" };

const scopeOf = (kind: string): UnsubscribeScope => (kind === "maya_daily" || kind === "maya_weekly" ? "maya" : kind === "monthly_summary" ? "monthly" : "reminders");

async function tokenParent(admin: SupabaseClient<Database>, token: unknown): Promise<{ parentId: string; scope: UnsubscribeScope } | null> {
  const hash = hashToken(token);
  if (!hash) return null;
  const { data, error } = await admin.from("email_log").select("parent_id, kind").eq("unsubscribe_hash", hash).maybeSingle();
  if (error) throw new Error(`unsubscribe lookup: ${error.message}`);
  if (data) return { parentId: data.parent_id, scope: scopeOf(data.kind) };
  const report = await admin.from("reports").select("parent_id").eq("unsubscribe_hash", hash).maybeSingle();
  if (report.error) throw new Error(`unsubscribe lookup: ${report.error.message}`);
  return report.data ? { parentId: report.data.parent_id, scope: "reminders" } : null;
}

async function turnedOff(admin: SupabaseClient<Database>, parentId: string, scope: UnsubscribeScope): Promise<boolean> {
  const { count, error } = await admin.from("email_log").select("id", { count: "exact", head: true }).eq("parent_id", parentId).eq("kind", OFF_KIND[scope]);
  if (error) throw new Error(`unsubscribe state: ${error.message}`);
  return (count ?? 0) > 0;
}

export const parentUnsubscribed = (admin: SupabaseClient<Database>, parentId: string): Promise<boolean> => turnedOff(admin, parentId, "reminders");

export async function unsubscribeState(admin: SupabaseClient<Database>, token: unknown): Promise<{ state: UnsubscribeState; scope: UnsubscribeScope | null }> {
  const found = await tokenParent(admin, token);
  if (!found) return { state: "unknown", scope: null };
  return { state: (await turnedOff(admin, found.parentId, found.scope)) ? "unsubscribed" : "subscribed", scope: found.scope };
}

export async function unsubscribe(admin: SupabaseClient<Database>, token: unknown): Promise<"unsubscribed" | "unknown"> {
  const found = await tokenParent(admin, token);
  if (!found) return "unknown";
  const { error } = await admin.from("email_log").insert({ parent_id: found.parentId, kind: OFF_KIND[found.scope] });
  if (error && error.code !== "23505") throw new Error(`unsubscribe: ${error.message}`);
  return "unsubscribed";
}
