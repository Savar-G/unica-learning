// The v2 book job (UNI-141, architecture 10.3 "Book job order"):
// 1. Check the family and plan the book. Build it in memory and run every check that can refuse it, drawing, PDF and rows
//    included, so a refused book reserves nothing. Then reserve its allocation before saving the immutable input file.
//    A split paced book does this for both volumes, then reserves both in one transaction; each is published later from
//    its reservation. A retry with the same request key reuses them; resumeV2Book publishes them from the saved
//    reservations alone. A book that is published under that input hash already is given back with no build.
// 2. For a trusted first book, bind the approved authority to the saved input. Then build with buildBook.
// 3. Upload the PDF and each page image, each named by its SHA-256; a path that exists already counts as stored.
// 4. Write all rows in one call to publish_v2_workbook. When that call fails or its answer is lost, read the book by its
//    input hash before one retry. Approved completions also recheck the exact saved reservation at the SQL fence.
// The record of each run says the time of each step and the bytes and rows it wrote.
import { isUuid } from "@/lib/workbook-content";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { buildBook, wholeBook, type BuildResult } from "@/lib/workbook-v2/build/build-book";
import { bookInputHash } from "@/lib/workbook-v2/build/book-input";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { writeBook } from "./contract-writer";
import { APPROVAL_MISMATCH, FIRST_BOOK_ONLY, hasIssuanceFields, ISSUE_AUTHORITY_REQUIRED, readApprovedBook, sameApproval, UNTRUSTED_ISSUANCE_FIELDS, type ApprovedBookKeys, type ApprovedBookSource } from "./approved-request";
import { hasPairsReference } from "./allocation-approval";
import { allocationOf, bookInput, familyPackProblem, pagesPerDayOf, reasonsOf, requestProblem, type SavedInput } from "./input";
import { planPace, preparePace, reservedPace, savedRequest, secondPaceVolume, type PaceIntent } from "./pace-plan";
import { historyScope, STALE_HISTORY, type IssuedHistory } from "./printed-history";
import { checksOf } from "./replay";
import { matchesSavedApproval, parseSavedBook } from "./saved-approved-input";
import { taughtFormsOf } from "./taught-forms";
import type { AllocateResult, Allocation, AllocationApprovalBinding, ApprovalBinding, PacedPublishRequest, PublishPayload, PublishRequest, PublishedRef, V2File, V2PublishStore, V2Storage } from "./types";

export interface JobDeps {
  /** Format for new reservations. Existing keys always resume with their saved format. */
  historyWriter: "legacy" | "compact";
  store: V2PublishStore;
  files: V2Storage;
  /** Opened only when a book is built. */
  renderer: () => Promise<Renderer>;
  now: () => Date;
  /** Milliseconds, for the times of the record. */
  clock: () => number;
  uuid: () => string;
  /** A QR token: 24 URL-safe characters. */
  token: () => string;
  /**
   * PROTOTYPE switch, off while absent: no production caller gives it. The saved inputs of the child's published books. A form
   * that one of them teaches with a printed Solution then needs none on the new sheets of the next book (taught-forms.ts).
   */
  issuedInputs?: (childId: string, parentId: string) => Promise<Uint8Array[]>;
}

export type SavedFirstBook = Pick<Allocation, "parentId" | "workbookId" | "inputHash" | "inputPath"> & {
  inputDigest: string;
  approval: AllocationApprovalBinding;
};

/** Supplied only by the trusted caller with an explicit bind grant for this request. */
export type FirstBookBinding = (keys: ApprovedBookKeys, saved: SavedFirstBook) => Promise<boolean>;
type ApprovedJobDeps = JobDeps & { bindFirstBook?: FirstBookBinding };

export interface TimingRecord {
  httpStatus: 200 | 201;
  status: "published" | "existing";
  workbookId: string;
  printedRevision: string | null;
  inputHash: string;
  inputPath: string;
  counts: { pages: number; questions: number; itemAnswers: number; sheets: number; timeLogs: number };
  /** pdf + images + input = total. */
  bytes: { pdf: number; images: number; input: number; total: number };
  /** allocate + build + upload + publish + overhead = total. */
  timingMs: { allocate: number; build: number; upload: number; publish: number; overhead: number; total: number };
}

export type JobResult =
  | { status: "published" | "existing"; record: TimingRecord; secondVolume?: TimingRecord }
  | { status: "refused"; reason: "unknown-child" | "not-test-family" | "database"; detail: string }
  | { status: "invalid"; problems: string[] }
  | { status: "failed"; problems: string[] };

