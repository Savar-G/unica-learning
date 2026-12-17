// makeBook(childId) (UNI-260): the next v2 book of a child, planned from what is stored and published by the book job
// (job.ts). It reads the child's level, saved pace request and interests, the live snapshot of the level, and the issued
// sheets, accepted scans and sheet results of the child's v2 books, computes position() and hands a paced request to
// publishV2Book, which allocates, builds, uploads and publishes in its own order. Only for test families, behind
// WORKBOOK_V2_NEXT_BOOK (make-book-server.ts). docs/workbook-v2-engine.md, "The next book of a child".
//
// One book for one source: the request keys come from the child's newest shipped workbook (the book the child works in),
// so the admin button and the day-7 trigger of that book ask for the same book, and a retry after a lost answer finds it.
// A shipped first volume whose second volume is not published yet keeps its pair's source (bookSource).
// Only the first try plans: once the keys hold a reservation, a retry publishes that reservation (resumeV2Book) with the
// snapshot of its saved hash, and new scans, a changed pace request or changed interests cannot change or block the book.
import { lowerPlacementProblem, otherStartProblem, type LowerPlacement } from "@/lib/lower-placement";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { isUuid, type WorkbookStatus } from "@/lib/workbook-content";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { ChildPosition } from "@/lib/workbook-v2/assemble/position";
import { childPosition } from "@/lib/workbook-v2-results/progress";
import type { BookStore, LevelTestState, PagesRequest } from "@/lib/workbook-v2-results/types";
import { companionOf, publishV2Book, resumeV2Book, type JobDeps, type JobResult } from "./job";
import { DEFAULT_NEXT_BOOK_POLICY, PACE_CHOICE_OF, scenarioFor, type NextBookPolicy } from "./next-book-policy";
import type { Allocation, PacedPublishRequest, V2PublishStore } from "./types";
import type { PlacementStart } from "./workbook-start";

export interface ChildLevel { levelId: string; startSheetId: string | null; levelTestState: LevelTestState; pagesRequest: PagesRequest }
export interface ChildBook { workbookId: string; number: number; status: WorkbookStatus }
export type LevelSnapshot = { ok: true; snapshot: Record<string, unknown> } | { ok: false; problem: string };

/** What makeBook reads about a child. The Supabase adapter is in make-book-server.ts. */
export interface NextBookSource {
  /** The child's rows of child_bank_state. */
  levels(childId: string, parentId: string): Promise<ChildLevel[]>;
  /** The child's interests, in the order the parent chose them. */
  interests(childId: string, parentId: string): Promise<string[]>;
  /** Every workbook of the child, v1 and v2, of every status. */
  books(childId: string, parentId: string): Promise<ChildBook[]>;
  /**
   * The newest snapshot of a live level. With `contentHash` (a reservation's snapshotHash), the stored snapshot with that
   * hash instead, whatever its level and whether that level is live; `levelId` is then not read.
   */
  snapshot(levelId: string | null, contentHash?: string): Promise<LevelSnapshot>;
  /** The issued sheets, accepted scans and sheet results of the child's v2 books. */
  results: BookStore;
  /**
   * False while the child's sheet results are behind the child's marks (the recovery queue rebuilds them). makeBook asks
   * resultsReady, which also reads the child's v2 books.
   */
  resultsCurrent(childId: string, parentId: string): Promise<boolean>;
  /**
   * UNI-408: the start of a child with no level in the bank (placementStart in workbook-start.ts): a placement decided
   * before the family joined the v2 group is decided again; "v1" keeps the child on the v1 run.
   */
  placement(childId: string, parentId: string): Promise<PlacementStart>;
  /** UNI-383: the child's newest finished placement when it is below the levels sold (lowerPlacement), else null. */
  placedLower(childId: string): Promise<LowerPlacement | null>;
}

export type NoticeOutcome = "noted" | "existing";
export interface TeamNotices {
  /** Saves the position's notices on the new book for the team. The same book again keeps the first entry. */
  scanCoverage(workbookId: string, notices: readonly string[]): Promise<NoticeOutcome>;
}

export const NEXT_BOOK_STEPS = ["family", "books", "level", "snapshot", "position", "publish", "notice"] as const;
export type NextBookStep = (typeof NEXT_BOOK_STEPS)[number];
/** A failure for monitoring: a fixed step and nothing of the child or the family. */
export type NextBookReport = (step: NextBookStep) => void;

export interface MakeBookDeps {
  /** WORKBOOK_V2_NEXT_BOOK is "test-only". Off: makeBook reads and writes nothing. */
  enabled: boolean;
  job: JobDeps;
  source: NextBookSource;
  notices: TeamNotices;
  report: NextBookReport;
  policy?: Partial<NextBookPolicy>;
}

