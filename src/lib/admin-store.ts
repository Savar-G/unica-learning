import { bookOneDraft, frameAssessmentId, samplePageIndexes } from "@/lib/results-deck";
import { GOAL_COLUMNS, type GoalColumns } from "@/lib/child-goals";
import { commentFromRow, editFromRow, type EditCheckpoint, type ReviewComment, type WorkbookEdit } from "@/lib/workbook-edit-record";
import { vancouverTime } from "@/lib/workbook-review-display";
import "server-only";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { givenQuestions, type FactsTest, type HelpAnswer, type Placement, type Province, type Route, type Stage3Route, type StoredTest } from "@/lib/assessment";
import type { ProgressInput } from "@/lib/admin-progress";
import { isUuid } from "@/lib/assessment-store";
import { LEARNING_COLUMNS, type LearningRow } from "@/lib/learning-style";
import { filterTests, questionNumbers, type AdminFilters, type AnswerRecord, type FactAnswerRecord, type ReviewRecord, type ShownRecord } from "@/lib/admin-view";
import type { TestContextRecord } from "@/lib/admin-view";
import { sessionClient } from "@/lib/supabase-auth";
import type { AssessmentStatus } from "@/lib/test-api";
import type { LogKind, LogStatus } from "@/lib/email-log-kinds";
import { signWork } from "@/lib/work-store";
import { PLAN_KEY_MS } from "@/lib/card-reconcile";
import { findSavedCard } from "@/lib/saved-card";
import { stripeCardProvider } from "@/lib/saved-card-server";
import { stripe } from "@/lib/stripe";
import type Stripe from "stripe";
import type { DashboardRows, Delivery, EmailCopyView, RawCard, RawDelivery, RawChild, RawEmail, RawParent, RawReport, RawSend, RawTest, RawWaitlist, RawWorkbookEmail, RawPlanStartEmail } from "@/lib/admin-dashboard";
import { parseEmailId, sendEmailId, workbookEmailId, planStartEmailId } from "@/lib/admin-dashboard";
import type { TemplateFilters, TemplateStat } from "@/lib/admin-templates";
import type { ExportReader, ExportRow, PagedTable } from "@/lib/admin-export";
import type { AnonymousTestRow } from "@/lib/anonymous-copy-export";
import { WORKBOOK_FILES_BUCKET, type Workbook, type WorkbookSummary } from "@/lib/workbook-content";
import type { RunActivity } from "@/lib/workbook-run-progress";
import { workbookStore } from "@/lib/workbook-store";
import { loadFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import type { FamilyPlanOffer } from "@/lib/family-plan-words";
import type { WorkbookEmailRecord, WorkbookEmailStatus } from "@/lib/workbook-email";
import { READABLE_DRAFT_VERSIONS, type DraftRendering, type RenderProblem, type StoredWorkbook } from "@/lib/stored-workbook";
import { readPaged, RUN_COLUMNS, runFromRow, type RunSolve, type WorkbookRun } from "@/lib/workbook-run-record";
import { summarizeAiCalls, type AiCallSummary } from "@/lib/workbook-ai";
import { workerOnline } from "@/lib/workbook-worker";
import { familyZone, oldestChildRegion, type FamilyZone } from "@/lib/family-time";
import { firstDelivery, type DeliveryReceipt } from "@/lib/workbook-delivery";
import { deliveredTimes, workbookDeliveryStore } from "@/lib/workbook-delivery-store";
import { notIn } from "@/lib/admin-test-families";
import { buildBooks, STARTED_PLAN_KINDS, type ProductionInput } from "@/lib/admin-production";

// The admin area's data (#77). The gate and every read are here, so no admin page reads the database on its own; the
// report view is read by the report-loading module with the admin's session (src/lib/report-loading-server.ts, #161).
// Every read uses the admin's own session, never the secret key: the database decides what they see. The tables a
// parent can read come through the admin_* functions (migration add_admin_area), which return every row to an admin
// and nothing to anyone else; answers, work_reviews, email_log and the quick facts tables have an admin read policy;
// the drawings are signed with the admin's session under the bucket's admin read policy.

export interface AdminSession {
  /** The admin's own session client: row-level security and the admin_* functions apply to it. */
  db: SupabaseClient<Database>;
  userId: string;
  email: string;
}

/**
 * The signed-in admin, or null: there is no session, the token does not verify (getUser checks
 * its identity with Auth), or the user has no admin_users row (is_admin, run by the database with the same token).
 * Both checks run at the same time and both must pass, so the gate costs one round trip, not two.
 * #78: a route calls this and answers 404 when it is null.
 */
export async function adminSession(signal?: AbortSignal): Promise<AdminSession | null> {
  const db = await sessionClient(signal);
  const [{ data, error: userError }, { data: admin, error }] = await Promise.all([db.auth.getUser(), db.rpc("is_admin")]);
  if (userError || !data.user) return null;
  if (error) {
    console.error("[admin] is_admin failed", error.message);
    return null;
  }
  const isAdmin: boolean | null = admin;
  return isAdmin === true ? { db, userId: data.user.id, email: data.user.email ?? "" } : null;
}

/**
 * The admin of this page render, checked once per request: the page's own requireAdmin and the frame's sidebar badges
 * share one check. Null for everyone who is not an admin.
 */
export const renderAdmin = cache(() => adminSession());

/** For admin pages: the admin, or the site's 404 for everyone else (a parent, a visitor, a forged cookie). */
export async function requireAdmin(): Promise<AdminSession> {
  // Admin pages read cookies, so they render per request.
  await connection();
  const admin = await renderAdmin();
  if (!admin) notFound();
  return admin;
}

/** Rows per list, newest first. A longer list says so. */
export const LIST_MAX = 500;

type Result<T> = { data: T; error: null } | { data: unknown; error: { message: string } };

/**
 * What the schema can say about a type T that a page states for its rows: text in a union of values widens to text
 * (a value the page knows, such as a function's text column, that the schema types as text). Every column's name, null
 * and base type is checked, in embedded rows too. `unknown` stays unchecked.
 */
type StoredRows<T> = unknown extends T ? unknown
  : T extends null ? null
  : T extends string ? string : T extends number ? number : T extends boolean ? boolean
  : T extends readonly (infer E)[] ? StoredRows<E>[]
  : { [K in keyof T]: StoredRows<T[K]> };

/** The rows of a read as T, or a thrown error (the page then shows the error page). The read's own type, from the
 * schema, must fit T (StoredRows). */
function must<T>(result: Result<StoredRows<T>>, what: string): T {
  if (result.error) throw new Error(`[admin] ${what}: ${result.error.message}`);
  return result.data as T;
}

/** For a read whose columns are named at run time (the export): the schema cannot type its rows. */
function mustUntyped<T>(result: Result<unknown>, what: string): T {
  if (result.error) throw new Error(`[admin] ${what}: ${result.error.message}`);
  return result.data as T;
}

/** Ids per `in` filter, so a request URL stays short. */
const CHUNK = 100;

type RangeRead<T> = { range: (from: number, to: number) => PromiseLike<Result<StoredRows<T[]>>>; order: (column: "id") => RangeRead<T> };

/** Every row of a read, page by page, with the read's own type from the schema. PostgREST caps each response, so
 * related rows are paged too, and family details and totals are complete. */
async function allRead<R>(query: { range: (from: number, to: number) => PromiseLike<Result<R[]>> }, what: string): Promise<R[]> {
  const out: R[] = [];
  for (let from = 0; ; from += LIST_MAX) {
    const result = await query.range(from, from + LIST_MAX - 1);
    if (result.error) throw new Error(`[admin] ${what}: ${result.error.message}`);
    out.push(...result.data);
    if (result.data.length < LIST_MAX) return out;
  }
}

/** Every row of a read, as T; the read's own type must fit T (StoredRows). */
async function allRows<T>(query: RangeRead<T>, what: string): Promise<T[]> {
  return (await allRead(query, what)) as T[];
}

/** The rows of `read` for the ids, CHUNK ids at a time, one chunk after another. Each id's rows come from one chunk. */
async function inChunks<T>(ids: Iterable<string>, read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const list = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(...await read(list.slice(i, i + CHUNK)));
  return out;
}

/** Rows of T for the ids, read CHUNK ids at a time. */
function byIds<T>(ids: Iterable<string>, what: string, read: (chunk: string[]) => RangeRead<T>): Promise<T[]> {
  return inChunks(ids, (chunk) => allRows<T>(read(chunk).order("id"), what));
}

/** A list cut at LIST_MAX: `more` when older rows were left out. */
export interface Page<T> {
  rows: T[];
  more: boolean;
}
const page = <T,>(rows: T[]): Page<T> => ({ rows: rows.slice(0, LIST_MAX), more: rows.length > LIST_MAX });

export interface ParentRow {
  id: string;
  created_at: string;
  name: string;
  email: string;
  postal: string | null;
  phone?: string | null;
  source: Record<string, string>;
}

export interface ChildRow {
  id: string;
  created_at: string;
  parent_id: string;
  first_name: string;
  grade: number;
  province: Province;
}

const PARENT_COLUMNS = "id, created_at, name, email, phone, postal, source";
const CHILD_COLUMNS = "id, created_at, parent_id, first_name, grade, province";

const parentsById = (a: AdminSession, ids: Iterable<string>) =>
  byIds<ParentRow>(ids, "parents", (chunk) => a.db.rpc("admin_parents").select(PARENT_COLUMNS).in("id", chunk));
const childrenById = (a: AdminSession, ids: Iterable<string>) =>
  byIds<ChildRow>(ids, "children", (chunk) => a.db.rpc("admin_children").select(CHILD_COLUMNS).in("id", chunk));
const index = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));

// Tests

/** One test in a list: its row, the counts the list shows, its child and parent, and its report. */
export interface TestRow {
  id: string;
  created_at: string;
  status: AssessmentStatus;
  grade: number;
  province: Province;
  child_id: string;
  parent_id: string;
  started_at: string;
  completed_at: string | null;
  last_answer_at: string | null;
  route: string | null;
  stage3_route: string | null;
  help: HelpAnswer | null;
  placement: Placement | null;
  answered: number;
  reviews: { total: number; low: number };
  flags: Placement["flags"] | null;
  child: ChildRow | null;
  parent: ParentRow | null;
  reportId: string | null;
}

const TEST_COLUMNS = "id, created_at, status, grade, province, child_id, parent_id, started_at, completed_at, last_answer_at, route, stage3_route, help, placement, answers(count), work_reviews(confidence)";
type TestQueryRow = Omit<TestRow, "answered" | "reviews" | "flags" | "child" | "parent" | "reportId"> & {
  answers: { count: number }[];
  work_reviews: { confidence: "high" | "low" }[];
};

async function withPeople(a: AdminSession, tests: TestQueryRow[]): Promise<TestRow[]> {
  const [children, parents, reports] = await Promise.all([
    childrenById(a, tests.map((t) => t.child_id)),
    parentsById(a, tests.map((t) => t.parent_id)),
    byIds<{ id: string; assessment_id: string }>(tests.map((t) => t.id), "reports", (chunk) =>
      a.db.rpc("admin_reports").select("id, assessment_id").in("assessment_id", chunk)),
  ]);
  const child = index(children);
  const parent = index(parents);
  const report = new Map(reports.map((r) => [r.assessment_id, r.id]));
  return tests.map(({ answers, work_reviews, ...t }) => ({
    ...t,
    answered: answers[0]?.count ?? 0,
    reviews: { total: work_reviews.length, low: work_reviews.filter((r) => r.confidence === "low").length },
    flags: t.placement ? (t.placement.flags ?? []) : null,
    child: child.get(t.child_id) ?? null,
    parent: parent.get(t.parent_id) ?? null,
    reportId: report.get(t.id) ?? null,
  }));
}

/** With the help, flagged or low-AI filter, at most this many database pages of tests are checked, newest first. */
export const TEST_SCAN_PAGES = 20;

/**
 * The newest tests that pass the filters. Grade, province and status filter in the database; help likely and low AI
 * confidence filter each database page before pagination (the assessment core decides help likely), over at most
 * TEST_SCAN_PAGES pages: `cut` says older tests were not checked. `hide`: the parent ids left out (the test families,
 * while "Show test families" is off).
 */
export async function listTests(a: AdminSession, f: AdminFilters, offset = 0, hide: readonly string[] = []): Promise<Page<TestRow> & { cut: boolean }> {
  let q = a.db.rpc("admin_assessments").select(TEST_COLUMNS);
  const out = notIn(hide);
  if (out) q = q.not("parent_id", "in", out);
  if (f.status) q = q.eq("status", f.status);
  if (f.grade !== null) q = q.eq("grade", f.grade);
  if (f.province) q = q.eq("province", f.province);
  q = q.order("created_at", { ascending: false }).order("id", { ascending: false });
  if (!f.help && !f.flagged && !f.lowAi) {
    const { rows, more } = page(must<TestQueryRow[]>(await q.range(offset, offset + LIST_MAX), "tests"));
    return { rows: await withPeople(a, rows), more, cut: false };
  }
  const kept: TestQueryRow[] = [];
  let skipped = 0, cut = false;
  for (let pageNo = 0, start = 0; ; pageNo++, start += LIST_MAX) {
    if (pageNo === TEST_SCAN_PAGES) {
      cut = true;
      break;
    }
    const rows = must<TestQueryRow[]>(await q.range(start, start + LIST_MAX - 1), "tests");
    const low = new Set(rows.filter((t) => t.work_reviews.some((r) => r.confidence === "low")).map((t) => t.id));
    const matches = filterTests(rows.map((t) => ({ ...t, flags: t.placement?.flags ?? null })), f, low);
    for (const row of matches) {
      if (skipped++ < offset) continue;
      kept.push(row);
      if (kept.length > LIST_MAX) break;
    }
    if (kept.length > LIST_MAX || rows.length < LIST_MAX) break;
  }
  const { rows, more } = page(kept);
  return { rows: await withPeople(a, rows), more, cut };
}

// One test

export interface TestDetail {
  test: TestRow & { seed: number; resume_until: string; stored: StoredTest };
  /** The test context (#185): the device and the halfway break. */
  context: TestContextRecord;
  /** The answers in test order. */
  answers: AnswerRecord[];
  reviews: ReviewRecord[];
  report: { id: string; created_at: string; questions: number; minutes: number; emailed_at: string | null; email_id: string | null; email_error: string | null; alerted_at: string | null; alert_error: string | null } | null;
  facts: { started_at: string; test: FactsTest; answers: FactAnswerRecord[] } | null;
  /** When the server first served each question (#184). */
  shows: ShownRecord[];
  emails: EmailRow[];
  /** Short-lived signed URLs of the drawings, by stored path. */
  images: Record<string, string>;
}

