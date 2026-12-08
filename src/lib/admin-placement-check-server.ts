import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AdminSession } from "@/lib/admin-store";
import { testIdsFor } from "@/lib/admin-test-families-server";
import { notIn } from "@/lib/admin-test-families";
import { adminClient } from "@/lib/supabase-admin";
import {
  PLACEMENT_CHECK_CONFIG, buildPlacementCheck,
  type CheckAnswerRow, type CheckAttemptRow, type CheckChildRow, type CheckResultRow, type CheckSheetRow, type CheckSheetTopicRow, type CheckWorkbookRow,
  type PlacementCheck, type PlacementCheckInput,
} from "@/lib/admin-placement-check";

// Families > Placement check (UNI-334): the rows the page compares, read once per page load (no polling). Call it only
// after requireAdmin. Workbooks, Week 1 sheets, sheet results and child names are read with the admin's own session (the
// admin policies); the v2 placement attempts and the frozen levels are service-role only, so they are read with the
// secret key. Test and team families (testAccountIds: test_accounts and admin_team_ids()) are left out of every read
// and again in buildPlacementCheck, whatever the "Show test families" switch says: this page is only numbers.

/** Rows per page of a read; PostgREST caps each response. */
const PAGE = 500;
/** Ids per `in` filter, so a request URL stays short. */
const CHUNK = 100;

type Paged<R> = { range: (from: number, to: number) => PromiseLike<{ data: R[] | null; error: { message: string } | null }> };

