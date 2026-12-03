// makeBook(childId) (UNI-260): the next v2 book of a child, planned from what is stored and published by the book job
// (job.ts). It reads the child's level, saved pace request and interests, the live snapshot of the level, and the issued
// sheets, accepted scans and sheet results of the child's v2 books, computes position() and hands a paced request to
// publishV2Book, which allocates, builds, uploads and publishes in its own order. Only for test families, behind
// WORKBOOK_V2_NEXT_BOOK (make-book-server.ts). docs/workbook-v2-engine.md, "The next book of a child".
//
// One book for one source: the request keys come from the child's newest shipped workbook (the book the child works in),
// so the admin button and the day-7 trigger of that book ask for the same book, and a retry after a lost answer finds it.
// The position is computed from the books up to that source only, so a retry sees the queue that the first try saw.
import { isUuid, type WorkbookStatus } from "@/lib/workbook-content";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import type { ChildPosition } from "@/lib/workbook-v2/assemble/position";
import { childPosition } from "@/lib/workbook-v2-results/progress";
import type { BookStore, LevelTestState, PagesRequest } from "@/lib/workbook-v2-results/types";
import { publishV2Book, type JobDeps } from "./job";
import { DEFAULT_NEXT_BOOK_POLICY, PACE_CHOICE_OF, scenarioFor, type NextBookPolicy } from "./next-book-policy";
import type { Allocation, PacedPublishRequest, V2PublishStore } from "./types";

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
  /** The newest snapshot of a live level; with `contentHash`, the snapshot of the level with that hash. */
  snapshot(levelId: string, contentHash?: string): Promise<LevelSnapshot>;
  /** The issued sheets, accepted scans and sheet results of the child's v2 books. */
  results: BookStore;
  /** False while the child's sheet results are behind the child's marks (the recovery queue rebuilds them). */
  resultsCurrent(childId: string, parentId: string): Promise<boolean>;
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

export type NextBookRefusal = "invalid-child" | "unknown-child" | "not-test-family" | "newer-book" | "results-behind" | "no-level"
  | "several-levels" | "no-live-snapshot" | "no-pace" | "plan";
/** Refusals that say "not now" or "not this family": no fault, so no report to monitoring. */
const QUIET: readonly NextBookRefusal[] = ["invalid-child", "unknown-child", "not-test-family", "newer-book", "results-behind"];

/** WORKBOOK_V2_NEXT_BOOK: "test-only" turns the next v2 book on for families in public.test_accounts. Anything else is off. */
export const v2NextBookEnabled = (env: { WORKBOOK_V2_NEXT_BOOK?: string }): boolean => env.WORKBOOK_V2_NEXT_BOOK === "test-only";

export type MakeBookResult =
  | { status: "off" }
  /** The asked source book (a day-7 trigger) is not the child's newest shipped book: nothing to do. */
  | { status: "superseded" }
  | { status: "published" | "existing"; requestKey: string; workbookIds: string[]; notice: "none" | NoticeOutcome | "failed" | "unchecked" }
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

/** The store's v2 books up to `number`: the history that the book after that number is planned from. */
export function booksThrough(store: BookStore, number: number): BookStore {
  return { ...store, books: async (childId) => (await store.books(childId)).filter((b) => b.number <= number) };
}

async function published(store: V2PublishStore, allocation: Allocation | null): Promise<boolean> {
  if (!allocation) return false;
  return (await store.findByInputHash(allocation.inputHash))?.workbookId === allocation.workbookId;
}

/** The workbook ids when every reserved volume of these keys is published already, else null. */
async function finished(store: V2PublishStore, first: Allocation | null, second: Allocation | null): Promise<string[] | null> {
  if (!first || !await published(store, first)) return null;
  if (!first.allocation.volume && !second) return [first.workbookId];
  return second && await published(store, second) ? [first.workbookId, second.workbookId] : null;
}

type Planned = { ok: true; request: PacedPublishRequest; position: ChildPosition }
  | { ok: false; result: MakeBookResult & { status: "refused" | "failed" } };
const refused = (reason: NextBookRefusal, ...problems: string[]) => ({ status: "refused" as const, reason, problems });
const failed = (step: NextBookStep, problems: string[]) => ({ status: "failed" as const, step, problems });

