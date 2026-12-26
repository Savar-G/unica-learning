import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answersAddUp, reportShowsPlacement } from "@/lib/area-level-check";
import { BC_SKILL_MAP, REPORTED_STRAND, isGrade, profileSkillResults, reportCallsUnreliable, restoreSession, testAreaAnswers, type AreaAnswer, type Grade } from "@/lib/assessment";
import type { Database } from "@/lib/database";
import { LEARNING_COLUMNS } from "@/lib/learning-style";
import { chatFamilyGate } from "@/lib/maya-chat";
import { childPauseMailing } from "@/lib/plan-controls-server";
import { dayNumber } from "@/lib/parent-week";
import { readScheduleTopics } from "@/lib/parent-schedule";
import { parentScheduleStore } from "@/lib/parent-schedule-store";
import type { ParentViewReader } from "@/lib/parent-view";
import type { StateChange } from "@/lib/progress-series";
import { pinIsSet } from "@/lib/parent-pin-server";
import { familyOpenPlanChildren } from "@/lib/plan-access";
import { readMarkHistory } from "@/lib/mark-history";
import { markingCommand } from "@/lib/scan-marking-reader";
import { effectiveHelpMarks, effectiveSkillMarks } from "@/lib/scan-marking";
import { itemKey, markingEvent, type ItemIdentity } from "@/lib/scan-observation";
import { scanReleased } from "@/lib/scan-pages-access";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import { workbookStandardsFor } from "@/lib/workbook-store";
import { withAnswers } from "@/lib/test-attempt";
import { attemptStore } from "@/lib/test-attempt-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/uuid";

// External (PostgREST): both IN lists travel in the URL. 80 UUIDs at 39 bytes each (including %2C) keep it under 4 KB.
const QUESTION_FILTER_IDS = 80;
const MULTI_BOOK_PAGES = 40;
const QUESTION_CONCURRENCY = 40;
const QUESTION_COLUMNS = "page_id, question_number, qid:package->>id, standard:package->skill->>standard";

async function markedQuestions(admin: SupabaseClient<Database>, parent: string, originals: readonly ItemIdentity[]): Promise<Map<string, string>> {
  const pagesByBook = new Map<string, Set<string>>();
  for (const { workbookId, pageId } of originals) {
    if (!isUuid(pageId)) continue;
    const pages = pagesByBook.get(workbookId) ?? new Set<string>();
    pages.add(pageId);
    pagesByBook.set(workbookId, pages);
  }
  const batches: { books: string[]; pages: string[] }[] = [];
  for (const [book, pages] of pagesByBook) {
    let batch = batches.at(-1);
    if (!batch || batch.pages.length + pages.size > MULTI_BOOK_PAGES ||
        batch.books.length + batch.pages.length + 1 + pages.size > QUESTION_FILTER_IDS) {
      batch = { books: [], pages: [] };
      batches.push(batch);
    }
    batch.books.push(book);
    batch.pages.push(...pages);
  }

  const questions = new Map<string, string>();
  const controller = new AbortController();
  async function readBatch({ books, pages }: typeof batches[number]) {
    const single = books.length === 1 ? books[0] : null;
    const rows = await readCountedPages((from, to) => {
      const table = admin.from("workbook_questions");
      const query = single
        ? table.select(QUESTION_COLUMNS, { count: "exact" }).eq("workbook_id", single)
        : table.select(`workbook_id, ${QUESTION_COLUMNS}`, { count: "exact" }).in("workbook_id", books);
      if (pages.length < QUESTION_FILTER_IDS) query.in("page_id", pages);
      return query.eq("parent_id", parent).order("id").range(from, to).abortSignal(controller.signal);
    });
    for (const row of rows) {
      const book = single ?? ("workbook_id" in row ? row.workbook_id : null);
      if (typeof book !== "string" || !pagesByBook.get(book)?.has(row.page_id) || !row.qid || !row.standard) continue;
      questions.set(`${book}:${row.page_id}:${row.question_number}:${row.qid}`, row.standard);
    }
  }
  try {
    for (let i = 0; i < batches.length; i += QUESTION_CONCURRENCY) {
      await Promise.all(batches.slice(i, i + QUESTION_CONCURRENCY).map(readBatch));
    }
  } catch (cause) {
    controller.abort();
    throw new Error("overview questions read failed", { cause });
  }
  return questions;
}