const ANSWER_COLUMNS = "position, question_id, response, correct, misconception, time_ms, work_required, work_path, work_text";
/** The answer timeline's columns (#184, migration add_answer_timeline). */
const TIMELINE_COLUMNS = "template_id, shown_at, answered_at, answer_changes, read_aloud_count, read_aloud_at_ms, away_count, away_ms";
const REVIEW_COLUMNS = "question_id, error_type, kind, comment, score, confidence, model";
/** The test context columns (#185). */
const CONTEXT_COLUMNS = "device, break_started_at, break_ended_at, break_skipped, break_ms";
/** The quick facts answer columns, with the time for each fact by the server and the browser (#185). */
const FACT_ANSWER_COLUMNS = "position, fact_id, response, correct, at_ms, server_ms, browser_ms";

/** Everything about one test, or null when there is no such test. */
export async function getTest(a: AdminSession, id: string): Promise<TestDetail | null> {
  if (!isUuid(id)) return null;
  // Everything keyed by the test id is read with the test row, not after it; the drawings are signed as soon as the
  // answers arrive. With no such test the other reads are thrown away.
  const answersRead = a.db.from("answers").select(`${ANSWER_COLUMNS}, ${TIMELINE_COLUMNS}`).eq("assessment_id", id).order("position")
    .then((r) => must<AnswerRecord[]>(r, "answers"));
  const related = Promise.all([
    answersRead,
    a.db.from("work_reviews").select(REVIEW_COLUMNS).eq("assessment_id", id).then((r) => must<ReviewRecord[]>(r, "reviews")),
    a.db.rpc("admin_reports").select("id, created_at, questions, minutes, emailed_at, email_id, email_error, alerted_at, alert_error").eq("assessment_id", id)
      .maybeSingle().then((r) => must<TestDetail["report"]>(r, "report")),
    a.db.from("assessment_facts").select("started_at, test").eq("assessment_id", id).maybeSingle()
      .then((r) => must<{ started_at: string; test: FactsTest } | null>(r, "facts")),
    a.db.from("fact_answers").select(FACT_ANSWER_COLUMNS).eq("assessment_id", id).order("position")
      .then((r) => must<FactAnswerRecord[]>(r, "fact answers")),
    emailRows(a, (q) => q.eq("assessment_id", id)),
    a.db.from("question_shows").select("position, question_id, shown_at").eq("assessment_id", id).order("position")
      .then((r) => must<ShownRecord[]>(r, "question shows")),
    answersRead.then((answers) => signWork(a.db, answers.flatMap((x) => (x.work_path ? [x.work_path] : [])))),
  ]);
  // a failed read with no test row behind it must not become an unhandled rejection
  related.catch(() => {});
  const row = await a.db.rpc("admin_assessments").select(`${TEST_COLUMNS}, seed, resume_until, test, ${CONTEXT_COLUMNS}`).eq("id", id).maybeSingle()
    .then((r) => must<(TestQueryRow & { seed: number; resume_until: string; test: StoredTest } & TestContextRecord) | null>(r, "test"));
  if (!row) return null;
  const { device, break_started_at, break_ended_at, break_skipped, break_ms, ...withoutContext } = row;
  const context: TestContextRecord = { device, break_started_at, break_ended_at, break_skipped, break_ms };
  const { test: stored, seed, resume_until, ...listRow } = withoutContext;
  const [[test], [answers, reviews, report, facts, factAnswers, emails, shows, images]] = await Promise.all([withPeople(a, [listRow]), related]);
  return {
    test: { ...test, seed, resume_until, stored },
    context,
    answers,
    reviews,
    report,
    facts: facts ? { ...facts, answers: factAnswers } : null,
    shows,
    emails: emails.rows,
    images,
  };
}

/**
 * The whiteboard strokes of one test (#186), by question id: a short-lived signed URL for the replay, or null when the
 * strokes are stored but could not be signed. A question without strokes is not in the map: its drawing shows alone.
 * Signed with the admin's session: the storage policy lets only admins read stroke files (migration add_answer_strokes).
 */
export async function getStrokes(a: AdminSession, id: string): Promise<Record<string, string | null>> {
  if (!isUuid(id)) return {};
  const rows = must<{ question_id: string; strokes_path: string }[]>(
    await a.db.from("answers").select("question_id, strokes_path").eq("assessment_id", id).not("strokes_path", "is", null), "strokes");
  const urls = await signWork(a.db, rows.map((r) => r.strokes_path));
  return Object.fromEntries(rows.map((r) => [r.question_id, urls[r.strokes_path] ?? null]));
}

// The learner profile (#196)

/** One test's learner profile (public.learner_profiles: admins read it), with the test, its child and its parent. */
export interface ProfileDetail {
  test: { id: string; child_id: string; parent_id: string; grade: number; province: Province; status: AssessmentStatus; completed_at: string | null; child: ChildRow | null; parent: ParentRow | null };
  /** The stored profile; null when none is stored for the test. `profile` is the stored JSON, at any schema version. */
  stored: { created_at: string; built_at: string; schema_version: number; profile: unknown } | null;
  /** Question id to its number in the test (questionNumbers), for the help flags. */
  numbers: ReadonlyMap<string, number>;
}

/** The learner profile of one test, or null when there is no such test. */
export async function getProfile(a: AdminSession, id: string): Promise<ProfileDetail | null> {
  if (!isUuid(id)) return null;
  const test = await a.db.rpc("admin_assessments").select("id, child_id, parent_id, grade, province, status, completed_at").eq("id", id).maybeSingle()
    .then((r) => must<Omit<ProfileDetail["test"], "child" | "parent"> | null>(r, "profile test"));
  if (!test) return null;
  const [[child], [parent], stored, answers] = await Promise.all([
    childrenById(a, [test.child_id]),
    parentsById(a, [test.parent_id]),
    a.db.from("learner_profiles").select("created_at, built_at, schema_version, profile").eq("assessment_id", id).maybeSingle()
      .then((r) => must<ProfileDetail["stored"]>(r, "learner profile")),
    a.db.from("answers").select("position, question_id").eq("assessment_id", id)
      .then((r) => must<Pick<AnswerRecord, "position" | "question_id">[]>(r, "answers")),
  ]);
  return { test: { ...test, child: child ?? null, parent: parent ?? null }, stored, numbers: questionNumbers(answers) };
}

// The child's profile (#303)

/** One learning event as the admin page lists it (public.learning_events: admins read it). */
export interface LearningEventRow {
  id: string;
  occurred_at: string;
  source: Database["public"]["Tables"]["learning_events"]["Row"]["source"];
  question_source: Database["public"]["Tables"]["learning_events"]["Row"]["question_source"];
  workbook_id: string | null;
  workbook_page: number | null;
  workbook_question: number | null;
  assessment_id: string | null;
  assessment_question_id: string | null;
  skill_standard: string;
  result: Database["public"]["Tables"]["learning_events"]["Row"]["result"];
  stuck_step: string | null;
  mistake: string | null;
  hints: number;
  time_ms: number | null;
  evidence_kind: Database["public"]["Tables"]["learning_events"]["Row"]["evidence_kind"];
  evidence_id: string | null;
}

const EVENT_COLUMNS = "id, occurred_at, source, question_source, workbook_id, workbook_page, workbook_question, assessment_id, assessment_question_id, skill_standard, result, stuck_step, mistake, hints, time_ms, evidence_kind, evidence_id";

/** One child's current profile (public.child_profiles: admins read it), with the child and every event of the child, oldest first. */
export interface ChildProfileDetail {
  child: ChildRow;
  /** The stored profile; null when none is stored. `profile` is the stored JSON, at any schema version. */
  stored: { created_at: string; built_at: string; revision: number; schema_version: number; assessment_id: string | null; profile: unknown } | null;
  events: LearningEventRow[];
}

/** The current profile of one child and its evidence, or null when there is no such child. */
export async function getChildProfile(a: AdminSession, id: string): Promise<ChildProfileDetail | null> {
  if (!isUuid(id)) return null;
  const [[child], stored, events] = await Promise.all([
    childrenById(a, [id]),
    a.db.from("child_profiles").select("created_at, built_at, revision, schema_version, assessment_id, profile").eq("child_id", id).maybeSingle()
      .then((r) => must<ChildProfileDetail["stored"]>(r, "child profile")),
    allRows<LearningEventRow>(a.db.from("learning_events").select(EVENT_COLUMNS).eq("child_id", id).order("occurred_at").order("id"), "learning events"),
  ]);
  return child ? { child, stored, events } : null;
}

// Parents and children

export interface ParentListRow extends ParentRow {
  children: ChildRow[];
  tests: { total: number; completed: number };
}

export async function listParents(a: AdminSession, offset = 0): Promise<Page<ParentListRow>> {
  const { rows, more } = page(must<ParentRow[]>(await a.db.rpc("admin_parents").select(PARENT_COLUMNS).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + LIST_MAX), "parents"));
  const ids = rows.map((p) => p.id);
  const [children, tests] = await Promise.all([
    byIds<ChildRow>(ids, "children", (chunk) => a.db.rpc("admin_children").select(CHILD_COLUMNS).in("parent_id", chunk).order("created_at")),
    byIds<{ parent_id: string; status: AssessmentStatus }>(ids, "tests", (chunk) => a.db.rpc("admin_assessments").select("id, parent_id, status").in("parent_id", chunk)),
  ]);
  return {
    more,
    rows: rows.map((p) => {
      const mine = tests.filter((t) => t.parent_id === p.id);
      return { ...p, children: children.filter((c) => c.parent_id === p.id), tests: { total: mine.length, completed: mine.filter((t) => t.status === "completed").length } };
    }),
  };
}

export interface CardSetupRow {
  id: string;
  created_at: string;
  updated_at: string;
  parent_id: string;
  child_id: string;
  report_id: string | null;
  plan: "one" | "both";
  price: number;
  stripe_customer_id: string | null;
  card_saved_at: string | null;
  planMonthly?: number | null;
  planFirstCharge?: string | null;
  /** True when a price read failed and no stored price was found: the saved amount is then only a ceiling. */
  planPriceUnread?: boolean;
  workbookEmails?: WorkbookEmailRecord[];
  workbookEmailsReadAt?: number;
  /** Any completed start prevents another initial free month. Null or absent means the evidence is unknown. */
  planStarted?: boolean | null;
  /** A plan start that needs the team: open, with Stripe's key past its life (#554). */
  stuckPlanStart?: number | null;
  /** The child's stored plan kind (child_plan_states.kind) for this family, or null when none is stored. Absent when the read failed. */
  planKind?: string | null;
  /**
   * Read only for a card that can start: the child's workbook 1 (its id, or null when there is none) and whether it has the
   * delivery receipt the start route requires. Null or absent means the read failed or did not run, so no start button shows.
   */
  firstWorkbook?: { id: string | null; delivered: boolean } | null;
  /** The family's free window before this start, read only for a card with a delivery receipt. Null means unknown. */
  familyWindow?: FamilyPlanOffer["window"] | null;
}

async function withWorkbookEmails(a: AdminSession, cards: CardSetupRow[]): Promise<CardSetupRow[]> {
  if (!cards.length) return cards;
  const ids = cards.map((c) => c.id), childIds = cards.map((c) => c.child_id);
  // Six reads that need only the cards, at once (2026-11-10: one after another they were six round trips on every
  // family, child and plans page). A failed read is null, as before. Each sends CHUNK ids at a time (a plans page can
  // hold LIST_MAX + 1 cards, too long for one request URL); every card's or child's rows come from one chunk, and each
  // use below reads them per card or per child, so the result is the same as one read. The price reads stay apart from
  // the start reads: a failed price read leaves the start evidence known (PR #803).
  const [emails, priceStarts, priceStates, starts, plans, planEmails] = await Promise.all([
    inChunks(ids, (chunk) => allRows(a.db.from("workbook_emails")
      .select("id, card_setup_id, kind, workbook_number, status, claimed_at, sent_at, delivery, subject, text_body")
      .in("card_setup_id", chunk).order("created_at").order("id"), "workbook emails")).catch(() => null),
    inChunks(ids, (chunk) => allRows(a.db.from("plan_starts").select("card_setup_id,generation,state,monthly_cents,first_charge_at")
      .in("card_setup_id", chunk).in("state", ["open", "started"]).order("card_setup_id").order("generation"), "plan price terms")).catch(() => null),
    inChunks(childIds, (chunk) => allRows(a.db.from("child_plan_states").select("child_id,kind,monthly_cents,next_charge_at")
      .in("child_id", chunk).order("child_id"), "plan price states")).catch(() => null),
    inChunks(ids, (chunk) => allRows(a.db.from("plan_starts").select("card_setup_id, generation, started_at, state")
      .in("card_setup_id", chunk).order("card_setup_id").order("generation"), "plan starts")).catch(() => null),
    inChunks(childIds, (chunk) => allRows(a.db.from("child_plan_states").select("child_id, parent_id, kind")
      .in("child_id", chunk).order("child_id"), "child plan states")).catch(() => null),
    // The plan start emails: one per generation, on the start's record. They read as ledger rows, with the generation as the number.
    inChunks(ids, (chunk) => allRows(a.db.from("plan_starts").select("card_setup_id, generation, email_send_status, email_claimed_at, email_sent_at, email_subject, email_text")
      .in("card_setup_id", chunk).not("email_send_status", "is", null).order("card_setup_id").order("generation"), "plan start emails")).catch(() => null),
  ]);
  // After every read, as before after the emails read: an email claimed after this time is not yet in the list.
  const workbookEmailsReadAt = Date.now();
  cards = cards.map(card => {
    const start = priceStarts?.filter(s => s.card_setup_id === card.id).at(-1), state = priceStates?.find(s => s.child_id === card.child_id);
    const cents = start?.state === "open" ? start.monthly_cents : state?.monthly_cents ?? start?.monthly_cents;
    // A failed read is not a missing price: only then is the saved amount shown as a ceiling.
    return { ...card, planMonthly: cents == null ? null : cents / 100, planPriceUnread: cents == null && (priceStarts === null || priceStates === null),
      planFirstCharge: start?.state === "open" ? null : state?.kind === "free_month" ? state.next_charge_at : start?.first_charge_at ?? null };
  });
  const planEmailRecords = (planEmails ?? []).map((e) => ({
    id: `plan-${e.card_setup_id}-${e.generation}`, card_setup_id: e.card_setup_id, kind: "plan_start" as const, workbook_number: e.generation,
    status: e.email_send_status as WorkbookEmailStatus, claimed_at: e.email_claimed_at, sent_at: e.email_sent_at, delivery: {}, subject: e.email_subject, text_body: e.email_text,
  }));
  const completed = new Set((starts ?? []).filter((s) => s.state === "started" || s.state === "other").map((s) => s.card_setup_id));
  for (const email of emails ?? []) if (email.kind === "plan_start" && email.status === "sent") completed.add(email.card_setup_id);
  const startedKinds = new Set(["free_month", "paying", "payment_failed", "paused", "ending", "ended"]);
  const readsKnown = emails !== null && starts !== null && plans !== null && planEmails !== null;
  const stuck = new Map((starts ?? []).filter((s) => s.state === "open" && workbookEmailsReadAt - Date.parse(s.started_at) >= PLAN_KEY_MS).map((s) => [s.card_setup_id, s.generation]));
  return withStartChecks(a, cards.map((c) => {
    const plan = plans?.find((p) => p.child_id === c.child_id && p.parent_id === c.parent_id);
    // Started: a completed start, a sent legacy confirmation, or a stored running or ended plan. Never started: no such
    // evidence and either no stored plan row (a first card whose parent never opened the Account tab, #790 re-review) or a
    // stored not_started. Any other stored kind, or a row of another parent, is unknown: check Stripe. A failed read is unknown.
    const planStarted = !readsKnown ? null : completed.has(c.id) || startedKinds.has(plan?.kind ?? "") ? true
      : !plan && !plans.some((p) => p.child_id === c.child_id) || plan?.kind === "not_started" ? false : null;
    return {
      ...c, workbookEmails: emails && planEmails ? [...emails, ...planEmailRecords].filter((e) => e.card_setup_id === c.id) : undefined,
      workbookEmailsReadAt: emails && planEmails ? workbookEmailsReadAt : undefined,
      planStarted, stuckPlanStart: stuck.get(c.id) ?? null, planKind: plans ? plan?.kind ?? null : undefined,
    };
  }));
}

