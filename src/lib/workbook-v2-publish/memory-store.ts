// The v2 publish store and file store in memory, for tests. They keep the rules of allocate_v2_workbook and
// publish_v2_workbook (migration 20261127023500_workbook_v2_publish): test families only, one allocation for a request
// key or an input hash, the next workbook number of the child, a whole book or nothing, and the same input hash again
// writes nothing. allocatePair keeps the rules of allocate_v2_workbook_pair: both volumes of a split book or neither.
// publish-store.test.ts runs the same tests on this store and on the Supabase store.
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { APPROVAL_MISMATCH, FIRST_BOOK_ONLY } from "./approved-request";
import { payloadProblem } from "./contract-writer";
import { historyFold, issuedVersion, STALE_HISTORY } from "./printed-history";
import type { Allocation, AllocatePairResult, AllocateResult, AllocationCandidate, FamilyCheck, PublishPayload, PublishResult, PublishedRef, ReadPracticeDay, StoredV2Book, V2File, V2PublishStore, V2Storage } from "./types";

export interface MemoryTables {
  allocations: Allocation[];
  /** Each published book with every row of its payload. */
  books: { parentId: string; payload: PublishPayload }[];
}

export interface MemoryStoreOptions {
  children: { id: string; parentId: string }[];
  testParents: string[];
  /** Workbook numbers the child has already (v1 books). */
  numbers?: Record<string, number[]>;
  issuedPaceBooks?: { childId: string; parentId: string; number: number; pagesPerDay: number | null; readDays: ReadPracticeDay[] }[];
}

/** The pair allocator's refusal when the second request key or input already has a book. */
export const PAIR_KEY_TAKEN = "the second request key was used for another book";
const withoutStatus = (a: Allocation): Allocation => ({
  parentId: a.parentId, childId: a.childId, workbookId: a.workbookId, workbookNumber: a.workbookNumber, requestKey: a.requestKey,
  inputHash: a.inputHash, inputPath: a.inputPath, allocatedAt: a.allocatedAt, allocation: a.allocation,
});

const attemptKey = ({ sheetId, attempt }: { sheetId: string; attempt: number }) => JSON.stringify([sheetId, attempt]);

/** PostgreSQL stores ISO timestamps to microsecond precision. */
function sameAllocatedAt(a: string, b: string): boolean {
  const subMillisecond = (iso: string) => (/:\d{2}\.\d{3}(\d{1,3})/.exec(iso)?.[1] ?? "").padEnd(3, "0");
  return Date.parse(a) === Date.parse(b) && subMillisecond(a) === subMillisecond(b);
}

/** The fields that allocate_v2_workbook pins during stale replacement. */
function sameReservation(previous: Allocation, next: AllocationCandidate): boolean {
  const { allocation: old } = previous;
  const { allocation: candidate } = next;
  if (candidate.paceRequestHash !== undefined && candidate.paceRequestHash !== old.paceRequestHash) return false;
  const book = { ...old.book };
  delete book.history;
  const { snapshotHash, pagesPerDay, qrTokens, days, reasons } = old;
  return canonicalJson({ snapshotHash, pagesPerDay, qrTokens, days, reasons, book }) === canonicalJson({
    snapshotHash: candidate.snapshotHash, pagesPerDay: candidate.pagesPerDay, qrTokens: candidate.qrTokens, days: candidate.days,
    reasons: reasons === undefined ? undefined : candidate.reasons, book: candidate.book,
  }) && sameAllocatedAt(previous.allocatedAt, next.allocatedAt);
}

