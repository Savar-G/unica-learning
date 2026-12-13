// The practice after a failed level test and the fresh retest after it (UNI-255, UNI-168, D-392). A failed test practises
// each missed topic: a studied topic's struggle sheets again as repeats (its last sheets when none struggled), a topic below
// the start sheet with its last (harder) sheets, never issued before. Once every practice sheet has a mastered result, the
// child takes a fresh full level test: the same booklet at its next attempt, so new numbers. Pure, with no decision on a
// level: the place of a sheet in the snapshot and the numbers of the config decide.
import { validateSnapshot, type Snapshot, type SnapshotSheet, type TemplateLibrary } from "../bank/snapshot";
import type { BookHistory } from "../build/book-history";
import { TEMPLATES } from "../layout/templates";
import { SHAPES, type ShapeLibrary } from "../shapes";
import { readLevelConfig, readTestMarking, type LevelConfig, type ReadLevelConfig } from "./level-config";
import type { LevelTestResult } from "./level-test-result";
import { MAX_SHEETS } from "./plan-book";
import { levelOrder, type ChildPosition, type IssuedSheet, type PositionOutcome, type QueueEntry, type SheetResultRecord } from "./position";
import { evenBookSheets, pacedBook, planLevelEnd, testBookletDue, type LevelEndInput, type LevelEndPlan, type PacedBook } from "./test-booklet";

type FailedMark = Pick<LevelTestResult, "outcome" | "attempt" | "topics">;

export interface PracticeEntriesInput {
  /** The mark of the level test (`markLevelTest`): only a fail has practice. */
  mark: FailedMark;
  snapshot: { sheets: ReadonlyMap<string, Pick<SnapshotSheet, "id" | "topic">> };
  /** Every issued attempt of the level's sheets, for the next attempt of each practice sheet. */
  issued: readonly Pick<IssuedSheet, "sheetId" | "attempt">[];
  /** The sheets of the struggle list (workbook-v2-results/struggle.ts). */
  struggleSheetIds: readonly string[];
  /** The number of last sheets a missed topic practises (`readTestMarking`). */
  levelConfig: LevelConfig;
}

/**
 * The practice sheets of a failed level test, each at its next attempt (new numbers): for each missed topic, in the order
 * of the level, a studied topic's sheets on the struggle list, or its last `practiceSheetsPerTopic` sheets when none of them
 * struggled (it passed them, then slipped on the test); a topic below the start sheet its last `practiceSheetsPerTopic`
 * sheets (D-392). Repeats come first, then the sheets never issued, each part in the order of the level, as the level
 * check of each book wants. Every problem, when the test did not fail.
 */
export function levelTestPracticeEntries(input: PracticeEntriesInput): QueueEntry[] | string[] {
  if (input.mark.outcome !== "fail") return [`Only a failed level test has practice, and this one is ${input.mark.outcome === "pass" ? "a pass" : "unknown"}.`];
  const config = readTestMarking(input.levelConfig);
  if (!config.ok) return config.problems;
  const order = levelOrder(input.snapshot);
  const struggled = new Set(input.struggleSheetIds);
  const chosen = new Set<string>();
  for (const { topic, studied, missed } of input.mark.topics) {
    if (!missed) continue;
    const own = order.filter((sheet) => sheet.topic.id === topic.id).map((sheet) => sheet.id);
    const repeats = studied ? own.filter((sheetId) => struggled.has(sheetId)) : [];
    for (const sheetId of repeats.length > 0 ? repeats : own.slice(-config.marking.practiceSheetsPerTopic)) chosen.add(sheetId);
  }
  const entries = order.filter((sheet) => chosen.has(sheet.id)).map((sheet): QueueEntry => {
    const attempt = Math.max(0, ...input.issued.filter((s) => s.sheetId === sheet.id).map((s) => s.attempt)) + 1;
    return { sheetId: sheet.id, attempt, reason: attempt === 1 ? "new" : "repeat" };
  });
  return [...entries.filter((e) => e.reason === "repeat"), ...entries.filter((e) => e.reason === "new")];
}

/** One book slot for the practice of a failed level test: its id, QR text for each page, and optional history. */
export interface PracticeBookSpec { bookId: string; qrTokens: readonly string[]; history?: BookHistory }

export interface LevelTestPracticeInput extends Omit<PracticeEntriesInput, "snapshot"> {
  childId: string;
  /** The JSON of the level's snapshot. */
  snapshot: unknown;
  /** The child's position in the level (`position`): the practice-only sheet that evens an odd book comes from it. */
  position: PositionOutcome;
  /** One practice book, or several in order when the practice exceeds MAX_SHEETS (58) sheets. */
  practice: PracticeBookSpec | readonly PracticeBookSpec[];
  region?: string;
  scenario?: string;
}

