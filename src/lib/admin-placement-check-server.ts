import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AdminSession } from "@/lib/admin-store";
import { adminClient } from "@/lib/supabase-admin";
import {
  PLACEMENT_CHECK_CONFIG, buildPlacementCheck, placementAttributions,
  type CheckAnswerRow, type CheckAttemptRow, type CheckChildRow, type CheckResultRow, type CheckSheetRow, type CheckSheetTopicRow, type CheckWorkbookRow,
  type PlacementCheck, type PlacementCheckInput,
} from "@/lib/admin-placement-check";

// External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
const PAGE = 500;
const CHUNK = 100;
const CONCURRENCY = 4;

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
  const chunks: string[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) chunks.push(list.slice(i, i + CHUNK));
  const out: R[][] = new Array(chunks.length);
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const at = next++;
      out[at] = await allPages(what, () => read(chunks[at]));
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, worker));
  return out.flat();
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const RESULTS = new Set(["mastered", "repeat", "unknown"]);

function readStart(value: unknown): CheckAttemptRow["start"] {
  return isRecord(value) && isText(value.levelId) && isText(value.topicId) ? { levelId: value.levelId, topicId: value.topicId } : null;
}

type Pin = { snapshotId: string; snapshotName: string };
function readPins(value: unknown): Map<string, Pin> {
  const pins = new Map<string, Pin>();
  if (!Array.isArray(value)) return pins;
  for (const p of value) {
    if (isRecord(p) && isText(p.levelId) && isText(p.snapshotId) && isText(p.snapshotName) && !pins.has(p.levelId)) {
      pins.set(p.levelId, { snapshotId: p.snapshotId, snapshotName: p.snapshotName });
    }
  }
  return pins;
}

export type ExcludedParents = { ok: true; ids: string[] } | { ok: false };

export async function readExcludedParentIds(admin: AdminSession): Promise<ExcludedParents> {
  const [team, marked] = await Promise.all([
    allPages<string | Record<string, unknown>>("team ids", () => admin.db.rpc("admin_team_ids") as unknown as Paged<string | Record<string, unknown>>),
    allPages("test accounts", () => admin.db.from("test_accounts").select("parent_id").order("parent_id")),
  ]);
  // External (PostgREST): serializes RETURNS SETOF <scalar> RPC results as an array of plain scalars rather than row objects.
  const teamIds = team.map((r) => (typeof r === "string" ? r : Object.values(r)[0])).filter(isText);
  if (!teamIds.includes(admin.userId)) {
    console.error("[placement-check] admin_team_ids() did not include the signed-in admin; refusing to load");
    return { ok: false };
  }
  return { ok: true, ids: [...new Set([...teamIds, ...marked.map((m) => m.parent_id)])].sort() };
}

export interface PlacementCheckReaders { session: SupabaseClient<Database>; service: SupabaseClient<Database> }