export function memoryPublishStore(o: MemoryStoreOptions): V2PublishStore & { tables: MemoryTables } {
  const tables: MemoryTables = { allocations: [], books: [] };
  const parentOf = (childId: string) => o.children.find((c) => c.id === childId)?.parentId ?? null;
  const ref = (book: MemoryTables["books"][number]): PublishedRef => ({ workbookId: book.payload.workbook.id, printedRevision: book.payload.workbook.printedRevision });
  const byHash = (hash: string) => tables.books.find((b) => b.payload.workbook.inputHash === hash);
  const issued = (childId: string, parentId: string) => tables.books
    .filter(({ payload, parentId: owner }) => owner === parentId && payload.workbook.childId === childId)
    .map(({ payload }) => ({ workbookId: payload.workbook.id, number: payload.workbook.number, printedRevision: payload.workbook.printedRevision, answers: payload.itemAnswers }))
    .sort((a, b) => a.number - b.number);
  // Synchronous, so that a pair cannot interleave with another caller.
  const allocateNow = (c: AllocationCandidate): AllocateResult => {
    const parentId = parentOf(c.childId);
    if (!parentId) return { status: "refused", reason: "the child is not known" };
    if (!o.testParents.includes(parentId)) return { status: "refused", reason: "v2 books are only for test families" };
    const found = tables.allocations.find((a) => a.requestKey === c.requestKey || a.inputHash === c.inputHash);
    const books = issued(c.childId, parentId);
    const current = issuedVersion(books);
    if (found && (found.childId !== c.childId || found.parentId !== parentId)) return { status: "refused", reason: "the request key belongs to another child" };
    const replaces = found && c.allocation.historyVersion === current && found.allocation.historyVersion !== current
      && found.requestKey === c.requestKey && found.workbookId === c.workbookId && !byHash(found.inputHash);
    // The SQL allocator compares stored JSONB exactly, including the representation of approved pairs.
    if (found && (found.allocation.approval || c.allocation.approval)
      && (replaces || canonicalJson(found.allocation.approval) !== canonicalJson(c.allocation.approval))) {
      return { status: "refused", reason: APPROVAL_MISMATCH };
    }
    if (replaces && !sameReservation(found, c)) return { status: "refused", reason: "the request key was used for another book" };
    if (found && !replaces) return { status: "existing", ...structuredClone(found) };
    if (c.allocation.historyVersion !== undefined && c.allocation.historyVersion !== current) return { status: "refused", reason: STALE_HISTORY };
    const [folderParent, folderBook] = c.inputPath.split("/");
    if (folderParent !== parentId || folderBook !== c.workbookId) return { status: "refused", reason: "the input file is not in the workbook's folder" };
    if (!replaces && tables.allocations.some((a) => a.workbookId === c.workbookId)) return { status: "refused", reason: "the allocation does not pass the database check (workbook id)" };
    const childAllocations = tables.allocations.filter((a) => a.childId === c.childId && a.parentId === parentId);
    const issuedIds = new Set(books.map((book) => book.workbookId));
    const pending = childAllocations.filter((a) => !issuedIds.has(a.workbookId) && !(replaces && a === found));
    const taken = new Set([
      ...tables.books.filter(({ payload }) => issuedIds.has(payload.workbook.id)).flatMap(({ payload }) => payload.sheets),
      ...pending.flatMap((a) => a.allocation.book.sheets),
    ].map(attemptKey));
    if (c.allocation.book.sheets.some((sheet) => taken.has(attemptKey(sheet)))) {
      return { status: "refused", reason: "a sheet attempt was already issued or reserved" };
    }
    const used = [...(o.numbers?.[c.childId] ?? []), ...books.map((book) => book.number), ...childAllocations.map((a) => a.workbookNumber),
      ...(o.issuedPaceBooks ?? []).filter((book) => book.childId === c.childId && book.parentId === parentId).map((book) => book.number)];
    const allocation: Allocation = { ...structuredClone(c), parentId, workbookNumber: found?.workbookNumber ?? Math.max(0, ...used) + 1 };
    if (c.allocation.approval && allocation.workbookNumber !== 1) return { status: "refused", reason: FIRST_BOOK_ONLY };
    if (replaces) {
      // Older compact writers omit the pace identity. Only the reservation can supply it.
      if (found.allocation.paceRequestHash !== undefined) allocation.allocation.paceRequestHash = found.allocation.paceRequestHash;
      tables.allocations[tables.allocations.indexOf(found)] = allocation;
    } else tables.allocations.push(allocation);
    return { status: "allocated", ...structuredClone(allocation) };
  };
  return {
    tables,
    async family(childId): Promise<FamilyCheck> {
      const parentId = parentOf(childId);
      if (!parentId) return { status: "unknown-child" };
      return o.testParents.includes(parentId) ? { status: "test", parentId } : { status: "not-test" };
    },
    async history(childId, parentId, scope) {
      const books = issued(childId, parentId);
      const fold = historyFold(childId, scope);
      for (const book of books) fold.add(book.answers, book.number);
      return fold.finish(books);
    },
    async historyVersion(childId, parentId) {
      return issuedVersion(issued(childId, parentId));
    },
    async confirmApproved({ workbook: w, confirmApproved: expected }) {
      const a = tables.allocations.find(a => a.workbookId === w.id && a.childId === w.childId && a.parentId === expected.parentId
        && a.requestKey === expected.requestKey && a.workbookNumber === w.number && a.inputHash === w.inputHash && a.inputPath === w.inputPath);
      if (!a?.allocation.approval || a.allocation.inputDigest !== expected.inputDigest
        || a.allocation.snapshotId !== w.bankSnapshotId || a.allocation.snapshotHash !== w.bankSnapshotHash) {
        return { status: "refused", reason: "the book does not match its allocation" };
      }
      const book = byHash(w.inputHash);
      return book ? { status: "existing", ...ref(book) } : { status: "refused", reason: "the approved book is not published" };
    },
    async paceHistory(childId, parentId) {
      const books = (o.issuedPaceBooks ?? []).filter((book) => book.childId === childId && book.parentId === parentId)
        .sort((a, b) => b.number - a.number);
      return { priorPaces: books.map((book) => book.pagesPerDay), readDays: structuredClone(books.flatMap((book) => book.readDays)) };
    },
    async allocate(c: AllocationCandidate): Promise<AllocateResult> {
      return allocateNow(c);
    },
    async allocatePair(first, second): Promise<AllocatePairResult> {
      if (first.childId !== second.childId) return { status: "refused", reason: "both volumes must be for the same child" };
      if (first.requestKey === second.requestKey || first.workbookId === second.workbookId || first.inputHash === second.inputHash) {
        return { status: "refused", reason: "the two volumes need different request keys, workbooks and inputs" };
      }
      const known = tables.allocations.some((a) => a.requestKey === first.requestKey || a.inputHash === first.inputHash);
      const saved = tables.allocations.slice();
      const rollback = () => { tables.allocations.splice(0, tables.allocations.length, ...saved); };
      const a = allocateNow(first);
      if (a.status === "refused") return a;
      if (known) {
        if (a.status === "existing") return { status: "existing", first: withoutStatus(a) };
        rollback();
        return { status: "refused", reason: "the first volume is reserved already" };
      }
      const b = allocateNow(second);
      if (b.status !== "allocated") {
        rollback();
        return { status: "refused", reason: b.status === "refused" ? b.reason : PAIR_KEY_TAKEN };
      }
      return { status: "allocated", first: withoutStatus(a), second: withoutStatus(b) };
    },
    async findAllocation(requestKey, childId, parentId) {
      const found = tables.allocations.find((a) => a.requestKey === requestKey && a.childId === childId && a.parentId === parentId);
      return found ? structuredClone(found) : null;
    },
    async findByInputHash(hash) {
      const book = byHash(hash);
      return book ? ref(book) : null;
    },
    async publish(payload): Promise<PublishResult> {
      const w = payload.workbook;
      const parentId = parentOf(w.childId);
      if (!parentId) return { status: "refused", reason: "the child is not known" };
      if (!o.testParents.includes(parentId)) return { status: "refused", reason: "v2 books are only for test families" };
      const a = tables.allocations.find((x) => x.workbookId === w.id);
      if (!a || a.childId !== w.childId || a.parentId !== parentId || a.inputHash !== w.inputHash || a.inputPath !== w.inputPath || a.workbookNumber !== w.number) {
        return { status: "refused", reason: "the book does not match its allocation" };
      }
      const existing = byHash(w.inputHash);
      if (existing) {
        const ew = existing.payload.workbook;
        if (ew.id !== w.id || ew.childId !== w.childId || ew.number !== w.number || ew.inputPath !== w.inputPath) {
          return { status: "refused", reason: "the book does not match its allocation" };
        }
        return { status: "existing", ...ref(existing) };
      }
      if (a.allocation.historyVersion !== undefined && a.allocation.historyVersion !== issuedVersion(issued(w.childId, parentId))) {
        return { status: "refused", reason: STALE_HISTORY };
      }
      const problem = payloadProblem(payload, parentId, a.allocation);
      if (problem) return { status: "refused", reason: `the book does not pass the database check (${problem})` };
      if (a.allocation.qrTokens.length !== payload.pages.length || payload.pages.some((p) => a.allocation.qrTokens[p.number - 1] !== p.qrToken)) {
        return { status: "refused", reason: "the book does not pass the database check (a page QR token does not match the allocation)" };
      }
      const tokens = new Set(tables.books.flatMap((b) => b.payload.pages.map((p) => p.qrToken)));
      if (payload.pages.some((p) => tokens.has(p.qrToken))) return { status: "refused", reason: "a value is already used (workbook_pages_qr_token_key)" };
      const issuedAttempts = new Set(tables.books.filter((b) => b.payload.workbook.childId === w.childId).flatMap((b) => b.payload.sheets.map(attemptKey)));
      if (payload.sheets.some((s) => issuedAttempts.has(attemptKey(s)))) {
        return { status: "refused", reason: "a value is already used (workbook_sheets_child_attempt_key)" };
      }
      tables.books.push({ parentId, payload: structuredClone(payload) });
      return { status: "published", workbookId: w.id, printedRevision: w.printedRevision };
    },
    async storedBook(workbookId): Promise<StoredV2Book | null> {
      const book = tables.books.find((b) => b.payload.workbook.id === workbookId);
      if (!book) return null;
      const w = book.payload.workbook;
      return {
        workbookId, inputHash: w.inputHash, inputPath: w.inputPath, engineVersion: w.engineVersion, rendererVersion: w.rendererVersion,
        fontHashes: { ...w.fontHashes }, pdfSha256: w.pdfSha256, pages: book.payload.pages.map((p) => ({ number: p.number, imageSha256: p.printContract.fingerprints.image })),
      };
    },
  };
}

/** The workbook bucket in memory: a path is written once. */
export function memoryFiles(): V2Storage & { files: Map<string, V2File> } {
  const files = new Map<string, V2File>();
  return {
    files,
    async put(file) {
      if (files.has(file.path)) return "existing";
      files.set(file.path, { ...file, bytes: file.bytes.slice() });
      return "stored";
    },
    async get(path) {
      return files.get(path)?.bytes.slice() ?? null;
    },
  };
}
