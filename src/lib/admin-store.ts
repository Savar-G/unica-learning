import { bookOneDraft, samplePageIndexes } from "@/lib/results-deck";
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
import { CARD_WATCH_MS, PLAN_KEY_MS } from "@/lib/card-reconcile";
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
import { earlierV2Volumes } from "@/lib/admin-production-v2";

export interface AdminSession {
  db: SupabaseClient<Database>;
  userId: string;
  email: string;
}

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

export const renderAdmin = cache(() => adminSession());

export async function requireAdmin(): Promise<AdminSession> {
  await connection();
  const admin = await renderAdmin();
  if (!admin) notFound();
  return admin;
}

export const LIST_MAX = 500;

type Result<T> = { data: T; error: null } | { data: unknown; error: { message: string } };

type StoredRows<T> = unknown extends T ? unknown
  : T extends null ? null
  : T extends string ? string : T extends number ? number : T extends boolean ? boolean
  : T extends readonly (infer E)[] ? StoredRows<E>[]
  : { [K in keyof T]: StoredRows<T[K]> };

function must<T>(result: Result<StoredRows<T>>, what: string): T {
  if (result.error) throw new Error(`[admin] ${what}: ${result.error.message}`);
  return result.data as T;
}

function mustUntyped<T>(result: Result<unknown>, what: string): T {
  if (result.error) throw new Error(`[admin] ${what}: ${result.error.message}`);
  return result.data as T;
}

const CHUNK = 100;

type RangeRead<T> = { range: (from: number, to: number) => PromiseLike<Result<StoredRows<T[]>>>; order: (column: "id") => RangeRead<T> };

// External (PostgREST): silently caps responses at max-rows (default 1,000) without error, requiring pagination.
async function allRead<R>(query: { range: (from: number, to: number) => PromiseLike<Result<R[]>> }, what: string): Promise<R[]> {
  const out: R[] = [];
  for (let from = 0; ; from += LIST_MAX) {
    const result = await query.range(from, from + LIST_MAX - 1);
    if (result.error) throw new Error(`[admin] ${what}: ${result.error.message}`);
    out.push(...result.data);
    if (result.data.length < LIST_MAX) return out;
  }
}

async function allRows<T>(query: RangeRead<T>, what: string): Promise<T[]> {
  return (await allRead(query, what)) as T[];
}

async function inChunks<T>(ids: Iterable<string>, read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const list = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(...await read(list.slice(i, i + CHUNK)));
  return out;
}

function byIds<T>(ids: Iterable<string>, what: string, read: (chunk: string[]) => RangeRead<T>): Promise<T[]> {
  return inChunks(ids, (chunk) => allRows<T>(read(chunk).order("id"), what));
}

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

export const TEST_SCAN_PAGES = 20;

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

export interface TestDetail {
  test: TestRow & { seed: number; resume_until: string; stored: StoredTest };
  context: TestContextRecord;
  answers: AnswerRecord[];
  reviews: ReviewRecord[];
  report: { id: string; created_at: string; questions: number; minutes: number; emailed_at: string | null; email_id: string | null; email_error: string | null; alerted_at: string | null; alert_error: string | null } | null;
  facts: { started_at: string; test: FactsTest; answers: FactAnswerRecord[] } | null;
  shows: ShownRecord[];
  emails: EmailRow[];
  images: Record<string, string>;
}

const ANSWER_COLUMNS = "position, question_id, response, correct, misconception, time_ms, work_required, work_path, work_text";
const TIMELINE_COLUMNS = "template_id, shown_at, answered_at, answer_changes, read_aloud_count, read_aloud_at_ms, away_count, away_ms";
const REVIEW_COLUMNS = "question_id, error_type, kind, comment, score, confidence, model";
const CONTEXT_COLUMNS = "device, break_started_at, break_ended_at, break_skipped, break_ms";
const FACT_ANSWER_COLUMNS = "position, fact_id, response, correct, at_ms, server_ms, browser_ms";

