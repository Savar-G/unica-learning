import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { PlacementResult, TopicRef } from "@/lib/assessment-v2";
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";

export const LOWEST_SOLD_LEVEL = 3;

export function lowerStart(result: Pick<PlacementResult, "status" | "start">): TopicRef | null {
  if (result.status === "clear" || !result.start) return null;
  const level = topicCodeParts(result.start.topicId)?.levelName;
  const place = level ? ladderPosition(level) : null;
  return place !== null && place < LOWEST_SOLD_LEVEL ? result.start : null;
}

export interface LowerPlacement {
  levelId: string;
  levelName: string;
  live: boolean;
}

export interface NewestLower extends LowerPlacement { attemptId: string }

const isRow = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function storedResult(value: unknown): Pick<PlacementResult, "status" | "start"> {
  if (isRow(value) && (value.status === "placed" || value.status === "early-sign" || value.status === "clear")) {
    const { status, start } = value;
    if (status === "clear" && (start === null || start === undefined)) return { status, start: null };
    if (isRow(start) && typeof start.levelId === "string" && typeof start.topicId === "string") {
      const level = topicCodeParts(start.topicId)?.levelName;
      if (level && ladderPosition(level) !== null) return { status, start: { levelId: start.levelId, topicId: start.topicId } };
    }
  }
  throw new Error("lower placement: the newest result cannot be read");
}

export async function lowerPlacement(db: SupabaseClient<Database>, childId: string, signal?: AbortSignal): Promise<LowerPlacement | null> {
  const lower = await newestLower(db, childId, signal);
  return lower && { levelId: lower.levelId, levelName: lower.levelName, live: lower.live };
}

export async function newestLower(db: SupabaseClient<Database>, childId: string, signal?: AbortSignal): Promise<NewestLower | null> {
  const newest = db.from("assessment_v2_attempts").select("id, result").eq("child_id", childId).eq("status", "completed")
    .order("completed_at", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(1);
  const { data, error } = await (signal ? newest.abortSignal(signal) : newest);
  if (error || !Array.isArray(data)) throw new Error("lower placement: newest result read");
  if (data.length === 0) return null;
  const start = lowerStart(storedResult(data[0].result));
  if (!start) return null;
  const level = db.from("bank_levels").select("status").eq("id", start.levelId).limit(1);
  const read = await (signal ? level.abortSignal(signal) : level);
  if (read.error || !Array.isArray(read.data)) throw new Error("lower placement: level read");
  return { attemptId: data[0].id, levelId: start.levelId, levelName: topicCodeParts(start.topicId)!.levelName, live: read.data[0]?.status === "live" };
}

export function lowerPlacementProblem({ levelName, live }: Pick<LowerPlacement, "levelName" | "live">): string {
  const label = levelLabel(levelName);
  return live ? `This child was placed in ${label}. The older workbook maker can't make ${label} workbooks.`
    : `This child was placed in ${label}. ${label} workbooks aren't ready yet.`;
}

export const otherStartProblem = ({ levelName }: Pick<LowerPlacement, "levelName">): string =>
  `This child was placed in ${levelLabel(levelName)}, but their saved start is in another level. Check the start before making a workbook.`;
