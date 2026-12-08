// Families > Placement check (UNI-334): did the v2 placement test start each child in the right place? Pure: the server
// loader (admin-placement-check-server.ts) reads the rows, and this file compares the start the test chose with the
// child's first tries on the first week of Workbook 1. A child who masters almost every Week 1 sheet on the first try
// started too low; one who masters few started too high. Test and team families never count (D-313).
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";

/**
 * The bands, in percent of the marked Week 1 sheets mastered on the first try. From `startedRightMinPercent` to
 * `startedRightMaxPercent`, both included, the child started right; above it, too low; below it, too high.
 */
export const PLACEMENT_CHECK_BANDS = { startedRightMinPercent: 60, startedRightMaxPercent: 90 } as const;
/** The days of the first week of a book: a book runs Monday to Friday (DEFAULT_DAYS in level-config.ts is two weeks). */
export const WEEK_1_DAYS = 5;
/** A child needs this many marked Week 1 sheets before the page puts them in a band; until then they are waiting. */
export const MIN_MARKED_WEEK_1_SHEETS = 4;
/** A topic needs this many marked Week 1 sheets before its test questions are compared with it. */
export const MIN_MARKED_TOPIC_SHEETS = 1;

export interface PlacementCheckConfig {
  startedRightMinPercent: number;
  startedRightMaxPercent: number;
  week1Days: number;
  minMarkedSheets: number;
  minMarkedTopicSheets: number;
}

export const PLACEMENT_CHECK_CONFIG: PlacementCheckConfig = {
  ...PLACEMENT_CHECK_BANDS,
  week1Days: WEEK_1_DAYS,
  minMarkedSheets: MIN_MARKED_WEEK_1_SHEETS,
  minMarkedTopicSheets: MIN_MARKED_TOPIC_SHEETS,
};

/** started_right, too_high (mastered too few), too_low (mastered almost all), pending (not enough Week 1 marks yet). */
export const PLACEMENT_BANDS = ["started_right", "too_high", "too_low", "pending"] as const;
export type PlacementBand = (typeof PLACEMENT_BANDS)[number];

/** Why a child is pending: no Workbook 1 yet, or too few marked Week 1 sheets. */
export type PendingReason = "no_workbook" | "few_marks";

/**
 * The band of `mastered` first-try mastered sheets out of `marked` marked Week 1 sheets. Whole-number math, so 60% and
 * 90% sit exactly on the edges. Fewer than `minMarkedSheets` marked sheets is pending, never too high.
 */
export function placementBand(mastered: number, marked: number, config: PlacementCheckConfig = PLACEMENT_CHECK_CONFIG): PlacementBand {
  if (!Number.isSafeInteger(marked) || !Number.isSafeInteger(mastered) || marked <= 0 || marked < config.minMarkedSheets) return "pending";
  return bandOf(mastered, marked, config);
}

/** The band of a share with no minimum (a topic's own minimum is checked by the caller). */
function bandOf(mastered: number, marked: number, config: PlacementCheckConfig): Exclude<PlacementBand, "pending"> {
  const share = mastered * 100;
  if (share > config.startedRightMaxPercent * marked) return "too_low";
  if (share < config.startedRightMinPercent * marked) return "too_high";
  return "started_right";
}

/** A whole percent, or null with nothing marked. */
export const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part * 100) / whole) : null);

// The rows the loader reads. Every row names its family, so test families can be left out of each one.

export interface CheckChildRow { childId: string; parentId: string; name: string }
/** A finished v2 placement attempt. `start` is null for a Clear (past the top level): nothing to check. */
export interface CheckAttemptRow {
  attemptId: string;
  parentId: string;
  childId: string;
  completedAt: string;
  start: { levelId: string; topicId: string } | null;
  workingLevel: string | null;
}
/** One answer of a placement attempt: ids only, never the question's words. */
export interface CheckAnswerRow { attemptId: string; questionId: string; levelId: string; topicId: string; right: boolean }
/** A child's v2 Workbook 1 (workbooks: generator v2, number 1). */
export interface CheckWorkbookRow { workbookId: string; parentId: string; childId: string; createdAt: string }
/** One issued sheet attempt of a book (workbook_sheets). `snapshotId` is the frozen level's name. */
export interface CheckSheetRow { workbookId: string; parentId: string; childId: string; sheetId: string; attempt: number; day: number; snapshotId: string }
/** A stored sheet result (child_sheet_results). */
export interface CheckResultRow { workbookId: string; parentId: string; childId: string; sheetId: string; attempt: number; result: "mastered" | "repeat" | "unknown" }
/** The topic of a sheet in a frozen level, by the snapshot's name. `topicId` is the topic code, as the test names it ("3-11"). */
export interface CheckSheetTopicRow { snapshotId: string; sheetId: string; levelId: string; topicId: string }

export interface PlacementCheckInput {
  /** Test and team families (testAccountIds): left out of every count, row and question. */
  excludedParentIds: Iterable<string>;
  children: readonly CheckChildRow[];
  attempts: readonly CheckAttemptRow[];
  answers: readonly CheckAnswerRow[];
  workbooks: readonly CheckWorkbookRow[];
  sheets: readonly CheckSheetRow[];
  results: readonly CheckResultRow[];
  sheetTopics: readonly CheckSheetTopicRow[];
}