export async function getTest(a: AdminSession, id: string): Promise<TestDetail | null> {
  if (!isUuid(id)) return null;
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
  // External (Node.js): attach a no-op catch handler to the speculatively started promise to avoid unhandledRejection if abandoned.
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

export async function getStrokes(a: AdminSession, id: string): Promise<Record<string, string | null>> {
  if (!isUuid(id)) return {};
  const rows = must<{ question_id: string; strokes_path: string }[]>(
    await a.db.from("answers").select("question_id, strokes_path").eq("assessment_id", id).not("strokes_path", "is", null), "strokes");
  const urls = await signWork(a.db, rows.map((r) => r.strokes_path));
  return Object.fromEntries(rows.map((r) => [r.question_id, urls[r.strokes_path] ?? null]));
}

export interface ProfileDetail {
  test: { id: string; child_id: string; parent_id: string; grade: number; province: Province; status: AssessmentStatus; completed_at: string | null; child: ChildRow | null; parent: ParentRow | null };
  stored: { created_at: string; built_at: string; schema_version: number; profile: unknown } | null;
  numbers: ReadonlyMap<string, number>;
}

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

export interface ChildProfileDetail {
  child: ChildRow;
  stored: { created_at: string; built_at: string; revision: number; schema_version: number; assessment_id: string | null; profile: unknown } | null;
  events: LearningEventRow[];
}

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
  planPriceUnread?: boolean;
  workbookEmails?: WorkbookEmailRecord[];
  workbookEmailsReadAt?: number;
  planStarted?: boolean | null;
  stuckPlanStart?: number | null;
  planKind?: string | null;
  firstWorkbook?: { id: string | null; delivered: boolean } | null;
  familyOffer?: FamilyPlanOffer | null;
}

async function withWorkbookEmails(a: AdminSession, cards: CardSetupRow[]): Promise<CardSetupRow[]> {
  if (!cards.length) return cards;
  const ids = cards.map((c) => c.id), childIds = cards.map((c) => c.child_id);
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
    inChunks(ids, (chunk) => allRows(a.db.from("plan_starts").select("card_setup_id, generation, email_send_status, email_claimed_at, email_sent_at, email_subject, email_text")
      .in("card_setup_id", chunk).not("email_send_status", "is", null).order("card_setup_id").order("generation"), "plan start emails")).catch(() => null),
  ]);
  const workbookEmailsReadAt = Date.now();
  cards = cards.map(card => {
    const start = priceStarts?.filter(s => s.card_setup_id === card.id).at(-1), state = priceStates?.find(s => s.child_id === card.child_id);
    const cents = start?.state === "open" ? start.monthly_cents : state?.monthly_cents ?? start?.monthly_cents;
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
    const planStarted = !readsKnown ? null : completed.has(c.id) || startedKinds.has(plan?.kind ?? "") ? true
      : !plan && !plans.some((p) => p.child_id === c.child_id) || plan?.kind === "not_started" ? false : null;
    return {
      ...c, workbookEmails: emails && planEmails ? [...emails, ...planEmailRecords].filter((e) => e.card_setup_id === c.id) : undefined,
      workbookEmailsReadAt: emails && planEmails ? workbookEmailsReadAt : undefined,
      planStarted, stuckPlanStart: starts ? stuck.get(c.id) ?? null : undefined, planKind: plans ? plan?.kind ?? null : undefined,
    };
  }));
}