/**
 * The checks behind the start button, for each card that can start: the child's workbook 1 with its delivery receipt, read as
 * the start route reads it (firstDelivery), and, once delivered, the family's free window, so the confirm names a window only
 * when the family may have one. The route still checks the receipt.
 */
async function withStartChecks(a: AdminSession, cards: CardSetupRow[]): Promise<CardSetupRow[]> {
  const open = cards.filter((c) => c.planStarted === false && c.card_saved_at && c.stripe_customer_id);
  if (!open.length) return cards;
  const books = await byIds<{ id: string; parent_id: string; child_id: string; number: number; status: string }>(open.map((c) => c.child_id), "first workbooks",
    (chunk) => a.db.from("workbooks").select("id, parent_id, child_id, number, status").in("child_id", chunk).eq("number", 1)).catch(() => null);
  const receipts = workbookDeliveryStore(a.db);
  type Checks = Pick<CardSetupRow, "firstWorkbook" | "familyWindow">;
  const checks = new Map(await Promise.all(open.map(async (c): Promise<[string, Checks]> => {
    if (!books) return [c.id, { firstWorkbook: null }];
    const mine = books.filter((b) => b.child_id === c.child_id && b.parent_id === c.parent_id)
      .map((b) => ({ id: b.id, parentId: b.parent_id, childId: b.child_id, number: b.number, status: b.status }));
    const id = (mine.find((b) => b.status === "shipped") ?? mine[0])?.id ?? null;
    const delivered = await firstDelivery(receipts, mine, c.parent_id, c.child_id).then((r) => !!r, () => null);
    if (delivered === null) return [c.id, { firstWorkbook: null }];
    const familyWindow = delivered ? (await loadFamilyPlanOffer(c.parent_id, c.child_id))?.window ?? null : null;
    return [c.id, { firstWorkbook: { id, delivered }, familyWindow }];
  })));
  return cards.map((c) => ({ ...c, ...checks.get(c.id) }));
}

export interface WaitlistRow {
  id: string;
  created_at: string;
  parent_id: string;
  child_id: string;
  report_id: string | null;
  province: Province;
}

export interface ParentDetail {
  parent: ParentRow;
  /** With the parent goals (D-325), which the family page shows on each child. */
  children: (ChildRow & GoalColumns)[];
  tests: TestRow[];
  cards: CardSetupRow[];
  waitlist: WaitlistRow[];
  emails: EmailRow[];
}

/** One family: the parent, their children and tests, the next steps they took, and the emails sent to them. */
export async function getParent(a: AdminSession, id: string): Promise<ParentDetail | null> {
  if (!isUuid(id)) return null;
  // the family's records are read with the parent row, not after it. The parent decides first: with no such parent
  // the answer is null (a 404), even when another read failed; their errors count only for a family that exists.
  const related = Promise.all([
    allRows<ChildRow & GoalColumns>(a.db.rpc("admin_children").select(`${CHILD_COLUMNS}, ${GOAL_COLUMNS}`).eq("parent_id", id).order("id"), "children"),
    allRows<TestQueryRow>(a.db.rpc("admin_assessments").select(TEST_COLUMNS).eq("parent_id", id).order("created_at", { ascending: false }).order("id"), "tests")
      .then((rows) => withPeople(a, rows)),
    allRows<CardSetupRow>(a.db.rpc("admin_card_setups").select("*").eq("parent_id", id).order("id"), "card setups").then((cards) => withWorkbookEmails(a, cards)),
    allRows<WaitlistRow>(a.db.rpc("admin_waitlist_joins").select("*").eq("parent_id", id).order("id"), "waitlist"),
    familyEmails(a, id),
  ]);
  related.catch(() => {});
  const parent = await a.db.rpc("admin_parents").select(PARENT_COLUMNS).eq("id", id).maybeSingle().then((r) => must<ParentRow | null>(r, "parent"));
  if (!parent) return null;
  const [children, tests, cards, waitlist, emails] = await related;
  return { parent, children, tests, cards, waitlist, emails };
}

export interface ChildListRow extends ChildRow {
  parent: ParentRow | null;
  tests: { total: number; completed: number; lastAt: string | null };
}

/** `hide`: the parent ids left out (the test families, while "Show test families" is off). */
export async function listChildren(a: AdminSession, f: Pick<AdminFilters, "grade" | "province">, offset = 0, hide: readonly string[] = []): Promise<Page<ChildListRow>> {
  let q = a.db.rpc("admin_children").select(CHILD_COLUMNS);
  const out = notIn(hide);
  if (out) q = q.not("parent_id", "in", out);
  if (f.grade !== null) q = q.eq("grade", f.grade);
  if (f.province) q = q.eq("province", f.province);
  const { rows, more } = page(must<ChildRow[]>(await q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + LIST_MAX), "children"));
  const [parents, tests] = await Promise.all([
    parentsById(a, rows.map((c) => c.parent_id)),
    byIds<{ child_id: string; status: AssessmentStatus; created_at: string }>(rows.map((c) => c.id), "tests", (chunk) =>
      a.db.rpc("admin_assessments").select("id, child_id, status, created_at").in("child_id", chunk)),
  ]);
  const parent = index(parents);
  return {
    more,
    rows: rows.map((c) => {
      const mine = tests.filter((t) => t.child_id === c.id);
      const lastAt = mine.reduce<string | null>((last, t) => (!last || t.created_at > last ? t.created_at : last), null);
      return { ...c, parent: parent.get(c.parent_id) ?? null, tests: { total: mine.length, completed: mine.filter((t) => t.status === "completed").length, lastAt } };
    }),
  };
}

/** One child with how they learn (#126), which the book plan reads. */
export type ChildDetail = ChildRow & LearningRow & GoalColumns & { learning_updated_at: string | null };

/** One child and their family records. #78 can use the parent id for the future deletion action. */
export async function getChild(a: AdminSession, id: string): Promise<{ child: ChildDetail; family: ParentDetail } | null> {
  if (!isUuid(id)) return null;
  const child = await a.db.rpc("admin_children").select(`${CHILD_COLUMNS}, ${LEARNING_COLUMNS}, math_help, learning_updated_at`).eq("id", id).maybeSingle()
    .then((r) => must<ChildDetail | null>(r, "child"));
  if (!child) return null;
  const family = await getParent(a, child.parent_id);
  return family ? { child, family: { ...family, tests: family.tests.filter((t) => t.child_id === id) } } : null;
}

// Workbooks (#299)

/** A signed page image URL works this long; the page signs new ones each time it loads. */
const WORKBOOK_URL_SECONDS = 10 * 60;

/** A child's workbooks, newest first, read through the workbook store with the admin's session. */
export async function getChildWorkbooks(a: AdminSession, childId: string): Promise<WorkbookSummary[]> {
  return workbookStore(a.db).childWorkbooks(childId);
}

export interface WorkbookDetail {
  workbook: Workbook;
  delivery: DeliveryReceipt | null;
  deliveryZone: FamilyZone;
  child: ChildRow | null;
  /** Short-lived URLs of the page images, by path, signed with the admin's session under the bucket's admin policy. */
  images: Record<string, string>;
  /** Its audit log (#314): the draft it was approved from, its approval, printing and shipping, with who and when. */
  audit: AuditEntry[];
  /** The run whose draft it was approved from, or null (a workbook stored another way). */
  runId: string | null;
  /** Shipped, and no other workbook of the child was shipped before it: the page leads to start plan (D-140). */
  firstShipped: boolean;
}

/** One workbook with its pages, questions and page images, or null. */
export async function getWorkbook(a: AdminSession, id: string): Promise<WorkbookDetail | null> {
  const workbook = await workbookStore(a.db).workbook(id);
  if (!workbook) return null;
  const paths = workbook.pages.flatMap((p) => (p.image ? [p.image.path] : []));
  const [children, signed, audit, runs, shipped, delivery, parents, familyChildren] = await Promise.all([
    childrenById(a, [workbook.childId]),
    paths.length ? a.db.storage.from(WORKBOOK_FILES_BUCKET).createSignedUrls(paths, WORKBOOK_URL_SECONDS) : Promise.resolve({ data: [], error: null }),
    a.db.from("workbook_audit").select("id, at, actor_email, action, detail").or(`workbook_id.eq.${workbook.id},draft_id.eq.${workbook.id}`)
      .order("at").order("id").range(0, 199).then((r) => must<AuditEntry[]>(r, "workbook audit")),
    a.db.from("workbook_runs").select("id").eq("draft_id", workbook.id).order("created_at", { ascending: false }).limit(1)
      .then((r) => must<{ id: string }[]>(r, "workbook run")),
    a.db.from("workbooks").select("id, shipped_at").eq("child_id", workbook.childId).eq("status", "shipped")
      .then((r) => must<{ id: string; shipped_at: string | null }[]>(r, "shipped workbooks")),
    workbookDeliveryStore(a.db).receipt(workbook.id),
    a.db.rpc("admin_parents").select("time_zone, postal").eq("id", workbook.parentId)
      .then((r) => must<{ time_zone: string | null; postal: string | null }[]>(r, "delivery family")),
    a.db.rpc("admin_children").select("id, province, country, subdivision, created_at").eq("parent_id", workbook.parentId)
      .then((r) => must<{ id: string; province: string; country: string | null; subdivision: string | null; created_at: string }[]>(r, "family province")),
  ]);
  if (signed.error) console.error("[admin] workbook images sign failed", signed.error.message);
  const images: Record<string, string> = {};
  for (const item of signed.data ?? []) if (item.path && item.signedUrl && !item.error) images[item.path] = item.signedUrl;
  const at = (w: { shipped_at: string | null }) => (w.shipped_at ? new Date(w.shipped_at).getTime() : Infinity);
  const mine = shipped.find((w) => w.id === workbook.id);
  const firstShipped = !!mine && shipped.every((w) => w.id === workbook.id || at(w) > at(mine));
  const parent = parents[0];
  const deliveryZone = delivery?.timeZone ?? familyZone({ timeZone: parent?.time_zone, postal: parent?.postal, ...oldestChildRegion(familyChildren) });
  return { workbook, delivery, deliveryZone, child: children[0] ?? null, images, audit, runId: runs[0]?.id ?? null, firstShipped };
}

/** A fresh short-lived URL of a stored workbook PDF, signed with the admin's session, or null when there is none. */
async function signPdf(a: AdminSession, path: string | null | undefined, download?: string): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await a.db.storage.from(WORKBOOK_FILES_BUCKET).createSignedUrl(path, WORKBOOK_URL_SECONDS, download ? { download } : undefined);
  if (error) console.error("[admin] workbook pdf sign failed", error.message);
  return data?.signedUrl ?? null;
}

/** The PDF of a stored workbook, as a fresh signed URL, or null. `download`: the URL saves the file (for print). */
export async function workbookPdfUrl(a: AdminSession, id: string, o: { download?: boolean } = {}): Promise<string | null> {
  if (!isUuid(id)) return null;
  const [book] = must<{ child_id: string; number: number; pdf_path: string | null }[]>(
    await a.db.from("workbooks").select("child_id, number, pdf_path").eq("id", id).limit(1), "workbook");
  if (!book) return null;
  if (!o.download) return signPdf(a, book.pdf_path);
  const [child] = await childrenById(a, [book.child_id]);
  const name = (child?.first_name ?? "child").normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "child";
  return signPdf(a, book.pdf_path, `unica-${name}-workbook-${book.number}.pdf`);
}

/** The PDF of a run's draft (its latest revision), as a fresh signed URL, or null. */
export async function draftPdfUrl(a: AdminSession, runId: string): Promise<string | null> {
  if (!isUuid(runId)) return null;
  const [run] = must<{ draft_id: string | null }[]>(await a.db.from("workbook_runs").select("draft_id").eq("id", runId).limit(1), "workbook run");
  if (!run?.draft_id) return null;
  const revision = await a.db.from("workbook_draft_revisions").select("revision, rendering, render_problems").eq("draft_id", run.draft_id).order("revision", { ascending: false }).limit(1).maybeSingle()
    .then((r) => must<{ revision: number; rendering: DraftRendering | null; render_problems: RenderProblem[] } | null>(r, "draft revision"));
  return signPdf(a, revision?.rendering?.pdfPath);
}

/** Up to three real pages of a child's newest prepared workbook, as fresh signed URLs, for the results call deck. Empty when none is prepared. */
/**
 * Signed images of sample pages from the child's Workbook 1, for the results deck of one report: only a draft numbered 1
 * whose run plan was made from that report's test (`bookOneDraft`). Empty when no such draft exists, so a later book's
 * pages never show on the Workbook 1 slide; the draft id travels with the pages.
 */
