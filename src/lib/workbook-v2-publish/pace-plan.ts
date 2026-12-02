import { readLevelConfig, type ReadLevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { dayLengths, MAX_SHEETS, planBookDays } from "@/lib/workbook-v2/assemble/plan-book";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { itemsPerBookFor, MOST_PAGES_A_DAY, REQUEST_KEY } from "./input";
import type { Allocation, PacedPublishRequest, PaceHistory, PublishRequest } from "./types";

const DAY_LIMIT_MINUTES = 25;

type Checked<T> = { ok: true; request: T } | { ok: false; problems: string[] };
const invalid = (...problems: string[]) => ({ ok: false as const, problems });

export interface PaceIntent extends PacedPublishRequest {
  levelConfig: ReadLevelConfig;
  paceRequestHash: string;
}

function planAtPace(request: PaceIntent, bank: Snapshot, history: PaceHistory) {
  const { levelConfig: config } = request;
  const { days } = config;
  const maxPace = Math.min(MOST_PAGES_A_DAY, Math.floor(MAX_SHEETS / days) * 2);
  const maxItems = Math.min(config.maxItemsPerBook, itemsPerBookFor(Number(bank.level.name)));
  const plan = (pagesPerDay: number) => {
    const schedule = planBookDays(request.position, { pagesPerDay, days });
    if (!schedule.ok) return schedule;
    let items = 0;
    for (const { sheetId } of schedule.sheets) {
      const sheet = bank.sheets.get(sheetId);
      if (!sheet) return { ok: false as const, problems: [`The snapshot does not contain sheet "${sheetId}".`] };
      items += [...sheet.front.rows, ...sheet.back.rows].reduce((sum, row) => sum + row.items, 0);
    }
    if (items > maxItems) return { ok: false as const, problems: [`This book has ${items} items. It can have at most ${maxItems}.`] };
    return { ...schedule, pagesPerDay };
  };

  if (history.readDays.length < request.minimumReadDays) {
    let problems = ["The fallback pace exceeds the book size limit."];
    for (const pace of new Set([...history.priorPaces, config.pagesPerDay])) {
      if (pace === null || !Number.isSafeInteger(pace) || pace < 2 || pace > maxPace || pace % 2 !== 0) continue;
      const schedule = plan(pace);
      if (schedule.ok) return schedule;
      problems = schedule.problems;
    }
    return { ok: false as const, problems };
  }

  const minutesPerPage = request.estimateMinutesPerPage(history.readDays);
  if (!Number.isFinite(minutesPerPage) || minutesPerPage <= 0) {
    return { ok: false as const, problems: ["The pace estimate must be a positive number of minutes per page."] };
  }
  for (let pace = maxPace; pace >= 2; pace -= 2) {
    if (pace * minutesPerPage >= DAY_LIMIT_MINUTES) continue;
    const schedule = plan(pace);
    if (!schedule.ok) continue;
    // The assembler can add one sheet to the last day to make the book's sheet count even.
    const largestDay = 2 * Math.max(...dayLengths(schedule.starts));
    if (largestDay * minutesPerPage < DAY_LIMIT_MINUTES) return schedule;
  }
  return { ok: false as const, problems: ["No permitted pace fits the book and keeps each day under 25 predicted minutes."] };
}

/** Identify the caller's fixed inputs before reading the child's time logs. */
export function preparePace(request: PacedPublishRequest): Checked<PaceIntent> {
  const { requestKey, childId, levelConfig, minimumReadDays, position, region, scenario } = request;
  if (typeof requestKey !== "string" || !REQUEST_KEY.test(requestKey)) return invalid("The book request needs a valid request key.");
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
  const paceRequestHash = sha256(canonicalJson({
    snapshot: snapshot.value, levelConfig: read.config, minimumReadDays, queue: queue.value, region: region ?? null, scenario: scenario ?? null,
  }));
  const fixedPosition = { ...position, queue: queue.value as typeof position.queue };
  return { ok: true, request: { ...request, levelConfig: read.config, snapshot: snapshot.value, position: fixedPosition, paceRequestHash } };
}

/** Choose the schedule before reserving a book. A failure leaves the pace decision with the caller. */
export async function planPace(request: PaceIntent, readHistory: () => Promise<PaceHistory>): Promise<Checked<PublishRequest>> {
  const bank = validateSnapshot(request.snapshot);
  if (!bank.ok) return invalid(...bank.problems);
  const plan = planAtPace(request, bank.snapshot, await readHistory());
  if (!plan.ok) return plan;
  const sheets = plan.sheets.map((sheet, i) => ({ ...sheet, day: plan.days[i], startsDay: plan.starts[i] }));
  return { ok: true, request: { ...request, sheets, pagesPerDay: plan.pagesPerDay } };
}

/** Both retries and compact history replacements use the schedule already reserved for this intent. */
export function reservedPace(request: PaceIntent, active: Allocation): PublishRequest | null {
  const { book, days, reasons, pagesPerDay, paceRequestHash } = active.allocation;
  if (active.requestKey !== request.requestKey || paceRequestHash !== request.paceRequestHash) return null;
  const sheets = book.sheets.map(({ sheetId, attempt, startsDay }, i) => ({
    sheetId, attempt, startsDay, day: days[i], reason: reasons?.[i],
  }));
  return { ...request, sheets, pagesPerDay };
}
