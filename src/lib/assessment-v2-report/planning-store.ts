import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toJson, type Database } from "@/lib/database";
import { childPlanAccess } from "@/lib/plan-access";
import { monitorProduct } from "@/lib/product-monitoring";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import type { LiveReportLevel, ReportPlanningInput, ReportPlanningStore } from "./planning";
import type { ReportStart, ReportTopic, Workbook1Plan } from "./workbook-plan";

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isTopic = (value: unknown): value is Record<string, unknown> & ReportTopic => isRecord(value) && isText(value.code) && isText(value.title);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const optionalText = (value: unknown): value is string | null => value === null || isText(value);

function isStart(value: unknown): value is ReportStart {
  return isRecord(value) && isTopic(value) && isText(value.levelId) && isText(value.levelName)
    && isCount(value.index) && isCount(value.total) && value.index <= value.total;
}

function readPlan(value: unknown): Workbook1Plan | null {
  if (value === null) return null;
  if (!isRecord(value) || !isText(value.snapshotHash) || !isStart(value.start) || !optionalText(value.region) || !optionalText(value.scenario)
    || !Array.isArray(value.topics) || !value.topics.every(isTopic) || value.topics[0]?.code !== value.start.code || !Array.isArray(value.books)) {
    throw new Error("v2 report plan: malformed plan");
  }
  const books: Workbook1Plan["books"] = [];
  for (const book of value.books) {
    if (!isRecord(book) || !Array.isArray(book.sheets) || book.sheets.length === 0) throw new Error("v2 report plan: missing sheets");
    const sheets: Workbook1Plan["books"][number]["sheets"] = [];
    for (const sheet of book.sheets) {
      if (!isRecord(sheet) || !isText(sheet.sheetId) || !isCount(sheet.attempt) || (sheet.startsDay !== undefined && sheet.startsDay !== true)) {
        throw new Error("v2 report plan: malformed sheet");
      }
      sheets.push({ sheetId: sheet.sheetId, attempt: sheet.attempt, ...(sheet.startsDay ? { startsDay: true } : {}) });
    }
    const volume = book.volume;
    if (volume === null) {
      books.push({ sheets, volume });
    } else if (isRecord(volume) && isCount(volume.days) && (volume.part === 1 || volume.part === 2)) {
      books.push({ sheets, volume: { days: volume.days, part: volume.part } });
    } else {
      throw new Error("v2 report plan: malformed volume");
    }
  }
  if (books.length === 0) throw new Error("v2 report plan: missing book");
  return { snapshotHash: value.snapshotHash, start: value.start, region: value.region, scenario: value.scenario, topics: value.topics, books };
}

async function liveReportLevels(db: Pick<SupabaseClient, "from">, bank: BankStore): Promise<LiveReportLevel[]> {
  const live = (await bank.readLevels()).filter(({ status }) => status === "live");
  const latest = await Promise.all(live.map(async (level) => {
    const snapshot = (await bank.readSnapshots(level.id)).at(-1);
    return snapshot ? { levelId: level.id, levelName: level.display_name, snapshotId: snapshot.id, hash: snapshot.content_hash } : null;
  }));
  const levels = latest.filter((level) => level !== null);
  if (levels.length === 0) return [];
  const { data, error } = await db.from("bank_snapshot_items").select("snapshot_id, content")
    .in("snapshot_id", levels.map(({ snapshotId }) => snapshotId)).eq("kind", "topic").order("snapshot_id").order("position").limit(1000);
  if (error || !Array.isArray(data) || data.length >= 1000) throw new Error("v2 report plan: live topics read");
  const bySnapshot = new Map<string, (ReportTopic & { sheets: string[] })[]>();
  for (const row of data) {
    const content: unknown = row.content;
    if (!isText(row.snapshot_id) || !isRecord(content) || !isTopic(content) || !Array.isArray(content.sheets) || !content.sheets.every(isText)) {
      throw new Error("v2 report plan: malformed live topic");
    }
    const topics = bySnapshot.get(row.snapshot_id) ?? [];
    topics.push({ code: content.code, title: content.title, sheets: content.sheets });
    bySnapshot.set(row.snapshot_id, topics);
  }
  return levels.map((level) => ({ ...level, topics: bySnapshot.get(level.snapshotId) ?? [] }));
}