export async function draftSamplePages(a: AdminSession, childId: string, assessmentId: string): Promise<{ draftId: string | null; urls: string[] }> {
  const none = { draftId: null, urls: [] };
  if (!isUuid(childId) || !isUuid(assessmentId)) return none;
  const runs = must<{ id: string; draft_id: string | null }[]>(await a.db.from("workbook_runs").select("id, draft_id").eq("child_id", childId).eq("number", 1).not("draft_id", "is", null).order("created_at", { ascending: false }).limit(10), "workbook 1 runs");
  const withDraft = runs.filter((r): r is { id: string; draft_id: string } => !!r.draft_id);
  if (!withDraft.length) return none;
  const [frames, drafts] = await Promise.all([
    a.db.from("workbook_run_frames").select("run_id, frame").in("run_id", withDraft.map((r) => r.id)).then((r) => must<{ run_id: string; frame: unknown }[]>(r, "workbook 1 frames")),
    a.db.from("workbook_drafts").select("id, number").in("id", withDraft.map((r) => r.draft_id)).then((r) => must<{ id: string; number: number }[]>(r, "workbook 1 drafts")),
  ]);
  const draftId = bookOneDraft(withDraft.map((r) => ({
    draftId: r.draft_id,
    draftNumber: drafts.find((d) => d.id === r.draft_id)?.number ?? null,
    assessmentId: frameAssessmentId(frames.find((f) => f.run_id === r.id)?.frame ?? null),
  })), assessmentId);
  if (!draftId) return none;
  const revision = await a.db.from("workbook_draft_revisions").select("rendering").eq("draft_id", draftId).order("revision", { ascending: false }).limit(1).maybeSingle()
    .then((r) => must<{ rendering: DraftRendering | null } | null>(r, "draft revision"));
  const pages = (revision?.rendering?.pages ?? []).filter((p) => !p.proof);
  const paths = samplePageIndexes(pages.length).map((i) => pages[i].image.path);
  if (!paths.length) return { draftId, urls: [] };
  const signed = await a.db.storage.from(WORKBOOK_FILES_BUCKET).createSignedUrls(paths, WORKBOOK_URL_SECONDS);
  if (signed.error) return { draftId, urls: [] };
  return { draftId, urls: (signed.data ?? []).flatMap((item) => (item.signedUrl && !item.error ? [item.signedUrl] : [])) };
}

// Workbook runs and drafts (#312)

/** A draft's check results, from the counts stored beside it. */
export interface DraftCounts {
  pages: number;
  questions: number;
  failed: number;
  notChecked: number;
  failedPages: number;
}

/** One run in a list, with its draft's check results and how many pages did not render. */
export interface RunListRow {
  run: WorkbookRun;
  counts: DraftCounts | null;
  notRendered: number | null;
  /** The draft was stored in an older shape (before the page layouts): the list shows "old draft format". */
  oldFormat: boolean;
  /** The saved work of a run being made. */
  activity?: RunActivity;
}

/** Ids per call of a function that takes an array (sent in the request body): within PostgREST's row cap. */
const BATCH = LIST_MAX;

/**
 * The saved work of running runs: only the times, never a page's content (a run has at most a few hundred pages).
 * One request per BATCH runs (admin_run_activity), whatever the number of runs.
 */
async function runActivities(a: AdminSession, runIds: readonly string[]): Promise<Map<string, RunActivity>> {
  const ids = [...new Set(runIds)];
  const out = new Map<string, RunActivity>();
  for (let i = 0; i < ids.length; i += BATCH) {
    const rows = must<{ run_id: string; page_times: string[]; last_call_at: string | null; last_solve_at: string | null; plan_at: string | null; resumed_at: string | null }[]>(
      await a.db.rpc("admin_run_activity", { p_runs: ids.slice(i, i + BATCH) }), "workbook run activity");
    for (const r of rows) {
      const pageTimes = r.page_times ?? [];
      const lastWorkAt = [pageTimes.at(-1), r.last_call_at, r.last_solve_at].filter((t): t is string => !!t).sort((x, y) => Date.parse(x) - Date.parse(y)).at(-1) ?? null;
      out.set(r.run_id, { pageTimes, lastWorkAt, writingStartedAt: r.plan_at ?? null, resumedAt: r.resumed_at ?? null });
    }
  }
  return out;
}

async function runActivity(a: AdminSession, runId: string): Promise<RunActivity> {
  return (await runActivities(a, [runId])).get(runId) ?? { pageTimes: [], lastWorkAt: null, writingStartedAt: null, resumedAt: null };
}

const DRAFT_COUNT_COLUMNS = "id, schema_version, pages, questions, failed, not_checked, failed_pages, cover:draft->pages->0->content";
type DraftCountRow = { id: string; schema_version: number; pages: number; questions: number; failed: number; not_checked: number; failed_pages: number; cover: unknown };

/**
 * A draft this area cannot show: a shape version this code does not read, or one made before the books were laid out
 * for the templates (its pages have no content). A version 1 draft with content is a version 2 draft (#380): shown.
 */
const oldDraft = (version: number, cover: unknown) => !READABLE_DRAFT_VERSIONS.includes(version) || cover === null || cover === undefined;
const countsOf = (d: DraftCountRow): DraftCounts => ({ pages: d.pages, questions: d.questions, failed: d.failed, notChecked: d.not_checked, failedPages: d.failed_pages });

/** Stored check counts as the list reads them, or null when they are of another shape. */
function storedCounts(x: unknown): DraftCounts | null {
  const c = x as Partial<Record<keyof DraftCounts, unknown>> | null;
  if (!c || typeof c !== "object") return null;
  const keys: (keyof DraftCounts)[] = ["pages", "questions", "failed", "notChecked", "failedPages"];
  return keys.every((k) => typeof c[k] === "number") ? { pages: c.pages as number, questions: c.questions as number, failed: c.failed as number, notChecked: c.notChecked as number, failedPages: c.failedPages as number } : null;
}

/** The pages of stored render problems (each problem names its page). */
const problemPages = (x: unknown): number[] => (Array.isArray(x) ? x.flatMap((p) => (typeof (p as RenderProblem | null)?.page === "number" ? [(p as RenderProblem).page] : [])) : []);

/**
 * Each draft's latest revision: its check counts and the pages that did not render, never the whole content. One
 * request per BATCH drafts (admin_latest_draft_revisions), whatever the number of drafts.
 */
async function latestRevisions(a: AdminSession, draftIds: readonly string[]): Promise<Map<string, { counts: DraftCounts | null; pages: number[] }>> {
  const ids = [...new Set(draftIds)];
  const out = new Map<string, { counts: DraftCounts | null; pages: number[] }>();
  for (let i = 0; i < ids.length; i += BATCH) {
    const rows = must<{ draft_id: string; counts: unknown; render_problems: unknown }[]>(
      await a.db.rpc("admin_latest_draft_revisions", { p_drafts: ids.slice(i, i + BATCH) }), "draft revisions");
    for (const r of rows) out.set(r.draft_id, { counts: storedCounts(r.counts), pages: problemPages(r.render_problems) });
  }
  return out;
}

/**
 * The runs with their drafts' check results and, for a running run, its saved work. A constant number of requests for
 * any number of runs (up to 100 drafts, 500 revisions and 500 running runs per request): the drafts' counts, the latest
 * revisions, and the running runs' activity.
 */
async function runRows(a: AdminSession, runs: WorkbookRun[]): Promise<RunListRow[]> {
  const drafts = runs.flatMap((r) => (r.draftId ? [r.draftId] : []));
  const [counts, revisions, activities] = await Promise.all([
    byIds<DraftCountRow>(drafts, "workbook drafts", (chunk) => a.db.from("workbook_drafts").select(DRAFT_COUNT_COLUMNS).in("id", chunk)),
    latestRevisions(a, drafts),
    runActivities(a, runs.filter((r) => r.status === "running").map((r) => r.id)),
  ]);
  const byDraft = index(counts);
  return runs.map((run) => {
    const d = run.draftId ? byDraft.get(run.draftId) : undefined;
    const p = run.draftId ? revisions.get(run.draftId) : undefined;
    return {
      run, counts: p?.counts ?? (d ? countsOf(d) : null), notRendered: p ? new Set(p.pages).size : null,
      oldFormat: !!d && oldDraft(d.schema_version, d.cover), activity: activities.get(run.id),
    };
  });
}

const BOOK_COLUMNS = "id, parent_id, child_id, number, levels, level_name, generator, status, pdf_path, profile_build, created_at, approved_at, printed_at, shipped_at";
type BookRow = { id: string; parent_id: string; child_id: string; number: number; levels: number[]; level_name: string | null; generator?: string | null; status: WorkbookSummary["status"]; pdf_path: string | null; profile_build: string | null; created_at: string; approved_at: string | null; printed_at: string | null; shipped_at: string | null };
const bookSummary = (w: BookRow): WorkbookSummary => ({
  id: w.id, parentId: w.parent_id, childId: w.child_id, number: w.number, levels: w.levels, ...(w.level_name ? { levelName: w.level_name } : {}),
  ...(w.generator === "v2" ? { generator: "v2" as const } : {}),
  status: w.status, pdfPath: w.pdf_path, profileBuild: w.profile_build, createdAt: w.created_at, approvedAt: w.approved_at, printedAt: w.printed_at, shippedAt: w.shipped_at,
});

/**
 * Everything in the Workbooks list: the newest runs, the stored workbooks, and their children. `hide`: the parent ids
 * left out (the test families, while "Show test families" is off).
 */
export async function listWorkbookArea(a: AdminSession, hide: readonly string[] = []): Promise<{ runs: Page<RunListRow>; workbooks: WorkbookSummary[]; children: Map<string, ChildRow>; deliveredIds: string[] }> {
  const out = notIn(hide);
  let runQuery = a.db.from("workbook_runs").select(RUN_COLUMNS);
  let bookQuery = a.db.from("workbooks").select(BOOK_COLUMNS);
  if (out) {
    runQuery = runQuery.not("parent_id", "in", out);
    bookQuery = bookQuery.not("parent_id", "in", out);
  }
  const [runs, books] = await Promise.all([
    runQuery.order("created_at", { ascending: false }).range(0, LIST_MAX)
      .then((r) => must<Parameters<typeof runFromRow>[0][]>(r, "workbook runs")),
    bookQuery
      .order("created_at", { ascending: false }).range(0, LIST_MAX)
      .then((r) => must<BookRow[]>(r, "workbooks")),
  ]);
  const cut = page(runs.map(runFromRow));
  const workbooks: WorkbookSummary[] = books.slice(0, LIST_MAX).map(bookSummary);
  const [rows, children] = await Promise.all([
    runRows(a, cut.rows),
    childrenById(a, [...cut.rows.map((r) => r.childId), ...workbooks.map((w) => w.childId)]),
  ]);
  const deliveredIds: string[] = [];
  for (let i = 0; i < workbooks.length; i += CHUNK) {
    const result = await a.db.from("workbook_delivery_receipts").select("workbook_id").in("workbook_id", workbooks.slice(i, i + CHUNK).map((w) => w.id));
    if (result.error) throw new Error(`[admin] delivery receipts: ${result.error.message}`);
    deliveredIds.push(...result.data.map((r) => r.workbook_id));
  }
  return { runs: { rows, more: cut.more || books.length > LIST_MAX }, workbooks, children: index(children), deliveredIds };
}

/** What the Production stages are made from (src/lib/admin-production.ts): light reads only, no draft content. */
export interface ProductionBase {
  runs: WorkbookRun[];
  workbooks: WorkbookSummary[];
  cards: { childId: string; parentId: string; savedAt: string }[];
  plans: { childId: string; parentId: string; kind: string }[];
  /**
   * A source held more than PRODUCTION_MAX rows: the children from the cut on (by child id) are left out whole, since
   * their rows may be incomplete. Every child that is in the result has all of its rows.
   */
  incomplete: boolean;
}

/** Rows per Production source before the read stops: far above the children on the journey today. */
export const PRODUCTION_MAX = 2000;

/**
 * Up to PRODUCTION_MAX rows of one source, in child id order, page by page. `cut`: the child id where the read stopped
 * (that child and every later one may have rows that were not read), or null when every row was read.
 */
async function byChild<T extends { child_id: string }>(read: (from: number, to: number) => PromiseLike<T[]>): Promise<{ rows: T[]; cut: string | null }> {
  const rows: T[] = [];
  for (let from = 0; from < PRODUCTION_MAX; from += LIST_MAX) {
    const part = await read(from, from + LIST_MAX - 1);
    rows.push(...part);
    if (part.length < LIST_MAX) return { rows, cut: null };
  }
  return { rows, cut: rows.at(-1)?.child_id ?? null };
}

/**
 * One set of families' Production rows: `only` the test families, or every family but `out` (the real ones). Each
 * source is read whole for each child: the runs and stored books from admin_production_runs and admin_production_books
 * (only the rows the stage rules read), every saved card and every started plan. When a source is cut, the children
 * from the cut on are left out of every source.
 */
function readProductionSet(a: AdminSession, f: { out?: string | null; only?: string[] }): Promise<Omit<ProductionBase, "incomplete"> & { cut: boolean }> {
  return productionSetOnce(a, f.only ? `only:${JSON.stringify(f.only)}` : `out:${f.out ?? ""}`);
}
// Once per request for the same families (React cache: the session object and the filter as text, so equal filters
// match): Home and the sidebar's Production count read the same real families' set (2026-11-10).
const productionSetOnce = cache((a: AdminSession, key: string) =>
  readProductionSetNow(a, key.startsWith("only:") ? { only: JSON.parse(key.slice(5)) as string[] } : { out: key.slice(4) || null }));

async function readProductionSetNow(a: AdminSession, f: { out?: string | null; only?: string[] }): Promise<Omit<ProductionBase, "incomplete"> & { cut: boolean }> {
  type CardRow = { id: string; child_id: string; parent_id: string; card_saved_at: string | null };
  type PlanRow = { child_id: string; parent_id: string; kind: string };
  type RunRow = Parameters<typeof runFromRow>[0];
  const runs = () => a.db.rpc("admin_production_runs").select(RUN_COLUMNS);
  const books = () => a.db.rpc("admin_production_books").select(BOOK_COLUMNS);
  const cards = () => a.db.rpc("admin_card_setups").select("id, child_id, parent_id, card_saved_at").not("card_saved_at", "is", null);
  const plans = () => a.db.from("child_plan_states").select("child_id, parent_id, kind").in("kind", [...STARTED_PLAN_KINDS]);
  // The same family filter on each source.
  const scope = <Q extends { not: (c: "parent_id", op: "in", v: string) => Q; in: (c: "parent_id", v: string[]) => Q }>(q: Q): Q =>
    f.only ? q.in("parent_id", f.only) : f.out ? q.not("parent_id", "in", f.out) : q;
  const [r, b, c, p] = await Promise.all([
    byChild((from, to) => scope(runs()).order("child_id").order("id").range(from, to).then((x) => must<RunRow[]>(x, "workbook runs"))),
    byChild((from, to) => scope(books()).order("child_id").order("id").range(from, to).then((x) => must<BookRow[]>(x, "workbooks"))),
    byChild((from, to) => scope(cards()).order("child_id").order("id").range(from, to).then((x) => must<CardRow[]>(x, "saved cards"))),
    byChild((from, to) => scope(plans()).order("child_id").range(from, to).then((x) => must<PlanRow[]>(x, "plan states"))),
  ]);
  const cuts = [r.cut, b.cut, c.cut, p.cut].filter((x): x is string => !!x).sort();
  const cut = cuts[0] ?? null;
  const whole = <T extends { child_id: string }>(rows: T[]) => (cut ? rows.filter((x) => x.child_id < cut) : rows);
  return {
    runs: whole(r.rows).map(runFromRow),
    workbooks: whole(b.rows).map(bookSummary),
    cards: whole(c.rows).flatMap((x) => (x.card_saved_at ? [{ childId: x.child_id, parentId: x.parent_id, savedAt: x.card_saved_at }] : [])),
    plans: whole(p.rows).map((x) => ({ childId: x.child_id, parentId: x.parent_id, kind: x.kind })),
    cut: !!cut,
  };
}