export interface ChildPlacementCheck {
  childId: string;
  parentId: string;
  name: string;
  attemptId: string;
  testedAt: string;
  start: { levelId: string; topicId: string };
  /** "Level 3", from the start topic's code; the level id when the code has none. */
  startLevel: string;
  workingLevel: string | null;
  workbookId: string | null;
  /** First-try Week 1 sheets issued in Workbook 1. */
  week1Sheets: number;
  /** Of those, the ones with a result (mastered or repeat). */
  marked: number;
  mastered: number;
  percent: number | null;
  band: PlacementBand;
  pending: PendingReason | null;
}

export interface LevelRollup {
  levelId: string;
  label: string;
  started_right: number;
  too_high: number;
  too_low: number;
  pending: number;
  total: number;
}

/** A test question whose answers disagree with the Workbook 1 marks on its topic. Ids only, never the question's words. */
export interface QuestionDisagreement {
  questionId: string;
  levelId: string;
  topicId: string;
  /** Children whose answer could be compared with their Week 1 marks on the topic. */
  compared: number;
  disagreements: number;
  /** Got it wrong, then mastered the topic's Week 1 sheets above the started-right band. */
  wrongButBreezed: number;
  /** Got it right, then mastered the topic's Week 1 sheets below the started-right band. */
  rightButStruggled: number;
  rate: number;
}

export interface PlacementCheck {
  config: PlacementCheckConfig;
  totals: Record<PlacementBand, number> & { children: number };
  levels: LevelRollup[];
  children: ChildPlacementCheck[];
  questions: QuestionDisagreement[];
}

const BAND_ORDER: Record<PlacementBand, number> = { too_high: 0, too_low: 1, started_right: 2, pending: 3 };
const key = (...parts: (string | number)[]) => parts.join("\u0000");
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The start level as the team reads it: from the topic code ("3-11" is Level 3), else the level id. */
function startLevelLabel(start: { levelId: string; topicId: string }): string {
  const parts = topicCodeParts(start.topicId);
  return parts ? levelLabel(parts.levelName) : start.levelId;
}