const UPLOADS_AT_ONCE = 8;

async function uploadAll(files: V2Storage, list: readonly V2File[]): Promise<void> {
  let next = 0;
  let failed = false;
  let firstError: unknown;
  const worker = async () => {
    while (!failed && next < list.length) {
      const file = list[next++];
      try {
        await files.put(file);
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
        return;
      }
    }
  };
  await Promise.allSettled(Array.from({ length: Math.min(UPLOADS_AT_ONCE, list.length) }, worker));
  if (failed) throw firstError;
}

type PublishOutcome = { status: "published" | "existing"; ref: PublishedRef } | { status: "refused"; reason: string };
type ConfirmedCompletion = { status: "existing"; ref: PublishedRef } | { status: "refused"; reason: string };

/** On a lost answer, read first. An approved book's reference is only a hint until the fence confirms it. */
export async function publishOnce(store: V2PublishStore, payload: PublishPayload, approved?: {
  checkAuthority: () => Promise<string | null>;
  confirmExisting: (ref: PublishedRef) => Promise<ConfirmedCompletion>;
}): Promise<PublishOutcome> {
  for (let attempt = 1; ; attempt++) {
    const denied = await approved?.checkAuthority();
    if (denied) return { status: "refused", reason: denied };
    let result;
    try {
      result = await store.publish(payload);
    } catch (error) {
      const found = await store.findByInputHash(payload.workbook.inputHash);
      if (found) return approved ? approved.confirmExisting(found) : { status: "existing", ref: found };
      if (attempt >= 2) throw error;
      continue;
    }
    if (result.status === "refused") return result;
    const ref = { workbookId: result.workbookId, printedRevision: result.printedRevision };
    return result.status === "existing" && approved ? approved.confirmExisting(ref) : { status: result.status, ref };
  }
}

/**
 * An allocation that a request key or an input hash already has is reused only for the same book: the same child, sheets,
 * pages per day, region and interest (the ids and tokens are the allocation's), and the same snapshot (its input hash).
 */
function sameBook(request: PublishRequest, a: Allocation, approval?: ApprovalBinding): boolean {
  if (!sameApproval(a.allocation.approval, approval)) return false;
  if (a.childId !== request.childId || a.allocation.pagesPerDay !== pagesPerDayOf(request)) return false;
  if (canonicalJson(request.volume ?? null) !== canonicalJson(a.allocation.volume ?? null)) return false;
  if (request.sheets.some((sheet, i) => sheet.day !== a.allocation.days[i])) return false;
  const savedReasons = a.allocation.reasons;
  if (savedReasons !== undefined && canonicalJson(savedReasons) !== canonicalJson(reasonsOf(request))) return false;
  const { book, qrTokens, regionFromFamily } = a.allocation;
  const asked = {
    ...bookInput(request, a.workbookId, qrTokens, book.history, regionFromFamily ? book.region : undefined),
    ...(book.contentRules && { contentRules: book.contentRules }),
    ...(book.pageLayout && { pageLayout: book.pageLayout }),
  };
  if (canonicalJson(asked) !== canonicalJson(a.allocation.book)) return false;
  const snapshot = plainCopy("The snapshot", request.snapshot);
  if (!snapshot.ok) return false;
  const hash = sha256(canonicalJson(snapshot.value));
  return a.allocation.historyVersion === undefined ? bookInputHash(hash, asked) === a.inputHash : hash === a.allocation.snapshotHash;
}

const NO_COUNTS = { pages: 0, questions: 0, itemAnswers: 0, sheets: 0, timeLogs: 0 };
export const PUBLISH_REQUEST_CHANGED = "the request key was used for another book";
const ALLOCATION_CHANGED = "the book does not match its allocation";
const SAVED_INPUT_CHANGED = "the saved input does not match its allocation";
const INPUT_CHANGED: JobResult = { status: "failed", problems: [SAVED_INPUT_CHANGED] };
type TestFamily = { parentId: string; region?: string };
type InputPlan = ReturnType<typeof allocationOf>;