/**
 * The Production stages' inputs: for every child on the journey, the runs and stored workbooks the stage rules read,
 * the saved cards and the started plans, complete per child. `testIds`: the test and team families. The real families
 * are one read (the sidebar badge reads only this one, so it agrees with the page's numbers); with `withTests`, the
 * test families are a second read, so test rows can never push a real child out.
 */
export async function readProductionBase(a: AdminSession, testIds: readonly string[], o: { withTests?: boolean } = {}): Promise<ProductionBase> {
  const tests = testIds.filter(isUuid);
  const [real, test] = await Promise.all([
    readProductionSet(a, { out: notIn(tests) }),
    o.withTests && tests.length ? readProductionSet(a, { only: tests }) : null,
  ]);
  return {
    runs: [...real.runs, ...(test?.runs ?? [])],
    workbooks: [...real.workbooks, ...(test?.workbooks ?? [])],
    cards: [...real.cards, ...(test?.cards ?? [])],
    plans: [...real.plans, ...(test?.plans ?? [])],
    incomplete: real.cut || !!test?.cut,
  };
}

/**
 * The Production page's data: the stages' inputs (readProductionBase), names, delivery times, and the check results
 * and progress of each current run (being made, or a draft waiting): a constant number of requests, whatever the number
 * of runs. `tests`: the "Show test families" switch and the test family ids.
 */
export async function listProduction(a: AdminSession, tests: { ids: readonly string[]; show: boolean }, now = new Date()): Promise<Omit<ProductionInput, "tests"> & { incomplete: boolean }> {
  const base = await readProductionBase(a, tests.ids, { withTests: tests.show });
  // Only the current runs (being made, or a draft waiting) need their draft's checks and saved work: a light page to refresh.
  const light = buildBooks({ ...base, runs: base.runs.map((run) => ({ run })), deliveries: [], tests: { show: true, isTest: () => false } }, now);
  const current = new Set(light.flatMap((b) => (b.run ? [b.run.run.id] : [])));
  const childIds = new Set(light.map((b) => b.childId));
  const parentIds = new Set(light.map((b) => b.parentId));
  const shipped = base.workbooks.filter((w) => w.status === "shipped").map((w) => w.id);
  const [rows, children, parents, delivered] = await Promise.all([
    runRows(a, base.runs.filter((r) => current.has(r.id))),
    childrenById(a, childIds),
    parentsById(a, parentIds),
    deliveredTimes(a.db, shipped),
  ]);
  const rich = new Map(rows.map((r) => [r.run.id, r]));
  return {
    runs: base.runs.map((run) => rich.get(run.id) ?? { run }),
    workbooks: base.workbooks, cards: base.cards, plans: base.plans,
    deliveries: [...delivered].map(([workbookId, deliveredAt]) => ({ workbookId, deliveredAt })),
    children: children.map((c) => ({ id: c.id, parentId: c.parent_id, firstName: c.first_name })),
    parents: parents.map((p) => ({ id: p.id, name: p.name })),
    incomplete: base.incomplete,
  };
}

/**
 * One family's Production stage inputs, for the family and child pages: the same sources and rules as listProduction,
 * read for this parent only (a few small requests). A detail page: a test family is read like any other.
 */
export async function familyProduction(a: AdminSession, parentId: string, now = new Date()): Promise<Omit<ProductionInput, "tests">> {
  if (!isUuid(parentId)) return { runs: [], workbooks: [], cards: [], plans: [], deliveries: [] };
  const base = await readProductionSet(a, { only: [parentId] });
  const light = buildBooks({ ...base, runs: base.runs.map((run) => ({ run })), deliveries: [], tests: { show: true, isTest: () => false } }, now);
  const current = new Set(light.flatMap((b) => (b.run ? [b.run.run.id] : [])));
  const shipped = base.workbooks.filter((w) => w.status === "shipped").map((w) => w.id);
  const [rows, delivered] = await Promise.all([runRows(a, base.runs.filter((r) => current.has(r.id))), deliveredTimes(a.db, shipped)]);
  const rich = new Map(rows.map((r) => [r.run.id, r]));
  return {
    runs: base.runs.map((run) => rich.get(run.id) ?? { run }),
    workbooks: base.workbooks, cards: base.cards, plans: base.plans,
    deliveries: [...delivered].map(([workbookId, deliveredAt]) => ({ workbookId, deliveredAt })),
  };
}

/** A child's runs, newest first, with their check results. */
export async function getChildRuns(a: AdminSession, childId: string): Promise<RunListRow[]> {
  if (!isUuid(childId)) return [];
  const runs = must<Parameters<typeof runFromRow>[0][]>(
    await a.db.from("workbook_runs").select(RUN_COLUMNS).eq("child_id", childId).order("created_at", { ascending: false }).range(0, 49), "child runs");
  return runRows(a, runs.map(runFromRow));
}

export interface AuditEntry {
  id: number;
  at: string;
  actor_email: string | null;
  action: string;
  detail: Record<string, unknown>;
}

export interface RunDetail {
  comments: ReviewComment[];
  editBatch: WorkbookEdit | null;
  edits: ReviewSend[];
  versions: ReviewVersion[];
  /** The older saved version on screen (`?version=`), or null for the newest. */
  shownRevision: number | null;
  adminNames: Record<string, string>;
  run: WorkbookRun;
  child: ChildRow | null;
  /** The draft the run stored, its revision 1's rendering and what did not render; null until the run is done. */
  draft: { workbook: StoredWorkbook; rendering: DraftRendering | null; problems: RenderProblem[]; revision: number } | null;
  /** The run's draft is stored in an older shape, which this page does not show (its version). */
  oldFormat: number | null;
  /** Short-lived URLs of the page images, by path. */
  images: Record<string, string>;
  audit: AuditEntry[];
  /** The run's solve checks (#380 round 7), oldest first: each printed question the AI worded, read by a separate model. */
  solves: RunSolve[];
  /** The run's AI calls by provider (D-200): the Claude subscription or the API, and the API's cost. */
  aiCalls: AiCallSummary;
  /** The workbook approved from this run's draft (#314: it keeps the draft's id), or null. */
  approved: { id: string; status: WorkbookSummary["status"]; generator: string } | null;
  /** The saved work of a run being made. */
  activity?: RunActivity;
}

export interface ReviewSend { id: string; createdAt: string; finishedAt: string | null; displayAt?: string; displayFinishedAt?: string; revision: number | null; baseRevision: number; status: string }
/**
 * One saved version of the draft. A version is about 2 MB of question data, so only the version on screen carries it
 * (`workbook`; the newest version's is `draft.workbook`), and only the newest, the shown and the one before the shown
 * carry their `rendering` (the page images and the "Show before" picture); every other version is its line in the
 * version list. Choosing another version loads the page again with `?version=` (2026-11-10: sending all seven
 * versions of one book made the run page 12 MB, 16 to 34 seconds, and sometimes an error).
 */
export interface ReviewVersion { revision: number; createdAt: string; displayAt?: string; byUser: string | null; byEmail: string | null; workbook?: StoredWorkbook; rendering: DraftRendering | null }

type RevisionRow = { revision: number; content: StoredWorkbook | null; rendering: DraftRendering | null; render_problems: RenderProblem[] };

/** One run with its draft, page images and audit log, or null. `version`: the saved version to show (default the newest). */
export async function getWorkbookRun(a: AdminSession, id: string, { version }: { version?: number } = {}): Promise<RunDetail | null> {
  if (!isUuid(id)) return null;
  const [row] = must<Parameters<typeof runFromRow>[0][]>(await a.db.from("workbook_runs").select(RUN_COLUMNS).eq("id", id).limit(1), "workbook run");
  if (!row) return null;
  const run = runFromRow(row);
  const activity = run.status === "running" ? await runActivity(a, run.id) : undefined;
  const draftId = run.draftId;
  // The saved versions' list, then at once the parts of the versions the page shows (below).
  const revisionList = draftId
    ? a.db.from("workbook_draft_revisions").select("revision, created_at, by_user, by_email").eq("draft_id", draftId).order("revision", { ascending: false })
      .then((r) => must<{ revision: number; created_at: string; by_user: string | null; by_email: string | null }[]>(r, "draft revisions"))
    : Promise.resolve([]);
  // The newest version, the one shown (a version the draft has, else the newest) and the one before it; question data
  // only for the newest and the shown, the rest of a version (its page images) for all three.
  const picked = revisionList.then(async (revisions) => {
    const newest = revisions[0]?.revision;
    const shown = revisions.some((r) => r.revision === version) ? version! : newest;
    const withContent = [...new Set([newest, shown].filter((n): n is number => n !== undefined))];
    const withRendering = [...new Set([...withContent, ...(shown !== undefined ? [shown - 1] : [])])];
    const [contents, renderings] = draftId && withContent.length ? await Promise.all([
      a.db.from("workbook_draft_revisions").select("revision, content").eq("draft_id", draftId).in("revision", withContent)
        .then((r) => must<Pick<RevisionRow, "revision" | "content">[]>(r, "draft revision content")),
      a.db.from("workbook_draft_revisions").select("revision, rendering, render_problems").eq("draft_id", draftId).in("revision", withRendering)
        .then((r) => must<Omit<RevisionRow, "content">[]>(r, "draft revision pages")),
    ]) : [[], []];
    return { revisions, newest, shown, content: new Map(contents.map((r) => [r.revision, r.content])), rendered: new Map(renderings.map((r) => [r.revision, r])) };
  });
  const [children, draftHead, { revisions, newest, shown, content, rendered }, audit, solveRows, callRows, approved, comments, edits, editSolves, adminNames] = await Promise.all([
    childrenById(a, [run.childId]),
    // The draft's shape only: its whole question data is read below only when no saved version holds it.
    draftId
      ? a.db.from("workbook_drafts").select("schema_version, cover:draft->pages->0->content").eq("id", draftId).maybeSingle().then((r) => must<{ schema_version: number; cover: unknown } | null>(r, "workbook draft"))
      : null,
    picked,
    a.db.from("workbook_audit").select("id, at, actor_email, action, detail")
      .or(run.draftId ? `run_id.eq.${run.id},draft_id.eq.${run.draftId}` : `run_id.eq.${run.id}`).order("at").order("id").range(0, 199)
      .then((r) => must<AuditEntry[]>(r, "workbook audit")),
    // Every check of the run, in pages of the database's row limit (a book has a few hundred to a few thousand).
    readPaged(async (from, to) => must<{ question_id: string; model: string; verdict: RunSolve["verdict"]; ms: number; usd: number | null; log: RunSolve["log"] }[]>(
      await a.db.from("workbook_run_solves").select("question_id, model, verdict, ms, usd, log").eq("run_id", run.id).order("id").range(from, to), "workbook solve checks")),
    readPaged(async (from, to) => must<{ provider: "subscription" | "api"; outcome: "started" | "answered" | "failed" | "unavailable"; usd: number | null; note: string | null; requests: number | null }[]>(
      await a.db.from("workbook_run_ai_calls").select("provider, outcome, usd, note, requests").eq("run_id", run.id).order("id").range(from, to), "workbook AI calls")),
    run.draftId
      ? a.db.from("workbooks").select("id, status, generator").eq("id", run.draftId).maybeSingle().then((r) => must<{ id: string; status: WorkbookSummary["status"]; generator: string } | null>(r, "approved workbook"))
      : null,
    run.draftId ? readPaged(async (from, to) => must(await a.db.from("workbook_comments").select("*").eq("draft_id", run.draftId!).order("created_at").order("id").range(from, to), "comments")) : [],
    run.draftId ? readPaged(async (from, to) => must(await a.db.from("workbook_edits").select("*").eq("draft_id", run.draftId!).order("created_at", { ascending: false }).order("id").range(from, to), "edits")) : [],
    run.draftId ? readPaged(async (from, to) => must(await a.db.from("workbook_edits").select("checkpoints").eq("draft_id", run.draftId!).eq("status", "done").order("created_at").range(from, to), "edit solve checks")) : [],
    a.db.rpc("admin_team_names").then(r => must(r, "admin names")),
  ]);
  // A draft of an older shape (before the page layouts) is shown as "old draft format", not read as this shape.
  const oldFormat = draftHead && oldDraft(draftHead.schema_version, draftHead.cover) ? draftHead.schema_version : null;
  // The generated draft's question data: only for a version that holds none (revision 1 of older drafts) or no version.
  const needDraft = !!draftHead && oldFormat === null && (newest === undefined || !content.get(newest) || (shown !== undefined && !content.get(shown)));
  const draftRow = needDraft && draftId
    ? await a.db.from("workbook_drafts").select("draft").eq("id", draftId).maybeSingle().then((r) => must<{ draft: StoredWorkbook } | null>(r, "workbook draft"))
    : null;
  const current = draftHead && oldFormat === null ? { draft: draftRow?.draft } : null;
  const revision = newest === undefined ? undefined : { revision: newest, content: content.get(newest) ?? null, rendering: rendered.get(newest)?.rendering ?? null, render_problems: rendered.get(newest)?.render_problems ?? [] };
  const versions: ReviewVersion[] = current ? revisions.map(r => ({
    revision: r.revision, createdAt: r.created_at, displayAt: vancouverTime(r.created_at), byUser: r.by_user, byEmail: r.by_email,
    // The newest version's question data is the draft's (below); an older shown version carries its own.
    ...(r.revision === shown && shown !== newest ? { workbook: content.get(r.revision) ?? current.draft! } : {}),
    rendering: rendered.get(r.revision)?.rendering ?? null,
  })) : [];
  const paths = [...new Set(versions.flatMap(v => [...(v.rendering?.pages.map(p => p.image.path) ?? []), ...(v.rendering?.pdfPath ? [v.rendering.pdfPath] : [])]))];
  const signed = paths.length ? await a.db.storage.from(WORKBOOK_FILES_BUCKET).createSignedUrls(paths, WORKBOOK_URL_SECONDS) : { data: [], error: null };
  if (signed.error) console.error("[admin] draft images sign failed", signed.error.message);
  const images: Record<string, string> = {};
  for (const item of signed.data ?? []) if (item.path && item.signedUrl && !item.error) images[item.path] = item.signedUrl;
  return {
    run, child: children[0] ?? null, images, audit, oldFormat, approved, activity,
    comments: comments.map(commentFromRow),
    editBatch: edits[0] ? editFromRow(edits[0]) : null,
    edits: edits.map(e => ({ id: e.id, createdAt: e.created_at, finishedAt: e.finished_at, displayAt: vancouverTime(e.created_at), displayFinishedAt: vancouverTime(e.finished_at ?? e.created_at), revision: e.revision, baseRevision: e.base_revision, status: e.status })),
    versions, shownRevision: current && shown !== newest ? shown ?? null : null, adminNames: Object.fromEntries(adminNames.filter(n => n.name).map(n => [n.user_id, n.name!])),
    aiCalls: summarizeAiCalls(callRows.map((r) => ({ ...r, usd: r.usd === null ? null : Number(r.usd) }))),
    solves: [...solveRows.map((r) => ({ questionId: r.question_id, model: r.model, verdict: r.verdict, ms: r.ms, usd: r.usd === null ? null : Number(r.usd), log: r.log })),
      ...editSolves.flatMap((e) => Object.values(e.checkpoints as unknown as Record<string, EditCheckpoint>).flatMap((p) => p.solves ?? []))],
    draft: current ? { workbook: revision?.content ?? current.draft!, rendering: revision?.rendering ?? null, problems: revision?.render_problems ?? [], revision: revision?.revision ?? 1 } : null,
  };
}

