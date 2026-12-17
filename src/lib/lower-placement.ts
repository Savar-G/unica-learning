// "Is this child's newest finished placement in Level 2?" (UNI-383). One check for every path that sells, plans or makes
// a workbook. Workbooks start at Level 3, and the older (v1) maker can never make one below it, so a child placed lower
// waits for the Level 2 workbooks and must not be sold or sent a higher book, whatever an earlier test, a saved start or
// an older report says. Nothing here changes a start, a plan, a card or billing.
//
// No "server-only": the workbook worker (plain Node) asks it too. Every read that fails throws, and every caller must
// refuse when it throws.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { PlacementResult, TopicRef } from "@/lib/assessment-v2";
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";

/** The lowest level the older workbook maker, and every book sold today, can be in. */
export const LOWEST_SOLD_LEVEL = 3;

/** The start of a result below the levels workbooks are sold in, or null. Clear has no start. */
export function lowerStart(result: Pick<PlacementResult, "status" | "start">): TopicRef | null {
  if (result.status === "clear" || !result.start) return null;
  const level = topicCodeParts(result.start.topicId)?.levelName;
  const place = level ? ladderPosition(level) : null;
  return place !== null && place < LOWEST_SOLD_LEVEL ? result.start : null;
}

export interface LowerPlacement {
  levelId: string;
  /** "2". */
  levelName: string;
  /** Workbooks of that level can be made: its bank level is live, not only frozen for the placement test. */
  live: boolean;
}

/** The same answer with the test it comes from, which is also the id of that test's report. */
export interface NewestLower extends LowerPlacement { attemptId: string }

const isRow = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A stored result's status and start. Throws on a row it cannot read, so no path sells on a guess. */
function storedResult(value: unknown): Pick<PlacementResult, "status" | "start"> {
  if (isRow(value) && (value.status === "placed" || value.status === "early-sign" || value.status === "clear")) {
    const { status, start } = value;
    // Only a Clear has no start. A start whose level cannot be told is not taken for a higher one.
    if (status === "clear" && (start === null || start === undefined)) return { status, start: null };
    if (isRow(start) && typeof start.levelId === "string" && typeof start.topicId === "string") {
      const level = topicCodeParts(start.topicId)?.levelName;
      if (level && ladderPosition(level) !== null) return { status, start: { levelId: start.levelId, topicId: start.topicId } };
    }
  }
  throw new Error("lower placement: the newest result cannot be read");
}

/**
 * The child's newest finished placement when it is below the levels sold, else null. A check-in (report only) counts:
 * it is the newest thing we know about the child. A child with no finished v2 test has none.
 */
export async function lowerPlacement(db: SupabaseClient<Database>, childId: string, signal?: AbortSignal): Promise<LowerPlacement | null> {
  const lower = await newestLower(db, childId, { signal });
  return lower && { levelId: lower.levelId, levelName: lower.levelName, live: lower.live };
}

/** lowerPlacement with the id of the newest test, for an older report that points to it. */
export async function newestLower(
  db: SupabaseClient<Database>, childId: string,
  { signal, parentId, requireDraft = false }: { signal?: AbortSignal; parentId?: string; requireDraft?: boolean } = {},
): Promise<NewestLower | null> {
  const attempts = db.from("assessment_v2_attempts").select("id, result").eq("child_id", childId).eq("status", "completed");
  const newest = (parentId ? attempts.eq("parent_id", parentId) : attempts)
    .order("completed_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(1);
  const { data, error } = await (signal ? newest.abortSignal(signal) : newest);
  if (error || !Array.isArray(data)) throw new Error("lower placement: newest result read");
  if (data.length === 0) return null;
  const start = lowerStart(storedResult(data[0].result));
  if (!start) return null;
  const level = db.from("bank_levels").select("status").eq("id", start.levelId).limit(1);
  const read = await (signal ? level.abortSignal(signal) : level);
  if (read.error || !Array.isArray(read.data)) throw new Error("lower placement: level read");
  if (requireDraft && read.data[0]?.status !== "draft") return null;
  return { attemptId: data[0].id, levelId: start.levelId, levelName: topicCodeParts(start.topicId)!.levelName, live: read.data[0]?.status === "live" };
}

/** Why the older workbook maker refuses this child, for staff. It can never make a book below Level 3. */
export function lowerPlacementProblem({ levelName, live }: Pick<LowerPlacement, "levelName" | "live">): string {
  const label = levelLabel(levelName);
  return live ? `This child was placed in ${label}. The older workbook maker can't make ${label} workbooks.`
    : `This child was placed in ${label}. ${label} workbooks aren't ready yet.`;
}

/** Why a child whose saved start is in another level gets no book once the placed level's workbooks are ready. */
export const otherStartProblem = ({ levelName }: Pick<LowerPlacement, "levelName">): string =>
  `This child was placed in ${levelLabel(levelName)}, but their saved start is in another level. Check the start before making a workbook.`;
