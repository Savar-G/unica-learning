import { isUuid } from "@/lib/workbook-content";
import { readLevelConfig, type ReadLevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { dayLengths, MAX_SHEETS, planBookDays } from "@/lib/workbook-v2/assemble/plan-book";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { validateSnapshot, type Snapshot } from "@/lib/workbook-v2/bank/snapshot";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { allocationOf, itemsPerBookFor, MOST_PAGES_A_DAY, REQUEST_KEY } from "./input";
import type { JobDeps } from "./job";
import type { AllocateResult, PacedPublishRequest, PaceHistory } from "./types";

const DAY_LIMIT_MINUTES = 25;

type Invalid = { status: "invalid"; problems: string[] };
const invalid = (...problems: string[]): Invalid => ({ status: "invalid", problems });

function planAtPace(request: PacedPublishRequest, config: ReadLevelConfig, bank: Snapshot, history: PaceHistory) {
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

/** Resolve the pace once for this request key. A retry takes its schedule and pace from the allocation. */
export async function allocatePacedBook(deps: JobDeps, request: PacedPublishRequest, parentId: string): Promise<AllocateResult | Invalid> {
  const { requestKey, childId, levelConfig, minimumReadDays, position, region, scenario } = request;
  if (typeof requestKey !== "string" || !REQUEST_KEY.test(requestKey) || !isUuid(childId)) return invalid("The book request needs a valid key and child ID.");
  if (position?.ok !== true || position.childId !== childId) return invalid("The position must belong to this child.");
  if ((region !== undefined && typeof region !== "string") || (scenario !== undefined && typeof scenario !== "string")) return invalid("The region and scenario must be text.");
  if (!Number.isSafeInteger(minimumReadDays) || minimumReadDays < 1 || typeof request.estimateMinutesPerPage !== "function") {
    return invalid("The job needs a positive minimum number of read days and a pace estimator.");
  }
  const read = readLevelConfig(levelConfig);
  if (!read.ok) return invalid(...read.problems);
  const queue = plainCopy("The book queue", position.queue);
  if (!queue.ok) return invalid(...queue.problems);
  if (!Array.isArray(queue.value)) return invalid("The position must have a queue list.");
  const paceRequestHash = sha256(canonicalJson({
    snapshot: request.snapshot, levelConfig: read.config, minimumReadDays, queue: queue.value, region: region ?? null, scenario: scenario ?? null,
  }));
  const matches = (saved: Extract<AllocateResult, { status: "existing" | "allocated" }>) =>
    saved.parentId === parentId && saved.childId === childId && saved.requestKey === requestKey && saved.allocation.paceRequestHash === paceRequestHash;

  const savedPlan = async () => {
    const previous = await deps.store.findAllocation(requestKey, childId, parentId);
    if (!previous) return null;
    const saved = { ...previous, status: "existing" as const };
    return matches(saved) ? saved : invalid("the request key was used for another book");
  };
  const previous = await savedPlan();
  if (previous) return previous;
  const rejectPlan = async (problems: string[]) => await savedPlan() ?? invalid(...problems);

  const bank = validateSnapshot(request.snapshot);
  if (!bank.ok) return invalid(...bank.problems);
  const fixedPosition = { ...position, queue: queue.value as typeof position.queue };
  const plan = planAtPace({ ...request, position: fixedPosition }, read.config, bank.snapshot, await deps.store.paceHistory(childId, parentId));
  if (!plan.ok) return rejectPlan(plan.problems);
  const sheets = plan.sheets.map((sheet, i) => ({ ...sheet, day: plan.days[i], startsDay: plan.starts[i] }));
  const planned = allocationOf({ ...request, sheets, pagesPerDay: plan.pagesPerDay }, {
    workbookId: deps.uuid(), qrTokens: Array.from({ length: sheets.length * 2 }, () => deps.token()),
    allocatedAt: deps.now().toISOString(), parentId,
  });
  if (!planned.ok) return rejectPlan(planned.problems);
  planned.candidate.allocation.paceRequestHash = paceRequestHash;
  const saved = await deps.store.allocate(planned.candidate);
  if (saved.status === "refused") return saved;
  return matches(saved) ? saved : invalid("the request key was used for another book");
}