function recordBook(deps: JobDeps, active: Allocation, started: number, status: "published" | "existing", ref: PublishedRef, counts: TimingRecord["counts"], pdf: number, images: number, inputBytes: number, t: Omit<TimingRecord["timingMs"], "overhead" | "total">): TimingRecord {
  const total = Math.max(0, Math.ceil(deps.clock() - started));
  // (Each step rounds down and the total up, so the overhead is never below 0.)
  const steps = { allocate: Math.floor(t.allocate), build: Math.floor(t.build), upload: Math.floor(t.upload), publish: Math.floor(t.publish) };
  const overhead = total - steps.allocate - steps.build - steps.upload - steps.publish;
  return {
    httpStatus: status === "published" ? 201 : 200, status, workbookId: ref.workbookId, printedRevision: ref.printedRevision,
    inputHash: active.inputHash, inputPath: active.inputPath, counts,
    bytes: { pdf, images, input: inputBytes, total: pdf + images + inputBytes }, timingMs: { ...steps, overhead, total },
  };
}

function alreadyPublished(deps: JobDeps, allocation: Allocation, ref: PublishedRef, started: number): JobResult {
  return {
    status: "existing",
    record: recordBook(deps, allocation, started, "existing", ref, NO_COUNTS, 0, 0, 0,
      { allocate: deps.clock() - started, build: 0, upload: 0, publish: 0 }),
  };
}

async function confirmApprovedCompletion(deps: JobDeps, a: Allocation, hint: PublishedRef): Promise<ConfirmedCompletion> {
  if (hint.workbookId !== a.workbookId) return { status: "refused", reason: ALLOCATION_CHANGED };
  const { inputDigest, historyVersion, snapshotId, snapshotHash } = a.allocation;
  const canonicalPath = `${a.parentId}/${a.workbookId}/${a.inputHash}.json`;
  if (!inputDigest || historyVersion === undefined || a.inputPath !== canonicalPath) return { status: "refused", reason: SAVED_INPUT_CHANGED };
  const bytes = await deps.files.get(a.inputPath);
  if (bytes === null || sha256(bytes) !== inputDigest) return { status: "refused", reason: SAVED_INPUT_CHANGED };
  if (hasPairsReference(a.allocation.approval)) {
    const saved = parseSavedBook(bytes);
    if (!saved || typeof saved === "string" || !matchesSavedApproval(saved, a.allocation.approval)) {
      return { status: "refused", reason: SAVED_INPUT_CHANGED };
    }
  }
  const result = await deps.store.confirmApproved({
    workbook: { id: a.workbookId, childId: a.childId, number: a.workbookNumber, inputHash: a.inputHash, inputPath: a.inputPath,
      bankSnapshotId: snapshotId, bankSnapshotHash: snapshotHash },
    confirmApproved: { parentId: a.parentId, requestKey: a.requestKey, inputDigest },
  });
  if (result.status === "refused") return result;
  if (result.status !== "existing" || result.workbookId !== a.workbookId) return { status: "refused", reason: ALLOCATION_CHANGED };
  return { status: "existing", ref: { workbookId: result.workbookId, printedRevision: result.printedRevision } };
}

export async function publishV2Book(deps: JobDeps, request: PublishRequest | PacedPublishRequest): Promise<JobResult> {
  if (hasIssuanceFields(request)) return { status: "invalid", problems: [UNTRUSTED_ISSUANCE_FIELDS] };
  return publishBook(deps, request);
}

/** Trusted prepared-book entry. The ordinary request cannot supply its own approval. */
export async function publishApprovedV2Book(deps: ApprovedJobDeps, source: ApprovedBookSource, keys: ApprovedBookKeys): Promise<JobResult> {
  const resolved = await readApprovedBook(source, keys);
  if (!resolved.ok) return { status: "invalid", problems: [resolved.problem] };
  return publishBook(deps, resolved.request, approvedRun(deps, source, keys, resolved.binding));
}

interface ApprovedRun {
  binding: ApprovalBinding;
  checkAuthority: () => Promise<string | null>;
  bindSaved: (saved: SavedFirstBook) => Promise<boolean>;
  reservation?: Allocation;
}

function approvedRun(deps: ApprovedJobDeps, source: ApprovedBookSource, keys: ApprovedBookKeys, binding: ApprovalBinding, reservation?: Allocation): ApprovedRun {
  return {
    binding, reservation,
    async bindSaved(saved) {
      return await deps.bindFirstBook?.(keys, saved) === true;
    },
    async checkAuthority() {
      const current = await readApprovedBook(source, keys, binding);
      return current.ok ? null : current.problem;
    },
  };
}

