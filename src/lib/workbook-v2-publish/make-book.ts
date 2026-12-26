import { lowerPlacementProblem, otherStartProblem, type LowerPlacement } from "@/lib/lower-placement";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { isUuid, type WorkbookStatus } from "@/lib/workbook-content";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { ChildPosition } from "@/lib/workbook-v2/assemble/position";
import { childPosition } from "@/lib/workbook-v2-results/progress";
import type { PaceChoice } from "@/lib/workbook-v2/assemble/pace-choice";
import type { BookStore, LevelTestState, PagesRequest } from "@/lib/workbook-v2-results/types";
import { companionOf, publishV2Book, resumeV2Book, type JobDeps, type JobResult } from "./job";
import { DEFAULT_NEXT_BOOK_POLICY, PACE_CHOICE_OF, scenarioFor, type NextBookPolicy } from "./next-book-policy";
import type { Allocation, PacedPublishRequest, V2PublishStore } from "./types";
import type { PlacementStart } from "./workbook-start";

export interface ChildLevel { levelId: string; startSheetId: string | null; levelTestState: LevelTestState; pagesRequest: PagesRequest }
export interface ChildBook { workbookId: string; number: number; status: WorkbookStatus }
export type LevelSnapshot = { ok: true; snapshot: Record<string, unknown> } | { ok: false; problem: string };

export interface NextBookSource {
  levels(childId: string, parentId: string): Promise<ChildLevel[]>;
  practiceDue?(childId: string, parentId: string, snapshot: string): Promise<string[]>;
  interests(childId: string, parentId: string): Promise<string[]>;
  savedPace(childId: string, parentId: string, book: number): Promise<PaceChoice>;
  books(childId: string, parentId: string): Promise<ChildBook[]>;
  snapshot(levelId: string | null, contentHash?: string): Promise<LevelSnapshot>;
  results: BookStore;
  resultsCurrent(childId: string, parentId: string): Promise<boolean>;
  placement(childId: string, parentId: string): Promise<PlacementStart>;
  placedLower(childId: string): Promise<LowerPlacement | null>;
}

export type NoticeOutcome = "noted" | "existing";
export interface TeamNotices {
  scanCoverage(workbookId: string, notices: readonly string[]): Promise<NoticeOutcome>;
}

export const NEXT_BOOK_STEPS = ["family", "books", "level", "snapshot", "position", "publish", "notice"] as const;
export type NextBookStep = (typeof NEXT_BOOK_STEPS)[number];
export type NextBookReport = (step: NextBookStep) => void;

export interface MakeBookDeps {
  enabled: boolean;
  job: JobDeps;
  source: NextBookSource;
  notices: TeamNotices;
  report: NextBookReport;
  policy?: Partial<NextBookPolicy>;
}

export type NextBookRefusal = "invalid-child" | "unknown-child" | "not-test-family" | "not-enrolled" | "no-start" | "newer-book" | "results-behind" | "placed-lower"
  | "no-level" | "several-levels" | "no-live-snapshot" | "no-pace" | "plan";
const QUIET: readonly NextBookRefusal[] = ["invalid-child", "unknown-child", "not-test-family", "not-enrolled", "no-start", "newer-book", "results-behind", "placed-lower"];

export { v2NextBookEnabled } from "./next-book-claims";

export type BookNotice = "none" | NoticeOutcome | "failed" | "unchecked";

export type MakeBookResult =
  | { status: "off" }
  | { status: "superseded" }
  | { status: "published" | "existing"; requestKey: string; workbookIds: string[]; notice: BookNotice; built?: boolean }
  | { status: "refused"; reason: NextBookRefusal; problems: string[] }
  | { status: "failed"; step: NextBookStep; problems: string[] };

export function nextBookKeys(childId: string, source: Pick<ChildBook, "workbookId"> | null): { requestKey: string; secondRequestKey: string } {
  const base = source ? `v2-next:${source.workbookId}` : `v2-first:${childId}`;
  return { requestKey: base, secondRequestKey: `${base}:2` };
}

export const sourceBook = (books: readonly ChildBook[]): ChildBook | null =>
  books.filter((b) => b.status === "shipped").reduce<ChildBook | null>((newest, b) => (!newest || b.number > newest.number ? b : newest), null);