/** The workbook worker on Savar's Mac (D-200), as its last heartbeat shows it. */
export interface WorkerStatus {
  id: string;
  online: boolean;
  seenAt: string;
  startedAt: string;
  build: string | null;
  runId: string | null;
  primaryAi: "subscription" | "api";
}

/** The worker seen last, or null when no worker ever wrote a heartbeat. A worker that said it stopped is offline. */
export async function getWorkbookWorker(a: AdminSession, now = new Date()): Promise<WorkerStatus | null> {
  const [row] = must<{ id: string; seen_at: string; started_at: string; build: string | null; run_id: string | null; primary_ai: "subscription" | "api"; note: string | null }[]>(
    await a.db.from("workbook_workers").select("id, seen_at, started_at, build, run_id, primary_ai, note").order("seen_at", { ascending: false }).limit(1), "workbook worker");
  if (!row) return null;
  return {
    id: row.id, seenAt: row.seen_at, startedAt: row.started_at, build: row.build, runId: row.run_id, primaryAi: row.primary_ai,
    online: row.note !== "stopped" && workerOnline(row.seen_at, now),
  };
}

// AI reviews

export interface ReviewListRow extends ReviewRecord {
  created_at: string;
  assessment_id: string;
  test: { grade: number; province: Province; parentId: string; child: ChildRow | null } | null;
}

/**
 * The newest AI reviews of shown work (#68); `lowOnly`: only those the report did not show a comment for. `hide`: the
 * parent ids left out (the test families, while "Show test families" is off). Each review keeps its family's parent
 * id, so they are left out in the query, before the page's offset and limit: a page is never short of real reviews.
 */
export async function listReviews(a: AdminSession, { lowOnly }: { lowOnly: boolean }, offset = 0, hide: readonly string[] = []): Promise<Page<ReviewListRow>> {
  let q = a.db.from("work_reviews").select(`created_at, assessment_id, ${REVIEW_COLUMNS}`);
  if (lowOnly) q = q.eq("confidence", "low");
  const out = notIn(hide);
  if (out) q = q.not("parent_id", "in", out);
  const { rows, more } = page(must<(ReviewRecord & { created_at: string; assessment_id: string })[]>(await q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + LIST_MAX), "reviews"));
  const tests = await byIds<{ id: string; grade: number; province: Province; child_id: string; parent_id: string }>(rows.map((r) => r.assessment_id), "tests", (chunk) =>
    a.db.rpc("admin_assessments").select("id, grade, province, child_id, parent_id").in("id", chunk));
  const child = index(await childrenById(a, tests.map((t) => t.child_id)));
  const test = new Map(tests.map((t) => [t.id, { grade: t.grade, province: t.province, parentId: t.parent_id, child: child.get(t.child_id) ?? null }]));
  return { more, rows: rows.map((r) => ({ ...r, test: test.get(r.assessment_id) ?? null })) };
}

// Next steps and emails

export interface NextSteps {
  cards: Page<CardSetupRow & { child: ChildRow | null; parent: ParentRow | null }>;
  waitlist: Page<WaitlistRow & { child: ChildRow | null; parent: ParentRow | null }>;
}

/**
 * Card setups and waitlist joins from the report (#66), newest first. Read only: Stripe is the record of saved cards.
 * `hide`: the parent ids left out (the test families, while "Show test families" is off).
 */
export async function listNextSteps(a: AdminSession, offset = 0, hide: readonly string[] = []): Promise<NextSteps> {
  const out = notIn(hide);
  let cardQuery = a.db.rpc("admin_card_setups").select("*");
  let waitQuery = a.db.rpc("admin_waitlist_joins").select("*");
  if (out) {
    cardQuery = cardQuery.not("parent_id", "in", out);
    waitQuery = waitQuery.not("parent_id", "in", out);
  }
  const [cards, waitlist] = await Promise.all([
    cardQuery.order("updated_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + LIST_MAX).then((r) => page(must<CardSetupRow[]>(r, "card setups"))),
    waitQuery.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + LIST_MAX).then((r) => page(must<WaitlistRow[]>(r, "waitlist"))),
  ]);
  const all = [...cards.rows, ...waitlist.rows];
  const [children, parents, emailCards] = await Promise.all([
    childrenById(a, all.map((r) => r.child_id)), parentsById(a, all.map((r) => r.parent_id)), withWorkbookEmails(a, cards.rows),
  ]);
  const child = index(children);
  const parent = index(parents);
  const people = <T extends { child_id: string; parent_id: string }>(r: T) => ({ ...r, child: child.get(r.child_id) ?? null, parent: parent.get(r.parent_id) ?? null });
  return { cards: { ...cards, rows: emailCards.map(people) }, waitlist: { ...waitlist, rows: waitlist.rows.map(people) } };
}

export interface EmailRow {
  id: string;
  created_at: string;
  parent_id: string;
  child_id: string | null;
  assessment_id: string | null;
  kind: LogKind;
  status: LogStatus | null;
  attempts: number;
  sent_at: string | null;
  error: string | null;
  parent: ParentRow | null;
  child: ChildRow | null;
}

const EMAIL_COLUMNS = "id, created_at, parent_id, child_id, assessment_id, kind, status, attempts, sent_at, error";
const emailQuery = (db: SupabaseClient<Database>) => db.from("email_log").select(EMAIL_COLUMNS);
/** The email log read with its own row type, so a filter added to it keeps the columns checked. */
type EmailQuery = ReturnType<typeof emailQuery>;

/** Reminder emails and unsubscribes (#73), newest first, with who they were for. */
export async function emailRows(a: AdminSession, narrow: (q: EmailQuery) => EmailQuery = (q) => q, offset = 0): Promise<Page<EmailRow>> {
  const query = narrow(emailQuery(a.db)).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + LIST_MAX);
  const { rows, more } = page(must<Omit<EmailRow, "parent" | "child">[]>(await query, "email log"));
  const [parents, children] = await Promise.all([
    parentsById(a, rows.map((r) => r.parent_id)),
    childrenById(a, rows.flatMap((r) => (r.child_id ? [r.child_id] : []))),
  ]);
  const parent = index(parents);
  const child = index(children);
  return { more, rows: rows.map((r) => ({ ...r, parent: parent.get(r.parent_id) ?? null, child: r.child_id ? (child.get(r.child_id) ?? null) : null })) };
}

async function familyEmails(a: AdminSession, id: string): Promise<EmailRow[]> {
  const rows: EmailRow[] = [];
  for (let offset = 0; ; offset += LIST_MAX) {
    const result = await emailRows(a, (q) => q.eq("parent_id", id), offset);
    rows.push(...result.rows);
    if (!result.more) return rows;
  }
}

// Question templates (#199)

/** One item of `wrong`, the jsonb list the function builds (jsonb_agg), so the schema cannot type it. */
type WrongCount = { response: string; misconception: string | null; count: number | string };

/**
 * The counts per question template across children (admin_template_stats_v2): the database
 * counts served positions and answers, so the page reads one row per template. `templateId`: only that template's row.
 */
export async function templateStats(a: AdminSession, f: TemplateFilters, templateId?: string): Promise<TemplateStat[]> {
  const args = { with_tests: f.withTests, school_grade: f.grade, curriculum: f.province };
  const q = a.db.rpc("admin_template_stats_v2", args).select("*");
  const rows = await allRead((templateId === undefined ? q : q.eq("template_id", templateId)).order("template_id"), "template stats");
  return rows.map((r) => ({
    template_id: r.template_id,
    shown: Number(r.shown),
    answered: Number(r.answered),
    correct: Number(r.correct),
    median_ms: r.median_ms === null ? null : Number(r.median_ms),
    wrong: (r.wrong as WrongCount[]).map((w) => ({ response: w.response, misconception: w.misconception, count: Number(w.count) })),
  }));
}

// The raw data export (#200)

/** Rows per database read of the export. Each read goes on until a page comes back empty, so a lower cap loses nothing. */
const EXPORT_READ = 1000;

/** A filter for the rows after `last` in the order of `keys` (each key's value is a uuid or a whole number). */
function afterRow(keys: readonly string[], last: ExportRow): string {
  const is = (k: string, op: "eq" | "gt") => `${k}.${op}.${String(last[k])}`;
  return keys.map((k, i) => (i === 0 ? is(k, "gt") : `and(${[...keys.slice(0, i).map((p) => is(p, "eq")), is(k, "gt")].join(",")})`)).join(",");
}

/**
 * The export's reads (src/lib/admin-export.ts), with the admin's session: tests and children through the admin_*
 * functions, the rest through the admin read policies. Keyset pages (after the last row's key), so rows written during
 * the export are never read twice or skipped.
 */
export function exportReader(a: AdminSession): ExportReader {
  const paged = (table: PagedTable, columns: string) => a.db.rpc(table === "assessments" ? "admin_assessments" : "admin_children").select(columns);
  return {
    testFamilies: () => testAccountIds(a),
    page: async (table, columns, after, limit) => {
      const q = paged(table, columns.join(", "));
      return mustUntyped<ExportRow[]>(await (after === null ? q : q.gt("id", after)).order("id").limit(limit), `export ${table}`);
    },
    ofTests: async (table, columns, order, testIds) => {
      const keys = ["assessment_id", ...order];
      const out: ExportRow[] = [];
      for (let last: ExportRow | null = null; ;) {
        let q = a.db.from(table).select([...new Set([...keys, ...columns])].join(", ")).in("assessment_id", testIds);
        if (last) q = q.or(afterRow(keys, last));
        for (const k of keys) q = q.order(k);
        const rows = mustUntyped<ExportRow[]>(await q.limit(EXPORT_READ), `export ${table}`);
        if (rows.length === 0) return out;
        out.push(...rows);
        last = rows[rows.length - 1];
      }
    },
  };
}

// The dashboard and activity log (D-099)

/**
 * Every row the dashboard needs, all of them: the model counts families, tests and emails over any range. Fine at
 * today's size (hundreds of families); move the counts into SQL when a page load gets slow. Payment status comes from
 * Stripe, read only: the subscriptions of the customers that saved a card. Every read starts at once: the Stripe reads
 * wait only for the card setups, so a page load is about as long as its slowest read, not the sum of two rounds.
 */
export async function dashboardRows(a: AdminSession): Promise<DashboardRows> {
  const cardRows = allRows<RawCard>(a.db.rpc("admin_card_setups").select(DASH_CARD_COLUMNS).order("id"), "card setups");
  const sendRows = allRows<RawSend>(a.db.from("email_sends").select(DASH_SEND_COLUMNS).order("id"), "email sends");
  const workbookEmailRows = allRows<RawWorkbookEmail>(a.db.from("workbook_emails").select(DASH_WORKBOOK_EMAIL_COLUMNS).order("id"), "workbook emails");
  const planEmailRows = allRows<RawPlanStartEmail>(a.db.from("plan_starts").select(DASH_PLAN_EMAIL_COLUMNS).not("email_send_status", "is", null).order("card_setup_id").order("generation"), "plan start emails");
  const [parents, children, tests, reports, cards, waitlist, emails, stripeRead, testIds, deliveries, sends, workbookEmails, planStartEmails] = await Promise.all([
    allRows<RawParent>(a.db.rpc("admin_parents").select(PARENT_COLUMNS).order("id"), "parents"),
    allRows<RawChild>(a.db.rpc("admin_children").select(CHILD_COLUMNS).order("id"), "children"),
    allRows<DashTestRow>(a.db.rpc("admin_assessments").select(DASH_TEST_COLUMNS).order("id"), "tests"),
    allRows<RawReport>(a.db.rpc("admin_reports").select(DASH_REPORT_COLUMNS).order("id"), "reports"),
    // the cards come back once Stripe has filled in the saved cards the site never recorded
    cardRows.then(async (rows) => (await confirmCardsInStripe(rows), rows)),
    allRows<RawWaitlist>(a.db.rpc("admin_waitlist_joins").select(DASH_WAITLIST_COLUMNS).order("id"), "waitlist"),
    allRows<RawEmail>(a.db.from("email_log").select(DASH_EMAIL_COLUMNS).order("id"), "email log"),
    cardSubscriptions(cardRows),
    testAccountIds(a),
    Promise.all([sendRows, workbookEmailRows, planEmailRows]).then(([s, w, p]) => deliveryRows(a, emailRefs(s, w, p))),
    sendRows,
    workbookEmailRows,
    planEmailRows,
  ]);
  return {
    parents, children, reports, cards, waitlist, emails, deliveries, sends, workbookEmails, planStartEmails, testIds, ...stripeRead,
    tests: tests.map(({ answers, ...t }) => ({ ...t, answered: answers[0]?.count ?? 0 })),
  };
}

/** The dashboard rows' columns, shared by the whole read (dashboardRows) and the read of a few families (familyDashboardRows). */
const DASH_CARD_COLUMNS = "id, created_at, updated_at, parent_id, child_id, plan, price, stripe_customer_id, card_saved_at";
const DASH_TEST_COLUMNS = "id, created_at, status, parent_id, child_id, grade, province, started_at, completed_at, last_answer_at, answers(count)";
const DASH_REPORT_COLUMNS = "id, created_at, assessment_id, parent_id, child_id, emailed_at, email_id, email_error, alerted_at, alert_error, email_clicks, email_first_clicked_at";
const DASH_WAITLIST_COLUMNS = "id, created_at, parent_id, child_id, province";
const DASH_EMAIL_COLUMNS = "id, created_at, parent_id, child_id, assessment_id, kind, status, attempts, sent_at, error, clicks, first_clicked_at";
const DASH_SEND_COLUMNS = "id, created_at, kind, parent_id, child_id, outcome, email_id, error, subject";
const DASH_WORKBOOK_EMAIL_COLUMNS = "id, created_at, parent_id, child_id, kind, status, attempts, sent_at, email_id, error, subject";
const DASH_PLAN_EMAIL_COLUMNS = "card_setup_id, generation, parent_id, started_at, email_send_status, email_attempts, email_claimed_at, email_sent_at, email_provider_id, email_error, email_subject";
type DashTestRow = Omit<RawTest, "answered"> & { answers: { count: number }[] };