export async function resumeApprovedV2Book(deps: ApprovedJobDeps, source: ApprovedBookSource, keys: Omit<ApprovedBookKeys, "approvalId">): Promise<JobResult | null> {
  const family = await deps.store.family(keys.childId);
  if (family.status === "unknown-child") return { status: "refused", reason: "unknown-child", detail: "the child is not known" };
  if (family.status === "not-test") return { status: "refused", reason: "not-test-family", detail: "v2 books are only for test families" };
  const active = await deps.store.findAllocation(keys.requestKey, keys.childId, family.parentId);
  if (!active) return null;
  const approval = active.allocation.approval;
  if (!approval) return { status: "invalid", problems: [APPROVAL_MISMATCH] };
  const approvedKeys = { ...keys, approvalId: approval.id };
  const resolved = await readApprovedBook(source, approvedKeys, approval);
  if (!resolved.ok) return { status: "invalid", problems: [resolved.problem] };
  const problem = requestProblem(resolved.request);
  return problem ? { status: "invalid", problems: [problem] }
    : publishWithRetries(deps, resolved.request, family, deps.clock(), undefined, approvedRun(deps, source, approvedKeys, resolved.binding, active));
}

async function publishBook(deps: JobDeps, request: PublishRequest | PacedPublishRequest, run?: ApprovedRun): Promise<JobResult> {
  const started = deps.clock();
  if ("position" in request && !isUuid(request.childId)) return { status: "invalid", problems: ["The book request needs a valid child ID."] };
  const family = await deps.store.family(request.childId);
  if (family.status === "unknown-child") return { status: "refused", reason: "unknown-child", detail: "the child is not known" };
  if (family.status === "not-test") return { status: "refused", reason: "not-test-family", detail: "v2 books are only for test families" };

  let intent: PublishRequest | PaceIntent;
  if ("position" in request) {
    const checked = preparePace(request);
    if (!checked.ok) return { status: "invalid", problems: checked.problems };
    intent = checked.request;
  } else {
    intent = request;
    const problem = requestProblem(request);
    if (problem) return run ? { status: "invalid", problems: [problem] } : replayLegacyRequest(deps, request, family, started, problem);
  }
  const first = await publishWithRetries(deps, intent, family, started, undefined, run);
  if (!("position" in intent) || !intent.secondRequestKey || (first.status !== "published" && first.status !== "existing")) return first;
  const active = await deps.store.findAllocation(intent.requestKey, intent.childId, family.parentId);
  if (!active || active.workbookId !== first.record.workbookId || active.inputHash !== first.record.inputHash
    || active.allocation.paceRequestHash !== intent.paceRequestHash) return INPUT_CHANGED;
  const companion = secondPaceVolume(intent, active);
  if (!companion.ok) return { status: "invalid", problems: companion.problems };
  if (!companion.request) return first;
  const secondFamily = { ...family, region: active.allocation.regionFromFamily ? active.allocation.book.region : undefined };
  const second = await publishWithRetries(deps, companion.request, secondFamily, deps.clock(), intent.paceRequestHash);
  return second.status === "published" || second.status === "existing"
    ? { ...first, secondVolume: second.record }
    : second;
}

/**
 * The second volume's reservation of a split book, or null. A first reservation with a volume marker is split, so any
 * reservation of the second key is its companion (publishing checks its pace identity). One without the marker (an older
 * writer) is split only when the second key holds a reservation of the same pace request.
 */
export function companionOf(first: Allocation, second: Allocation | null): Allocation | null {
  if (!second) return null;
  if (first.allocation.volume) return second;
  const paceHash = first.allocation.paceRequestHash;
  return paceHash !== undefined && second.allocation.paceRequestHash === paceHash ? second : null;
}

/** The keys of a book that may be reserved already: the first volume's, and the second volume's of a split book. */
export interface ReservedKeys { childId: string; requestKey: string; secondRequestKey: string }

/**
 * Publishes the book that `keys` reserved already, from the saved reservations only (savedRequest), with `snapshot`, the
 * snapshot of the first reservation's saved hash. Nothing of the child's live state is planned again, so a retry after
 * new scans, a changed pace request or changed interests publishes the reserved book. A split book resumes the first
 * volume (given back with no build when it is out) and then the second from its own reservation. Null: no reservation.
 */
