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
  mark: FailedMark;
  snapshot: { sheets: ReadonlyMap<string, Pick<SnapshotSheet, "id" | "topic">> };
  issued: readonly Pick<IssuedSheet, "sheetId" | "attempt">[];
  struggleSheetIds: readonly string[];
  levelConfig: LevelConfig;
}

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

export interface PracticeBookSpec { bookId: string; qrTokens: readonly string[]; history?: BookHistory }

export interface LevelTestPracticeInput extends Omit<PracticeEntriesInput, "snapshot"> {
  childId: string;
  snapshot: unknown;
  position: PositionOutcome;
  practice: PracticeBookSpec | readonly PracticeBookSpec[];
  region?: string;
  scenario?: string;
}

export type LevelTestPracticePlan =
  | {
    ok: true;
    entries: QueueEntry[];
    books: PacedBook[];
    practice: PacedBook | null;
    teamNotices: string[];
  }
  | { ok: false; problems: string[] };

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

export interface PracticeProgress {
  done: string[];
  due: QueueEntry[];
  waiting: { sheetId: string; attempt: number }[];
}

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

export function levelTestRetestDue(where: PositionOutcome, progress: PracticeProgress): boolean {
  return testBookletDue(where) && progress.due.length === 0 && progress.waiting.length === 0;
}

export interface LevelRetestInput extends Pick<LevelEndInput, "childId" | "snapshot" | "position" | "levelConfig" | "region" | "scenario"> {
  issued: readonly IssuedSheet[];
  results: readonly SheetResultRecord[];
  plan: readonly QueueEntry[];
  failedAttempt: number;
  booklet: { bookId: string; qrTokens: readonly string[]; history?: BookHistory };
}

export type LevelRetestPlan = (Extract<LevelEndPlan, { ok: true }> & { teamNotices: string[] }) | { ok: false; problems: string[] };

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
