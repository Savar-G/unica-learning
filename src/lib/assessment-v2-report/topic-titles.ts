import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlacementResult } from "@/lib/assessment-v2";
import type { Database } from "@/lib/database";
import type { PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { reportTopicLabel } from "./topic-labels";

export type V2TopicTitleReader = (snapshotIds: readonly string[]) => Promise<Record<string, string>>;
const isRec = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null => typeof value === "string" && value.trim() !== "" ? value : null;

/** Pinned snapshots for the start and gaps, plus checked topics on the redesigned report. */
export function titledSnapshotIds(result: PlacementResult, pins: readonly PinnedLevel[], allAsked = false): string[] {
  const levels = new Set([result.start, ...result.gapTopics.flatMap((gap) => (gap.source === "builds-on" ? [gap, gap.explains] : [gap]))].flatMap((topic) => (topic ? [topic.levelId] : [])));
  if (allAsked) for (const topic of result.topicStates) levels.add(topic.levelId);
  return pins.filter((pin) => levels.has(pin.levelId)).map((pin) => pin.snapshotId);
}

const addTitle = (titles: Record<string, string>, topic: unknown) => {
  const [code, title] = isRec(topic) ? [textOf(topic.code), textOf(topic.title)] : [null, null];
  if (code && title) titles[code] = reportTopicLabel(code, title);
};

/**
 * Topic code to title, from whole pinned snapshots. A topic with no title is left out so the view can omit its sentence.
 * A pinned snapshot that is missing, damaged or has no topic list makes the report unavailable.
 */
export function bankTopicTitles(bankStore: BankStore): V2TopicTitleReader {
  return async (snapshotIds) => {
    const titles: Record<string, string> = {};
    const reads = await Promise.all(snapshotIds.map((id) => readSnapshot(bankStore, id)));
    for (const [i, read] of reads.entries()) {
      if (!read.ok) throw new Error(`v2 report: pinned snapshot ${snapshotIds[i]} could not be read: ${read.problem}`);
      if (!Array.isArray(read.snapshot.topics)) throw new Error(`v2 report: pinned snapshot ${snapshotIds[i]} has no topic list`);
      for (const topic of read.snapshot.topics) addTitle(titles, topic);
    }
    return titles;
  };
}

/** A level has at most 20 topics, so the topic rows of the few titled snapshots stay far below PostgREST's 1,000-row cap. */
const TOPIC_ROWS_MAX = 1000;

/**
 * Topic code to title from only the topic rows of the pinned snapshots, in one query. A failed query, a page at the row
 * cap, or a snapshot with no topic rows throws, as bankTopicTitles does.
 */
export function supabaseTopicTitles(db: SupabaseClient<Database>): V2TopicTitleReader {
  return async (snapshotIds) => {
    if (snapshotIds.length === 0) return {};
    const { data, error } = await db.from("bank_snapshot_items").select("snapshot_id, code:content->>code, title:content->>title")
      .in("snapshot_id", [...snapshotIds]).eq("kind", "topic").order("snapshot_id").order("position").range(0, TOPIC_ROWS_MAX - 1);
    if (error) throw new Error(`v2 report topic titles: ${error.message}`);
    const rows: unknown[] = Array.isArray(data) ? data : [];
    if (rows.length >= TOPIC_ROWS_MAX) throw new Error("v2 report topic titles: too many topic rows");
    const titles: Record<string, string> = {};
    const seen = new Set<unknown>();
    for (const row of rows) {
      if (!isRec(row)) throw new Error("v2 report topic titles: a row is malformed");
      seen.add(row.snapshot_id);
      addTitle(titles, row);
    }
    const missing = snapshotIds.filter((id) => !seen.has(id));
    if (missing.length > 0) throw new Error(`v2 report: pinned snapshot ${missing.join(", ")} has no topic list`);
    return titles;
  };
}