export function parentViewReader(session: SupabaseClient<Database>, parent: string, admin: SupabaseClient<Database> | null, env: Readonly<Record<string, string | undefined>> = process.env): ParentViewReader {
  return {
    async children() {
      const { data, error } = await session.from("children").select("id, first_name, grade, province, country, subdivision").order("created_at").order("id");
      if (error) throw new Error(`children read: ${error.message}`);
      return data.map((c) => ({ id: c.id, firstName: c.first_name, grade: c.grade as Grade, province: c.province, country: c.country, subdivision: c.subdivision }));
    },
    async tests() {
      if (!admin) throw new Error("tests read: no secret key");
      return withAnswers(attemptStore(admin), parent);
    },
    async reports() {
      const { data, error } = await session.from("reports").select("id, child_id, assessment_id, assessment:assessments!inner(province)");
      if (error) throw new Error(`reports read: ${error.message}`);
      return data.map((r) => ({ id: r.id, childId: r.child_id, assessmentId: r.assessment_id, curriculum: r.assessment.province }));
    },
    async cardsSaved() {
      const { data, error } = await session.from("card_setups").select("child_id").not("card_saved_at", "is", null);
      if (error) throw new Error(`cards read: ${error.message}`);
      return data.map((c) => ({ childId: c.child_id }));
    },
    async deliveries() {
      const { data, error } = await session.from("workbook_delivery_receipts").select("child_id, workbook_id, delivered_at");
      if (error) throw new Error(`deliveries read: ${error.message}`);
      return data.map((d) => ({ childId: d.child_id, workbookId: d.workbook_id, deliveredAt: d.delivered_at }));
    },
    async deliveryCorrections() {
      const { data, error } = await session.from("workbook_delivery_corrections").select("workbook_id, delivered_at, audit_id");
      if (error) throw new Error(`corrections read: ${error.message}`);
      return data.map((c) => ({ workbookId: c.workbook_id, deliveredAt: c.delivered_at, auditId: c.audit_id }));
    },
    sheetProgress: env.PARENT_SHEET_PROGRESS === "on" ? async child => {
      if (!admin) throw new Error("Workbook progress unavailable");
      const { parentSheetProgress } = await import("./parent-sheet-progress");
      return parentSheetProgress(admin, parent, child);
    } : undefined,
    async shippedWorkbooks() {
      const { data, error } = await session.from("workbooks").select("id, child_id, number, shipped_at, generator, levels, level_name").eq("status", "shipped");
      if (error) throw new Error(`workbooks read: ${error.message}`);
      return data.map((w) => ({ id: w.id, childId: w.child_id, number: w.number, shippedAt: w.shipped_at, levelData: { generator: w.generator, levels: w.levels, levelName: w.level_name } }));
    },
    async pauseWeeks(child, number) {
      if (!admin) throw new Error("pause read: no secret key");
      return childPauseMailing(admin, parent, child, number);
    },
    async dispatches() {
      if (!admin) throw new Error("dispatches read: no secret key");
      const { data, error } = await admin.from("workbook_emails").select("child_id, workbook_number, delivery").eq("parent_id", parent).eq("kind", "dispatch");
      if (error) throw new Error(`dispatches read: ${error.message}`);
      return data.map((d) => ({ childId: d.child_id, number: d.workbook_number, delivery: d.delivery }));
    },
    async family() {
      const { data, error } = await session.from("parents").select("time_zone, postal").maybeSingle();
      if (error) throw new Error(`family read: ${error.message}`);
      return { timeZone: data?.time_zone ?? null, postal: data?.postal ?? null };
    },
    async plans() {
      if (!admin) throw new Error("plans read: no secret key");
      const { data, error } = await admin.from("child_plan_states").select("child_id, kind").eq("parent_id", parent);
      if (error) throw new Error(`plans read: ${error.message}`);
      return data.map((p) => ({ childId: p.child_id, kind: p.kind }));
    },
    async workingLevel({ id, childId }) {
      if (!admin) throw new Error("test result read: no secret key");
      const [test, report] = await Promise.all([
        admin.from("assessments").select("id").eq("id", id).eq("parent_id", parent).eq("child_id", childId).eq("status", "completed").maybeSingle(),
        session.from("reports").select("level:model->level").eq("assessment_id", id).eq("child_id", childId).maybeSingle(),
      ]);
      if (test.error) throw new Error(`assessment read: ${test.error.message}`);
      if (report.error) throw new Error(`report read: ${report.error.message}`);
      if (!test.data || !report.data) return null;
      const { level } = report.data;
      if (level == null) throw new Error("report read: missing level");
      return isGrade(level.working) ? level.working : null;
    },
    async testResult(assessmentId) {
      if (!admin) throw new Error("test result read: no secret key");
      const [loaded, report, stored] = await Promise.all([
        attemptStore(admin).load(parent, assessmentId),
        session.from("reports").select("model").eq("assessment_id", assessmentId).maybeSingle(),
        admin.from("assessments").select("placement").eq("id", assessmentId).eq("parent_id", parent).maybeSingle(),
      ]);
      if (report.error) throw new Error(`report read: ${report.error.message}`);
      if (stored.error) throw new Error(`stored score read: ${stored.error.message}`);
      if (!loaded || !report.data) return null;
      let answers: AreaAnswer[] | null = null;
      try {
        const replay = testAreaAnswers(restoreSession(loaded.test, loaded.answers, loaded.route ?? null, loaded.stage3Route ?? null));
        const placement = stored.data?.placement;
        if (placement && answersAddUp(replay, placement) && reportShowsPlacement(report.data.model, placement)) answers = replay;
      } catch (e) {
        console.error("[parent-view] test replay failed", e instanceof Error ? e.message : "failed");
      }
      return { level: report.data.model.level, answers, unreliable: reportCallsUnreliable(report.data.model) };
    },
    async savedScans() {
      const { data, error } = await session.from("scan_photos").select("workbook_id, page_id, expires_at, created_at").eq("state", "saved");
      if (error) throw new Error(`scans read: ${error.message}`);
      return data.flatMap((s) => (s.workbook_id && s.page_id ? [{ workbookId: s.workbook_id, pageId: s.page_id, expiresAt: s.expires_at, takenAt: s.created_at }] : []));
    },
    async workbookPages(workbookId) {
      const { data, error } = await session.from("workbook_pages").select("id, day_label").eq("workbook_id", workbookId);
      if (error) throw new Error(`pages read: ${error.message}`);
      return data.map((p) => ({ id: p.id, dayLabel: p.day_label }));
    },
    async learningCards() {
      const { data, error } = await session.from("children").select(`id, ${LEARNING_COLUMNS}`);
      if (error) throw new Error(`learning card read: ${error.message}`);
      return data.map(({ id, ...card }) => ({ childId: id, ...card }));
    },
    async pinSet() {
      return pinIsSet(parent);
    },
    async mayaCalls(childId, from, to) {
      if (!admin) throw new Error("maya calls read: no secret key");
      const { count, error } = await admin.from("maya_calls").select("id", { count: "exact", head: true })
        .eq("parent_id", parent).eq("child_id", childId).eq("kind", "chat").eq("status", "ended").gt("child_turns", 0)
        .gte("ended_at", new Date(from).toISOString()).lt("ended_at", new Date(to).toISOString());
      if (error) throw new Error(`maya calls read: ${error.message}`);
      if (count === null) throw new Error("maya calls read: no count");
      return count;
    },
    async skillTests(childId) {
      if (!admin) throw new Error("skill tests read: no secret key");
      const [tests, profiles, reports] = await Promise.all([
        admin.from("assessments").select("id, completed_at").eq("parent_id", parent).eq("child_id", childId).eq("status", "completed"),
        admin.from("learner_profiles").select("assessment_id, profile").eq("parent_id", parent).eq("child_id", childId),
        admin.from("reports").select("assessment_id, reliability:model->reliability").eq("parent_id", parent).eq("child_id", childId),
      ]);
      if (tests.error) throw new Error(`skill tests read: ${tests.error.message}`);
      if (profiles.error) throw new Error(`learner profiles read: ${profiles.error.message}`);
      if (reports.error) throw new Error(`skill reports read: ${reports.error.message}`);
      const reported = new Set(reports.data.map((r) => r.assessment_id));
      const unreliable = new Set(reports.data.filter(reportCallsUnreliable).map((r) => r.assessment_id));
      const finished = new Map(tests.data.flatMap((t) => (t.completed_at ? [[t.id, new Date(t.completed_at).toISOString()] as const] : [])));
      return profiles.data.flatMap((p) => {
        const at = finished.get(p.assessment_id);
        return at && reported.has(p.assessment_id) ? profileSkillResults(p.profile, at, unreliable.has(p.assessment_id)) : [];
      });
    },
    async overviewProgress(childId) {
      if (!admin) throw new Error("overview progress: no secret key");
      const owner = await session.from("children").select("id").eq("id", childId).maybeSingle();
      if (owner.error) throw new Error("overview progress owner read failed");
      if (!owner.data) return null;
      const command = markingCommand(admin);
      for (let attempt = 0; attempt < 3; attempt++) {
        const revision = await command("revision", parent, null, null, { child: childId });
        if (typeof revision !== "number") throw new Error("overview marking revision unavailable");
        const [items, books] = await Promise.all([
          readMarkHistory(admin, parent, childId, { revision }),
          session.from("workbooks").select("id, printed_revision").eq("child_id", childId).eq("status", "shipped"),
        ]);
        if (books.error) throw new Error("overview progress read failed");
        if (!items) continue;
        const shipped = new Map(books.data.map((book) => [book.id, book.printed_revision]));
        const originals = items.flatMap((item) => {
          const id = item.expected.identity, decision = markingEvent(item.expected, item.observation);
          const counts = shipped.has(id.workbookId) && shipped.get(id.workbookId) === id.printedRevision && item.originalEvent && item.eventId && decision.publish;
          return counts ? [{ item, event: item.originalEvent!, right: decision.result === "right" }] : [];
        });
        const questions = await markedQuestions(admin, parent, originals.map(({ item }) => item.expected.identity));
        const standards = new Map(BC_SKILL_MAP.standards.map((standard) => [standard.code, standard]));
        const seen = new Set<string>();
        const marks: AreaAnswer[] = [];
        for (const { item, event, right } of originals) {
          const id = item.expected.identity;
          const key = itemKey(id);
          if (seen.has(key)) throw new Error("duplicate original result");
          seen.add(key);
          const standard = standards.get(questions.get(`${id.workbookId}:${id.pageId}:${item.expected.number}:${id.itemId}`) ?? "");
          if (!standard) continue;
          if (event.parentId !== parent || event.childId !== childId || event.source !== "marking" ||
              event.key !== `marking:${createHash("sha256").update(key, "utf8").digest("hex")}` ||
              event.question.source !== "workbook" || event.question.workbookId !== id.workbookId ||
              event.question.question !== item.expected.number || event.skill.standard !== standard.code) throw new Error("overview mark source mismatch");
          marks.push({ area: REPORTED_STRAND[standard.strand], level: standard.grade, correct: right });
        }
        if (await command("revision", parent, null, null, { child: childId }) !== revision) continue;
        const labels = await markedDayLabels(session, parent, items.map((item) => item.expected.identity));
        const dayOf = (workbookId: string, pageId: string) => {
          const day = dayNumber(labels.get(`${workbookId}:${pageId}`) ?? null);
          return day === null ? null : `${workbookId}:${day}`;
        };
        return { marks, skillMarks: effectiveSkillMarks(items), helpMarks: effectiveHelpMarks(items, dayOf) };
      }
      throw new Error("overview progress changed");
    },
    async workbookStandards(workbookId) {
      try { return await workbookStandardsFor(session, parent, workbookId); }
      catch (error) { throw new Error(`workbook standards read: ${error instanceof Error ? error.message : "failed"}`); }
    },
    async planTopics(childId, workbookId) {
      if (!admin) return null;
      return readScheduleTopics(parentScheduleStore(session, admin, parent, AbortSignal.timeout(1500)), parent, childId, workbookId);
    },
    async skillHistory(childId) {
      if (!admin) throw new Error("skill history read: no secret key");
      const known = new Set<string>(["mastered", "working_on", "needs_review", "not_started"]);
      const rows: StateChange[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await admin.from("skill_state_history").select("standard, state, changed_at")
          .eq("parent_id", parent).eq("child_id", childId).order("id").range(from, from + 999);
        if (error) throw new Error(`skill history read: ${error.message}`);
        rows.push(...data.filter((r) => known.has(r.state)).map((r) => ({ standard: r.standard, state: r.state as StateChange["state"], changedAt: r.changed_at })));
        if (data.length < 1000) return rows;
      }
    },
    async recentMistakes(childId, since) {
      if (!admin) throw new Error("recent mistakes read: no secret key");
      const events: { standard: string; cause: string; at: string; assessmentId: string; questionId: string | null }[] = [];
      for (let from = 0; from < 5000; from += 1000) {
        const { data, error } = await admin.from("learning_events").select("skill_standard, mistake, occurred_at, assessment_id, assessment_question_id")
          .eq("parent_id", parent).eq("child_id", childId).eq("source", "assessment").eq("result", "wrong").not("mistake", "is", null)
          .gte("occurred_at", new Date(since).toISOString()).order("occurred_at").order("id").range(from, from + 999);
        if (error) throw new Error(`recent mistakes read: ${error.message}`);
        events.push(...data.flatMap((r) => (r.mistake && r.assessment_id ? [{ standard: r.skill_standard, cause: r.mistake, at: r.occurred_at, assessmentId: r.assessment_id, questionId: r.assessment_question_id }] : [])));
        if (data.length < 1000) break;
      }
      if (events.length === 0) return [];
      const ids = [...new Set(events.map((e) => e.assessmentId))];
      const [reports, tests] = await Promise.all([
        admin.from("reports").select("assessment_id, reliability:model->reliability").eq("parent_id", parent).eq("child_id", childId).in("assessment_id", ids),
        admin.from("assessments").select("id, left_out:placement->pace->leftOut").eq("parent_id", parent).eq("child_id", childId).in("id", ids),
      ]);
      if (reports.error) throw new Error(`recent mistakes reports read: ${reports.error.message}`);
      if (tests.error) throw new Error(`recent mistakes tests read: ${tests.error.message}`);
      const reliable = new Set(reports.data.filter((r) => !reportCallsUnreliable(r)).map((r) => r.assessment_id));
      const leftOut = new Map(tests.data.map((t) => [t.id, new Set(Array.isArray(t.left_out) ? t.left_out.filter((q): q is string => typeof q === "string") : [])]));
      return events
        .filter((e) => reliable.has(e.assessmentId) && !(e.questionId !== null && leftOut.get(e.assessmentId)?.has(e.questionId)))
        .map(({ standard, cause, at }) => ({ standard, cause, at }));
    },
    async switches() {
      const [scanPages, scanPlanChildren, testFamily] = await Promise.all([
        scanReleased(parent, admin, env),
        familyOpenPlanChildren({ parentId: parent }, { db: admin }),
        admin?.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle(),
      ]);
      const test = !testFamily?.error && testFamily?.data?.parent_id === parent;
      const enabled = env.MAYA_CHAT_ENABLED !== "off";
      return {
        progress: env.PROGRESS_TAB_ENABLED === "on",
        maya: enabled && chatFamilyGate({ test, listed: false }, env) === "test",
        mayaPlanChildren: enabled && chatFamilyGate({ test: false, listed: false, planOpen: true }, env) === "open_plan" ? scanPlanChildren : new Set<string>(),
        scanPages,
        scanPlanChildren,
      };
    },
  };
}

