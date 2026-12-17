import { contentRulesFor, WORKBOOK_CONTENT_RULES, type WorkbookContentRules } from "../workbook-v2/checks/content-rules";
import { LEVEL_5_PAGE_LAYOUT, REFERENCE_PAGE_ALIGNMENT, type BookPageLayout } from "../workbook-v2/build/book-input";
import type { CompiledComposition } from "./approved-composition";
import { explicitDayPlanProblem, volumeSchedule } from "../workbook-v2/assemble/physical-schedule";
// What a v2 book job is asked for, checked before anything is written, and the allocation it saves before the build: the
// workbook id, a QR token for each page and the time, with the engine's input hash. The engine makes no id, token or date;
// this adapter does, from the clock and random source the job is given.
import { DEFAULT_ITEMS_PER_BOOK, MOST_PAGES_A_DAY, WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { isUuid } from "@/lib/workbook-content";
import { COVER_PAGES, dayLengths, MAX_TOTAL_PAGES, sheetsOfDay, wrongDay } from "@/lib/workbook-v2/assemble/plan-book";
import { formatFinding, itemPlaces } from "@/lib/workbook-v2/checks/findings";
import { rowMembership } from "@/lib/workbook-v2/checks/membership";
import { repeatFindings } from "@/lib/workbook-v2/checks/repeat-rule";
import { planBook, wholeBook, wholeBookFindings, type BookCheckOptions } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { BookHistory } from "@/lib/workbook-v2/build/book-history";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { bookLevelName, isLevelName, levelLabel, levelNumber } from "@/lib/workbook-v2-bank/level-names";
import { approvalForAllocation } from "./allocation-approval";
import type { AllocationApprovalBinding, AllocationCandidate, AllocationRecord, ApprovalBinding, BookInputJson, PublishRequest } from "./types";

/** The most pages a book may have, and the count a book's pages are a multiple of (architecture 11.3). */
/** The most pages of a printed book with its cover, and its pages and cover come in sheets of 4 (assemble/plan-book.ts). */
export const MAX_PAGES = MAX_TOTAL_PAGES;
export const PAGE_MULTIPLE = 4;
/** A request key: what the caller keeps to try the same book again. */
export const REQUEST_KEY = /^[A-Za-z0-9:_-]{8,120}$/;
/** A QR token of a v2 page: 24 URL-safe characters (18 random bytes). */
export const V2_QR_TOKEN = /^[A-Za-z0-9_-]{24}$/;

/** Which story pack the publisher requests from the family's mailing address. */
export function workbookRegionForPostal(postal: string | null): "CA" | "US" | undefined {
  const code = postal?.trim();
  if (code && /^[ABCEGHJ-NPRSTVXY][0-9][A-Z] ?[0-9][A-Z][0-9]$/i.test(code)) return "CA";
  if (code && /^\d{5}(?:-\d{4})?$/.test(code)) return "US";
}

/** The text of a page's QR code: the desk link of the page, as a v1 page prints it. */
export const pageLink = (token: string) => `https://unicalearning.com/tutor/p/${token}`;

const hasStoryPacks = (snapshot: unknown): snapshot is Record<string, unknown> =>
  isRecord(snapshot) && Object.hasOwn(snapshot, "regionPacks");

export function familyPackProblem(snapshot: unknown, region: string | undefined): string | undefined {
  if (region === undefined || !hasStoryPacks(snapshot)) return;
  const packs = plainCopy("Region packs", Object.getOwnPropertyDescriptor(snapshot, "regionPacks")?.value);
  if (!packs.ok || !Array.isArray(packs.value)) return;
  if (!packs.value.some((pack) => isRecord(pack) && pack.id === region)) {
    return `The snapshot has no approved story pack for the family's region "${region}".`;
  }
}

/** The engine's book request for an allocation. */
export function bookInput(request: PublishRequest, workbookId: string, qrTokens: readonly string[], history?: BookHistory, familyRegion?: string, composition?: CompiledComposition, contentRules?: WorkbookContentRules): BookInputJson {
  const region = hasStoryPacks(request.snapshot) ? familyRegion ?? request.region : undefined;
  const book: BookInputJson = {
    bookId: workbookId, childId: request.childId,
    ...(contentRules && { contentRules }),
    sheets: request.sheets.map((s, i) => {
      const pair = composition?.pairs[i];
      return {
        sheetId: s.sheetId, attempt: s.attempt, startsDay: s.startsDay,
        qr: { front: pageLink(qrTokens[2 * i]), back: pageLink(qrTokens[2 * i + 1]) },
        ...(s.reason === "practice" && { practice: true as const }),
        ...(pair && { pins: { front: pair.front.questions, back: pair.back.questions } }),
      };
    }),
    ...(request.dayPlan === undefined ? {} : { dayPlan: [...request.dayPlan] }),
    ...(region === undefined ? {} : { region }),
    ...(request.scenario === undefined ? {} : { scenario: request.scenario }),
    ...(history === undefined ? {} : { history }),
  };
  return composition ? { ...book, compositionHash: sha256(canonicalJson(book)) } : book;
}

const isWhole = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** What is wrong with a request's own fields, or null. The engine checks the snapshot and the sheets. */
export function requestProblem(r: PublishRequest, legacyMissingReason = false, endsLevel = endsLevelOf(r)): string | null {
  if (typeof r.requestKey !== "string" || !REQUEST_KEY.test(r.requestKey)) return "the request key is not 8 to 120 letters, digits, :, _ or -";
  if (!isUuid(r.childId)) return "the child id is not a UUID";
  if (!Array.isArray(r.sheets) || r.sheets.length === 0) return "the book has no sheets";
  const total = r.sheets.length * 2 + COVER_PAGES;
  if (total % PAGE_MULTIPLE !== 0 || total > MAX_PAGES) return `the pages of a book and the ${COVER_PAGES} of its cover are a multiple of ${PAGE_MULTIPLE}, up to ${MAX_PAGES}, and this book has ${total}`;
  let day = 0;
  for (const [i, s] of r.sheets.entries()) {
    if (!isWhole(s.day, 1, 100) || typeof s.startsDay !== "boolean") return `sheet ${i + 1} has no day`;
    if (s.startsDay !== (s.day !== day) || (s.startsDay && s.day !== day + 1)) return `sheet ${i + 1}: each day starts with its first sheet, and the days follow in order`;
    const missingLegacyReason = legacyMissingReason && s.reason === undefined && isWhole(s.attempt, 2, Number.MAX_SAFE_INTEGER);
    if (s.attempt === 1 ? s.reason !== undefined && s.reason !== "new" : !missingLegacyReason && s.reason !== "repeat" && s.reason !== "unscanned" && s.reason !== "practice") {
      return `sheet ${i + 1}: the queue reason does not match the attempt`;
    }
    day = s.day;
  }
  const starts = r.sheets.map((s) => s.startsDay);
  if (r.dayPlan !== undefined) {
    if (r.volume !== undefined) return "an explicit day plan belongs to one book and cannot be used with a split volume";
    const problem = explicitDayPlanProblem(r.dayPlan, starts);
    if (problem) return problem;
    const average = Math.round(2 * r.sheets.length / r.dayPlan.length);
    if (r.pagesPerDay !== average) return `an explicit day plan requires pagesPerDay to be its rounded average of ${average}`;
    return null;
  }
  const pagesPerDay = pagesPerDayOf(r);
  if (!isWhole(pagesPerDay, 2, MOST_PAGES_A_DAY)) return `pages a day is a whole number from 2 to ${MOST_PAGES_A_DAY}, and this book has ${pagesPerDay}`;
  const lengths = dayLengths(starts);
  if (r.volume !== undefined) {
    const expected = r.volume && volumeSchedule(pagesPerDay, r.volume)?.lengths;
    return expected && expected.length === lengths.length && expected.every((n, i) => n === lengths[i])
      ? null : "the days do not match this volume of the schedule";
  }
  // A book that ends its level may end on a short last day (assemble/plan-book.ts); the level check holds the built book to it too.
  const wrong = wrongDay(lengths, pagesPerDay, endsLevel);
  if (wrong >= 0) return `day ${wrong + 1} has ${lengths[wrong]} ${lengths[wrong] === 1 ? "sheet" : "sheets"}, and at ${pagesPerDay} pages a day this day needs ${sheetsOfDay(wrong, pagesPerDay)} (the last day may have one more, so that the book has an even number of sheets)`;
  return null;
}

/**
 * Whether a request ends its snapshot's level: its last sheet is the last sheet of the last topic, or the practice-only
 * sheet that only a book that ends its level has (UNI-328).
 */
function endsLevelOf(r: PublishRequest): boolean {
  const topics = isRecord(r.snapshot) && Array.isArray(r.snapshot.topics) ? r.snapshot.topics : [];
  const ids = topics.flatMap((topic: unknown) => (isRecord(topic) && Array.isArray(topic.sheets) ? topic.sheets : []));
  const last = r.sheets[r.sheets.length - 1];
  return last?.reason === "practice" || (typeof last?.sheetId === "string" && ids[ids.length - 1] === last.sheetId);
}

/** Only a fixed-pace request may infer its pace from the first day. */
export const pagesPerDayOf = (r: PublishRequest): number =>
  r.pagesPerDay ?? (r.dayPlan === undefined ? 2 * r.sheets.filter((s) => s.day === 1).length : Number.NaN);

/** Read the configured item limit for the snapshot's level name, including levels that have no pacing policy yet. */
export function itemsPerBookFor(levelName: string): number {
  return WORKBOOK_1_PACES.find(entry => entry.names.includes(levelName))?.config.maxItemsPerBook ?? DEFAULT_ITEMS_PER_BOOK;
}

export const reasonsOf = (request: PublishRequest) => request.sheets.map((sheet) => sheet.reason ?? "new");

/**
 * The levels of a snapshot as `workbooks.levels` holds them: a numbered level from 1 to 30 as its number, and Calc 1 or
 * Calc 2, which have no number, as no number (the book then keeps the name, AllocationRecord.levelName). Null otherwise.
 */
function levelsOf(levelName: string): number[] | null {
  const n = levelNumber(levelName);
  if (n !== null) return n <= 30 ? [n] : null;
  return isLevelName(levelName) ? [] : null;
}

/** The level name of an allocation: its own name, or the number of its one level (allocations of numbered levels hold no name). */
export function allocationLevelName(allocation: Pick<AllocationRecord, "levels" | "levelName">): string | null {
  return bookLevelName(allocation.levels, allocation.levelName);
}

export interface AllocationSource {
  workbookId: string;
  qrTokens: string[];
  allocatedAt: string;
  parentId: string;
  history?: BookHistory;
  historyVersion?: string;
  familyRegion?: string;
  paceRequestHash?: string;
  approval?: ApprovalBinding;
  previousApproval?: AllocationApprovalBinding;
  priorContentRules?: WorkbookContentRules | null;
  priorPageLayout?: BookPageLayout | null;
  /** Prototype: forms taught by this child's issued books. */
  taughtForms?: string[];
}

/**
 * The allocation of a request, with every check of the book that needs no drawing: a book that cannot be built is refused
 * here, before anything is written.
 */
export function allocationOf(request: PublishRequest, source: AllocationSource): { ok: true; candidate: AllocationCandidate; input: Uint8Array } | { ok: false; problems: string[] } {
  const problem = requestProblem(request);
  if (problem) return { ok: false, problems: [problem] };
  if (source.qrTokens.length !== request.sheets.length * 2 || !source.qrTokens.every((t) => V2_QR_TOKEN.test(t)) || new Set(source.qrTokens).size !== source.qrTokens.length) {
    return { ok: false, problems: ["each page needs its own QR token"] };
  }
  const familyRegion = hasStoryPacks(request.snapshot) ? source.familyRegion : undefined;
  const { approval } = source;
  const composition = approval?.composition;
  if (approval && source.historyVersion === undefined) {
    return { ok: false, problems: ["an approved book needs a versioned allocation"] };
  }
  if (composition && (composition.pairs.length !== request.sheets.length
    || composition.pairs.some((pair, i) => pair.id !== request.sheets[i].sheetId)
    || composition.snapshotHash !== sha256(canonicalJson(request.snapshot)))) {
    return { ok: false, problems: ["the compiled input no longer matches the approved composition"] };
  }
  if (approval && familyRegion !== undefined && request.region !== familyRegion) {
    return { ok: false, problems: ["the approved plan does not match the family's region"] };
  }
  const level = (request.snapshot as { level?: { name?: string; contentRules?: unknown } } | null)?.level;
  const levelName = level?.name;
  const pageLayout = source.priorPageLayout === undefined
    ? approval ? null : levelName === "5" ? LEVEL_5_PAGE_LAYOUT : REFERENCE_PAGE_ALIGNMENT
    : source.priorPageLayout;
  const layout = pageLayout ? { pageLayout } : {};
  const contentRules = source.priorContentRules === undefined
    ? contentRulesFor(level)
    : source.priorContentRules ?? undefined;
  const book = { ...bookInput(request, source.workbookId, source.qrTokens, source.history, familyRegion, composition, contentRules), ...layout,
    ...(contentRules && source.taughtForms?.length && { taughtForms: source.taughtForms }) };
  const grants = approval?.repeatApproval?.occurrences;
  if (grants && !composition) return { ok: false, problems: ["an earlier-sheet repeat grant needs the exact approved composition"] };
  const plan = planBook({ snapshot: request.snapshot, book }, undefined, undefined,
    { ...(source.priorContentRules === null && { legacyContent: true as const }), approvedEarlierSheetRepeats: grants });
  if (!plan.ok) return { ok: false, problems: plan.problems };
  const levels = levelName && levelsOf(levelName);
  if (!levelName || !levels) return { ok: false, problems: ["the level of the snapshot is not a level from 1 to 30, Calc 1 or Calc 2"] };
  const pagesPerDay = pagesPerDayOf(request);
  const maxItems = itemsPerBookFor(levelName), itemCount = plan.items.length;
  if (itemCount > maxItems) return { ok: false, problems: [`${levelLabel(levelName)} allows ${maxItems} items per book. This book has ${itemCount}.`] };
  // A published book is a whole book: one that breaks its page count, order or days is refused before it is allocated.
  const whole = wholeBookFindings(plan, pagesPerDay, request.volume);
  if (whole.length > 0) return { ok: false, problems: [...new Set(whole.map(formatFinding))] };
  if (grants) {
    const repeats = repeatFindings({
      ...plan.source, items: plan.items, earlierSheetRepeats: grants,
      ...(contentRules === WORKBOOK_CONTENT_RULES && { strictEarlierSheetRepeats: true as const }),
    }, itemPlaces(plan.pages, plan.items), rowMembership());
    if (repeats.length > 0) return { ok: false, problems: [...new Set(repeats.map(formatFinding))] };
  }
  const saved: SavedInput = {
    format: 1, snapshot: request.snapshot, book, checks: wholeBook(pagesPerDay, request.volume),
    ...(approval && { approval }),
  };
  const input = new TextEncoder().encode(canonicalJson(saved));
  // The saved input keeps the exact pins. The allocation's book just needs the schedule and QR values.
  const pinnedBook = { ...bookInput(request, source.workbookId, source.qrTokens, undefined, familyRegion, undefined, contentRules), ...layout };
  const reservedApproval = approvalForAllocation(approval, source.previousApproval);
  const allocation: AllocationRecord = {
    format: 1, snapshotId: plan.snapshot.id, snapshotHash: plan.snapshot.hash, levels, ...(levels.length === 0 && { levelName }), pagesPerDay, ...(request.volume && { volume: request.volume }), maxItems, itemCount,
    book: source.historyVersion === undefined ? book : pinnedBook,
    ...(source.historyVersion === undefined ? {} : { historyVersion: source.historyVersion }),
    ...(source.historyVersion !== undefined || approval ? { inputDigest: sha256(input) } : {}),
    ...(reservedApproval && { approval: reservedApproval }),
    ...(source.historyVersion !== undefined && source.history?.latestIssuedBook !== undefined ? { historyFormat: 2 as const } : {}),
    days: request.sheets.map((s) => s.day), reasons: reasonsOf(request), qrTokens: source.qrTokens,
    ...(source.paceRequestHash === undefined ? {} : { paceRequestHash: source.paceRequestHash }),
    ...(familyRegion === undefined ? {} : { regionFromFamily: true as const }),
  };
  if (composition && new TextEncoder().encode(canonicalJson(allocation)).length >= 500_000) {
    return { ok: false, problems: ["the approved composition exceeds the allocation size limit"] };
  }
  return {
    ok: true, input,
    candidate: {
      childId: request.childId, workbookId: source.workbookId, requestKey: request.requestKey, inputHash: plan.inputHash,
      inputPath: `${source.parentId}/${source.workbookId}/${plan.inputHash}.json`, allocatedAt: source.allocatedAt, allocation,
    },
  };
}

/**
 * The saved input of a book: the snapshot and the book request, as canonical JSON, and what the book is for its checks
 * (a whole book with its pages a day). Replay builds from it. An input saved before `checks` was kept has none, and is
 * checked as a part of a book.
 */
export interface SavedInput { format: 1; snapshot: unknown; book: BookInputJson; checks?: BookCheckOptions; approval?: ApprovalBinding }