export async function resumeV2Book(deps: JobDeps, keys: ReservedKeys, snapshot: unknown): Promise<JobResult | null> {
  const started = deps.clock();
  const family = await deps.store.family(keys.childId);
  if (family.status === "unknown-child") return { status: "refused", reason: "unknown-child", detail: "the child is not known" };
  if (family.status === "not-test") return { status: "refused", reason: "not-test-family", detail: "v2 books are only for test families" };
  const first = await deps.store.findAllocation(keys.requestKey, keys.childId, family.parentId);
  if (!first) return null;
  if (first.allocation.approval) return { status: "invalid", problems: [APPROVAL_MISMATCH] };
  // The pace identity of the reservation pins every later replacement of these keys to the same planning request.
  const paceHash = first.allocation.paceRequestHash;
  // Always read the second key so a corrupted marker-less first volume with a split companion fails loudly instead of skipping volume 2.
  const second = companionOf(first, await deps.store.findAllocation(keys.secondRequestKey, keys.childId, family.parentId));
  if (!first.allocation.volume && second) return { status: "failed", problems: ["the first book of this split book has no volume marker"] };
  const firstRequest = savedRequest(first, snapshot);
  const problem = requestProblem(firstRequest);
  if (problem) return replayLegacyRequest(deps, firstRequest, family, started, problem);
  const firstResult = await publishWithRetries(deps, firstRequest, family, started, paceHash);
  if (firstResult.status !== "published" && firstResult.status !== "existing") return firstResult;
  if (!second) return first.allocation.volume ? { status: "failed", problems: ["the second book of this split book has no reservation"] } : firstResult;
  const secondFamily = { ...family, region: first.allocation.regionFromFamily ? first.allocation.book.region : undefined };
  const secondResult = await publishWithRetries(deps, savedRequest(second, snapshot), secondFamily, deps.clock(), paceHash);
  return secondResult.status === "published" || secondResult.status === "existing" ? { ...firstResult, secondVolume: secondResult.record } : secondResult;
}

async function publishWithRetries(deps: JobDeps, intent: PublishRequest | PaceIntent, family: TestFamily, started: number, companionPaceHash?: string, run?: ApprovedRun): Promise<JobResult> {
  // A stale plan can lose to another job again. Give the caller its key back if this request cannot converge.
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await publishAttempt(deps, intent, family, started, companionPaceHash, run);
    if (result) return result;
  }
  return { status: "failed", problems: [STALE_HISTORY] };
}

async function replayLegacyRequest(deps: JobDeps, request: PublishRequest, family: TestFamily, started: number, problem: string): Promise<JobResult> {
  // Only a matching, published allocation from before queue reasons can use this read-only path.
  if (!requestProblem(request, true)) {
    const prior = await deps.store.findAllocation(request.requestKey, request.childId, family.parentId);
    if (prior && prior.allocation.reasons === undefined && prior.allocation.historyVersion === undefined && sameBook(request, prior)) {
      const issued = await deps.store.findByInputHash(prior.inputHash);
      if (issued?.workbookId === prior.workbookId) return alreadyPublished(deps, prior, issued, started);
    }
  }
  return { status: "invalid", problems: [problem] };
}

async function planInput(deps: JobDeps, request: PublishRequest, family: TestFamily, active: Allocation | null, compact: boolean, options: { previousCompactFormat?: boolean; paceRequestHash?: string; approval?: ApprovalBinding } = {}): Promise<InputPlan> {
  const region = active ? (active.allocation.regionFromFamily ? active.allocation.book.region : undefined) : family.region;
  const missingPack = familyPackProblem(request.snapshot, region);
  if (missingPack) return { ok: false, problems: [missingPack] };
  let issued: IssuedHistory | undefined;
  if (compact) {
    const scope = historyScope(request, region, options.previousCompactFormat, options.approval?.composition);
    if (Array.isArray(scope)) return { ok: false, problems: scope };
    issued = await deps.store.history(request.childId, family.parentId, scope);
  }
  // A reserved book keeps the forms it was planned with, so a retry gives the same input.
  const taughtForms = active ? active.allocation.book.taughtForms
    : deps.issuedInputs && taughtFormsOf(request.childId, await deps.issuedInputs(request.childId, family.parentId));
  return allocationOf(request, {
    ...(taughtForms && { taughtForms }),
    workbookId: active?.workbookId ?? deps.uuid(),
    qrTokens: active?.allocation.qrTokens ?? Array.from({ length: request.sheets.length * 2 }, () => deps.token()),
    allocatedAt: active?.allocatedAt ?? deps.now().toISOString(),
    parentId: family.parentId, history: issued?.history ?? active?.allocation.book.history, historyVersion: issued?.version,
    familyRegion: region, paceRequestHash: active?.allocation.paceRequestHash ?? options.paceRequestHash,
    approval: options.approval, previousApproval: active?.allocation.approval,
    priorContentRules: active ? active.allocation.book.contentRules ?? null : undefined,
    priorPageLayout: active ? active.allocation.book.pageLayout ?? null : undefined,
  });
}