export function supabaseReportPlanningStore(db: SupabaseClient<Database>, bank: BankStore): ReportPlanningStore {
  // This adapter owns the additive column until the migration is applied and database.types.ts is regenerated.
  const attempts: Pick<SupabaseClient, "from"> = db;
  const table = () => attempts.from("assessment_v2_attempts");
  const ownedAttempt = ({ attemptId, childId, parentId }: ReportPlanningInput) =>
    table().select("workbook_1_plan").eq("id", attemptId).eq("parent_id", parentId)
      .eq("child_id", childId).eq("status", "completed").maybeSingle();
  return {
    async state({ childId, parentId, attemptId }) {
      const [books, access, starts] = await Promise.all([
        db.from("workbooks").select("id").eq("child_id", childId).eq("parent_id", parentId).eq("generator", "v2").limit(1),
        childPlanAccess({ parentId, childId }, { db }),
        db.from("child_bank_state").select("level_id, start_sheet_id").eq("child_id", childId).eq("parent_id", parentId)
          .not("start_sheet_id", "is", null).neq("level_test_state", "passed").limit(2),
      ]);
      if (books.error || starts.error || access.reason === "read_failed") throw new Error("v2 report plan: enrolment read");
      const alreadyEnrolled = books.data.length > 0 || access.open;
      const [start, extra] = starts.data;
      if (extra && !alreadyEnrolled) throw new Error("v2 report plan: more than one open start");
      if (!start?.start_sheet_id) return { alreadyEnrolled, committed: null };

      const { data, error } = await attempts.from("assessment_v2_attempts").select("committed_start")
        .eq("id", attemptId).eq("child_id", childId).eq("parent_id", parentId).maybeSingle();
      if (error && error.code !== "42703") throw new Error("v2 report plan: start decision read");
      return { alreadyEnrolled, committed: { levelId: start.level_id, sheetId: start.start_sheet_id, fromAttempt: data?.committed_start === true } };
    },
    async planOnce(input, build) {
      const saved = async () => {
        const { data, error } = await ownedAttempt(input);
        if (error || !data) throw new Error("v2 report plan: read");
        return readPlan(data.workbook_1_plan);
      };
      const existing = await saved();
      if (existing) return { status: "ready", plan: existing };

      const now = Date.now();
      const claimedAt = new Date(now).toISOString();
      const expiredBefore = new Date(now - 60_000).toISOString();
      const { attemptId, parentId, childId } = input;
      const update = (patch: { workbook_1_plan_claimed_at: string | null; workbook_1_plan?: ReturnType<typeof toJson> }) =>
        table().update(patch).eq("id", attemptId).eq("parent_id", parentId).eq("child_id", childId)
          .eq("status", "completed").is("workbook_1_plan", null);
      const claim = await update({ workbook_1_plan_claimed_at: claimedAt })
        .or(`workbook_1_plan_claimed_at.is.null,workbook_1_plan_claimed_at.lt.${expiredBefore}`).select("id").maybeSingle();
      if (claim.error) throw new Error("v2 report plan: claim");
      if (!claim.data) {
        const winner = await saved();
        return winner ? { status: "ready", plan: winner } : { status: "busy" };
      }
      try {
        const plan = await build();
        if (!plan) return { status: "failed" };
        const write = await update({ workbook_1_plan: toJson(plan), workbook_1_plan_claimed_at: null })
          .eq("workbook_1_plan_claimed_at", claimedAt).select("id").maybeSingle();
        if (write.error) throw new Error("v2 report plan: write");
        if (write.data) return { status: "ready", plan };
        const winner = await saved();
        return winner ? { status: "ready", plan: winner } : { status: "busy" };
      } finally {
        // Also release after a failed build so the next report can try again. An expired owner cannot release a newer claim.
        await update({ workbook_1_plan_claimed_at: null }).eq("workbook_1_plan_claimed_at", claimedAt);
      }
    },
    liveLevels: () => liveReportLevels(db, bank),
    async snapshot(snapshotId) {
      const read = await readSnapshot(bank, snapshotId);
      if (!read.ok) throw new Error("v2 report plan: snapshot read");
      return read.snapshot;
    },
    async interests({ childId, parentId }) {
      const { data, error } = await db.from("children").select("interests").eq("id", childId).eq("parent_id", parentId).single();
      if (error) throw new Error("v2 report plan: interests read");
      return data.interests ?? [];
    },
    report: (event) => monitorProduct(event),
  };
}
