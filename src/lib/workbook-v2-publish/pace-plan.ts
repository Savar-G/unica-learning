import { MOST_PAGES_A_DAY, readLevelConfig, type ReadLevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { choosePace, DAY_MINUTES_LIMIT, isPaceChoice, isPaceRange, SHEET_PAGES } from "@/lib/workbook-v2/assemble/pace-choice";
import type { Volume } from "@/lib/workbook-v2/assemble/physical-schedule";
import { dayLengths, MAX_SHEETS, planBookDays, planBookVolumes, onlyRepeats, planEndingBook, takesWholeQueue, type BookDays } from "@/lib/workbook-v2/assemble/plan-book";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { itemsPerBookFor, REQUEST_KEY } from "./input";
import type { Allocation, PacedPublishRequest, PaceHistory, PublishRequest } from "./types";

type Checked<T> = { ok: true; request: T } | { ok: false; problems: string[] };
const invalid = (...problems: string[]) => ({ ok: false as const, problems });
const NO_TIMED_PACE = "No permitted pace fits the book and keeps each day under 25 predicted minutes.";

export interface PaceIntent extends PacedPublishRequest {
  levelConfig: ReadLevelConfig;
  paceRequestHash: string;
}

type PaceBook = BookDays & { volume?: Volume };
type PaceSchedule = { pagesPerDay: number; books: readonly [PaceBook, ...PaceBook[]] };
const supportedPace = (pace: number | null): pace is number =>
  pace !== null && Number.isSafeInteger(pace) && pace >= SHEET_PAGES && pace <= MOST_PAGES_A_DAY;
const needsTwoBooks = (pagesPerDay: number, days: number) => Math.floor(pagesPerDay * days / SHEET_PAGES) > MAX_SHEETS;

function schedulePace(request: PaceIntent, bank: Snapshot, pagesPerDay: number, repeatsEnd: boolean): Checked<PaceSchedule> {
  if (!supportedPace(pagesPerDay)) return invalid(`The publisher accepts from 2 to ${MOST_PAGES_A_DAY} pages a day.`);
  const { days, maxItemsPerBook } = request.levelConfig;
  const maxItems = Math.min(maxItemsPerBook, itemsPerBookFor(bank.level.name));
  let books: PaceSchedule["books"];
  // A schedule too long for one book still prints one short book when the sheets left end the level and fit it.
  const ending = needsTwoBooks(pagesPerDay, days) ? planEndingBook(request.position, pagesPerDay, days, bank, repeatsEnd) : null;
  if (ending) {
    if (!ending.ok) return ending;
    books = [ending];
  } else if (needsTwoBooks(pagesPerDay, days)) {
    if (!request.secondRequestKey) return invalid("The schedule needs a second physical book and a second request key.");
    const split = planBookVolumes(request.position, pagesPerDay, days);
    if (!split.ok) return split;
    books = split.books;
  } else {
    const single = planBookDays(request.position, { pagesPerDay, days }, bank, repeatsEnd);
    if (!single.ok) return single;
    books = [single];
  }
  for (const book of books) {
    let items = 0;
    for (const { sheetId } of book.sheets) {
      const sheet = bank.sheets.get(sheetId);
      if (!sheet) return invalid(`The snapshot does not contain sheet "${sheetId}".`);
      items += [...sheet.front.rows, ...sheet.back.rows].reduce((sum, row) => sum + row.items, 0);
    }
    if (items > maxItems) return invalid(`This book has ${items} items. It can have at most ${maxItems}.`);
  }
  return { ok: true, request: { books, pagesPerDay } };
}

function underTimeLimit(schedule: PaceSchedule, minutesPerPage: number): boolean {
  // A day can cross the binding. Count both parts of that day and any last binding sheet.
  const days = schedule.books.flatMap(book => book.days);
  const largestDay = SHEET_PAGES * Math.max(...dayLengths(days.map((day, i) => day !== days[i - 1])));
  return largestDay * minutesPerPage < DAY_MINUTES_LIMIT;
}

function planAtPace(request: PaceIntent, bank: Snapshot, history: PaceHistory, repeatsEnd: boolean): Checked<PaceSchedule> {
  const { levelConfig: config, paceChoice } = request;
  const prior = history.priorPaces.filter(supportedPace);
  const measured = history.readDays.length >= request.minimumReadDays ? request.estimateMinutesPerPage(history.readDays) : null;
  if (measured !== null && (!Number.isFinite(measured) || measured <= 0)) {
    return invalid("The pace estimate must be a positive number of minutes per page.");
  }
  const plan = (pace: number) => schedulePace(request, bank, pace, repeatsEnd);
  let firstTimedPace: number;
  if (paceChoice && (paceChoice.choice !== "keep" || measured !== null)) {
    const chosen = choosePace({
      ...paceChoice, base: prior[0] ?? config.pagesPerDay, minutesPerPage: measured ?? config.minutesPerPage, days: config.days,
    });
    if (!chosen.ok) return chosen;
    if (chosen.choice !== "keep") {
      const schedule = plan(chosen.pagesPerDay);
      if (!schedule.ok || chosen.choice === "more" || measured === null) return schedule;
      return underTimeLimit(schedule.request, measured) ? schedule : invalid(NO_TIMED_PACE);
    }
    firstTimedPace = Math.min(chosen.pagesPerDay, MOST_PAGES_A_DAY - chosen.pagesPerDay % SHEET_PAGES);
  } else if (measured === null) {
    let fallback: Checked<PaceSchedule> = invalid("The fallback pace exceeds the book size limit.");
    for (const pace of new Set([...prior, config.pagesPerDay])) {
      fallback = plan(pace);
      if (fallback.ok) return fallback;
    }
    return fallback;
  } else {
    const capacity = request.secondRequestKey ? 2 * MAX_SHEETS : MAX_SHEETS;
    firstTimedPace = Math.min(MOST_PAGES_A_DAY, Math.floor(capacity / config.days) * SHEET_PAGES);
  }
  for (let pace = firstTimedPace; pace >= SHEET_PAGES; pace -= SHEET_PAGES) {
    if (measured === null || pace * measured >= DAY_MINUTES_LIMIT) continue;
    const schedule = plan(pace);
    if (schedule.ok && underTimeLimit(schedule.request, measured)) return schedule;
  }
  return invalid(NO_TIMED_PACE);
}

/** Identify the caller's fixed inputs before reading the child's time logs. */
export function preparePace(request: PacedPublishRequest): Checked<PaceIntent> {
  const { requestKey, secondRequestKey, childId, levelConfig, minimumReadDays, position, region, scenario, paceChoice } = request;
  if (typeof requestKey !== "string" || !REQUEST_KEY.test(requestKey)) return invalid("The book request needs a valid request key.");
  if (secondRequestKey !== undefined && (typeof secondRequestKey !== "string" || !REQUEST_KEY.test(secondRequestKey) || secondRequestKey === requestKey)) {
    return invalid("The second book needs a different valid request key.");
  }
  if (paceChoice !== undefined && (!isPaceChoice(paceChoice?.choice) || !isPaceRange(paceChoice.range))) {
    return invalid("The parent's pace choice needs a valid choice and level range.");
  }
  if (position?.ok !== true || position.childId !== childId) return invalid("The position must belong to this child.");
  if ((region !== undefined && typeof region !== "string") || (scenario !== undefined && typeof scenario !== "string")) return invalid("The region and scenario must be text.");
  if (!Number.isSafeInteger(minimumReadDays) || minimumReadDays < 1 || typeof request.estimateMinutesPerPage !== "function") {
    return invalid("The job needs a positive minimum number of read days and a pace estimator.");
  }
  const read = readLevelConfig(levelConfig);
  if (!read.ok) return invalid(...read.problems);
  const snapshot = plainCopy("The snapshot", request.snapshot);
  if (!snapshot.ok) return snapshot;
  const queue = plainCopy("The book queue", position.queue);
  if (!queue.ok) return invalid(...queue.problems);
  if (!Array.isArray(queue.value)) return invalid("The position must have a queue list.");
  const preference = paceChoice && { choice: paceChoice.choice, range: { min: paceChoice.range.min, max: paceChoice.range.max } };
  const paceRequestHash = sha256(canonicalJson({
    snapshot: snapshot.value, levelConfig: read.config, minimumReadDays, queue: queue.value, region: region ?? null, scenario: scenario ?? null,
    ...(preference && { paceChoice: preference }), ...(secondRequestKey && { secondRequestKey }),
  }));
  const fixedPosition = { ...position, queue: queue.value as typeof position.queue };
  return { ok: true, request: { ...request, paceChoice: preference, levelConfig: read.config, snapshot: snapshot.value, position: fixedPosition, paceRequestHash } };
}

function physicalBook(request: PaceIntent, pagesPerDay: number, book: PaceBook, requestKey: string): PublishRequest {
  const { childId, snapshot, region, scenario } = request;
  const sheets = book.sheets.map(({ sheetId, attempt, reason }, i) => ({
    sheetId, attempt, reason, day: book.days[i] - book.days[0] + 1, startsDay: book.starts[i],
  }));
  return { childId, snapshot, region, scenario, requestKey, sheets, pagesPerDay, volume: book.volume,
    ...(takesWholeQueue(request.position, book.sheets) && { wholeQueue: true as const }) };
}

/** The planned physical books, in order: the second uses the second request key. */
export type PacedVolumes = readonly [PublishRequest] | readonly [PublishRequest, PublishRequest];

/** Choose the schedule before reserving a book. A failure leaves the pace decision with the caller. */
export async function planPace(request: PaceIntent, readHistory: () => Promise<PaceHistory>): Promise<Checked<PacedVolumes>> {
  const bank = validateSnapshot(request.snapshot);
  if (!bank.ok) return invalid(...bank.problems);
  const history = await readHistory();
  // Days that all fit come first, at every pace. Only when no pace has them may a book of the last repeats end on a short day.
  const whole = planAtPace(request, bank.snapshot, history, false);
  const short = whole.ok ? null : planAtPace(request, bank.snapshot, history, true);
  const plan = short?.ok ? short : whole;
  if (!plan.ok) return plan;
  const { pagesPerDay, books: [firstBook, secondBook] } = plan.request;
  const first = physicalBook(request, pagesPerDay, firstBook, request.requestKey);
  if (!secondBook) return { ok: true, request: [first] };
  // schedulePace refuses a split book without the second key.
  if (!request.secondRequestKey) return invalid("The schedule needs a second physical book and a second request key.");
  return { ok: true, request: [first, physicalBook(request, pagesPerDay, secondBook, request.secondRequestKey)] };
}

/** The sheets of a saved reservation: each sheet's attempt, day and queue reason, in book order. */
const savedSheets = ({ book, days, reasons }: Allocation["allocation"]): PublishRequest["sheets"] =>
  book.sheets.map(({ sheetId, attempt, startsDay }, i) => ({ sheetId, attempt, startsDay, day: days[i], reason: reasons?.[i] }));

/** A reservation was compared with the queue when it was made, and a retry publishes it whatever the queue is now. */
const reservedQueue = ({ book, paceRequestHash }: Allocation["allocation"]): Pick<PublishRequest, "wholeQueue"> =>
  paceRequestHash !== undefined && onlyRepeats(book.sheets) ? { wholeQueue: true } : {};

/**
 * The fixed request of a saved reservation, with the snapshot of its saved hash: its sheets, days, reasons, pages a day,
 * the single-book day plan or volume, region and scenario. A retry publishes this book whatever the child's scans, pace request or interests are now.
 */
export function savedRequest(active: Allocation, snapshot: unknown): PublishRequest {
  const { book, pagesPerDay, volume, regionFromFamily } = active.allocation;
  return {
    childId: active.childId, snapshot, requestKey: active.requestKey, sheets: savedSheets(active.allocation), pagesPerDay, volume,
    ...reservedQueue(active.allocation),
    ...(book.dayPlan === undefined ? {} : { dayPlan: book.dayPlan }),
    // A family region is pinned by the allocation itself; any other region was the request's.
    ...(book.region !== undefined && !regionFromFamily ? { region: book.region } : {}),
    ...(book.scenario !== undefined ? { scenario: book.scenario } : {}),
  };
}

/** Both retries and compact history replacements use the schedule already reserved for this intent. */
export function reservedPace(request: PaceIntent, active: Allocation): PublishRequest | null {
  const { book, pagesPerDay, paceRequestHash, volume } = active.allocation;
  if (active.requestKey !== request.requestKey || paceRequestHash !== request.paceRequestHash) return null;
  const { childId, snapshot, region, scenario, requestKey } = request;
  return {
    childId, snapshot, region, scenario, requestKey, sheets: savedSheets(active.allocation), pagesPerDay, volume,
    ...reservedQueue(active.allocation),
    ...(book.dayPlan === undefined ? {} : { dayPlan: book.dayPlan }),
  };
}

/** Whether the saved book is the one short book that ends the level for this schedule (planEndingBook). */
function endsInOneBook(request: PaceIntent, active: Allocation): boolean {
  const bank = validateSnapshot(request.snapshot);
  if (!bank.ok) return false;
  const ending = planEndingBook(request.position, active.allocation.pagesPerDay, request.levelConfig.days, bank.snapshot);
  const saved = reservedPace(request, active);
  return ending?.ok === true && saved !== null
    && canonicalJson(saved.sheets) === canonicalJson(physicalBook(request, active.allocation.pagesPerDay, ending, request.requestKey).sheets);
}

/** Resume the second physical book from the first allocation's effective pace. */
export function secondPaceVolume(request: PaceIntent, active: Allocation): Checked<PublishRequest | null> {
  const { volume, pagesPerDay } = active.allocation;
  const { days } = request.levelConfig;
  const mismatch = "The saved first book does not match this two-book schedule.";
  if (!needsTwoBooks(pagesPerDay, days)) return volume ? invalid(mismatch) : { ok: true, request: null };
  // A short book that ends the level is the whole schedule: there is no second book.
  if (!volume && endsInOneBook(request, active)) return { ok: true, request: null };
  if (!request.secondRequestKey || (volume && (volume.part !== 1 || volume.days !== days))) return invalid(mismatch);
  const split = planBookVolumes(request.position, pagesPerDay, days);
  if (!split.ok) return split;
  // Older writers can finish an exact fixed schedule without the volume marker.
  if (!volume) {
    const saved = reservedPace(request, active);
    const first = physicalBook(request, pagesPerDay, split.books[0], request.requestKey);
    if (!saved || canonicalJson(saved.sheets) !== canonicalJson(first.sheets)) return invalid(mismatch);
  }
  return { ok: true, request: physicalBook(request, pagesPerDay, split.books[1], request.secondRequestKey) };
}