export type LevelTestPracticePlan =
  | {
    ok: true;
    /** The practice sheets (`levelTestPracticeEntries`), without a practice-only sheet: the retest waits for each of them. */
    entries: QueueEntry[];
    /** All planned practice books in order (one when <= MAX_SHEETS, split evenly when larger). Empty when no topic was missed. */
    books: PacedBook[];
    /** The first practice book for `buildBook`, or null when the test missed no topic. */
    practice: PacedBook | null;
    teamNotices: string[];
  }
  | { ok: false; problems: string[] };

/**
 * Splits a practice sheet list into balanced chunks that each fit in one whole book (at most MAX_SHEETS sheets, even).
 * Every chunk before the last has an even number of sheets; only the last chunk can be odd (to be evened with one
 * practice-only sheet).
 */
export function splitPracticeChunks(entries: readonly QueueEntry[]): QueueEntry[][] {
  if (entries.length === 0) return [];
  const evenTotal = entries.length + (entries.length % 2);
  const count = Math.ceil(evenTotal / MAX_SHEETS);
  if (count === 1) return [[...entries]];
  const pairs = evenTotal / 2;
  const basePairs = Math.floor(pairs / count);
  const extra = pairs % count;
  const chunks: QueueEntry[][] = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    const target = 2 * (basePairs + (i < extra ? 1 : 0));
    const take = i === count - 1 ? entries.length - offset : target;
    chunks.push(entries.slice(offset, offset + take));
    offset += take;
  }
  return chunks;
}

/**
 * The book(s) of a failed level test's practice (`levelTestPracticeEntries`) at the level's pace, each a whole book that
 * the three checks of each book judge: plans over MAX_SHEETS split into balanced books, and an odd final chunk adds one
 * practice-only sheet as its last sheet (UNI-328). A failed test that missed no topic by the bars of the config has no
 * practice, and a notice for the team: its retest is due at once.
 */
export function planLevelTestPractice(input: LevelTestPracticeInput, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES): LevelTestPracticePlan {
  const pace = readLevelConfig(input.levelConfig);
  if (!pace.ok) return pace;
  if (!input.position.ok) return input.position;
  const bank = validateSnapshot(input.snapshot, shapes, templates);
  if (!bank.ok) return bank;
  const entries = levelTestPracticeEntries({ ...input, snapshot: bank.snapshot });
  if (typeof entries[0] === "string") return { ok: false, problems: entries as string[] };
  const plan = entries as QueueEntry[];
  if (plan.length === 0) {
    return { ok: true, entries: [], books: [], practice: null, teamNotices: [`The level test (attempt ${input.mark.attempt}) failed and missed no topic by the topic bars: no practice, and the fresh retest is due at once.`] };
  }
  const made = practiceBooks(input, bank.snapshot, plan, pace.config);
  return made.ok ? { ok: true, entries: plan, books: made.books, practice: made.books[0] ?? null, teamNotices: [] } : made;
}

/** One or more paced books of practice entries, each <= MAX_SHEETS and evened with a practice-only sheet if odd. */
function practiceBooks(input: LevelTestPracticeInput, snapshot: Snapshot, plan: QueueEntry[], pace: ReadLevelConfig) {
  const chunks = splitPracticeChunks(plan);
  const specs = Array.isArray(input.practice) ? input.practice : [input.practice];
  if (specs.length < chunks.length) {
    const sizes = chunks.map((chunk) => 2 * (chunk.length + (chunk.length % 2))).join(", ");
    return { ok: false as const, problems: [`The practice of the failed level test has ${plan.length} sheets and needs ${chunks.length} books (${sizes} pages), and ${specs.length} ${specs.length === 1 ? "book was" : "books were"} given.`] };
  }
  const usedIds = new Set<string>();
  const plannedIds = new Set(plan.map((entry) => entry.sheetId));
  const basePosition = input.position as ChildPosition;
  // Exclude sheets already planned in any book of this multi-book plan so padding in the last book never reuses an attempt.
  const paddingPosition: ChildPosition = {
    ...basePosition,
    practice: basePosition.practice?.filter((candidate) => !plannedIds.has(candidate.sheetId)),
  };
  const shared = { childId: input.childId, ...(input.region === undefined ? {} : { region: input.region }), ...(input.scenario === undefined ? {} : { scenario: input.scenario }) };
  const books: PacedBook[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const spec = specs[i];
    if (usedIds.has(spec.bookId)) return { ok: false as const, problems: [`The practice books repeat book id ${JSON.stringify(spec.bookId)}.`] };
    usedIds.add(spec.bookId);
    const queue = evenBookSheets(paddingPosition, chunks[i], "The practice of the failed level test");
    if (typeof queue[0] === "string") return { ok: false as const, problems: queue as string[] };
    const built = pacedBook(shared, spec, input.snapshot, snapshot, queue as QueueEntry[], pace);
    if (!built.ok) return built;
    books.push(built.book);
  }
  return { ok: true as const, books };
}