async function allPages<R>(what: string, read: () => Paged<R>): Promise<R[]> {
  const out: R[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read().range(from, from + PAGE - 1);
    if (error) throw new Error(`[placement-check] ${what}: ${error.message}`);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

async function byChunks<R>(ids: Iterable<string>, what: string, read: (chunk: string[]) => Paged<R>): Promise<R[]> {
  const list = [...new Set(ids)].sort();
  const out: R[] = [];
  for (let i = 0; i < list.length; i += CHUNK) {
    const chunk = list.slice(i, i + CHUNK);
    out.push(...await allPages(what, () => read(chunk)));
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const RESULTS = new Set(["mastered", "repeat", "unknown"]);

/** The start of a stored placement result: a level id and a topic code, or null (a Clear, or an unreadable value). */
function readStart(value: unknown): CheckAttemptRow["start"] {
  return isRecord(value) && isText(value.levelId) && isText(value.topicId) ? { levelId: value.levelId, topicId: value.topicId } : null;
}

/** What the loader reads: the admin's session for admin-readable tables, the secret-key client for the service-only ones. */
export interface PlacementCheckReaders { session: SupabaseClient<Database>; service: SupabaseClient<Database> }

/** Every input of the check, with test and team families left out of each read. */
export async function readPlacementCheckInput(db: PlacementCheckReaders, excludedParentIds: readonly string[]): Promise<PlacementCheckInput> {
  const { session, service } = db;
  const hidden = notIn([...excludedParentIds].sort());
  const excluded = new Set(excludedParentIds);

  const attemptRows = await allPages("placement attempts", () => {
    let q = service.from("assessment_v2_attempts").select("id, parent_id, child_id, completed_at, start:result->start, working:result->workingLevel")
      .eq("status", "completed").not("child_id", "is", null).not("parent_id", "is", null).not("completed_at", "is", null);
    if (hidden) q = q.not("parent_id", "in", hidden);
    return q.order("id");
  });
  const attempts: CheckAttemptRow[] = attemptRows.flatMap((a) => (a.parent_id && a.child_id && a.completed_at && !excluded.has(a.parent_id)
    ? [{ attemptId: a.id, parentId: a.parent_id, childId: a.child_id, completedAt: a.completed_at, start: readStart(a.start), workingLevel: isText(a.working) ? a.working : null }]
    : []));
  const childIds = [...new Set(attempts.filter((a) => a.start).map((a) => a.childId))];
  if (childIds.length === 0) return { excludedParentIds, children: [], attempts, answers: [], workbooks: [], sheets: [], results: [], sheetTopics: [] };

  const [childRows, bookRows, answerRows] = await Promise.all([
    byChunks(childIds, "children", (chunk) => session.rpc("admin_children").select("id, parent_id, first_name").in("id", chunk).order("id")),
    byChunks(childIds, "Workbook 1", (chunk) => session.from("workbooks").select("id, parent_id, child_id, created_at")
      .eq("generator", "v2").eq("number", 1).in("child_id", chunk).order("id")),
    byChunks(attempts.filter((a) => a.start).map((a) => a.attemptId), "placement answers", (chunk) => service.from("assessment_v2_answers")
      .select("id, attempt_id, question_id, level_id, topic_id, right").in("attempt_id", chunk).order("id")),
  ]);
  const children: CheckChildRow[] = childRows.filter((c) => !excluded.has(c.parent_id)).map((c) => ({ childId: c.id, parentId: c.parent_id, name: c.first_name }));
  const workbooks: CheckWorkbookRow[] = bookRows.filter((w) => !excluded.has(w.parent_id))
    .map((w) => ({ workbookId: w.id, parentId: w.parent_id, childId: w.child_id, createdAt: w.created_at }));
  const answers: CheckAnswerRow[] = answerRows.map((a) => ({ attemptId: a.attempt_id, questionId: a.question_id, levelId: a.level_id, topicId: a.topic_id, right: a.right }));

  const bookIds = workbooks.map((w) => w.workbookId);
  const [sheetRows, resultRows] = await Promise.all([
    byChunks(bookIds, "Week 1 sheets", (chunk) => session.from("workbook_sheets").select("id, workbook_id, parent_id, child_id, sheet_id, attempt, day, snapshot_id")
      .in("workbook_id", chunk).eq("attempt", 1).lte("day", PLACEMENT_CHECK_CONFIG.week1Days).order("id")),
    byChunks(bookIds, "sheet results", (chunk) => session.from("child_sheet_results").select("id, workbook_id, parent_id, child_id, sheet_id, attempt, result")
      .in("workbook_id", chunk).eq("attempt", 1).order("id")),
  ]);
  const sheets: CheckSheetRow[] = sheetRows.filter((s) => !excluded.has(s.parent_id)).map((s) => ({
    workbookId: s.workbook_id, parentId: s.parent_id, childId: s.child_id, sheetId: s.sheet_id, attempt: s.attempt, day: s.day, snapshotId: s.snapshot_id,
  }));
  const results: CheckResultRow[] = resultRows.filter((r) => !excluded.has(r.parent_id) && RESULTS.has(r.result)).map((r) => ({
    workbookId: r.workbook_id, parentId: r.parent_id, childId: r.child_id, sheetId: r.sheet_id, attempt: r.attempt, result: r.result as CheckResultRow["result"],
  }));

  return { excludedParentIds, children, attempts, answers, workbooks, sheets, results, sheetTopics: await readSheetTopics(service, sheets) };
}

/** The topic of each Week 1 sheet, from the topics of the frozen levels the sheets were printed from. */
async function readSheetTopics(service: SupabaseClient<Database>, sheets: readonly CheckSheetRow[]): Promise<CheckSheetTopicRow[]> {
  const names = [...new Set(sheets.map((s) => s.snapshotId))];
  if (names.length === 0) return [];
  const snapshots = await byChunks(names, "frozen levels", (chunk) => service.from("bank_snapshots").select("id, name, level_id").in("name", chunk).order("id"));
  const byId = new Map(snapshots.map((s) => [s.id, s]));
  const topics = await byChunks(byId.keys(), "frozen topics", (chunk) => service.from("bank_snapshot_items")
    .select("snapshot_id, key, code:content->>code, sheets:content->sheets").eq("kind", "topic").in("snapshot_id", chunk).order("snapshot_id").order("key"));
  return topics.flatMap((t) => {
    const snapshot = byId.get(t.snapshot_id);
    if (!snapshot || !isText(t.code) || !Array.isArray(t.sheets)) return [];
    return t.sheets.filter(isText).map((sheetId) => ({ snapshotId: snapshot.name, sheetId, levelId: snapshot.level_id, topicId: t.code as string }));
  });
}

export type PlacementCheckLoad = { ok: true; check: PlacementCheck } | { ok: false; reason: "unavailable" };

/** The page's check: one read of every input, then the pure comparison. "unavailable" when the secret key is not set. */
export async function loadPlacementCheck(admin: AdminSession): Promise<PlacementCheckLoad> {
  const service = adminClient();
  if (!service) return { ok: false, reason: "unavailable" };
  const excluded = await testIdsFor(admin);
  const input = await readPlacementCheckInput({ session: admin.db, service }, excluded);
  return { ok: true, check: buildPlacementCheck(input) };
}