async function bookSource(store: V2PublishStore, childId: string, parentId: string, books: readonly ChildBook[]): Promise<{ source: ChildBook | null; pendingSplit: boolean }> {
  const newest = sourceBook(books);
  if (!newest) return { source: null, pendingSplit: false };
  const before = sourceBook(books.filter((b) => b.number < newest.number));
  const keys = nextBookKeys(childId, before);
  const first = await store.findAllocation(keys.requestKey, childId, parentId);
  if (first?.workbookId !== newest.workbookId) return { source: newest, pendingSplit: false };
  const second = companionOf(first, await store.findAllocation(keys.secondRequestKey, childId, parentId));
  return second && !await published(store, second) ? { source: before, pendingSplit: true } : { source: newest, pendingSplit: false };
}

export function booksThrough(store: BookStore, number: number): BookStore {
  return { ...store, books: async (childId) => (await store.books(childId)).filter((b) => b.number <= number) };
}

async function published(store: V2PublishStore, allocation: Allocation | null): Promise<boolean> {
  if (!allocation) return false;
  return (await store.findByInputHash(allocation.inputHash))?.workbookId === allocation.workbookId;
}

async function finished(store: V2PublishStore, first: Allocation | null, found: Allocation | null): Promise<string[] | null> {
  if (!first || !await published(store, first)) return null;
  const second = companionOf(first, found);
  if (!first.allocation.volume && !second) return [first.workbookId];
  return second && await published(store, second) ? [first.workbookId, second.workbookId] : null;
}

async function resultsReady(deps: MakeBookDeps, childId: string, parentId: string): Promise<boolean> {
  if (await deps.source.resultsCurrent(childId, parentId)) return true;
  return (await deps.source.results.books(childId)).length === 0;
}

type Planned = { ok: true; request: PacedPublishRequest; position: ChildPosition }
  | { ok: false; result: MakeBookResult & { status: "refused" | "failed" } };
const refused = (reason: NextBookRefusal, ...problems: string[]) => ({ status: "refused" as const, reason, problems });
const failed = (step: NextBookStep, problems: string[]) => ({ status: "failed" as const, step, problems });

async function planRequest(deps: MakeBookDeps, childId: string, parentId: string, source: ChildBook | null, levels: readonly ChildLevel[],
  setStep: (step: NextBookStep) => void): Promise<Planned> {
  const open = levels.filter((level) => level.levelTestState !== "passed");
  if (open.length !== 1) {
    return { ok: false, result: open.length === 0 ? refused("no-level", "The child has no open level.") : refused("several-levels", "The child has more than one open level.") };
  }
  const [level] = open;
  setStep("snapshot");
  const read = await deps.source.snapshot(level.levelId);
  if (!read.ok) return { ok: false, result: refused("no-live-snapshot", read.problem) };
  const bank = validateSnapshot(read.snapshot);
  if (!bank.ok) return { ok: false, result: failed("snapshot", bank.problems) };
  setStep("position");
  if (!await resultsReady(deps, childId, parentId)) return { ok: false, result: refused("results-behind", "The child's sheet results are behind the marks.") };
  const position = await childPosition(booksThrough(deps.source.results, source?.number ?? 0), childId, bank.snapshot, level.startSheetId);
  if (!position.ok) return { ok: false, result: failed("position", position.problems) };
  if (source && position.queue.length % 2 === 1 && position.practice && position.practice.length > 1 && deps.source.practiceDue) {
    const due = await deps.source.practiceDue(childId, parentId, bank.snapshot.id).catch(() => []);
    const priority = new Map(due.map((id, i) => [id, i]));
    position.practice.sort((a, b) => (priority.get(a.sheetId) ?? due.length) - (priority.get(b.sheetId) ?? due.length));
  }
  const policy = { ...DEFAULT_NEXT_BOOK_POLICY, ...deps.policy };
  const levelName = bank.snapshot.level.name;
  const levelConfig = policy.levelConfig(levelName);
  if (!levelConfig) return { ok: false, result: refused("no-pace", `${levelLabel(levelName)} has no confirmed pace.`) };
  const range = policy.paceRange(levelName);
  const choice = range && source && level.pagesRequest === "same"
    ? await deps.source.savedPace(childId, parentId, source.number + 1)
    : PACE_CHOICE_OF[level.pagesRequest];
  const scenario = scenarioFor(bank.snapshot, await deps.source.interests(childId, parentId));
  return {
    ok: true, position,
    request: {
      ...nextBookKeys(childId, source), childId, snapshot: read.snapshot, position, levelConfig,
      ...(range ? { paceChoice: { choice, range } } : {}),
      ...(scenario ? { scenario } : {}),
      minimumReadDays: policy.minimumReadDays, estimateMinutesPerPage: policy.estimateMinutesPerPage,
    },
  };
}

