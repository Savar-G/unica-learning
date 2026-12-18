import { readTimeLogCapture, type TimeLogCapture, type TimeLogRange } from "@/lib/scan-marking-time-log";
import type { Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { LevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { levelTestPracticeEntries } from "@/lib/workbook-v2/assemble/level-test-practice";
import { markLevelTest, studiedTopicIds, type LevelTestInput, type LevelTestOutcome } from "@/lib/workbook-v2/assemble/level-test-result";
import { levelOrder, type QueueEntry } from "@/lib/workbook-v2/assemble/position";
import { childHistory } from "./progress";
import type { BookStore } from "./types";

export const LEVEL_TEST_MINUTES: TimeLogRange = { min: 1, max: 240 };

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
  practice: QueueEntry[];
  teamNotices: string[];
}

export interface LevelTestStore {
  result(childId: string, levelId: string, attempt: number): Promise<LevelTestRecord | null>;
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
  snapshot: Snapshot;
  levelConfig: LevelConfig;
  timeLog?: TimeLogCapture;
  struggleSheetIds: readonly string[];
  nextLevel: Pick<Snapshot, "level" | "sheets"> | null;
}

export type RecordLevelTestOutcome =
  | { status: "recorded" | "existing"; outcome: LevelTestOutcome; minutesTaken: number | null; missedTopicIds: string[]; practice: QueueEntry[]; teamNotices: string[] }
  | { status: "refused"; reason: string };

const answer = (status: "recorded" | "existing", r: LevelTestRecord): RecordLevelTestOutcome =>
  ({ status, outcome: r.outcome, minutesTaken: r.minutesTaken, missedTopicIds: r.missedTopicIds, practice: r.practice, teamNotices: r.teamNotices });

type Deps = { books: BookStore; tests: LevelTestStore };

async function applyOutcome(deps: Deps, childId: string, levelId: string, outcome: "pass" | "fail", nextLevel: RecordLevelTestInput["nextLevel"]): Promise<void> {
  const first = outcome === "pass" && nextLevel ? levelOrder(nextLevel)[0] : undefined;
  await deps.books.applyLevelTestState({
    childId, levelId, outcome,
    nextLevel: nextLevel && first ? { levelId: nextLevel.level.id, startSheetId: first.id } : null,
  });
}

export async function recordLevelTest(deps: Deps, input: RecordLevelTestInput): Promise<RecordLevelTestOutcome> {
  const levelId = input.snapshot.level.id;
  if (input.nextLevel && input.nextLevel.level.id === levelId) {
    return { status: "refused", reason: `The next level cannot be the same level ${JSON.stringify(levelId)}.` };
  }
  const kept = await deps.tests.result(input.childId, levelId, input.attempt);
  if (kept?.outcome === "pass" || kept?.outcome === "fail") {
    await applyOutcome(deps, input.childId, levelId, kept.outcome, input.nextLevel);
    return answer("existing", kept);
  }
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
      if (again.outcome === "pass" || again.outcome === "fail") await applyOutcome(deps, input.childId, levelId, again.outcome, input.nextLevel);
      return answer("existing", again);
    }
  }
  if (mark.outcome === "pass" || mark.outcome === "fail") await applyOutcome(deps, input.childId, levelId, mark.outcome, input.nextLevel);
  return answer("recorded", record);
}