function sameInput(a: Allocation, b: Pick<Allocation, "workbookId" | "inputHash" | "inputPath" | "allocation">): boolean {
  return a.workbookId === b.workbookId && a.inputHash === b.inputHash && a.inputPath === b.inputPath
    && a.allocation.inputDigest === b.allocation.inputDigest && a.allocation.historyVersion === b.allocation.historyVersion
    && canonicalJson(a.allocation.approval) === canonicalJson(b.allocation.approval)
    && a.allocation.paceRequestHash === b.allocation.paceRequestHash
    && canonicalJson(a.allocation.volume ?? null) === canonicalJson(b.allocation.volume ?? null);
}

/** The whole book of a saved input, with every check of its questions, its pages and its drawing. */
async function buildSaved(deps: JobDeps, saved: SavedInput, { book, pagesPerDay, volume }: Allocation["allocation"]): Promise<BuildResult> {
  // A published book is a whole book: its page count, order and days are checked at the pages a day of its allocation.
  return buildBook(saved, await deps.renderer(), checksOf(saved, wholeBook(pagesPerDay, volume)), undefined, {
    ...(book.contentRules === undefined && { legacyContent: true as const }),
    approvedEarlierSheetRepeats: saved.approval?.repeatApproval?.occurrences,
  });
}

/** The build of a planned book before its keys are reserved: a book that a check refuses never holds a reservation. */
async function buildPlanned(deps: JobDeps, { input, candidate }: InputPlan & { ok: true }, parentId: string): Promise<BuildResult> {
  const saved = parseSavedBook(input);
  if (!saved || typeof saved === "string") return { status: "failed", problems: [saved || SAVED_INPUT_CHANGED], findings: [] };
  const built = await buildSaved(deps, saved, candidate.allocation);
  // The rows of the book have checks of their own. They throw here too, before the store saves anything. No check reads the number.
  if (built.status === "built") writeBook(built, { ...candidate, parentId, workbookNumber: 1 });
  return built;
}