/** Where the practice of a failed level test stands. */
export interface PracticeProgress {
  /** The practice sheets with a mastered result at or after their practice attempt. */
  done: string[];
  /** The practice sheets to print: never issued at their practice attempt, or failed there (at their next attempt). */
  due: QueueEntry[];
  /** The practice sheets printed at or after their practice attempt with no result yet. */
  waiting: { sheetId: string; attempt: number }[];
}

/**
 * Where each practice sheet of a failed level test stands: its latest attempt at or after its practice attempt that is not
 * practice-only decides, as a sheet of the position. Mastered is done; a fail is due again at its next attempt; no result
 * waits for its marks. A sheet not yet issued at its practice attempt is due as planned.
 */
export function practiceProgress(plan: readonly QueueEntry[], issued: readonly Pick<IssuedSheet, "sheetId" | "attempt" | "reason">[], results: readonly Pick<SheetResultRecord, "sheetId" | "attempt" | "result">[]): PracticeProgress {
  const progress: PracticeProgress = { done: [], due: [], waiting: [] };
  for (const entry of plan) {
    const every = issued.filter((s) => s.sheetId === entry.sheetId);
    const latest = every.filter((s) => s.attempt >= entry.attempt && s.reason !== "practice").sort((a, b) => a.attempt - b.attempt).at(-1);
    if (!latest) {
      progress.due.push({ ...entry });
      continue;
    }
    const result = results.find((r) => r.sheetId === entry.sheetId && r.attempt === latest.attempt)?.result;
    if (result === "mastered") progress.done.push(entry.sheetId);
    else if (result === "repeat") progress.due.push({ sheetId: entry.sheetId, attempt: Math.max(...every.map((s) => s.attempt)) + 1, reason: "repeat" });
    else progress.waiting.push({ sheetId: entry.sheetId, attempt: latest.attempt });
  }
  return progress;
}

/**
 * Whether the fresh retest is due after a failed level test (UNI-168): every practice sheet is done, and every sheet from
 * the start sheet still has a mastered result (`testBookletDue`), so a studied repeat that failed or waits holds it back.
 */
export function levelTestRetestDue(where: PositionOutcome, progress: PracticeProgress): boolean {
  return testBookletDue(where) && progress.due.length === 0 && progress.waiting.length === 0;
}

export interface LevelRetestInput extends Pick<LevelEndInput, "childId" | "snapshot" | "position" | "levelConfig" | "region" | "scenario"> {
  /** Every issued attempt of the level's sheets, with its reason, and the results of the sheets. */
  issued: readonly IssuedSheet[];
  results: readonly SheetResultRecord[];
  /** The practice sheets of the failed test (`planLevelTestPractice(...).entries`). */
  plan: readonly QueueEntry[];
  /** The attempt of the failed booklet: the retest is the next. */
  failedAttempt: number;
  /** The retest booklet: its id and the QR text of each page. */
  booklet: { bookId: string; qrTokens: readonly string[]; history?: BookHistory };
}

export type LevelRetestPlan = (Extract<LevelEndPlan, { ok: true }> & { teamNotices: string[] }) | { ok: false; problems: string[] };

/**
 * The fresh full retest after the practice of a failed level test (UNI-168): the booklet of `planLevelEnd` at the next
 * attempt of its sheets, so every question has new numbers, alone in its delivery (the struggle list was reviewed before the
 * first test), with a notice for the team that the practice is mastered. Refused while the retest is not due
 * (`levelTestRetestDue`).
 */
export function planLevelRetest(input: LevelRetestInput, shapes: ShapeLibrary = SHAPES, templates: TemplateLibrary = TEMPLATES): LevelRetestPlan {
  if (!Number.isSafeInteger(input.failedAttempt) || input.failedAttempt < 1) return { ok: false, problems: ["The attempt of the failed level test must be a whole number, 1 or more."] };
  if (!levelTestRetestDue(input.position, practiceProgress(input.plan, input.issued, input.results))) {
    return { ok: false, problems: ["The retest is not due: a practice sheet of the failed level test has no mastered result, or a sheet from the start sheet has none."] };
  }
  const { issued, plan, results: _results, failedAttempt, booklet, ...shared } = input;
  const made = planLevelEnd({
    ...shared, issued, struggleSheetIds: [], review: { bookId: booklet.bookId, qrTokens: [] }, booklet: { ...booklet, attempt: failedAttempt + 1 },
  }, shapes, templates);
  if (!made.ok) return made;
  const practised = plan.length === 0 ? "had no practice" : `has its practice mastered (${plan.length} ${plan.length === 1 ? "sheet" : "sheets"})`;
  return { ...made, teamNotices: [`The failed level test (attempt ${failedAttempt}) ${practised}: the fresh full retest is attempt ${failedAttempt + 1}.`] };
}