async function planRequest(deps: MakeBookDeps, childId: string, parentId: string, source: ChildBook | null, pinnedSnapshot: string | undefined,
  setStep: (step: NextBookStep) => void): Promise<Planned> {
  setStep("level");
  const open = (await deps.source.levels(childId, parentId)).filter((level) => level.levelTestState !== "passed");
  if (open.length !== 1) {
    return { ok: false, result: open.length === 0 ? refused("no-level", "The child has no open level.") : refused("several-levels", "The child has more than one open level.") };
  }
  const [level] = open;
  setStep("snapshot");
  const read = await deps.source.snapshot(level.levelId, pinnedSnapshot);
  if (!read.ok) return { ok: false, result: refused("no-live-snapshot", read.problem) };
  const bank = validateSnapshot(read.snapshot);
  if (!bank.ok) return { ok: false, result: failed("snapshot", bank.problems) };
  setStep("position");
  if (!await deps.source.resultsCurrent(childId, parentId)) return { ok: false, result: refused("results-behind", "The child's sheet results are behind the marks.") };
  const position = await childPosition(booksThrough(deps.source.results, source?.number ?? 0), childId, bank.snapshot, level.startSheetId);
  if (!position.ok) return { ok: false, result: failed("position", position.problems) };
  const policy = { ...DEFAULT_NEXT_BOOK_POLICY, ...deps.policy };
  const levelName = bank.snapshot.level.name;
  const levelConfig = policy.levelConfig(levelName);
  if (!levelConfig) return { ok: false, result: refused("no-pace", `Level ${levelName} has no confirmed pace.`) };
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

async function notify(deps: MakeBookDeps, workbookId: string, position: ChildPosition): Promise<"none" | NoticeOutcome | "failed"> {
  if (position.teamNotices.length === 0) return "none";
  try {
    return await deps.notices.scanCoverage(workbookId, position.teamNotices);
  } catch {
    deps.report("notice");
    return "failed";
  }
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
    const source = sourceBook(books);
    if (options.sourceWorkbookId !== undefined && options.sourceWorkbookId !== source?.workbookId) return { status: "superseded" };
    const keys = nextBookKeys(childId, source);
    const [first, second] = await Promise.all([
      store.findAllocation(keys.requestKey, childId, family.parentId), store.findAllocation(keys.secondRequestKey, childId, family.parentId),
    ]);
    const ours = new Set([first?.workbookId, second?.workbookId]);
    const newer = books.find((b) => b.number > (source?.number ?? 0) && !ours.has(b.workbookId));
    if (newer) return outcome(refused("newer-book", `Workbook ${newer.number} is newer than the last shipped workbook.`));
    const done = await finished(store, first, second);
    const planned = await planRequest(deps, childId, family.parentId, source, first?.allocation.snapshotHash, setStep);
    if (done) {
      // The book is out already. Its notices are written again only when the plan can still be read.
      const notice = planned.ok ? await notify(deps, done[0], planned.position) : "unchecked";
      return { status: "existing", requestKey: keys.requestKey, workbookIds: done, notice };
    }
    if (!planned.ok) return outcome(planned.result);
    setStep("publish");
    const result = await publishV2Book(deps.job, planned.request);
    if (result.status === "invalid") return outcome(refused("plan", ...result.problems));
    if (result.status === "failed") return outcome(failed("publish", result.problems));
    if (result.status === "refused") {
      if (result.reason === "not-test-family" || result.reason === "unknown-child") return outcome(refused(result.reason, result.detail));
      return outcome(failed("publish", [result.detail]));
    }
    const workbookIds = [result.record.workbookId, ...(result.secondVolume ? [result.secondVolume.workbookId] : [])];
    setStep("notice");
    const notice = await notify(deps, workbookIds[0], planned.position);
    return { status: result.status, requestKey: keys.requestKey, workbookIds, notice };
  } catch {
    deps.report(step);
    return failed(step, [`The ${step} step stopped with an error.`]);
  }
}

const REFUSAL_TEXT: Readonly<Record<NextBookRefusal, string>> = {
  "invalid-child": "This child is unavailable.",
  "unknown-child": "This child is unavailable.",
  "not-test-family": "v2 workbooks are only for test families.",
  "newer-book": "A newer workbook of this child is not shipped yet, so no next workbook is made.",
  "results-behind": "This child's sheet results are being rebuilt from new marks. Try again in a few minutes.",
  "no-level": "This child has no open level in the bank.",
  "several-levels": "This child has more than one open level in the bank.",
  "no-live-snapshot": "This child's level has no live snapshot.",
  "no-pace": "This child's level has no confirmed pace.",
  plan: "The next workbook cannot be planned.",
};

/** The admin "Prepare next workbook" answer of a v2 book. Null when the switch is off: the v1 run starts instead. */
export function makeBookAnswer(result: MakeBookResult): { status: number; body: Record<string, unknown> } | null {
  switch (result.status) {
    case "off": case "superseded": return null;
    case "published": case "existing":
      return { status: result.status === "published" ? 201 : 200, body: { ok: true, generator: "v2", status: result.status, workbookId: result.workbookIds[0], workbookIds: result.workbookIds } };
    case "refused":
      return { status: 409, body: { ok: false, generator: "v2", error: REFUSAL_TEXT[result.reason], reason: result.reason, ...(result.reason === "plan" ? { problems: result.problems } : {}) } };
    case "failed":
      return { status: 500, body: { ok: false, generator: "v2", error: `The v2 workbook stopped at the ${result.step} step. Try again; a retry makes the same workbook.` } };
  }
}