export type NextBookRefusal = "invalid-child" | "unknown-child" | "not-test-family" | "not-enrolled" | "no-start" | "newer-book" | "results-behind" | "placed-lower"
  | "no-level" | "several-levels" | "no-live-snapshot" | "no-pace" | "plan";
/**
 * Refusals that say "not now" or "not this family": no fault, so no report to monitoring. "placed-lower" can last for
 * weeks and is asked again every 15 minutes, so the cron route reports it once a day, and the child's page says it.
 */
const QUIET: readonly NextBookRefusal[] = ["invalid-child", "unknown-child", "not-test-family", "not-enrolled", "no-start", "newer-book", "results-behind", "placed-lower"];

export { v2NextBookEnabled } from "./next-book-claims";

/** The team notice of a book: none needed, written now or before, not written (reported), or not checked on a resume. */
export type BookNotice = "none" | NoticeOutcome | "failed" | "unchecked";

export type MakeBookResult =
  | { status: "off" }
  /** The asked source book (a day-7 trigger) is not the child's newest shipped book: nothing to do. */
  | { status: "superseded" }
  | { status: "published" | "existing"; requestKey: string; workbookIds: string[]; notice: BookNotice; built?: boolean }
  | { status: "refused"; reason: NextBookRefusal; problems: string[] }
  | { status: "failed"; step: NextBookStep; problems: string[] };

/** The two request keys of the book after `source` (the first book when the child has no shipped book). */
export function nextBookKeys(childId: string, source: Pick<ChildBook, "workbookId"> | null): { requestKey: string; secondRequestKey: string } {
  const base = source ? `v2-next:${source.workbookId}` : `v2-first:${childId}`;
  return { requestKey: base, secondRequestKey: `${base}:2` };
}

/** The child's newest shipped workbook: the book the child works in now. */
export const sourceBook = (books: readonly ChildBook[]): ChildBook | null =>
  books.filter((b) => b.status === "shipped").reduce<ChildBook | null>((newest, b) => (!newest || b.number > newest.number ? b : newest), null);

/**
 * The source of the book the next book is planned from. That is the newest shipped book, except when the newest shipped
 * book is the first volume of a split book whose second volume is still not published: then it is that pair's own source,
 * so its reservations are resumed and no new book is planned from the first volume alone. The pair's source is the newest
 * shipped book before the first volume (no book after it was unshipped when the pair was planned, "newer-book"), and its
 * first reservation must hold that volume.
 */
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

/** The store's v2 books up to `number`: the history that the book after that number is planned from. */
export function booksThrough(store: BookStore, number: number): BookStore {
  return { ...store, books: async (childId) => (await store.books(childId)).filter((b) => b.number <= number) };
}

async function published(store: V2PublishStore, allocation: Allocation | null): Promise<boolean> {
  if (!allocation) return false;
  return (await store.findByInputHash(allocation.inputHash))?.workbookId === allocation.workbookId;
}

/** The workbook ids when every reserved volume of these keys is published already, else null. */
async function finished(store: V2PublishStore, first: Allocation | null, found: Allocation | null): Promise<string[] | null> {
  if (!first || !await published(store, first)) return null;
  const second = companionOf(first, found);
  if (!first.allocation.volume && !second) return [first.workbookId];
  return second && await published(store, second) ? [first.workbookId, second.workbookId] : null;
}

/**
 * UNI-406: whether the sheet results that a position reads are current. They are when the results revision has reached the
 * marks revision. They are also when the child has no v2 book: then no sheet result exists or can be built, because
 * rebuildSheetResults answers "no-v2-books" and records nothing, and the recovery queue only takes children with a v2 book,
 * so a marks revision ahead from v1 marks would refuse the first v2 book forever. The revision is read before the books:
 * a v2 book stored after the revision read is seen by the books read and keeps the refusal. A v2 book stored after both
 * reads is numbered after the source book, so the position (booksThrough the source) does not read it.
 * Any v2 book, of any status, with results behind is refused. A failed read throws; it is never read as current.
 */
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
  const policy = { ...DEFAULT_NEXT_BOOK_POLICY, ...deps.policy };
  const levelName = bank.snapshot.level.name;
  const levelConfig = policy.levelConfig(levelName);
  if (!levelConfig) return { ok: false, result: refused("no-pace", `${levelLabel(levelName)} has no confirmed pace.`) };
  const range = policy.paceRange(levelName);
  const scenario = scenarioFor(bank.snapshot, await deps.source.interests(childId, parentId));
  return {
    ok: true, position,
    request: {
      ...nextBookKeys(childId, source), childId, snapshot: read.snapshot, position, levelConfig,
      ...(range ? { paceChoice: { choice: PACE_CHOICE_OF[level.pagesRequest], range } } : {}),
      ...(scenario ? { scenario } : {}),
      minimumReadDays: policy.minimumReadDays, estimateMinutesPerPage: policy.estimateMinutesPerPage,
    },
  };
}