async function withStartChecks(a: AdminSession, cards: CardSetupRow[]): Promise<CardSetupRow[]> {
  const open = cards.filter((c) => c.planStarted === false && c.card_saved_at && c.stripe_customer_id);
  if (!open.length) return cards;
  const books = await byIds<{ id: string; parent_id: string; child_id: string; number: number; status: string }>(open.map((c) => c.child_id), "first workbooks",
    (chunk) => a.db.from("workbooks").select("id, parent_id, child_id, number, status").in("child_id", chunk).eq("number", 1).neq("status", "voided")).catch(() => null);
  const receipts = workbookDeliveryStore(a.db);
  type Checks = Pick<CardSetupRow, "firstWorkbook" | "familyOffer">;
  const checks = new Map(await Promise.all(open.map(async (c): Promise<[string, Checks]> => {
    if (!books) return [c.id, { firstWorkbook: null }];
    const mine = books.filter((b) => b.child_id === c.child_id && b.parent_id === c.parent_id)
      .map((b) => ({ id: b.id, parentId: b.parent_id, childId: b.child_id, number: b.number, status: b.status }));
    const id = (mine.find((b) => b.status === "shipped") ?? mine[0])?.id ?? null;
    const delivered = await firstDelivery(receipts, mine, c.parent_id, c.child_id).then((r) => !!r, () => null);
    if (delivered === null) return [c.id, { firstWorkbook: null }];
    const familyOffer = delivered ? await loadFamilyPlanOffer(c.parent_id, c.child_id) : null;
    return [c.id, { firstWorkbook: { id, delivered }, familyOffer }];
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
  children: (ChildRow & GoalColumns)[];
  tests: TestRow[];
  cards: CardSetupRow[];
  waitlist: WaitlistRow[];
  emails: EmailRow[];
}

export async function getParent(a: AdminSession, id: string): Promise<ParentDetail | null> {
  if (!isUuid(id)) return null;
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

export type ChildDetail = ChildRow & LearningRow & GoalColumns & { learning_updated_at: string | null };

export async function getChild(a: AdminSession, id: string): Promise<{ child: ChildDetail; family: ParentDetail } | null> {
  if (!isUuid(id)) return null;
  const child = await a.db.rpc("admin_children").select(`${CHILD_COLUMNS}, ${LEARNING_COLUMNS}, math_help, learning_updated_at`).eq("id", id).maybeSingle()
    .then((r) => must<ChildDetail | null>(r, "child"));
  if (!child) return null;
  const family = await getParent(a, child.parent_id);
  return family ? { child, family: { ...family, tests: family.tests.filter((t) => t.child_id === id) } } : null;
}

const WORKBOOK_URL_SECONDS = 10 * 60;

export async function getChildWorkbooks(a: AdminSession, childId: string): Promise<WorkbookSummary[]> {
  return workbookStore(a.db).childWorkbooks(childId);
}

export interface WorkbookDetail {
  workbook: Workbook;
  delivery: DeliveryReceipt | null;
  deliveryZone: FamilyZone;
  child: ChildRow | null;
  images: Record<string, string>;
  audit: AuditEntry[];
  runId: string | null;
  firstShipped: boolean;
}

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

async function signPdf(a: AdminSession, path: string | null | undefined, download?: string): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await a.db.storage.from(WORKBOOK_FILES_BUCKET).createSignedUrl(path, WORKBOOK_URL_SECONDS, download ? { download } : undefined);
  if (error) console.error("[admin] workbook pdf sign failed", error.message);
  return data?.signedUrl ?? null;
}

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

export async function draftPdfUrl(a: AdminSession, runId: string): Promise<string | null> {
  if (!isUuid(runId)) return null;
  const [run] = must<{ draft_id: string | null }[]>(await a.db.from("workbook_runs").select("draft_id").eq("id", runId).limit(1), "workbook run");
  if (!run?.draft_id) return null;
  const revision = await a.db.from("workbook_draft_revisions").select("pdfPath:rendering->pdfPath").eq("draft_id", run.draft_id).order("revision", { ascending: false }).limit(1).maybeSingle()
    .then((r) => must<{ pdfPath: unknown } | null>(r, "draft revision"));
  if (!revision?.pdfPath) return null;
  if (typeof revision.pdfPath !== "string") throw new TypeError("Invalid draft PDF path");
  return signPdf(a, revision.pdfPath);
}

export async function draftSamplePages(a: AdminSession, childId: string, assessmentId: string): Promise<{ draftId: string | null; urls: string[] }> {
  const none = { draftId: null, urls: [] };
  if (!isUuid(childId) || !isUuid(assessmentId)) return none;
  const runs = must<{ id: string; draft_id: string | null }[]>(await a.db.from("workbook_runs").select("id, draft_id").eq("child_id", childId).eq("number", 1).not("draft_id", "is", null).order("created_at", { ascending: false }).limit(10), "workbook 1 runs");
  const withDraft = runs.filter((r): r is { id: string; draft_id: string } => !!r.draft_id);
  if (!withDraft.length) return none;
  const [frames, drafts] = await Promise.all([
    a.db.from("workbook_run_frames").select("run_id, assessmentId:frame->planning->placement->profile->assessment->assessmentId")
      .in("run_id", withDraft.map((r) => r.id)).then((r) => must<{ run_id: string; assessmentId: unknown }[]>(r, "workbook 1 frames")),
    a.db.from("workbook_drafts").select("id, number").in("id", withDraft.map((r) => r.draft_id)).then((r) => must<{ id: string; number: number }[]>(r, "workbook 1 drafts")),
  ]);
  const draftId = bookOneDraft(withDraft.map((r) => {
    const plannedId = frames.find((f) => f.run_id === r.id)?.assessmentId;
    return {
      draftId: r.draft_id,
      draftNumber: drafts.find((d) => d.id === r.draft_id)?.number ?? null,
      assessmentId: typeof plannedId === "string" ? plannedId : null,
    };
  }), assessmentId);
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

export interface DraftCounts {
  pages: number;
  questions: number;
  failed: number;
  notChecked: number;
  failedPages: number;
}

export interface RunListRow {
  run: WorkbookRun;
  counts: DraftCounts | null;
  notRendered: number | null;
  oldFormat: boolean;
  activity?: RunActivity;
}

// External (PostgREST): silently caps responses at max-rows (default 1,000) without error, requiring pagination.
const BATCH = LIST_MAX;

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

const oldDraft = (version: number, cover: unknown) => !READABLE_DRAFT_VERSIONS.includes(version) || cover === null || cover === undefined;
const countsOf = (d: DraftCountRow): DraftCounts => ({ pages: d.pages, questions: d.questions, failed: d.failed, notChecked: d.not_checked, failedPages: d.failed_pages });

function storedCounts(x: unknown): DraftCounts | null {
  const c = x as Partial<Record<keyof DraftCounts, unknown>> | null;
  if (!c || typeof c !== "object") return null;
  const keys: (keyof DraftCounts)[] = ["pages", "questions", "failed", "notChecked", "failedPages"];
  return keys.every((k) => typeof c[k] === "number") ? { pages: c.pages as number, questions: c.questions as number, failed: c.failed as number, notChecked: c.notChecked as number, failedPages: c.failedPages as number } : null;
}

const problemPages = (x: unknown): number[] => (Array.isArray(x) ? x.flatMap((p) => (typeof (p as RenderProblem | null)?.page === "number" ? [(p as RenderProblem).page] : [])) : []);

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

const BOOK_COLUMNS = "id, parent_id, child_id, number, levels, level_name, generator, status, pdf_path, profile_build, created_at, approved_at, printed_at, shipped_at, voided_at";
type BookRow = { id: string; parent_id: string; child_id: string; number: number; levels: number[]; level_name: string | null; generator?: string | null; status: WorkbookSummary["status"]; pdf_path: string | null; profile_build: string | null; created_at: string; approved_at: string | null; printed_at: string | null; shipped_at: string | null; voided_at?: string | null };
const bookSummary = (w: BookRow): WorkbookSummary => ({
  id: w.id, parentId: w.parent_id, childId: w.child_id, number: w.number, levels: w.levels, ...(w.level_name ? { levelName: w.level_name } : {}),
  ...(w.generator === "v2" ? { generator: "v2" as const } : {}), ...(w.status === "voided" ? { voidedAt: w.voided_at ?? null } : {}),
  status: w.status, pdfPath: w.pdf_path, profileBuild: w.profile_build, createdAt: w.created_at, approvedAt: w.approved_at, printedAt: w.printed_at, shippedAt: w.shipped_at,
});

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

export interface ProductionBase {
  runs: WorkbookRun[];
  workbooks: WorkbookSummary[];
  cards: { childId: string; parentId: string; savedAt: string }[];
  plans: { childId: string; parentId: string; kind: string }[];
  incomplete: boolean;
}

export const PRODUCTION_MAX = 2000;

async function byChild<T extends { child_id: string }>(read: (from: number, to: number) => PromiseLike<T[]>): Promise<{ rows: T[]; cut: string | null }> {
  const rows: T[] = [];
  for (let from = 0; from < PRODUCTION_MAX; from += LIST_MAX) {
    const part = await read(from, from + LIST_MAX - 1);
    rows.push(...part);
    if (part.length < LIST_MAX) return { rows, cut: null };
  }
  return { rows, cut: rows.at(-1)?.child_id ?? null };
}

function readProductionSet(a: AdminSession, f: { out?: string | null; only?: string[] }): Promise<Omit<ProductionBase, "incomplete"> & { cut: boolean }> {
  return productionSetOnce(a, f.only ? `only:${JSON.stringify(f.only)}` : `out:${f.out ?? ""}`);
}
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
  const bookRows = whole(b.rows);
  return {
    runs: whole(r.rows).map(runFromRow),
    workbooks: [...bookRows, ...await earlierV2Volumes(a.db, bookRows, BOOK_COLUMNS)].map(bookSummary),
    cards: whole(c.rows).flatMap((x) => (x.card_saved_at ? [{ childId: x.child_id, parentId: x.parent_id, savedAt: x.card_saved_at }] : [])),
    plans: whole(p.rows).map((x) => ({ childId: x.child_id, parentId: x.parent_id, kind: x.kind })),
    cut: !!cut,
  };
}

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

export async function listProduction(a: AdminSession, tests: { ids: readonly string[]; show: boolean }, now = new Date()): Promise<Omit<ProductionInput, "tests"> & { incomplete: boolean }> {
  const base = await readProductionBase(a, tests.ids, { withTests: tests.show });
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
  shownRevision: number | null;
  adminNames: Record<string, string>;
  run: WorkbookRun;
  child: ChildRow | null;
  draft: { workbook: StoredWorkbook; rendering: DraftRendering | null; problems: RenderProblem[]; revision: number } | null;
  oldFormat: number | null;
  images: Record<string, string>;
  audit: AuditEntry[];
  solves: RunSolve[];
  aiCalls: AiCallSummary;
  approved: { id: string; status: WorkbookSummary["status"]; generator: string } | null;
  activity?: RunActivity;
}

export interface ReviewSend { id: string; createdAt: string; finishedAt: string | null; displayAt?: string; displayFinishedAt?: string; revision: number | null; baseRevision: number; status: string }
export interface ReviewVersion { revision: number; createdAt: string; displayAt?: string; byUser: string | null; byEmail: string | null; workbook?: StoredWorkbook; rendering: DraftRendering | null }

type RevisionRow = { revision: number; content: StoredWorkbook | null; rendering: DraftRendering | null; render_problems: RenderProblem[] };

export async function getWorkbookRun(a: AdminSession, id: string, { version }: { version?: number } = {}): Promise<RunDetail | null> {
  if (!isUuid(id)) return null;
  const [row] = must<Parameters<typeof runFromRow>[0][]>(await a.db.from("workbook_runs").select(RUN_COLUMNS).eq("id", id).limit(1), "workbook run");
  if (!row) return null;
  const run = runFromRow(row);
  const activity = run.status === "running" ? await runActivity(a, run.id) : undefined;
  const draftId = run.draftId;
  const revisionList = draftId
    ? a.db.from("workbook_draft_revisions").select("revision, created_at, by_user, by_email").eq("draft_id", draftId).order("revision", { ascending: false })
      .then((r) => must<{ revision: number; created_at: string; by_user: string | null; by_email: string | null }[]>(r, "draft revisions"))
    : Promise.resolve([]);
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
    draftId
      ? a.db.from("workbook_drafts").select("schema_version, cover:draft->pages->0->content").eq("id", draftId).maybeSingle().then((r) => must<{ schema_version: number; cover: unknown } | null>(r, "workbook draft"))
      : null,
    picked,
    a.db.from("workbook_audit").select("id, at, actor_email, action, detail")
      .or(run.draftId ? `run_id.eq.${run.id},draft_id.eq.${run.draftId}` : `run_id.eq.${run.id}`).order("at").order("id").range(0, 199)
      .then((r) => must<AuditEntry[]>(r, "workbook audit")),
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
  const oldFormat = draftHead && oldDraft(draftHead.schema_version, draftHead.cover) ? draftHead.schema_version : null;
  const needDraft = !!draftHead && oldFormat === null && (newest === undefined || !content.get(newest) || (shown !== undefined && !content.get(shown)));
  const draftRow = needDraft && draftId
    ? await a.db.from("workbook_drafts").select("draft").eq("id", draftId).maybeSingle().then((r) => must<{ draft: StoredWorkbook } | null>(r, "workbook draft"))
    : null;
  const current = draftHead && oldFormat === null ? { draft: draftRow?.draft } : null;
  const revision = newest === undefined ? undefined : { revision: newest, content: content.get(newest) ?? null, rendering: rendered.get(newest)?.rendering ?? null, render_problems: rendered.get(newest)?.render_problems ?? [] };
  const versions: ReviewVersion[] = current ? revisions.map(r => ({
    revision: r.revision, createdAt: r.created_at, displayAt: vancouverTime(r.created_at), byUser: r.by_user, byEmail: r.by_email,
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

export interface WorkerStatus {
  id: string;
  online: boolean;
  seenAt: string;
  startedAt: string;
  build: string | null;
  runId: string | null;
  primaryAi: "subscription" | "api";
}

export async function getWorkbookWorker(a: AdminSession, now = new Date()): Promise<WorkerStatus | null> {
  const [row] = must<{ id: string; seen_at: string; started_at: string; build: string | null; run_id: string | null; primary_ai: "subscription" | "api"; note: string | null }[]>(
    await a.db.from("workbook_workers").select("id, seen_at, started_at, build, run_id, primary_ai, note").order("seen_at", { ascending: false }).limit(1), "workbook worker");
  if (!row) return null;
  return {
    id: row.id, seenAt: row.seen_at, startedAt: row.started_at, build: row.build, runId: row.run_id, primaryAi: row.primary_ai,
    online: row.note !== "stopped" && workerOnline(row.seen_at, now),
  };
}

export interface ReviewListRow extends ReviewRecord {
  created_at: string;
  assessment_id: string;
  test: { grade: number; province: Province; parentId: string; child: ChildRow | null } | null;
}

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

export interface NextSteps {
  cards: Page<CardSetupRow & { child: ChildRow | null; parent: ParentRow | null }>;
  waitlist: Page<WaitlistRow & { child: ChildRow | null; parent: ParentRow | null }>;
}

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
type EmailQuery = ReturnType<typeof emailQuery>;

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

type WrongCount = { response: string; misconception: string | null; count: number | string };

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

const EXPORT_READ = 1000;

function afterRow(keys: readonly string[], last: ExportRow): string {
  const is = (k: string, op: "eq" | "gt") => `${k}.${op}.${String(last[k])}`;
  return keys.map((k, i) => (i === 0 ? is(k, "gt") : `and(${[...keys.slice(0, i).map((p) => is(p, "eq")), is(k, "gt")].join(",")})`)).join(",");
}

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
    cardRows.then(async (rows) => (await confirmCardsInStripe(rows.filter((c) => Date.parse(c.updated_at) > Date.now() - CARD_WATCH_MS)), rows)),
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

const DASH_CARD_COLUMNS = "id, created_at, updated_at, parent_id, child_id, plan, price, stripe_customer_id, card_saved_at";
const DASH_TEST_COLUMNS = "id, created_at, status, parent_id, child_id, grade, province, started_at, completed_at, last_answer_at, answers(count)";
const DASH_REPORT_COLUMNS = "id, created_at, assessment_id, parent_id, child_id, emailed_at, email_id, email_error, alerted_at, alert_error, email_clicks, email_first_clicked_at";
const DASH_WAITLIST_COLUMNS = "id, created_at, parent_id, child_id, province";
const DASH_EMAIL_COLUMNS = "id, created_at, parent_id, child_id, assessment_id, kind, status, attempts, sent_at, error, clicks, first_clicked_at";
const DASH_SEND_COLUMNS = "id, created_at, kind, parent_id, child_id, outcome, email_id, error, subject";
const DASH_WORKBOOK_EMAIL_COLUMNS = "id, created_at, parent_id, child_id, kind, status, attempts, sent_at, email_id, error, subject";
const DASH_PLAN_EMAIL_COLUMNS = "card_setup_id, generation, parent_id, started_at, email_send_status, email_attempts, email_claimed_at, email_sent_at, email_provider_id, email_error, email_subject";
type DashTestRow = Omit<RawTest, "answered"> & { answers: { count: number }[] };

const byIdOrder = <T extends { id: string }>(rows: T[]) => rows.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
const missing = (want: Iterable<string | null>, have: Iterable<string>) => {
  const held = new Set(have);
  return [...new Set([...want].filter((x): x is string => !!x && !held.has(x)))];
};

export async function familyDashboardRows(a: AdminSession, parentIds: readonly string[], { sendIds = [] }: { sendIds?: readonly string[] } = {}): Promise<DashboardRows> {
  const ids = [...new Set(parentIds.filter(isUuid))];
  const ofFamilies = <T extends { id: string }>(what: string, read: (chunk: string[]) => RangeRead<T>) => byIds<T>(ids, what, read).then(byIdOrder);
  const cardRows = ofFamilies<RawCard>("card setups", (chunk) => a.db.rpc("admin_card_setups").select(DASH_CARD_COLUMNS).in("parent_id", chunk));
  const childRows = ofFamilies<RawChild>("children", (chunk) => a.db.rpc("admin_children").select(CHILD_COLUMNS).in("parent_id", chunk));
  const testRows = ofFamilies<DashTestRow>("tests", (chunk) => a.db.rpc("admin_assessments").select(DASH_TEST_COLUMNS).in("parent_id", chunk));
  const reportRows = ofFamilies<RawReport>("reports", (chunk) => a.db.rpc("admin_reports").select(DASH_REPORT_COLUMNS).in("parent_id", chunk));
  const emailRows = ofFamilies<RawEmail>("email log", (chunk) => a.db.from("email_log").select(DASH_EMAIL_COLUMNS).in("parent_id", chunk));
  const sendRows = Promise.all([
    ofFamilies<RawSend>("email sends", (chunk) => a.db.from("email_sends").select(DASH_SEND_COLUMNS).in("parent_id", chunk)),
    byIds<RawSend>([...new Set(sendIds.filter(isUuid))], "email sends", (chunk) => a.db.from("email_sends").select(DASH_SEND_COLUMNS).in("id", chunk)),
  ]).then(([family, asked]) => byIdOrder([...family, ...asked.filter((s) => !family.some((f) => f.id === s.id))]));
  const workbookEmailRows = ofFamilies<RawWorkbookEmail>("workbook emails", (chunk) => a.db.from("workbook_emails").select(DASH_WORKBOOK_EMAIL_COLUMNS).in("parent_id", chunk));
  const planEmailRows = inChunks(ids, (chunk) => allRows<RawPlanStartEmail>(a.db.from("plan_starts").select(DASH_PLAN_EMAIL_COLUMNS).in("parent_id", chunk).not("email_send_status", "is", null).order("card_setup_id").order("generation"), "plan start emails"));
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

const SUBSCRIPTIONS_MAX = 2000;

const INTERVALS = ["day", "week", "month", "year"] as const;

type StripeRead = Pick<DashboardRows, "subscriptions" | "stripeNote" | "stripeMode">;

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

async function confirmCardsInStripe(cards: RawCard[]): Promise<void> {
  const s = stripe();
  const open = cards.filter((c) => c.stripe_customer_id && !c.card_saved_at);
  if (!s || open.length === 0) return;
  const provider = stripeCardProvider(s);
  await Promise.all(open.map(async (c) => {
    const answer = await findSavedCard(c, provider);
    if (answer.state === "unknown") console.error("[admin] stripe saved card check failed", c.id);
    if (answer.state !== "saved" || answer.evidence.metadata.v2_attempt_id || answer.evidence.metadata.checkout_version === "v2") return;
    Object.assign(c, { card_saved_at: answer.evidence.savedAt, saved_in_stripe_only: true });
  }));
}

// External (PostgREST): serializes RETURNS SETOF <scalar> RPC results as an array of plain scalars rather than row objects.
const teamIds = cache(async (a: AdminSession): Promise<string[]> => {
  const rows = must<(string | Record<string, string>)[]>(await a.db.rpc("admin_team_ids"), "team ids");
  return rows.map((r) => (typeof r === "string" ? r : Object.values(r)[0]));
});

export const testAccountIds = cache(async (a: AdminSession): Promise<string[]> => {
  const [team, marked] = await Promise.all([
    teamIds(a),
    allRows<{ parent_id: string }>(a.db.from("test_accounts").select("parent_id").order("parent_id"), "test accounts"),
  ]);
  return [...new Set([...team, ...marked.map((m) => m.parent_id)])];
});

export async function testAccountState(a: AdminSession, parentId: string): Promise<{ marked: boolean; admin: boolean }> {
  const [team, marked] = await Promise.all([
    teamIds(a),
    a.db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle().then((r) => must<{ parent_id: string } | null>(r, "test account")),
  ]);
  return { marked: !!marked, admin: team.includes(parentId) };
}

export async function setTestAccount(a: AdminSession, parentId: string, test: boolean): Promise<void> {
  const { error } = await a.db.rpc("admin_set_test_account", { p_parent: parentId, p_test: test });
  if (error) throw new Error(`[admin] test account: ${error.message}`);
}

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

async function eventsOf(a: AdminSession, resendId: string | null): Promise<Delivery[]> {
  if (!resendId) return [];
  return must<{ type: Delivery["type"]; occurred_at: string; detail: string | null }[]>(
    await a.db.from("email_events").select("type, occurred_at, detail").eq("email_id", resendId).order("occurred_at"),
    "email events",
  ).map((e) => ({ type: e.type, at: e.occurred_at, detail: e.detail }));
}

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

async function deliveryRows(a: AdminSession, refs: EmailRef[]): Promise<RawDelivery[]> {
  const [copies, events] = await Promise.all([
    allRows<DeliveryCopy>(a.db.from("email_copies").select("email_id, email_log_id, report_id, report_email").not("email_id", "is", null).order("id"), "email copies"),
    allRows<DeliveryEvent>(a.db.from("email_events").select("email_id, type, occurred_at, detail").order("id"), "email events"),
  ]);
  return [...deliveriesOf(copies, events), ...refDeliveries(refs, events)];
}

type EmailRef = { ref: string; email_id: string };
function emailRefs(sends: RawSend[], workbookEmails: RawWorkbookEmail[], planEmails: RawPlanStartEmail[]): EmailRef[] {
  return [
    ...sends.flatMap((s) => (s.email_id ? [{ ref: sendEmailId(s.id), email_id: s.email_id }] : [])),
    ...workbookEmails.flatMap((w) => (w.email_id ? [{ ref: workbookEmailId(w.id), email_id: w.email_id }] : [])),
    ...planEmails.flatMap((p) => (p.email_provider_id ? [{ ref: planStartEmailId(p.card_setup_id, p.generation), email_id: p.email_provider_id }] : [])),
  ];
}
function refDeliveries(refs: EmailRef[], events: DeliveryEvent[]): RawDelivery[] {
  const byEmail = new Map(refs.map((r) => [r.email_id, r.ref]));
  return events.flatMap((e) => {
    const ref = byEmail.get(e.email_id);
    return ref ? [{ email_log_id: null, report_id: null, report_email: null, email_ref: ref, type: e.type, occurred_at: e.occurred_at, detail: e.detail }] : [];
  });
}

type DeliveryCopy = { email_id: string | null; email_log_id: string | null; report_id: string | null; report_email: "parent" | "alert" | null };
type DeliveryEvent = { email_id: string; type: RawDelivery["type"]; occurred_at: string; detail: string | null };

function deliveriesOf(copies: DeliveryCopy[], events: DeliveryEvent[]): RawDelivery[] {
  const byEmail = new Map(copies.map((c) => [c.email_id, c]));
  return events.flatMap((e) => {
    const c = byEmail.get(e.email_id);
    return c ? [{ email_log_id: c.email_log_id, report_id: c.report_id, report_email: c.report_email, type: e.type, occurred_at: e.occurred_at, detail: e.detail }] : [];
  });
}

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

export async function anonymousTestRows(a: AdminSession): Promise<AnonymousTestRow[]> {
  return allRows<AnonymousTestRow>(a.db.from("anonymous_tests").select("id, copy").order("id"), "anonymous tests");
}

export const PROGRESS_MAX = 500;
const PROGRESS_CHUNK = 50;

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