// External (PostgREST): IN filters travel in the URL. 64 UUIDs encode to about 2.5 KB.
const LABEL_BATCH = 64;

async function markedDayLabels(session: SupabaseClient<Database>, parent: string, items: readonly ItemIdentity[]) {
  const pages = new Map<string, ItemIdentity>();
  for (const item of items) pages.set(`${item.workbookId}:${item.pageId}`, item);
  const labels = new Map<string, string | null>();

  function save(book: string, row: { id: string; day_label: string | null }) {
    const key = `${book}:${row.id}`;
    if (pages.has(key)) labels.set(key, row.day_label);
  }

  async function readBook(book: string, ids?: string[]) {
    try {
      const rows = await readCountedPages((from, to) => {
        const query = session.from("workbook_pages").select("id, day_label", { count: "exact" })
          .eq("parent_id", parent).eq("workbook_id", book);
        return (ids ? query.in("id", ids) : query).order("id").range(from, to);
      });
      for (const row of rows) save(book, row);
    } catch { console.error("[parent-view] page day labels read failed"); }
  }

  const retries = new Map<string, Promise<void>>();
  async function readBatch(batch: ItemIdentity[]) {
    const ids = batch.map((p) => p.pageId);
    try {
      // External (supabase-js): GET retries back off for seven seconds. Leave that retry budget to the per-book fallback.
      const rows = await readCountedPages((from, to) => session.from("workbook_pages")
        .select("id, workbook_id, day_label", { count: "exact" }).eq("parent_id", parent)
        .in("id", ids).order("id").range(from, to).retry(false));
      for (const row of rows) save(row.workbook_id, row);
    } catch {
      for (const { workbookId } of batch) {
        if (!retries.has(workbookId)) retries.set(workbookId, readBook(workbookId));
      }
    }
  }

  const books = Map.groupBy(pages.values(), (p) => p.workbookId);
  const small = [...books.values()].filter((marked) => marked.length <= LABEL_BATCH);
  const sparse = small.flat();
  const batchingSavesRequests = Math.ceil(sparse.length / LABEL_BATCH) < small.length;
  const reads: Promise<void>[] = [];
  for (const [book, marked] of books) {
    if (marked.length > LABEL_BATCH) reads.push(readBook(book));
    else if (!batchingSavesRequests) reads.push(readBook(book, marked.map((p) => p.pageId)));
  }
  if (batchingSavesRequests) {
    for (let i = 0; i < sparse.length; i += LABEL_BATCH) reads.push(readBatch(sparse.slice(i, i + LABEL_BATCH)));
  }
  await Promise.all(reads);
  await Promise.all(retries.values());
  return labels;
}

export async function signedInParentView(): Promise<ParentViewReader | null> {
  const session = await sessionClient();
  const parent = await parentId(session);
  return parent ? parentViewReader(session, parent, adminClient()) : null;
}
