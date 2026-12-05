// Workbook 1 starts at the test's start topic (UNI-325, Assessment v2 spec UNI-305 part 7). A finished placement test
// gives a start level and topic ("3-7"); the first placement of a child with no workbook writes the child's start sheet,
// the first sheet of that topic in the live snapshot of its level, as a new child_bank_state row. The start is an input:
// position() still computes the queue from the start sheet and the marks, and nothing else is stored (ADR 0007).
//
// Nothing is written when the result is Clear (no start topic, so no Workbook 1), when the child has a v2 book or already
// has a start (an earlier placement, or the legacy map of UNI-264 for a child on v1 books), or when the child has v1
// books: a later test only makes a report and never moves the child. Workbook 1 then comes from makeBook, which plans one
// level's snapshot from the start sheet on, so it holds sheets of that level only and no sheet of a gap topic below the
// start. Like makeBook, only test families are written while v2 books are test-only.
import type { PlacementResult } from "@/lib/assessment-v2";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import type { ChildBankState } from "@/lib/workbook-v2-results/types";
import type { LevelSnapshot } from "./make-book";
import type { FamilyCheck } from "./types";

/** What the child already has: its workbooks of each generator and its rows of child_bank_state (by level). */
export interface ChildHistory { v1Books: number; v2Books: number; startLevels: readonly string[] }

/**
 * clear: the result has no start topic. has-v2-book / has-start / v1-child: a later test, which only makes a report.
 * no-topic: the start topic has no sheet in the level's snapshot (the result and the snapshot disagree).
 */
export type NoStart = "clear" | "has-v2-book" | "has-start" | "v1-child" | "no-topic";
export type StartDecision = { write: true; state: ChildBankState & { startSheetId: string } } | { write: false; reason: NoStart };

/**
 * The start a placement result writes for a child, from what the child already has and the snapshot of the start level.
 * Pure. The level is the level of the final start topic; the start sheet is the first sheet of that topic.
 */
export function workbookStart(childId: string, result: Pick<PlacementResult, "status" | "start">, history: ChildHistory, snapshot: Snapshot): StartDecision {
  const skip = noStart(result, history);
  if (skip !== null || result.start === null) return { write: false, reason: skip ?? "clear" };
  const { levelId, topicId } = result.start;
  const first = snapshot.level.id === levelId ? levelOrder(snapshot).find((sheet) => sheet.topic.code === topicId) : undefined;
  if (!first) return { write: false, reason: "no-topic" };
  return { write: true, state: { childId, levelId, startSheetId: first.id, levelTestState: "not-due", pagesRequest: "same" } };
}

/** Why a result writes no start whatever the snapshot holds, or null when it is the child's first placement. */
function noStart(result: Pick<PlacementResult, "status" | "start">, history: ChildHistory): NoStart | null {
  if (result.status === "clear" || result.start === null) return "clear";
  const write = startWrite(history, result.start.levelId);
  return write === "written" ? null : write === "exists" ? "has-start" : write;
}

export const START_WRITES = ["written", "exists", "has-start", "has-v2-book", "v1-child"] as const;
/** What the one write of a start found: it wrote the row, or why it wrote nothing. */
export type StartWrite = (typeof START_WRITES)[number];

/**
 * The first-start rule. The store applies it again in the same step as its insert, under a lock keyed by the child
 * (record_workbook_start, migration 20261205035842, applies the same rule in SQL), so two first placements of one child
 * cannot both write. A row of the child at the same level is "exists" (a retry), at another level "has-start".
 */
export function startWrite(history: ChildHistory, levelId: string): StartWrite {
  if (history.v2Books > 0) return "has-v2-book";
  if (history.startLevels.includes(levelId)) return "exists";
  if (history.startLevels.length > 0) return "has-start";
  if (history.v1Books > 0) return "v1-child";
  return "written";
}

/** What recordWorkbookStart reads and writes. The Supabase adapter is workbookStartStore (make-book-server.ts). */
export interface WorkbookStartStore {
  family(childId: string): Promise<FamilyCheck>;
  history(childId: string, parentId: string): Promise<ChildHistory>;
  /** The newest snapshot of a live level. */
  snapshot(levelId: string): Promise<LevelSnapshot>;
  /**
   * Checks startWrite on what the child has now and inserts the row when it says "written", as one atomic step per child.
   * Never an update, so a test that finishes twice, or after another, cannot move a start that is written, and two first
   * placements at different levels cannot give the child two open levels.
   */
  insertStart(parentId: string, state: ChildBankState & { startSheetId: string }): Promise<StartWrite>;
}

export type RecordStartResult =
  | { status: "written"; levelId: string; startSheetId: string }
  | { status: "skipped"; reason: NoStart | "exists" | "not-test-family" | "unknown-child" }
  | { status: "refused"; problem: string };

/** Writes the child's start from a finished placement result when it is the child's first placement, else nothing. */
export async function recordWorkbookStart(store: WorkbookStartStore, childId: string, result: Pick<PlacementResult, "status" | "start">): Promise<RecordStartResult> {
  if (result.status === "clear" || result.start === null) return { status: "skipped", reason: "clear" };
  const family = await store.family(childId);
  if (family.status === "unknown-child") return { status: "skipped", reason: "unknown-child" };
  if (family.status === "not-test") return { status: "skipped", reason: "not-test-family" };
  const history = await store.history(childId, family.parentId);
  const skip = noStart(result, history);
  if (skip !== null) return { status: "skipped", reason: skip };
  const read = await store.snapshot(result.start.levelId);
  if (!read.ok) return { status: "refused", problem: read.problem };
  const bank = validateSnapshot(read.snapshot);
  if (!bank.ok) return { status: "refused", problem: bank.problems.join(" ") };
  const decision = workbookStart(childId, result, history, bank.snapshot);
  if (!decision.write) return { status: "refused", problem: `The live snapshot of the level has no sheet of the start topic ${result.start.topicId}.` };
  const write = await store.insertStart(family.parentId, decision.state);
  if (write !== "written") return { status: "skipped", reason: write };
  return { status: "written", levelId: decision.state.levelId, startSheetId: decision.state.startSheetId };
}