/** Rows in the database's id order (a uuid's text sorts as its bytes do), so rows read in chunks keep the whole read's order. */
const byIdOrder = <T extends { id: string }>(rows: T[]) => rows.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
const missing = (want: Iterable<string | null>, have: Iterable<string>) => {
  const held = new Set(have);
  return [...new Set([...want].filter((x): x is string => !!x && !held.has(x)))];
};

/**
 * The dashboard rows for a page about one or two families (a family page, an email page): the same rows dashboardRows
 * gives those families, so buildDashboard works out the same family, but read only for them. Every read filters by the
 * parent ids; then the few rows a family's lines look up by id outside the family (a child's name, a test's grade, a
 * test's report: no constraint ties those to the same parent) are read by id, only when the family's rows name one the
 * first reads did not return. Stripe is asked only about the family's own cards: the saved card check for each unsaved
 * card, and the subscriptions of each card's customer. The admin dashboard itself keeps the whole read.
 */
export async function familyDashboardRows(a: AdminSession, parentIds: readonly string[], { sendIds = [] }: { sendIds?: readonly string[] } = {}): Promise<DashboardRows> {
  const ids = [...new Set(parentIds.filter(isUuid))];
  const ofFamilies = <T extends { id: string }>(what: string, read: (chunk: string[]) => RangeRead<T>) => byIds<T>(ids, what, read).then(byIdOrder);
  const cardRows = ofFamilies<RawCard>("card setups", (chunk) => a.db.rpc("admin_card_setups").select(DASH_CARD_COLUMNS).in("parent_id", chunk));
  const childRows = ofFamilies<RawChild>("children", (chunk) => a.db.rpc("admin_children").select(CHILD_COLUMNS).in("parent_id", chunk));
  const testRows = ofFamilies<DashTestRow>("tests", (chunk) => a.db.rpc("admin_assessments").select(DASH_TEST_COLUMNS).in("parent_id", chunk));
  const reportRows = ofFamilies<RawReport>("reports", (chunk) => a.db.rpc("admin_reports").select(DASH_REPORT_COLUMNS).in("parent_id", chunk));
  const emailRows = ofFamilies<RawEmail>("email log", (chunk) => a.db.from("email_log").select(DASH_EMAIL_COLUMNS).in("parent_id", chunk));
  // The send log of these families, and the send log rows asked for by id (a team email about no family, for its page).
  const sendRows = Promise.all([
    ofFamilies<RawSend>("email sends", (chunk) => a.db.from("email_sends").select(DASH_SEND_COLUMNS).in("parent_id", chunk)),
    byIds<RawSend>([...new Set(sendIds.filter(isUuid))], "email sends", (chunk) => a.db.from("email_sends").select(DASH_SEND_COLUMNS).in("id", chunk)),
  ]).then(([family, asked]) => byIdOrder([...family, ...asked.filter((s) => !family.some((f) => f.id === s.id))]));
  const workbookEmailRows = ofFamilies<RawWorkbookEmail>("workbook emails", (chunk) => a.db.from("workbook_emails").select(DASH_WORKBOOK_EMAIL_COLUMNS).in("parent_id", chunk));
  const planEmailRows = inChunks(ids, (chunk) => allRows<RawPlanStartEmail>(a.db.from("plan_starts").select(DASH_PLAN_EMAIL_COLUMNS).in("parent_id", chunk).not("email_send_status", "is", null).order("card_setup_id").order("generation"), "plan start emails"));
  // The lookups by id outside the families, read only when a family row names one the reads above did not return.
  const outside = Promise.all([childRows, testRows, reportRows, emailRows]).then(([children, tests, reports, emails]) => Promise.all([
    byIds<RawChild>(missing([...emails.map((e) => e.child_id), ...reports.map((r) => r.child_id), ...tests.map((t) => t.child_id)], children.map((c) => c.id)), "children",
      (chunk) => a.db.rpc("admin_children").select(CHILD_COLUMNS).in("id", chunk)),
    byIds<DashTestRow>(missing([...emails.map((e) => e.assessment_id), ...reports.map((r) => r.assessment_id)], tests.map((t) => t.id)), "tests",
      (chunk) => a.db.rpc("admin_assessments").select(DASH_TEST_COLUMNS).in("id", chunk)),
    byIds<RawReport>(missing(tests.map((t) => t.id), reports.map((r) => r.assessment_id)), "reports",
      (chunk) => a.db.rpc("admin_reports").select(DASH_REPORT_COLUMNS).in("assessment_id", chunk)),
  ]));
  const [parents, children, tests, reports, cards, waitlist, emails, stripeRead, testIds, deliveries, [otherChildren, otherTests, otherReports], sends, workbookEmails, planStartEmails] = await Promise.all([
    ofFamilies<RawParent>("parents", (chunk) => a.db.rpc("admin_parents").select(PARENT_COLUMNS).in("id", chunk)),
    childRows,
    testRows,
    reportRows,
    cardRows.then(async (rows) => (await confirmCardsInStripe(rows), rows)),
    ofFamilies<RawWaitlist>("waitlist", (chunk) => a.db.rpc("admin_waitlist_joins").select(DASH_WAITLIST_COLUMNS).in("parent_id", chunk)),
    emailRows,
    customerSubscriptions(cardRows),
    testAccountIds(a),
    Promise.all([emailRows, reportRows, sendRows, workbookEmailRows, planEmailRows]).then(([e, r, s, w, p]) => familyDeliveryRows(a, e.map((x) => x.id), r.map((x) => x.id), emailRefs(s, w, p))),
    outside,
    sendRows,
    workbookEmailRows,
    planEmailRows,
  ]);
  return {
    parents, cards, waitlist, emails, deliveries, sends, workbookEmails, planStartEmails, testIds, ...stripeRead,
    children: [...children, ...otherChildren], reports: [...reports, ...otherReports],
    tests: [...tests, ...otherTests].map(({ answers, ...t }) => ({ ...t, answered: answers[0]?.count ?? 0 })),
  };
}

/** Up to this many of the account's newest subscriptions are read; far more than a launch needs. */
const SUBSCRIPTIONS_MAX = 2000;

const INTERVALS = ["day", "week", "month", "year"] as const;

type StripeRead = Pick<DashboardRows, "subscriptions" | "stripeNote" | "stripeMode">;

/**
 * The Stripe subscriptions of the customers that saved a card. Read only: Savar starts each subscription himself.
 * Stripe is always asked, even with no saved cards, so the dashboard shows whether the key can read subscriptions.
 * Stripe is asked while the card setups are still being read; a failed card read fails the page, as before.
 */
async function cardSubscriptions(cardRows: Promise<RawCard[]>): Promise<StripeRead> {
  const s = stripe();
  if (!s) return { subscriptions: [], stripeMode: null, stripeNote: "No Stripe key here, so the page cannot tell who is paying." };
  const stripeMode = stripeKeyMode();
  const listed = s.subscriptions.list({ status: "all", limit: 100 }).autoPagingToArray({ limit: SUBSCRIPTIONS_MAX })
    .then((all) => ({ all }), (e: unknown) => ({ failed: e }));
  const customers = new Set((await cardRows).flatMap((c) => (c.stripe_customer_id ? [c.stripe_customer_id] : [])));
  try {
    const read = await listed;
    if ("failed" in read) throw read.failed;
    const { all } = read;
    return {
      stripeMode,
      stripeNote: all.length >= SUBSCRIPTIONS_MAX ? `Stripe has more than ${SUBSCRIPTIONS_MAX} subscriptions; only the newest ${SUBSCRIPTIONS_MAX} were read.` : null,
      subscriptions: all.flatMap((sub) => (customers.has(subscriptionCustomer(sub)) ? [subscriptionRow(sub)] : [])),
    };
  } catch (e) {
    return stripeFailed(e);
  }
}

/**
 * The Stripe subscriptions of the customers of a few families' cards, one list per customer (newest first, as the whole
 * list is), so a family page does not page through the whole account. Read only. With no customer, Stripe is not asked.
 */
async function customerSubscriptions(cardRows: Promise<RawCard[]>): Promise<StripeRead> {
  const s = stripe();
  if (!s) return { subscriptions: [], stripeMode: null, stripeNote: "No Stripe key here, so the page cannot tell who is paying." };
  const customers = [...new Set((await cardRows).flatMap((c) => (c.stripe_customer_id ? [c.stripe_customer_id] : [])))];
  try {
    const lists = await Promise.all(customers.map((customer) =>
      s.subscriptions.list({ customer, status: "all", limit: 100 }).autoPagingToArray({ limit: SUBSCRIPTIONS_MAX })));
    return { stripeMode: stripeKeyMode(), stripeNote: null, subscriptions: lists.flat().map(subscriptionRow) };
  } catch (e) {
    return stripeFailed(e);
  }
}

const stripeKeyMode = () => {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  return key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : "test";
};

function stripeFailed(e: unknown): StripeRead {
  const message = e instanceof Error ? e.message : String(e);
  console.error("[admin] stripe subscriptions failed", message);
  return { subscriptions: [], stripeMode: null, stripeNote: `Stripe did not answer, so the page cannot tell who is paying. Stripe said: ${message.slice(0, 200)}` };
}

const subscriptionCustomer = (sub: Stripe.Subscription) => (typeof sub.customer === "string" ? sub.customer : sub.customer.id);

function subscriptionRow(sub: Stripe.Subscription): DashboardRows["subscriptions"][number] {
  const item = sub.items.data[0];
  const ended = sub.ended_at ?? sub.canceled_at;
  return {
    id: sub.id, customer: subscriptionCustomer(sub), status: sub.status,
    created: new Date((sub.start_date ?? sub.created) * 1000).toISOString(),
    endedAt: ended ? new Date(ended * 1000).toISOString() : null,
    trialEnd: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
    amount: item?.price.unit_amount ?? null, quantity: item?.quantity ?? 1,
    interval: INTERVALS.find((i) => i === item?.price.recurring?.interval) ?? null, intervalCount: item?.price.recurring?.interval_count ?? 1,
    currency: item?.price.currency ?? null,
  };
}

/**
 * The site records a saved card when the parent returns to the thank-you page or opens the report again. A parent who
 * does neither has a saved card in Stripe that the site never recorded. For each card setup with no saved time, ask
 * the saved-card module what Stripe says, with the same rules as the report, and take the card's time. Read only;
 * nothing is written back.
 */
async function confirmCardsInStripe(cards: RawCard[]): Promise<void> {
  const s = stripe();
  const open = cards.filter((c) => c.stripe_customer_id && !c.card_saved_at);
  if (!s || open.length === 0) return;
  const provider = stripeCardProvider(s);
  await Promise.all(open.map(async (c) => {
    const answer = await findSavedCard(c, provider);
    if (answer.state === "saved") Object.assign(c, { card_saved_at: answer.evidence.savedAt, saved_in_stripe_only: true });
    else if (answer.state === "unknown") console.error("[admin] stripe saved card check failed", c.id);
  }));
}

/** The admins' user ids. PostgREST returns a set of scalars as plain values; an object row is read too, to be safe. */
// Read once per request (React cache): the frame's badges, the page and the dashboard rows all need them.
const teamIds = cache(async (a: AdminSession): Promise<string[]> => {
  const rows = must<(string | Record<string, string>)[]>(await a.db.rpc("admin_team_ids"), "team ids");
  return rows.map((r) => (typeof r === "string" ? r : Object.values(r)[0]));
});

/** Admin accounts and families marked as a test (migration add_test_accounts): left out of the dashboard's numbers. Once per request. */
export const testAccountIds = cache(async (a: AdminSession): Promise<string[]> => {
  const [team, marked] = await Promise.all([
    teamIds(a),
    allRows<{ parent_id: string }>(a.db.from("test_accounts").select("parent_id").order("parent_id"), "test accounts"),
  ]);
  return [...new Set([...team, ...marked.map((m) => m.parent_id)])];
});

/** Whether a family is marked as a test, and whether it is an admin's own (always left out; it cannot be unmarked). */
export async function testAccountState(a: AdminSession, parentId: string): Promise<{ marked: boolean; admin: boolean }> {
  const [team, marked] = await Promise.all([
    teamIds(a),
    a.db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle().then((r) => must<{ parent_id: string } | null>(r, "test account")),
  ]);
  return { marked: !!marked, admin: team.includes(parentId) };
}

/** Marks or unmarks a family as a test. The admin-session function locks the parent first (#621). */
export async function setTestAccount(a: AdminSession, parentId: string, test: boolean): Promise<void> {
  const { error } = await a.db.rpc("admin_set_test_account", { p_parent: parentId, p_test: test });
  if (error) throw new Error(`[admin] test account: ${error.message}`);
}

/**
 * The family of an email in the email list (a reminder's log id, or "<report id>:report" or "<report id>:alert"), so its
 * page reads only that family's rows. Null when no such email exists.
 */
export async function emailParent(a: AdminSession, emailId: string): Promise<string | null> {
  const parsed = parseEmailId(emailId);
  if (!parsed) return null;
  const { id, which } = parsed;
  if (which === "plan") {
    const row = await a.db.from("plan_starts").select("parent_id").eq("card_setup_id", id).eq("generation", parsed.generation).maybeSingle()
      .then((r) => must<{ parent_id: string } | null>(r, "plan start email"));
    return row?.parent_id ?? null;
  }
  const row = which === "send"
    ? await a.db.from("email_sends").select("parent_id").eq("id", id).maybeSingle().then((r) => must<{ parent_id: string | null } | null>(r, "email send"))
    : which === "workbook"
      ? await a.db.from("workbook_emails").select("parent_id").eq("id", id).maybeSingle().then((r) => must<{ parent_id: string } | null>(r, "workbook email"))
      : which
        ? await a.db.rpc("admin_reports").select("parent_id").eq("id", id).maybeSingle().then((r) => must<{ parent_id: string } | null>(r, "email report"))
        : await a.db.from("email_log").select("parent_id").eq("id", id).maybeSingle().then((r) => must<{ parent_id: string } | null>(r, "email log row"));
  return row?.parent_id ?? null;
}


/**
 * The kept copy of a logged email (D-103), by its id in the email list: a reminder's log id, or "<report id>:report" or
 * "<report id>:alert". Null when there is no copy: the email went before copies were kept, or its copy failed.
 */