/** The ladder place of a level for sorting: from a topic code's level name; unknown levels last. */
function ladderOf(topicId: string): number {
  const parts = topicCodeParts(topicId);
  return (parts && ladderPosition(parts.levelName)) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * The attempt whose start Workbook 1 was built from: the newest finished attempt with a start that finished before the
 * book was made, else the newest one with a start.
 */
function chosenAttempt(attempts: readonly CheckAttemptRow[], book: CheckWorkbookRow | undefined): CheckAttemptRow | null {
  const started = attempts.filter((a) => a.start !== null).sort((a, b) => cmp(b.completedAt, a.completedAt) || cmp(a.attemptId, b.attemptId));
  if (book) {
    const before = started.find((a) => a.completedAt <= book.createdAt);
    if (before) return before;
  }
  return started[0] ?? null;
}

/** The whole check. Order-independent: every list is sorted on its own keys, whatever order the rows came in. */
export function buildPlacementCheck(input: PlacementCheckInput, config: PlacementCheckConfig = PLACEMENT_CHECK_CONFIG): PlacementCheck {
  const excluded = new Set(input.excludedParentIds);
  const real = <T extends { parentId: string }>(rows: readonly T[]) => rows.filter((r) => !excluded.has(r.parentId));

  const children = new Map(real(input.children).map((c) => [c.childId, c]));
  const attemptsByChild = new Map<string, CheckAttemptRow[]>();
  for (const a of real(input.attempts)) {
    if (!children.has(a.childId)) continue;
    attemptsByChild.set(a.childId, [...(attemptsByChild.get(a.childId) ?? []), a]);
  }
  // A child's Workbook 1: the oldest v2 book number 1 of that child and family (there is one; the oldest wins if not).
  const books = new Map<string, CheckWorkbookRow>();
  for (const w of [...real(input.workbooks)].sort((a, b) => cmp(a.createdAt, b.createdAt) || cmp(a.workbookId, b.workbookId))) {
    const child = children.get(w.childId);
    if (child && child.parentId === w.parentId && !books.has(w.childId)) books.set(w.childId, w);
  }
  const results = new Map(real(input.results).map((r) => [key(r.workbookId, r.sheetId, r.attempt), r]));
  const topics = new Map(input.sheetTopics.map((t) => [key(t.snapshotId, t.sheetId), t]));
  const sheetsByBook = new Map<string, CheckSheetRow[]>();
  for (const s of real(input.sheets)) {
    if (s.attempt !== 1 || s.day < 1 || s.day > config.week1Days) continue;
    sheetsByBook.set(s.workbookId, [...(sheetsByBook.get(s.workbookId) ?? []), s]);
  }
  const answersByAttempt = new Map<string, CheckAnswerRow[]>();
  for (const a of input.answers) answersByAttempt.set(a.attemptId, [...(answersByAttempt.get(a.attemptId) ?? []), a]);

  const rows: ChildPlacementCheck[] = [];
  const questions = new Map<string, QuestionDisagreement>();
  for (const [childId, attempts] of attemptsByChild) {
    const child = children.get(childId)!;
    const book = books.get(childId);
    const attempt = chosenAttempt(attempts.filter((a) => a.parentId === child.parentId), book);
    if (!attempt || !attempt.start) continue;
    const week1 = book && book.parentId === child.parentId ? (sheetsByBook.get(book.workbookId) ?? []).filter((s) => s.childId === childId && s.parentId === child.parentId) : [];
    let marked = 0, mastered = 0;
    // Per topic: the marked and mastered Week 1 sheets, by "level id, topic code".
    const byTopic = new Map<string, { marked: number; mastered: number }>();
    for (const s of week1) {
      const r = results.get(key(s.workbookId, s.sheetId, 1));
      if (!r || r.result === "unknown" || r.childId !== childId || r.parentId !== child.parentId) continue;
      marked += 1;
      if (r.result === "mastered") mastered += 1;
      const topic = topics.get(key(s.snapshotId, s.sheetId));
      if (!topic) continue;
      const t = byTopic.get(key(topic.levelId, topic.topicId)) ?? { marked: 0, mastered: 0 };
      t.marked += 1;
      if (r.result === "mastered") t.mastered += 1;
      byTopic.set(key(topic.levelId, topic.topicId), t);
    }
    const band = book ? placementBand(mastered, marked, config) : "pending";
    rows.push({
      childId, parentId: child.parentId, name: child.name, attemptId: attempt.attemptId, testedAt: attempt.completedAt,
      start: attempt.start, startLevel: startLevelLabel(attempt.start), workingLevel: attempt.workingLevel,
      workbookId: book?.workbookId ?? null, week1Sheets: week1.length, marked, mastered, percent: percentOf(mastered, marked),
      band, pending: band !== "pending" ? null : book ? "few_marks" : "no_workbook",
    });

    // The test's answers against the child's own Week 1 marks on the same topic.
    for (const answer of answersByAttempt.get(attempt.attemptId) ?? []) {
      const t = byTopic.get(key(answer.levelId, answer.topicId));
      if (!t || t.marked < config.minMarkedTopicSheets) continue;
      const topicBand = bandOf(t.mastered, t.marked, config);
      const q = questions.get(key(answer.levelId, answer.questionId)) ?? {
        questionId: answer.questionId, levelId: answer.levelId, topicId: answer.topicId, compared: 0, disagreements: 0, wrongButBreezed: 0, rightButStruggled: 0, rate: 0,
      };
      q.compared += 1;
      if (!answer.right && topicBand === "too_low") { q.disagreements += 1; q.wrongButBreezed += 1; }
      if (answer.right && topicBand === "too_high") { q.disagreements += 1; q.rightButStruggled += 1; }
      questions.set(key(answer.levelId, answer.questionId), q);
    }
  }

  rows.sort((a, b) => BAND_ORDER[a.band] - BAND_ORDER[b.band] || ladderOf(a.start.topicId) - ladderOf(b.start.topicId)
    || cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.childId, b.childId));

  const levels = new Map<string, LevelRollup>();
  const ladder = new Map<string, number>();
  for (const r of rows) {
    const level = levels.get(r.start.levelId) ?? { levelId: r.start.levelId, label: r.startLevel, started_right: 0, too_high: 0, too_low: 0, pending: 0, total: 0 };
    level[r.band] += 1;
    level.total += 1;
    levels.set(r.start.levelId, level);
    ladder.set(r.start.levelId, Math.min(ladder.get(r.start.levelId) ?? Number.MAX_SAFE_INTEGER, ladderOf(r.start.topicId)));
  }

  const totals = { children: rows.length, started_right: 0, too_high: 0, too_low: 0, pending: 0 };
  for (const r of rows) totals[r.band] += 1;

  return {
    config,
    totals,
    levels: [...levels.values()].sort((a, b) => ladder.get(a.levelId)! - ladder.get(b.levelId)! || cmp(a.levelId, b.levelId)),
    children: rows,
    questions: [...questions.values()]
      .filter((q) => q.disagreements > 0)
      .map((q) => ({ ...q, rate: percentOf(q.disagreements, q.compared) ?? 0 }))
      .sort((a, b) => b.disagreements - a.disagreements || b.rate - a.rate || ladderOf(a.topicId) - ladderOf(b.topicId)
        || cmp(a.levelId, b.levelId) || cmp(a.topicId, b.topicId) || cmp(a.questionId, b.questionId)),
  };
}

/** The band in the team's words. */
export const BAND_TEXT: Record<PlacementBand, string> = {
  started_right: "Started right",
  too_high: "Too high",
  too_low: "Too low",
  pending: "Waiting for Week 1 marks",
};

export const PENDING_TEXT: Record<PendingReason, string> = {
  no_workbook: "No Workbook 1 yet",
  few_marks: "Too few marked Week 1 sheets",
};
