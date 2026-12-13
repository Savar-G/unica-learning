// The result of a child's level test applied to the child (UNI-255, D-392). The engine marks the booklet
// (markLevelTest) and chooses the practice of a fail (levelTestPracticeEntries); this file reads the child's start sheet and
// history from the BookStore, reads the time taken from the booklet's time log, keeps the result in a LevelTestStore and
// writes the child's bank state: a pass closes the level and opens the next one at its first sheet, a fail marks the level
// failed, and an unknown result changes nothing.
//
// The LevelTestStore has only a memory adapter for now: the booklet is not yet stored or published through the v2 book job
// (docs/workbook-v2.md, "Not built yet"), so there is no workbook row for its result to belong to. Its table comes with that
// work; the bank state already has its table (child_bank_state) and both BookStore adapters.
import { readTimeLogCapture, type TimeLogCapture, type TimeLogRange } from "@/lib/scan-marking-time-log";
import type { Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { LevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { levelTestPracticeEntries } from "@/lib/workbook-v2/assemble/level-test-practice";
import { markLevelTest, studiedTopicIds, type LevelTestInput, type LevelTestOutcome } from "@/lib/workbook-v2/assemble/level-test-result";
import { levelOrder, type QueueEntry } from "@/lib/workbook-v2/assemble/position";
import { childHistory } from "./progress";
import type { BookStore } from "./types";

/** Plausible minutes for one sitting of the level test booklet: about 100 questions, with no time limit. */
export const LEVEL_TEST_MINUTES: TimeLogRange = { min: 1, max: 240 };

/** A level test result as it is kept: one for each attempt of the booklet of a level. */
export interface LevelTestRecord {
  childId: string;
  levelId: string;
  attempt: number;
  outcome: LevelTestOutcome;
  passPercent: number;
  total: number;
  marked: number;
  right: number;
  mistakes: number;
  minutesTaken: number | null;
  missedTopicIds: string[];
  /** The practice sheets of a fail (`levelTestPracticeEntries`): the retest waits for each of them. Empty otherwise. */
  practice: QueueEntry[];
  teamNotices: string[];
}

export interface LevelTestStore {
  result(childId: string, levelId: string, attempt: number): Promise<LevelTestRecord | null>;
  /** Keeps a result. A kept pass or fail stays as it is ("existing"); a kept unknown is replaced. */
  saveResult(record: LevelTestRecord): Promise<"saved" | "existing">;
}

export type MemoryLevelTestStore = LevelTestStore & { rows: LevelTestRecord[] };

export function memoryLevelTestStore(): MemoryLevelTestStore {
  const rows: LevelTestRecord[] = [];
  const at = (childId: string, levelId: string, attempt: number) => rows.findIndex((r) => r.childId === childId && r.levelId === levelId && r.attempt === attempt);
  return {
    rows,
    async result(childId, levelId, attempt) {
      const i = at(childId, levelId, attempt);
      return i >= 0 ? structuredClone(rows[i]) : null;
    },
    async saveResult(record) {
      const i = at(record.childId, record.levelId, record.attempt);
      if (i >= 0 && rows[i].outcome !== "unknown") return "existing";
      if (i >= 0) rows[i] = structuredClone(record); else rows.push(structuredClone(record));
      return "saved";
    },
  };
}

export interface RecordLevelTestInput extends Pick<LevelTestInput, "items" | "marks" | "groups" | "attempt"> {
  childId: string;
  /** The level of the test: its validated snapshot (its id names the child's bank state). */
  snapshot: Snapshot;
  levelConfig: LevelConfig;
  /** What the child wrote in the start and finish boxes of the booklet's first page. */
  timeLog?: TimeLogCapture;
  /** The sheets of the struggle list (struggle.ts), for the practice of a studied missed topic. */
  struggleSheetIds: readonly string[];
  /** The next level of the ladder, chosen by the caller (level-names.ts), or null after the last level. */
  nextLevel: Pick<Snapshot, "level" | "sheets"> | null;
}

export type RecordLevelTestOutcome =
  | { status: "recorded" | "existing"; outcome: LevelTestOutcome; minutesTaken: number | null; missedTopicIds: string[]; practice: QueueEntry[]; teamNotices: string[] }
  | { status: "refused"; reason: string };

const answer = (status: "recorded" | "existing", r: LevelTestRecord): RecordLevelTestOutcome =>
  ({ status, outcome: r.outcome, minutesTaken: r.minutesTaken, missedTopicIds: r.missedTopicIds, practice: r.practice, teamNotices: r.teamNotices });

type Deps = { books: BookStore; tests: LevelTestStore };

/**
 * The move of a pass: the level's bank state is passed, then the next level opens at its first sheet with the same pages
 * request, unless the child has a state there already. The passed level is written first, so the child never has two
 * open starts (child_bank_state_one_open_start). Each write is safe to make again.
 */
async function moveUp(deps: Deps, childId: string, levelId: string, nextLevel: RecordLevelTestInput["nextLevel"]): Promise<void> {
  const state = await deps.books.childState(childId, levelId);
  if (!state) return;
  if (state.levelTestState !== "passed") await deps.books.saveChildState({ ...state, levelTestState: "passed" });
  const first = nextLevel ? levelOrder(nextLevel)[0] : undefined;
  if (!nextLevel || !first || await deps.books.childState(childId, nextLevel.level.id)) return;
  await deps.books.saveChildState({ childId, levelId: nextLevel.level.id, startSheetId: first.id, levelTestState: "not-due", pagesRequest: state.pagesRequest });
}

/** Marks the level's bank state as failed when it is still open (never overwrites a passed level). */
async function markFailed(deps: Deps, childId: string, levelId: string): Promise<void> {
  const state = await deps.books.childState(childId, levelId);
  if (!state || state.levelTestState === "passed" || state.levelTestState === "failed") return;
  await deps.books.saveChildState({ ...state, levelTestState: "failed" });
}

/**
 * Marks a level test and applies it to the child. "pass": the result is kept, then the child moves up (`moveUp`); after
 * the last level, a notice for the team. "fail": the result is kept with the practice of its missed topics, then the
 * level's bank state is failed. "unknown": the result is kept with its time and a notice, and nothing else changes. The
 * same pass or fail again is "existing", and re-applies its bank-state write in case an earlier call was cut short.
 * Refused when the level is not open for the child, when its start sheet is not in the snapshot, or when `nextLevel` is
 * the same level.
 */
export async function recordLevelTest(deps: Deps, input: RecordLevelTestInput): Promise<RecordLevelTestOutcome> {
  const levelId = input.snapshot.level.id;
  if (input.nextLevel && input.nextLevel.level.id === levelId) {
    return { status: "refused", reason: `The next level cannot be the same level ${JSON.stringify(levelId)}.` };
  }
  const kept = await deps.tests.result(input.childId, levelId, input.attempt);
  if (kept?.outcome === "pass") await moveUp(deps, input.childId, levelId, input.nextLevel);
  else if (kept?.outcome === "fail") await markFailed(deps, input.childId, levelId);
  if (kept && kept.outcome !== "unknown") return answer("existing", kept);
  const state = await deps.books.childState(input.childId, levelId);
  if (!state) return { status: "refused", reason: `The child has no bank state in the level ${JSON.stringify(levelId)}.` };
  if (state.levelTestState === "passed") return { status: "refused", reason: `The level ${JSON.stringify(levelId)} is not open for the child: its level test is passed.` };
  if (state.startSheetId && !input.snapshot.sheets.has(state.startSheetId)) {
    return { status: "refused", reason: `The level ${JSON.stringify(levelId)} has no start sheet ${JSON.stringify(state.startSheetId)}.` };
  }

  const time = input.timeLog ? readTimeLogCapture(input.timeLog, LEVEL_TEST_MINUTES) : null;
  const mark = markLevelTest({
    items: input.items, marks: input.marks, groups: input.groups, attempt: input.attempt, levelConfig: input.levelConfig,
    studiedTopicIds: studiedTopicIds(input.snapshot, state.startSheetId ?? undefined), minutesTaken: time?.minutes ?? null,
  });
  if (!mark.ok) return { status: "refused", reason: mark.problems.join(" ") };
  const teamNotices = [
    ...(time?.minutes == null ? [`The level test (attempt ${input.attempt}): the start and finish time could not be read, so no time taken is kept.`] : []),
    ...mark.teamNotices,
  ];

  let practice: QueueEntry[] = [];
  if (mark.outcome === "fail") {
    const { issued } = await childHistory(deps.books, input.childId, input.snapshot);
    const entries = levelTestPracticeEntries({ mark, snapshot: input.snapshot, issued, struggleSheetIds: input.struggleSheetIds, levelConfig: input.levelConfig });
    if (typeof entries[0] === "string") return { status: "refused", reason: (entries as string[]).join(" ") };
    practice = entries as QueueEntry[];
    if (practice.length === 0) teamNotices.push(`The level test (attempt ${input.attempt}) failed and missed no topic by the topic bars: no practice, and the fresh retest is due at once.`);
  }
  const next = mark.outcome === "pass" && input.nextLevel ? levelOrder(input.nextLevel)[0] : undefined;
  if (mark.outcome === "pass" && !next) {
    teamNotices.push(input.nextLevel
      ? `The next level (${JSON.stringify(input.nextLevel.level.id)}) has no sheet: the child passed ${JSON.stringify(levelId)} and has no level to move up to.`
      : `The child passed the level test of the last level (${JSON.stringify(levelId)}): there is no next level to move up to.`);
  }

  const record: LevelTestRecord = {
    childId: input.childId, levelId, attempt: input.attempt, outcome: mark.outcome, passPercent: mark.passPercent, total: mark.total, marked: mark.marked,
    right: mark.right, mistakes: mark.mistakes, minutesTaken: mark.minutesTaken, missedTopicIds: mark.missedTopicIds, practice, teamNotices,
  };
  if (await deps.tests.saveResult(record) === "existing") {
    const again = await deps.tests.result(input.childId, levelId, input.attempt);
    if (again) {
      if (again.outcome === "pass") await moveUp(deps, input.childId, levelId, input.nextLevel);
      else if (again.outcome === "fail") await markFailed(deps, input.childId, levelId);
      return answer("existing", again);
    }
  }
  if (mark.outcome === "pass") await moveUp(deps, input.childId, levelId, input.nextLevel);
  else if (mark.outcome === "fail") await markFailed(deps, input.childId, levelId);
  return answer("recorded", record);
}