function lowerRefusal(lower: LowerPlacement | null, levels: readonly ChildLevel[]): string | null {
  if (!lower) return null;
  if (!lower.live) return lowerPlacementProblem(lower);
  return levels.some((level) => level.levelId === lower.levelId) ? null : otherStartProblem(lower);
}

async function notify(deps: MakeBookDeps, workbookId: string, position: ChildPosition): Promise<"none" | NoticeOutcome | "failed"> {
  if (position.teamNotices.length === 0) return "none";
  try {
    return await deps.notices.scanCoverage(workbookId, position.teamNotices);
  } catch {
    deps.report("notice");
    return "failed";
  }
}

async function resumedNotice(deps: MakeBookDeps, childId: string, parentId: string, source: ChildBook | null,
  snapshot: () => Promise<LevelSnapshot>, workbookId: string): Promise<BookNotice> {
  try {
    const read = await snapshot();
    const bank = read.ok ? validateSnapshot(read.snapshot) : null;
    const open = (await deps.source.levels(childId, parentId)).filter((level) => level.levelTestState !== "passed");
    if (!bank?.ok || open.length !== 1 || !await resultsReady(deps, childId, parentId)) return "unchecked";
    const position = await childPosition(booksThrough(deps.source.results, source?.number ?? 0), childId, bank.snapshot, open[0].startSheetId);
    return position.ok ? await notify(deps, workbookId, position) : "unchecked";
  } catch {
    return "unchecked";
  }
}

type Published = { ok: true; status: "published" | "existing"; workbookIds: string[]; built: boolean } | { ok: false; result: MakeBookResult & { status: "refused" | "failed" } };

function jobAnswer(result: JobResult): Published {
  if (result.status === "invalid") return { ok: false, result: refused("plan", ...result.problems) };
  if (result.status === "failed") return { ok: false, result: failed("publish", result.problems) };
  if (result.status === "refused") {
    if (result.reason === "not-test-family" || result.reason === "unknown-child") return { ok: false, result: refused(result.reason, result.detail) };
    return { ok: false, result: failed("publish", [result.detail]) };
  }
  const volumes = [result.record, ...(result.secondVolume ? [result.secondVolume] : [])];
  return {
    ok: true,
    status: volumes.some((v) => v.status === "published") ? "published" : "existing",
    workbookIds: volumes.map((v) => v.workbookId),
    built: volumes.some((v) => v.bytes.total > 0),
  };
}