export async function readPlacementCheckInput(db: PlacementCheckReaders, excludedParentIds: readonly string[]): Promise<PlacementCheckInput> {
  const { session, service } = db;
  const excluded = new Set(excludedParentIds);
  const empty: PlacementCheckInput = { excludedParentIds, children: [], attempts: [], answers: [], workbooks: [], sheets: [], results: [], sheetTopics: [] };

  const attemptRows = await allPages("placement attempts", () => service.from("assessment_v2_attempts")
    .select("id, parent_id, child_id, completed_at, report_only, committed_start, start:result->start, working:result->workingLevel, pins:ladder_versions")
    .eq("status", "completed").eq("committed_start", true).eq("report_only", false)
    .not("child_id", "is", null).not("parent_id", "is", null).not("completed_at", "is", null).order("id"));
  const pinsByAttempt = new Map<string, Map<string, Pin>>();
  const attempts: CheckAttemptRow[] = attemptRows.flatMap((a) => {
    if (!a.parent_id || !a.child_id || !a.completed_at || excluded.has(a.parent_id)) return [];
    pinsByAttempt.set(a.id, readPins(a.pins));
    return [{
      attemptId: a.id, parentId: a.parent_id, childId: a.child_id, completedAt: a.completed_at, start: readStart(a.start),
      workingLevel: isText(a.working) ? a.working : null, reportOnly: a.report_only === true, committedStart: a.committed_start,
    }];
  });
  const childIds = [...new Set(attempts.filter((a) => a.committedStart === true && !a.reportOnly && a.start).map((a) => a.childId))];
  if (childIds.length === 0) return { ...empty, attempts };

  const [childRows, bookRows] = await Promise.all([
    byChunks(childIds, "children", (chunk) => session.rpc("admin_children").select("id, parent_id, first_name").in("id", chunk).order("id")),
    byChunks(childIds, "Workbook 1", (chunk) => session.from("workbooks").select("id, parent_id, child_id, created_at")
      .eq("generator", "v2").eq("number", 1).in("child_id", chunk).order("id")),
  ]);
  const children: CheckChildRow[] = childRows.filter((c) => !excluded.has(c.parent_id)).map((c) => ({ childId: c.id, parentId: c.parent_id, name: c.first_name }));
  const workbooks: CheckWorkbookRow[] = bookRows.filter((w) => !excluded.has(w.parent_id))
    .map((w) => ({ workbookId: w.id, parentId: w.parent_id, childId: w.child_id, createdAt: w.created_at }));

  const linked = [...placementAttributions({ excludedParentIds, children, attempts, workbooks }).values()].filter((l) => l.book);
  if (linked.length === 0) return { ...empty, children, attempts, workbooks };
  const attemptIds = linked.map((l) => l.attempt.attemptId);
  const bookIds = linked.map((l) => l.book!.workbookId);

  const [answerRows, sheetRows, resultRows] = await Promise.all([
    byChunks(attemptIds, "placement answers", (chunk) => service.from("assessment_v2_answers")
      .select("id, attempt_id, question_id, level_id, topic_id, right").in("attempt_id", chunk).order("id")),
    byChunks(bookIds, "Week 1 sheets", (chunk) => session.from("workbook_sheets").select("id, workbook_id, parent_id, child_id, sheet_id, attempt, day, snapshot_id")
      .in("workbook_id", chunk).eq("attempt", 1).lte("day", PLACEMENT_CHECK_CONFIG.week1Days).order("id")),
    byChunks(bookIds, "sheet results", (chunk) => session.from("child_sheet_results").select("id, workbook_id, parent_id, child_id, sheet_id, attempt, result")
      .in("workbook_id", chunk).eq("attempt", 1).order("id")),
  ]);
  const wanted = new Set(attemptIds);
  const sheets: CheckSheetRow[] = sheetRows.filter((s) => !excluded.has(s.parent_id)).map((s) => ({
    workbookId: s.workbook_id, parentId: s.parent_id, childId: s.child_id, sheetId: s.sheet_id, attempt: s.attempt, day: s.day, snapshotId: s.snapshot_id,
  }));
  const results: CheckResultRow[] = resultRows.filter((r) => !excluded.has(r.parent_id) && RESULTS.has(r.result)).map((r) => ({
    workbookId: r.workbook_id, parentId: r.parent_id, childId: r.child_id, sheetId: r.sheet_id, attempt: r.attempt, result: r.result as CheckResultRow["result"],
  }));
  const answerPins = answerRows.filter((a) => wanted.has(a.attempt_id)).map((a) => ({ row: a, pin: pinsByAttempt.get(a.attempt_id)?.get(a.level_id) ?? null }));

  const topics = await readTopics(service, sheets.map((s) => s.snapshotId), answerPins.flatMap(({ pin }) => (pin ? [pin.snapshotId] : [])));
  const answers: CheckAnswerRow[] = answerPins.map(({ row: a, pin }) => ({
    attemptId: a.attempt_id, questionId: a.question_id, levelId: a.level_id, topicId: a.topic_id, right: a.right,
    topicKey: pin ? topics.keyByCode.get(`${pin.snapshotId}\u0000${a.topic_id}`) ?? null : null, snapshotName: pin?.snapshotName ?? null,
  }));

  return { excludedParentIds, children, attempts, answers, workbooks, sheets, results, sheetTopics: topics.sheetTopics };
}

async function readTopics(service: SupabaseClient<Database>, sheetSnapshotNames: readonly string[], pinnedSnapshotIds: readonly string[]) {
  const names = [...new Set(sheetSnapshotNames)];
  const snapshots = names.length === 0 ? [] : await byChunks(names, "frozen levels", (chunk) => service.from("bank_snapshots").select("id, name, level_id").in("name", chunk).order("id"));
  const byId = new Map(snapshots.map((s) => [s.id, s]));
  const ids = new Set([...byId.keys(), ...pinnedSnapshotIds]);
  const items = ids.size === 0 ? [] : await byChunks(ids, "frozen topics", (chunk) => service.from("bank_snapshot_items")
    .select("snapshot_id, key, code:content->>code, sheets:content->sheets").eq("kind", "topic").in("snapshot_id", chunk).order("snapshot_id").order("key"));
  const keyByCode = new Map<string, string>();
  const sheetTopics: CheckSheetTopicRow[] = [];
  for (const t of items) {
    if (!isText(t.code) || !isText(t.key)) continue;
    keyByCode.set(`${t.snapshot_id}\u0000${t.code}`, t.key);
    const snapshot = byId.get(t.snapshot_id);
    if (!snapshot || !Array.isArray(t.sheets)) continue;
    for (const sheetId of t.sheets.filter(isText)) {
      sheetTopics.push({ snapshotId: snapshot.name, sheetId, levelId: snapshot.level_id, topicId: t.code, topicKey: t.key });
    }
  }
  return { sheetTopics, keyByCode };
}

export type PlacementCheckLoad = { ok: true; check: PlacementCheck } | { ok: false; reason: "unavailable" | "exclusions_unverified" };

export async function loadPlacementCheck(admin: AdminSession): Promise<PlacementCheckLoad> {
  const service = adminClient();
  if (!service) return { ok: false, reason: "unavailable" };
  const excluded = await readExcludedParentIds(admin);
  if (!excluded.ok) return { ok: false, reason: "exclusions_unverified" };
  const input = await readPlacementCheckInput({ session: admin.db, service }, excluded.ids);
  return { ok: true, check: buildPlacementCheck(input) };
}