export async function getEmailCopy(a: AdminSession, emailId: string): Promise<EmailCopyView | null> {
  const parsed = parseEmailId(emailId);
  if (!parsed) return null;
  const { id, which } = parsed;
  if (which === "plan") {
    const row = await a.db.from("plan_starts").select("email_send_status, email_provider_id, email_to, email_subject, email_text, email_html, email_claimed_at, email_sent_at, started_at")
      .eq("card_setup_id", id).eq("generation", parsed.generation).maybeSingle().then((r) => must<PlanStartCopyRow | null>(r, "plan start email copy"));
    if (!row || !row.email_send_status || row.email_text === null || row.email_subject === null || row.email_to === null) return null;
    const outcome: EmailCopyView["outcome"] = row.email_send_status === "sent" ? "sent" : row.email_send_status === "failed" ? "refused" : "unknown";
    return { outcome, from: null, to: row.email_to, replyTo: null, subject: row.email_subject, text: row.email_text, html: row.email_html,
      keptAt: row.email_sent_at ?? row.email_claimed_at ?? row.started_at, events: await eventsOf(a, row.email_provider_id) };
  }
  if (which === "send" || which === "workbook") return ownCopy(a, id, which);
  const query = a.db.from("email_copies").select("outcome, email_id, from_address, to_address, reply_to, subject, text_body, html_body, updated_at");
  const row = await (which ? query.eq("report_id", id).eq("report_email", which === "report" ? "parent" : "alert") : query.eq("email_log_id", id)).maybeSingle()
    .then((r) => must<EmailCopyRow | null>(r, "email copy"));
  if (!row) return null;
  const events = row.email_id
    ? must<{ type: Delivery["type"]; occurred_at: string; detail: string | null }[]>(
        await a.db.from("email_events").select("type, occurred_at, detail").eq("email_id", row.email_id).order("occurred_at"),
        "email events",
      ).map((e) => ({ type: e.type, at: e.occurred_at, detail: e.detail }))
    : [];
  return { outcome: row.outcome, from: row.from_address, to: row.to_address, replyTo: row.reply_to, subject: row.subject, text: row.text_body, html: row.html_body, keptAt: row.updated_at, events };
}
type EmailCopyRow = { outcome: EmailCopyView["outcome"]; email_id: string | null; from_address: string | null; to_address: string; reply_to: string | null; subject: string; text_body: string; html_body: string | null; updated_at: string };

type PlanStartCopyRow = Pick<Database["public"]["Tables"]["plan_starts"]["Row"],
  "email_send_status" | "email_provider_id" | "email_to" | "email_subject" | "email_text" | "email_html" | "email_claimed_at" | "email_sent_at" | "started_at">;

type SendCopyRow = { outcome: EmailCopyView["outcome"]; email_id: string | null; from_address: string | null; to_address: string | null; reply_to: string | null; subject: string | null; text_body: string | null; html_body: string | null; created_at: string };
type WorkbookCopyRow = { status: string; email_id: string | null; to_address: string | null; subject: string | null; text_body: string | null; html_body: string | null; updated_at: string };

/** Resend's delivery events of one email, oldest first (D-104). */
async function eventsOf(a: AdminSession, resendId: string | null): Promise<Delivery[]> {
  if (!resendId) return [];
  return must<{ type: Delivery["type"]; occurred_at: string; detail: string | null }[]>(
    await a.db.from("email_events").select("type, occurred_at, detail").eq("email_id", resendId).order("occurred_at"),
    "email events",
  ).map((e) => ({ type: e.type, at: e.occurred_at, detail: e.detail }));
}

/**
 * The copy an email keeps on its own row: a send log row (public.email_sends) or a workbook email (public.workbook_emails).
 * Null when the row keeps no copy (a sign-in link, a delete code, the contact form) or does not exist.
 */
async function ownCopy(a: AdminSession, id: string, which: "send" | "workbook"): Promise<EmailCopyView | null> {
  if (which === "send") {
    const row = await a.db.from("email_sends").select("outcome, email_id, from_address, to_address, reply_to, subject, text_body, html_body, created_at").eq("id", id).maybeSingle()
      .then((r) => must<SendCopyRow | null>(r, "email send"));
    if (!row || row.text_body === null || row.subject === null || row.to_address === null) return null;
    return { outcome: row.outcome, from: row.from_address, to: row.to_address, replyTo: row.reply_to, subject: row.subject, text: row.text_body, html: row.html_body, keptAt: row.created_at, events: await eventsOf(a, row.email_id) };
  }
  const row = await a.db.from("workbook_emails").select("status, email_id, to_address, subject, text_body, html_body, updated_at").eq("id", id).maybeSingle()
    .then((r) => must<WorkbookCopyRow | null>(r, "workbook email"));
  if (!row || row.text_body === null || row.subject === null || row.to_address === null) return null;
  const outcome: EmailCopyView["outcome"] = row.status === "sent" ? "sent" : row.status === "failed" ? "refused" : "unknown";
  return { outcome, from: null, to: row.to_address, replyTo: null, subject: row.subject, text: row.text_body, html: row.html_body, keptAt: row.updated_at, events: await eventsOf(a, row.email_id) };
}

/**
 * Resend's delivery events (D-104) of every email with a kept copy, each with the email it belongs to. Events of
 * emails without a copy (sign-in links, signup alerts) are left out.
 */
async function deliveryRows(a: AdminSession, refs: EmailRef[]): Promise<RawDelivery[]> {
  const [copies, events] = await Promise.all([
    allRows<DeliveryCopy>(a.db.from("email_copies").select("email_id, email_log_id, report_id, report_email").not("email_id", "is", null).order("id"), "email copies"),
    allRows<DeliveryEvent>(a.db.from("email_events").select("email_id, type, occurred_at, detail").order("id"), "email events"),
  ]);
  return [...deliveriesOf(copies, events), ...refDeliveries(refs, events)];
}

/** An email that keeps Resend's id on its own row (the send log, the workbook emails), with its id in the email list. */
type EmailRef = { ref: string; email_id: string };
function emailRefs(sends: RawSend[], workbookEmails: RawWorkbookEmail[], planEmails: RawPlanStartEmail[]): EmailRef[] {
  return [
    ...sends.flatMap((s) => (s.email_id ? [{ ref: sendEmailId(s.id), email_id: s.email_id }] : [])),
    ...workbookEmails.flatMap((w) => (w.email_id ? [{ ref: workbookEmailId(w.id), email_id: w.email_id }] : [])),
    ...planEmails.flatMap((p) => (p.email_provider_id ? [{ ref: planStartEmailId(p.card_setup_id, p.generation), email_id: p.email_provider_id }] : [])),
  ];
}
/** Each event of an email that keeps Resend's id on its own row, by that email's id in the email list. */
function refDeliveries(refs: EmailRef[], events: DeliveryEvent[]): RawDelivery[] {
  const byEmail = new Map(refs.map((r) => [r.email_id, r.ref]));
  return events.flatMap((e) => {
    const ref = byEmail.get(e.email_id);
    return ref ? [{ email_log_id: null, report_id: null, report_email: null, email_ref: ref, type: e.type, occurred_at: e.occurred_at, detail: e.detail }] : [];
  });
}

type DeliveryCopy = { email_id: string | null; email_log_id: string | null; report_id: string | null; report_email: "parent" | "alert" | null };
type DeliveryEvent = { email_id: string; type: RawDelivery["type"]; occurred_at: string; detail: string | null };

/** Each event joined to its email through the kept copy with its Resend id (the last copy, in id order, when two share one). */
function deliveriesOf(copies: DeliveryCopy[], events: DeliveryEvent[]): RawDelivery[] {
  const byEmail = new Map(copies.map((c) => [c.email_id, c]));
  return events.flatMap((e) => {
    const c = byEmail.get(e.email_id);
    return c ? [{ email_log_id: c.email_log_id, report_id: c.report_id, report_email: c.report_email, type: e.type, occurred_at: e.occurred_at, detail: e.detail }] : [];
  });
}

/**
 * deliveryRows for the emails of a few families: their copies give the Resend ids, then every copy and event with those
 * ids is read, in id order, so each event joins the same copy as in the whole read.
 */
async function familyDeliveryRows(a: AdminSession, emailIds: string[], reportIds: string[], refs: EmailRef[]): Promise<RawDelivery[]> {
  const [ofEmails, ofReports] = await Promise.all([
    inChunks(emailIds, (chunk) => allRows<{ id: string; email_id: string | null }>(a.db.from("email_copies").select("id, email_id").in("email_log_id", chunk).order("id"), "email copies")),
    inChunks(reportIds, (chunk) => allRows<{ id: string; email_id: string | null }>(a.db.from("email_copies").select("id, email_id").in("report_id", chunk).order("id"), "email copies")),
  ]);
  const resendIds = [...new Set([...ofEmails, ...ofReports].flatMap((c) => (c.email_id ? [c.email_id] : [])))];
  const refIds = [...new Set(refs.map((r) => r.email_id))];
  const [copies, events, refEvents] = await Promise.all([
    byIds<DeliveryCopy & { id: string }>(resendIds, "email copies", (chunk) => a.db.from("email_copies").select("id, email_id, email_log_id, report_id, report_email").in("email_id", chunk)),
    byIds<DeliveryEvent & { id: string }>(resendIds, "email events", (chunk) => a.db.from("email_events").select("id, email_id, type, occurred_at, detail").in("email_id", chunk)),
    byIds<DeliveryEvent & { id: string }>(refIds, "email events", (chunk) => a.db.from("email_events").select("id, email_id, type, occurred_at, detail").in("email_id", chunk)),
  ]);
  return [...deliveriesOf(byIdOrder(copies), byIdOrder(events)), ...refDeliveries(refs, byIdOrder(refEvents))];
}

/**
 * Every copy without names (#201, public.anonymous_tests: admins read it), for the export. Each row is the copy's random
 * id and its JSON; nothing in it links to a family.
 */
export async function anonymousTestRows(a: AdminSession): Promise<AnonymousTestRow[]> {
  return allRows<AnonymousTestRow>(a.db.from("anonymous_tests").select("id, copy").order("id"), "anonymous tests");
}

// Live test progress

/** At most this many tests per progress read (the dashboard's open tests, or a poll's ids), asked PROGRESS_CHUNK at a time. */
export const PROGRESS_MAX = 500;
/** Ids per database call: public.admin_test_progress_for() returns at most 50 rows. */
const PROGRESS_CHUNK = 50;

/** One row of public.admin_test_progress_for() (migration add_admin_test_progress_for). */
type ProgressQueryRow = {
  id: string; status: AssessmentStatus; route: Route | null;
  block_lengths?: number[] | null; blocks_locked?: number | null; blocks_complete?: boolean | null;
  started_at: string; last_answer_at: string | null; completed_at: string | null; resume_until: string;
  break_started_at: string | null; break_ended_at: string | null;
  stage3_route: Stage3Route | null;
  stage1: number; up: number; stay: number; down: number; stage3_up: number; stage3_down: number; answered: number;
  last_shown_position: number | null; last_shown_at: string | null;
  facts_started_at: string | null; facts_answered: number; facts_tried: number; facts_drawn: number; next_prompt: string | null;
};

/**
 * How far each of these tests got, by test id (admin-progress.ts). The page names the tests (the families it shows),
 * so hidden test families never take the place of real ones. One small row per test from the database: counts, lengths
 * and the next prompt, never the stored test, so a poll every few seconds stays cheap.
 */
export async function progressRows(a: AdminSession, ids: readonly string[]): Promise<Map<string, ProgressInput>> {
  const wanted = [...new Set(ids.filter(isUuid))].slice(0, PROGRESS_MAX);
  const chunks = Array.from({ length: Math.ceil(wanted.length / PROGRESS_CHUNK) }, (_, i) => wanted.slice(i * PROGRESS_CHUNK, (i + 1) * PROGRESS_CHUNK));
  const rows = (await Promise.all(chunks.map(async (chunk) =>
    must<ProgressQueryRow[]>(await a.db.rpc("admin_test_progress_for", { ids: chunk }), "test progress")))).flat();
  return new Map(rows.map((r) => [r.id, {
    ...(r.block_lengths && { blocks: { lengths: r.block_lengths, locked: r.blocks_locked ?? 0, complete: r.blocks_complete ?? false } }),
    status: r.status, route: r.route, stage3Route: r.stage3_route, answered: r.answered, nextPrompt: r.next_prompt,
    lengths: { stage1: r.stage1, up: r.up, stay: r.stay, down: r.down, stage3Up: r.stage3_up, stage3Down: r.stage3_down },
    lastShown: r.last_shown_position === null || !r.last_shown_at ? null : { position: r.last_shown_position, at: r.last_shown_at },
    startedAt: r.started_at, lastAnswerAt: r.last_answer_at, completedAt: r.completed_at, resumeUntil: r.resume_until,
    breakStartedAt: r.break_started_at, breakEndedAt: r.break_ended_at,
    factsStartedAt: r.facts_started_at, factsAnswered: r.facts_answered, factsTried: r.facts_tried, factsDrawn: r.facts_drawn,
  }]));
}

/** One test's progress records from its full detail, so the test page needs no second read for its first render. */
export function detailProgress(d: TestDetail): ProgressInput {
  const { stored } = d.test;
  const route = d.test.route as Route | null;
  const shown = d.shows.reduce<ShownRecord | null>((a, s) => (!a || s.position > a.position ? s : a), null);
  const n = d.answers.length;
  const stage3Route = d.test.stage3_route as Stage3Route | null;
  const onRoute = givenQuestions(stored, route, stage3Route);
  return {
    ...(stored.adaptive && { blocks: { lengths: stored.adaptive.blocks.map(b => b.questions.length), locked: stored.adaptive.locked, complete: stored.adaptive.complete } }),
    status: d.test.status, route, stage3Route, answered: n,
    nextPrompt: n < stored.stage1.length || route ? (onRoute[n]?.prompt ?? null) : null,
    lengths: { stage1: stored.stage1.length, up: stored.stage2.up.length, stay: stored.stage2.stay.length, down: stored.stage2.down.length, stage3Up: stored.stage3?.up.length ?? 0, stage3Down: stored.stage3?.down.length ?? 0 },
    lastShown: shown ? { position: shown.position, at: shown.shown_at } : null,
    startedAt: d.test.started_at, lastAnswerAt: d.test.last_answer_at, completedAt: d.test.completed_at, resumeUntil: d.test.resume_until,
    breakStartedAt: d.context.break_started_at, breakEndedAt: d.context.break_ended_at,
    factsStartedAt: d.facts?.started_at ?? null, factsAnswered: d.facts?.answers.filter((f) => f.response !== "").length ?? 0,
    factsTried: d.facts?.answers.length ?? 0, factsDrawn: d.facts?.test.facts.length ?? 0,
  };
}