async function publishAttempt(deps: JobDeps, intent: PublishRequest | PaceIntent, family: TestFamily, started: number, companionPaceHash?: string, run?: ApprovedRun): Promise<JobResult | null> {
  const approval = run?.binding;
  const changedRequest = { status: "invalid" as const, problems: [PUBLISH_REQUEST_CHANGED] };
  const changedApproval = { status: "invalid" as const, problems: [APPROVAL_MISMATCH] };
  const mismatch = (a: Allocation) => sameApproval(a.allocation.approval, approval) ? changedRequest : changedApproval;
  const { childId, requestKey } = intent;
  const find = () => deps.store.findAllocation(requestKey, childId, family.parentId);
  const matchingRequest = (a: Allocation): PublishRequest | null => {
    if (a.parentId !== family.parentId || a.childId !== childId) return null;
    if (run && a.requestKey !== requestKey) return null;
    if (companionPaceHash !== undefined && (a.requestKey !== requestKey || a.allocation.paceRequestHash !== companionPaceHash)) return null;
    const request = "position" in intent ? reservedPace(intent, a) : intent;
    if (!request) return null;
    // An older writer can omit the volume on an exact stale replacement and keep its pace identity.
    const pinned = companionPaceHash !== undefined && !a.allocation.volume ? { ...request, volume: undefined } : request;
    return sameBook(pinned, a, approval) ? pinned : null;
  };
  let active = await find();
  if (run?.reservation && (!active || !sameInput(active, run.reservation))) return INPUT_CHANGED;
  if (run && active && active.workbookNumber !== 1) return { status: "invalid", problems: [FIRST_BOOK_ONLY] };
  const rejectPlan = async (problems: string[], status: "invalid" | "failed" = "invalid"): Promise<JobResult | null> => {
    if ("position" in intent && !active) {
      const winner = await find();
      if (winner) return matchingRequest(winner) ? null : changedRequest;
    }
    return { status, problems };
  };
  const existing = async (a: Allocation): Promise<JobResult | null> => {
    const issued = await deps.store.findByInputHash(a.inputHash);
    if (!issued) return null;
    if (!run) return issued.workbookId === a.workbookId ? alreadyPublished(deps, a, issued, started) : null;
    const confirmed = await confirmApprovedCompletion(deps, a, issued);
    return confirmed.status === "existing" ? alreadyPublished(deps, a, confirmed.ref, started)
      : { status: "refused", reason: "database", detail: confirmed.reason };
  };
  let request: PublishRequest;
  let companion: PublishRequest | undefined;
  if (active) {
    const pinned = matchingRequest(active);
    if (!pinned) return mismatch(active);
    request = pinned;
    if (run) run.reservation = active;
    const issued = await existing(active);
    if (issued) return issued;
  } else if ("position" in intent) {
    const planned = await planPace(intent, () => deps.store.paceHistory(childId, family.parentId));
    if (!planned.ok) return rejectPlan(planned.problems);
    [request, companion] = planned.request;
  } else request = intent;
  let inputPlan: Uint8Array | undefined;
  let prebuilt: BuildResult & { status: "built" } | undefined;
  let build = 0;
  const compact = active ? active.allocation.historyVersion !== undefined : approval !== undefined || deps.historyWriter === "compact";
  const historyChanged = active && compact && active.allocation.historyVersion !== await deps.store.historyVersion(request.childId, family.parentId);
  if (active && historyChanged && approval) return await existing(active) ?? INPUT_CHANGED;
  if (!active || historyChanged) {
    const paceRequestHash = "position" in intent ? intent.paceRequestHash : companionPaceHash;
    const planned = await planInput(deps, request, family, active, compact, { paceRequestHash, approval });
    if (!planned.ok) return rejectPlan(planned.problems);
    const buildStart = deps.clock();
    const trial = await buildPlanned(deps, planned, family.parentId);
    if (trial.status === "failed") return rejectPlan(trial.problems, "failed");
    let allocated: AllocateResult;
    if (companion) {
      // Reserve the second volume's key and sheet attempts with the first. Each volume is published later from its own reservation.
      const second = await planInput(deps, companion, family, null, compact, { paceRequestHash });
      if (!second.ok) return rejectPlan(second.problems);
      const secondTrial = await buildPlanned(deps, second, family.parentId);
      if (secondTrial.status === "failed") return rejectPlan(secondTrial.problems, "failed");
      build = deps.clock() - buildStart;
      const pair = await deps.store.allocatePair(planned.candidate, second.candidate);
      allocated = pair.status === "refused" ? pair : { status: pair.status, ...pair.first };
    } else {
      build = deps.clock() - buildStart;
      allocated = await deps.store.allocate(planned.candidate);
    }
    if (allocated.status === "refused") {
      return allocated.reason === STALE_HISTORY ? null : { status: "refused", reason: "database", detail: allocated.reason };
    }
    if (run && allocated.workbookNumber !== 1) return { status: "failed", problems: [FIRST_BOOK_ONLY] };
    const reserved = matchingRequest(allocated);
    if (!reserved) return mismatch(allocated);
    request = reserved;
    active = allocated;
    if (run) run.reservation = active;
    const issued = await existing(active);
    if (issued) return issued;
    if (sameInput(active, planned.candidate)) {
      inputPlan = planned.input;
      prebuilt = trial;
    }
  }
  const pinned = active;
  const { parentId, workbookId, inputHash, inputPath } = pinned;
  const checks = wholeBook(pinned.allocation.pagesPerDay, pinned.allocation.volume);
  const digest = pinned.allocation.inputDigest;
  const versioned = pinned.allocation.historyVersion !== undefined;
  if ((versioned && !digest) || (approval && !versioned)) return INPUT_CHANGED;
  if (run && inputPath !== `${parentId}/${workbookId}/${inputHash}.json`) return INPUT_CHANGED;
  // Recheck the full preflight of an unfinished legacy request before it writes a file.
  if (!versioned && !inputPlan) {
    const planned = await planInput(deps, request, family, pinned, false, { approval });
    if (!planned.ok) return { status: "invalid", problems: planned.problems };
    if (!sameInput(pinned, planned.candidate)) return changedRequest;
    inputPlan = planned.input;
  }

  let input = await deps.files.get(pinned.inputPath);
  if (input === null) {
    if (!inputPlan) {
      if (hasPairsReference(pinned.allocation.approval)) return INPUT_CHANGED;
      // A reservation can survive an interrupted upload. Rebuild the exact input from its pinned values.
      const planned = await planInput(deps, request, family, pinned, true, { previousCompactFormat: pinned.allocation.historyFormat === undefined, approval });
      if (!planned.ok) return { status: "invalid", problems: planned.problems };
      if (planned.candidate.allocation.historyVersion !== pinned.allocation.historyVersion) return null;
      if (!sameInput(pinned, planned.candidate)) return INPUT_CHANGED;
      inputPlan = planned.input;
    }
    const current = async () => {
      const owner = await deps.store.findAllocation(pinned.requestKey, pinned.childId, pinned.parentId);
      return owner !== null && sameInput(owner, pinned);
    };
    if (!await current()) return null;
    try {
      const wrote = await deps.files.put({ path: pinned.inputPath, contentType: "application/json", bytes: inputPlan });
      input = wrote === "stored" ? inputPlan : await deps.files.get(pinned.inputPath);
    } catch (error) {
      if (!await current()) return null;
      throw error;
    }
  }

  if (!input || digest && sha256(input) !== digest) return INPUT_CHANGED;
  const saved = parseSavedBook(input);
  if (!saved) return INPUT_CHANGED;
  if (typeof saved === "string") return { status: "failed", problems: [saved] };
  if (!matchesSavedApproval(saved, pinned.allocation.approval)) return INPUT_CHANGED;
  if (!versioned && (canonicalJson(saved.book) !== canonicalJson(pinned.allocation.book) ||
    canonicalJson(saved.snapshot) !== canonicalJson(request.snapshot) ||
    (pinned.allocation.volume && canonicalJson(saved.checks ?? null) !== canonicalJson(checks)))) return INPUT_CHANGED;
  if (run) {
    const reservedApproval = pinned.allocation.approval;
    if (!digest || !reservedApproval) return INPUT_CHANGED;
    const denied = await run.checkAuthority();
    if (denied) return { status: "refused", reason: "database", detail: denied };
    const bound = await run.bindSaved({ parentId, workbookId, inputHash, inputPath, inputDigest: digest, approval: reservedApproval });
    // A competing publisher may have completed during staging. Confirm it under the zero-write fence.
    if (!bound) return await existing(pinned) ?? { status: "refused", reason: "database", detail: ISSUE_AUTHORITY_REQUIRED };
  }
  const allocate = deps.clock() - started - build;

  const buildStart = deps.clock();
  // The drawing made before the reservation is of these same bytes. A resumed reservation is drawn here.
  const built = prebuilt ?? await buildSaved(deps, saved, pinned.allocation);
  if (built.status === "failed") return { status: "failed", problems: built.problems };
  if (built.record.inputHash !== pinned.inputHash) return { status: "failed", problems: ["the built book is not the book of its allocation"] };
  build += deps.clock() - buildStart;

  const currentFamily = await deps.store.family(request.childId);
  if (currentFamily.status === "unknown-child") return { status: "refused", reason: "unknown-child", detail: "the child is not known" };
  if (currentFamily.status === "not-test") return { status: "refused", reason: "not-test-family", detail: "v2 books are only for test families" };
  if (currentFamily.parentId !== family.parentId) return { status: "refused", reason: "database", detail: "the child's family changed" };

  const uploadStart = deps.clock();
  const { payload, files } = writeBook(built, pinned);
  await uploadAll(deps.files, files);
  const upload = deps.clock() - uploadStart;

  const publishStart = deps.clock();
  const result = await publishOnce(deps.store, payload, run && {
    checkAuthority: run.checkAuthority,
    confirmExisting: ref => confirmApprovedCompletion(deps, pinned, ref),
  });
  if (result.status === "refused") {
    if (result.reason === STALE_HISTORY) return null;
    if (result.reason === ALLOCATION_CHANGED) {
      const current = await deps.store.findAllocation(request.requestKey, request.childId, family.parentId);
      if (current && current.inputHash !== pinned.inputHash) return null;
    }
    return { status: "refused", reason: "database", detail: result.reason };
  }
  const publish = deps.clock() - publishStart;
  const counts = { pages: payload.pages.length, questions: payload.questions.length, itemAnswers: payload.itemAnswers.length, sheets: payload.sheets.length, timeLogs: payload.timeLogs.length };
  const images = files.filter((f) => f.contentType === "image/png").reduce((n, f) => n + f.bytes.length, 0);
  return { status: result.status, record: recordBook(deps, pinned, started, result.status, result.ref, counts, built.pdf.length, images, input.length, { allocate, build, upload, publish }) };
}