export async function makeBook(deps: MakeBookDeps, childId: string, options: { sourceWorkbookId?: string } = {}): Promise<MakeBookResult> {
  if (!deps.enabled) return { status: "off" };
  if (!isUuid(childId)) return refused("invalid-child", "The child id is not a UUID.");
  let step: NextBookStep = "family";
  const setStep = (next: NextBookStep) => { step = next; };
  const outcome = (result: MakeBookResult): MakeBookResult => {
    const quiet = result.status === "refused" && QUIET.includes(result.reason);
    if ((result.status === "refused" || result.status === "failed") && !quiet) deps.report(result.status === "failed" ? result.step : step);
    return result;
  };
  try {
    const { store } = deps.job;
    const family = await store.family(childId);
    if (family.status === "unknown-child") return outcome(refused("unknown-child", "The child is not known."));
    if (family.status === "not-test") return outcome(refused("not-test-family", "v2 books are only for test families."));
    setStep("books");
    const books = await deps.source.books(childId, family.parentId);
    const { source, pendingSplit } = await bookSource(store, childId, family.parentId, books);
    const asked = new Set([source?.workbookId, ...(pendingSplit ? [sourceBook(books)?.workbookId] : [])]);
    if (options.sourceWorkbookId !== undefined && !asked.has(options.sourceWorkbookId)) return { status: "superseded" };
    const keys = nextBookKeys(childId, source);
    const [first, second] = await Promise.all([
      store.findAllocation(keys.requestKey, childId, family.parentId), store.findAllocation(keys.secondRequestKey, childId, family.parentId),
    ]);
    setStep("level");
    const lower = await deps.source.placedLower(childId);
    let levels = first && !lower ? [] : await deps.source.levels(childId, family.parentId);
    if (!first && levels.length === 0) {
      if (lower && !lower.live) return outcome(refused("placed-lower", lowerPlacementProblem(lower)));
      const placed = await deps.source.placement(childId, family.parentId);
      if (lower && placed.status === "v1") return outcome(refused("placed-lower", lowerPlacementProblem(lower)));
      if (placed.status === "v1") return outcome(refused("not-enrolled", "The child has no level in the bank."));
      if (placed.status === "none") return outcome(refused("no-start", placed.problem));
      levels = await deps.source.levels(childId, family.parentId);
      if (levels.length === 0) return outcome(refused("no-start", "The child has no level in the bank."));
    }
    const wrongLevel = lowerRefusal(lower, levels);
    if (!first && wrongLevel) return outcome(refused("placed-lower", wrongLevel));
    setStep("books");
    const ours = new Set([first?.workbookId, second?.workbookId]);
    const newer = books.find((b) => b.number > (source?.number ?? 0) && !ours.has(b.workbookId));
    if (newer) return outcome(refused("newer-book", `Workbook ${newer.number} is newer than the last shipped workbook.`));
    if (first) {
      if (first.allocation.approval) return outcome(failed("publish", ["The book requires its approved issuance entry."]));
      const reserved = () => deps.source.snapshot(null, first.allocation.snapshotHash);
      const done = await finished(store, first, second);
      if (done) return { status: "existing", requestKey: keys.requestKey, workbookIds: done, notice: await resumedNotice(deps, childId, family.parentId, source, reserved, done[0]), built: false };
      if (wrongLevel) return outcome(refused("placed-lower", wrongLevel));
      setStep("snapshot");
      const pinned = await reserved();
      if (!pinned.ok) return outcome(failed("snapshot", [pinned.problem]));
      setStep("publish");
      const resumed = await resumeV2Book(deps.job, { childId, ...keys }, pinned.snapshot);
      const answer = jobAnswer(resumed ?? { status: "failed", problems: ["the reservation of this book is gone"] });
      if (!answer.ok) return outcome(answer.result);
      setStep("notice");
      const notice = await resumedNotice(deps, childId, family.parentId, source, async () => pinned, answer.workbookIds[0]);
      return { status: answer.status, requestKey: keys.requestKey, workbookIds: answer.workbookIds, notice, built: answer.built };
    }
    setStep("level");
    const planned = await planRequest(deps, childId, family.parentId, source, levels, setStep);
    if (!planned.ok) return outcome(planned.result);
    setStep("publish");
    const answer = jobAnswer(await publishV2Book(deps.job, planned.request));
    if (!answer.ok) return outcome(answer.result);
    setStep("notice");
    const notice = await notify(deps, answer.workbookIds[0], planned.position);
    return { status: answer.status, requestKey: keys.requestKey, workbookIds: answer.workbookIds, notice, built: answer.built };
  } catch {
    deps.report(step);
    return failed(step, [`The ${step} step stopped with an error.`]);
  }
}

const REFUSAL_TEXT: Readonly<Record<NextBookRefusal, string>> = {
  "invalid-child": "This child is unavailable.",
  "unknown-child": "This child is unavailable.",
  "not-test-family": "v2 workbooks are only for test families.",
  "not-enrolled": "This child has no level in the bank.",
  "no-start": "This family gets v2 workbooks, but this child has no v2 start yet, so no workbook was made.",
  "newer-book": "A newer workbook of this child is not shipped yet, so no next workbook is made.",
  "results-behind": "This child's sheet results are being rebuilt from new marks. Try again in a few minutes.",
  "placed-lower": "This child was placed below the levels workbooks are ready for.",
  "no-level": "This child has no open level in the bank.",
  "several-levels": "This child has more than one open level in the bank.",
  "no-live-snapshot": "This child's level has no live snapshot.",
  "no-pace": "This child's level has no confirmed pace.",
  plan: "The next workbook cannot be planned.",
};

export function makeBookAnswer(result: MakeBookResult): { status: number; body: Record<string, unknown> } | null {
  switch (result.status) {
    case "off": case "superseded": return null;
    case "published": case "existing":
      return { status: result.status === "published" ? 201 : 200, body: { ok: true, generator: "v2", status: result.status, workbookId: result.workbookIds[0], workbookIds: result.workbookIds } };
    case "refused":
      if (result.reason === "not-enrolled") return null;
      return { status: 409, body: { ok: false, generator: "v2", reason: result.reason,
        error: result.reason === "no-start" ? [REFUSAL_TEXT[result.reason], ...result.problems].join(" ")
          : result.reason === "placed-lower" ? result.problems[0] ?? REFUSAL_TEXT[result.reason] : REFUSAL_TEXT[result.reason],
        ...(result.reason === "plan" || result.reason === "no-start" ? { problems: result.problems } : {}) } };
    case "failed":
      return { status: 500, body: { ok: false, generator: "v2", error: `The v2 workbook stopped at the ${result.step} step. Try again; a retry makes the same workbook.` } };
  }
}