/**
 * UNI-383: why a child placed below the levels sold gets no book, or null. A book may go out only when that level's
 * workbooks are live and the child has a row in it (open, or passed on the way up). A start saved by an earlier test in
 * another level is never moved here: staff check it.
 */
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

/**
 * The notice of a reserved book on a resume: the position is read again with the reserved snapshot, and its notices are
 * written when it has any (the first entry on a book is kept). A position that cannot be read now leaves the resume as
 * it is: "unchecked", with no report, since the book itself is not at fault.
 */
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

/** The job's answer as makeBook's: a book is "published" when this call published any of its volumes. */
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

/** Plans and publishes the child's next v2 book. Never throws: a failure is reported with its step only. */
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
    // A day-7 trigger asks for the book after its own book. While a split book waits for its second volume, the trigger of
    // the pair's source and the trigger of its shipped first volume both finish that pair.
    const asked = new Set([source?.workbookId, ...(pendingSplit ? [sourceBook(books)?.workbookId] : [])]);
    if (options.sourceWorkbookId !== undefined && !asked.has(options.sourceWorkbookId)) return { status: "superseded" };
    const keys = nextBookKeys(childId, source);
    const [first, second] = await Promise.all([
      store.findAllocation(keys.requestKey, childId, family.parentId), store.findAllocation(keys.secondRequestKey, childId, family.parentId),
    ]);
    // A child with no level in the bank and no reserved next book: its placement start is read (and a placement decided
    // before the family joined the v2 group is decided again, UNI-408). A child that stays on v1 books is not in the v2
    // program, so callers keep the v1 path; any other child of the v2 group is refused, never given a v1 run.
    setStep("level");
    const lower = await deps.source.placedLower(childId);
    let levels = first && !lower ? [] : await deps.source.levels(childId, family.parentId);
    if (!first && levels.length === 0) {
      const placed = await deps.source.placement(childId, family.parentId);
      // The placement read comes first, so a start put off until its level is live can still be written.
      if (lower && (placed.status === "v1" || (placed.status === "none" && !lower.live))) return outcome(refused("placed-lower", lowerPlacementProblem(lower)));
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
      // The book is reserved: publish the reservation as it was saved. Its notices are written again when the position can be read.
      const reserved = () => deps.source.snapshot(null, first.allocation.snapshotHash);
      const done = await finished(store, first, second);
      if (done) return { status: "existing", requestKey: keys.requestKey, workbookIds: done, notice: await resumedNotice(deps, childId, family.parentId, source, reserved, done[0]), built: false };
      // A book that is out already is only named again (above). One reserved before the newer test is not published.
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

/**
 * The admin "Prepare next workbook" answer of a v2 book. Null when the switch is off or the child stays on v1 books (no
 * level in the bank, no reserved book, no v2 start or v2 book, and a v1 book or a saved card): the v1 run starts
 * instead. A child of the v2 group with no v2 start ("no-start") is refused with why, never given a v1 run (UNI-408).
 */
export function makeBookAnswer(result: MakeBookResult): { status: number; body: Record<string, unknown> } | null {
  switch (result.status) {
    case "off": case "superseded": return null;
    case "published": case "existing":
      return { status: result.status === "published" ? 201 : 200, body: { ok: true, generator: "v2", status: result.status, workbookId: result.workbookIds[0], workbookIds: result.workbookIds } };
    case "refused":
      if (result.reason === "not-enrolled") return null;
      // The Prepare button shows only `error`, so a missing v2 start says why in it.
      return { status: 409, body: { ok: false, generator: "v2", reason: result.reason,
        error: result.reason === "no-start" ? [REFUSAL_TEXT[result.reason], ...result.problems].join(" ")
          : result.reason === "placed-lower" ? result.problems[0] ?? REFUSAL_TEXT[result.reason] : REFUSAL_TEXT[result.reason],
        ...(result.reason === "plan" || result.reason === "no-start" ? { problems: result.problems } : {}) } };
    case "failed":
      return { status: 500, body: { ok: false, generator: "v2", error: `The v2 workbook stopped at the ${result.step} step. Try again; a retry makes the same workbook.` } };
  }
}
