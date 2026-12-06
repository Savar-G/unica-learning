import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toJson, type Database } from "@/lib/database";
import { childPlanAccess } from "@/lib/plan-access";
import { monitorProduct } from "@/lib/product-monitoring";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import type { LiveReportLevel, ReportPlanningStore } from "./planning";
import type { ReportStart, ReportTopic, Workbook1Plan } from "./workbook-plan";

const isText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isTopic = (value: unknown): value is Record<string, unknown> & ReportTopic => isRecord(value) && isText(value.code) && isText(value.title);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const optionalText = (value: unknown): value is string | null => value === null || isText(value);

function isStart(value: unknown): value is ReportStart {
  return isRecord(value) && isTopic(value) && isText(value.levelId) && isText(value.levelName)
    && isCount(value.index) && isCount(value.total) && value.index <= value.total;
}

function readPlan(value: unknown): Workbook1Plan | null {
  if (!isRecord(value) || !isText(value.snapshotHash) || !isStart(value.start) || !optionalText(value.region) || !optionalText(value.scenario)
    || !Array.isArray(value.topics) || !value.topics.every(isTopic) || value.topics[0]?.code !== value.start.code || !Array.isArray(value.books)) {
    return null;
  }
  const books: Workbook1Plan["books"] = [];
  for (const book of value.books) {
    if (!isRecord(book) || !Array.isArray(book.sheets) || book.sheets.length === 0) return null;
    const sheets: Workbook1Plan["books"][number]["sheets"] = [];
    for (const sheet of book.sheets) {
      if (!isRecord(sheet) || !isText(sheet.sheetId) || !isCount(sheet.attempt) || (sheet.startsDay !== undefined && sheet.startsDay !== true)) {
        return null;
      }
      sheets.push({ sheetId: sheet.sheetId, attempt: sheet.attempt, ...(sheet.startsDay ? { startsDay: true } : {}) });
    }
    const volume = book.volume;
    if (volume === null) {
      books.push({ sheets, volume });
    } else if (isRecord(volume) && isCount(volume.days) && (volume.part === 1 || volume.part === 2)) {
      books.push({ sheets, volume: { days: volume.days, part: volume.part } });
    } else {
      return null;
    }
  }
  if (books.length === 0) return null;
  return { snapshotHash: value.snapshotHash, start: value.start, region: value.region, scenario: value.scenario, topics: value.topics, books };
}

async function liveReportLevels(db: SupabaseClient<Database>, bank: BankStore): Promise<LiveReportLevel[]> {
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
  const table = () => db.from("assessment_v2_attempts");
  return {
    async state({ childId, parentId, attemptId, result }) {
      const savedCards = () => db.from("card_setups").select("id").eq("child_id", childId)
        .eq("parent_id", parentId).not("card_saved_at", "is", null).limit(1);
      // Before R7 adds checkout_version, every saved setup uses the legacy path.
      const pendingLegacy = async () => {
        const versioned = await savedCards().or("checkout_version.is.null,checkout_version.neq.v2");
        return versioned.error?.code === "42703" ? savedCards() : versioned;
      };
      const [books, card, access] = await Promise.all([
        db.from("workbooks").select("generator").eq("child_id", childId).eq("parent_id", parentId).order("generator", { ascending: false }).limit(1),
        pendingLegacy(),
        childPlanAccess({ parentId, childId }, { db }),
      ]);
      if (books.error || card.error || access.reason === "read_failed") throw new Error("v2 report plan: enrolment read");
      if (books.data[0]?.generator === "v2") return { enrolment: "v2-book", committed: null };
      if (books.data.length > 0 || card.data.length > 0 || access.open) return { enrolment: "existing", committed: null };

      if (result.status === "clear") return { enrolment: "none", committed: null };

      // level_id is the remaining part of this table's primary key for a single child.
      const { data: starts, error: startError } = await db.from("child_bank_state").select("level_id, start_sheet_id")
        .eq("child_id", childId).eq("parent_id", parentId).not("start_sheet_id", "is", null)
        .neq("level_test_state", "passed").order("created_at").order("level_id").limit(1);
      if (startError) throw new Error("v2 report plan: start read");
      const [start] = starts;
      if (!start?.start_sheet_id) return { enrolment: "none", committed: null };

      const { data, error } = await table().select("committed_start")
        .eq("id", attemptId).eq("child_id", childId).eq("parent_id", parentId).eq("status", "completed").maybeSingle();
      if (error || !data) throw new Error("v2 report plan: start decision read");
      return { enrolment: "none", committed: { levelId: start.level_id, sheetId: start.start_sheet_id, fromAttempt: data.committed_start === true } };
    },
    async planOnce({ attemptId, parentId, childId }, build) {
      const owned = () => table().select("workbook_1_plan").eq("id", attemptId).eq("parent_id", parentId)
        .eq("child_id", childId).eq("status", "completed").maybeSingle();
      const saved = async () => {
        const { data, error } = await owned();
        if (error || !data) throw new Error("v2 report plan: read");
        return data.workbook_1_plan;
      };
      const previous = await saved();
      const existing = readPlan(previous);
      if (existing) return { status: "ready", plan: existing };
      if (previous !== null) monitorProduct("report_plan_failed");

      const { data: claimedAt, error } = await db.rpc("claim_report_workbook_1_plan", {
        p_attempt: attemptId, p_parent: parentId, p_child: childId,
        ...(previous === null ? {} : { p_previous: previous }),
      });
      if (error) throw new Error("v2 report plan: claim");

      const readWinner = async () => {
        const winner = readPlan(await saved());
        return winner ? { status: "ready", plan: winner } as const : { status: "busy" } as const;
      };
      if (!claimedAt) return readWinner();

      const update = (patch: { workbook_1_plan_claimed_at: null; workbook_1_plan?: ReturnType<typeof toJson> }) =>
        table().update(patch).eq("id", attemptId).eq("parent_id", parentId).eq("child_id", childId)
          .eq("status", "completed").is("workbook_1_plan", null).eq("workbook_1_plan_claimed_at", claimedAt);
      try {
        const plan = await build();
        if (!plan) return { status: "failed" };
        const write = await update({ workbook_1_plan: toJson(plan), workbook_1_plan_claimed_at: null }).select("id").maybeSingle();
        if (write.error) throw new Error("v2 report plan: write");
        if (write.data) return { status: "ready", plan };
        return readWinner();
      } finally {
        // Release after a failed build so the next report can try again. An expired owner cannot release a newer claim.
        await update({ workbook_1_plan_claimed_at: null });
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
