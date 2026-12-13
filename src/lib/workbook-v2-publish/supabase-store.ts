// The v2 publish store and file store in Supabase (migration 20261127023500_workbook_v2_publish). Pass a client with the
// secret key: allocate_v2_workbook and publish_v2_workbook are service-only, and parents and admins cannot write the
// bucket. Both functions refuse a family outside the v2 group (public.is_v2_family: a test family, or one on
// public.workbook_v2_families, UNI-408), as family() does here first. With `testFamiliesOnly` (the synthetic publish check,
// /api/workbook-v2-publish), family() lets only a test family (public.test_accounts) through, never a real v2 family.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import { WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";
import { isTestAccount, isV2Family } from "@/lib/workbook-v2-family";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { workbookRegionForPostal } from "./input";
import { readPaceHistory } from "./pace-history";
import { V2FileDownloadError } from "./saved-approved-input";
import { historyFold, issuedVersion } from "./printed-history";
import { readIssuedBooks, verifiedAnswers } from "./verify-history";
import type { AllocatePairResult, AllocateResult, Allocation, AllocationCandidate, AllocationRecord, FamilyCheck, PublishResult, StoredV2Book, V2PublishStore, V2Storage } from "./types";

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string";

/** Exact worksheet operands are JSON values with shape-specific nesting. Check that copy at the RPC boundary. */
function allocationJson(candidate: AllocationCandidate): Json {
  // Ordinary candidates are already JSON from allocationOf. Recursive pin operands exceed toJson's type check.
  if (!candidate.allocation.approval) return candidate as unknown as Json;
  const copied = plainCopy("The allocation", candidate);
  if (!copied.ok) throw new Error(copied.problems.join("\n"));
  return copied.value as Json;
}

/** One reservation in an allocator answer. */
function readAllocation(data: Record<string, unknown>): Allocation {
  const { parentId, childId, workbookId, workbookNumber, requestKey, inputHash, inputPath, allocatedAt, allocation } = data;
  if (![parentId, childId, workbookId, requestKey, inputHash, inputPath, allocatedAt].every(isText) || !Number.isInteger(workbookNumber) || !isObject(allocation)) {
    throw new Error("v2 allocation: unexpected answer");
  }
  return {
    parentId: parentId as string, childId: childId as string, workbookId: workbookId as string, workbookNumber: workbookNumber as number,
    requestKey: requestKey as string, inputHash: inputHash as string, inputPath: inputPath as string, allocatedAt: allocatedAt as string,
    allocation: allocation as unknown as AllocationRecord,
  };
}

/** allocate_v2_workbook's answer, checked: a change of its shape fails here, not in a caller. */
export function allocateAnswer(data: unknown): AllocateResult {
  if (isObject(data) && data.status === "refused" && isText(data.reason)) return { status: "refused", reason: data.reason };
  if (!isObject(data) || (data.status !== "allocated" && data.status !== "existing")) throw new Error("v2 allocation: unexpected answer");
  return { status: data.status, ...readAllocation(data) };
}

/** allocate_v2_workbook_pair's answer, checked. Each volume has the shape of allocate_v2_workbook's answer. */
export function allocatePairAnswer(data: unknown): AllocatePairResult {
  if (isObject(data) && data.status === "refused" && isText(data.reason)) return { status: "refused", reason: data.reason };
  const volume = (v: unknown, status: "allocated" | "existing"): Allocation => {
    if (!isObject(v) || v.status !== status) throw new Error("v2 pair allocation: unexpected answer");
    return readAllocation(v);
  };
  if (isObject(data) && data.status === "allocated") return { status: "allocated", first: volume(data.first, "allocated"), second: volume(data.second, "allocated") };
  if (isObject(data) && data.status === "existing" && data.second === undefined) return { status: "existing", first: volume(data.first, "existing") };
  throw new Error("v2 pair allocation: unexpected answer");
}

/** publish_v2_workbook's answer, checked. */
export function publishAnswer(data: unknown): PublishResult {
  if (isObject(data) && data.status === "refused" && isText(data.reason)) return { status: "refused", reason: data.reason };
  if (isObject(data) && (data.status === "published" || data.status === "existing") && isText(data.workbookId) && (data.printedRevision === null || isText(data.printedRevision))) {
    return { status: data.status, workbookId: data.workbookId, printedRevision: data.printedRevision };
  }
  throw new Error("v2 publish: unexpected answer");
}

const fontMap = (v: unknown): Record<string, string> =>
  (isObject(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => isText(e[1]))) : {});

/** A batch shares its slots across every book and page. The first failure closes admission. */
function historyReadBatch(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  let failure: { error: unknown } | undefined;
  const stop = (error: unknown): never => {
    failure ??= { error };
    throw failure.error;
  };
  const check = () => { if (failure) throw failure.error; };
  const read = async <T>(page: () => Promise<T>): Promise<T> => {
    check();
    if (active < limit) active++;
    else await new Promise<void>((resume) => waiting.push(resume));
    try {
      check();
      return await page();
    } catch (error) {
      return stop(error);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
  return { read, stop };
}

export function v2PublishStore(db: SupabaseClient<Database>, o: { testFamiliesOnly?: boolean } = {}): V2PublishStore {
  return {
    async family(childId): Promise<FamilyCheck> {
      const { data: child, error } = await db.from("children").select("parent_id").eq("id", childId).maybeSingle();
      if (error) throw new Error(`v2 family check: ${error.message}`);
      if (!child) return { status: "unknown-child" };
      if (!(await (o.testFamiliesOnly ? isTestAccount : isV2Family)(db, child.parent_id))) return { status: "not-test" };
      const { data: parent, error: parentError } = await db.from("parents").select("postal").eq("id", child.parent_id).single();
      if (parentError) throw new Error(`v2 family region: ${parentError.message}`);
      const region = workbookRegionForPostal(parent.postal);
      return { status: "test", parentId: child.parent_id, ...(region ? { region } : {}) };
    },

    async history(childId, parentId, scope) {
      const books = await readIssuedBooks(db, childId, parentId);
      const fold = historyFold(childId, scope);
      const files = v2Files(db);
      const batchSize = 6;
      for (let start = 0; start < books.length; start += batchSize) {
        const batch = books.slice(start, start + batchSize);
        const { read, stop } = historyReadBatch(batchSize);
        const jobs = batch.map((book) => verifiedAnswers(db, files, childId, book, read).catch(stop));
        const verified = await Promise.all(jobs).catch(async (error: unknown) => {
          await Promise.allSettled(jobs);
          throw error;
        });
        verified.forEach((answers, i) => fold.add(answers, batch[i].number));
      }
      return fold.finish(books);
    },

    async historyVersion(childId, parentId) {
      return issuedVersion(await readIssuedBooks(db, childId, parentId));
    },

    paceHistory: (childId, parentId) => readPaceHistory(db, childId, parentId),

    async allocate(candidate) {
      const { data, error } = await db.rpc("allocate_v2_workbook", { p_allocation: allocationJson(candidate) });
      if (error) throw new Error(`v2 allocation: ${error.message}`);
      return allocateAnswer(data);
    },

    async allocatePair(first, second) {
      const { data, error } = await db.rpc("allocate_v2_workbook_pair", { p_first: allocationJson(first), p_second: allocationJson(second) });
      if (error) throw new Error(`v2 pair allocation: ${error.message}`);
      return allocatePairAnswer(data);
    },

    async findAllocation(requestKey, childId, parentId) {
      const { data, error } = await db.from("workbook_v2_allocations")
        .select("workbook_id, workbook_number, input_hash, input_path, allocated_at, allocation")
        .eq("request_key", requestKey).eq("child_id", childId).eq("parent_id", parentId).maybeSingle();
      if (error) throw new Error(`v2 allocation load: ${error.message}`);
      if (!data) return null;
      const result = allocateAnswer({
        status: "existing", requestKey, childId, parentId, workbookId: data.workbook_id, workbookNumber: data.workbook_number,
        inputHash: data.input_hash, inputPath: data.input_path, allocatedAt: data.allocated_at, allocation: data.allocation,
      });
      return result.status === "existing" ? result : null;
    },

    async findByInputHash(inputHash) {
      const { data, error } = await db.from("workbooks").select("id, printed_revision").eq("input_hash", inputHash).maybeSingle();
      if (error) throw new Error(`v2 book load: ${error.message}`);
      return data ? { workbookId: data.id, printedRevision: data.printed_revision } : null;
    },

    async publish(payload) {
      // (The payload is plain JSON that contract-writer.ts builds; its type is too deep for toJson's check.)
      const { data, error } = await db.rpc("publish_v2_workbook", { p_payload: payload as unknown as Json });
      if (error) throw new Error(`v2 publish: ${error.message}`);
      return publishAnswer(data);
    },

    async confirmApproved(payload) {
      const { data, error } = await db.rpc("publish_v2_workbook", { p_payload: { ...payload } });
      if (error) throw new Error(`v2 approved completion: ${error.message}`);
      const result = publishAnswer(data);
      if (result.status === "refused") return result;
      if (result.status !== "existing" || !isObject(data) || data.confirmedApproved !== true) {
        throw new Error("v2 approved completion: unexpected answer");
      }
      return result;
    },

    async storedBook(workbookId): Promise<StoredV2Book | null> {
      const [book, pages] = await Promise.all([
        db.from("workbooks").select("id, generator, input_hash, input_path, engine_version, renderer_version, font_hashes, pdf_sha256").eq("id", workbookId).maybeSingle(),
        db.from("workbook_pages").select("page_number, print_contract").eq("workbook_id", workbookId).order("page_number", { ascending: true }).range(0, 999),
      ]);
      const error = book.error ?? pages.error;
      if (error) throw new Error(`v2 book load: ${error.message}`);
      const b = book.data;
      if (!b || b.generator !== "v2" || !b.input_hash || !b.input_path || !b.engine_version || !b.renderer_version) return null;
      return {
        workbookId: b.id, inputHash: b.input_hash, inputPath: b.input_path, engineVersion: b.engine_version, rendererVersion: b.renderer_version,
        fontHashes: fontMap(b.font_hashes), pdfSha256: b.pdf_sha256,
        pages: (pages.data ?? []).map((p) => {
          const contract = p.print_contract as { fingerprints?: { image?: unknown } } | null;
          return { number: p.page_number, imageSha256: isText(contract?.fingerprints?.image) ? contract.fingerprints.image : null };
        }),
      };
    },
  };
}

/** True for Storage's answer to a path that is taken. */
const isTaken = (error: { message: string; statusCode?: unknown; status?: unknown }) =>
  String(error.statusCode) === "409" || error.status === 409 || /already exists|duplicate/i.test(error.message);

/** The workbook bucket. A path that is taken holds the same bytes (its name is their hash), so it counts as stored. */
export function v2Files(db: SupabaseClient<Database>): V2Storage {
  const bucket = () => db.storage.from(WORKBOOK_FILES_BUCKET);
  return {
    async put(file) {
      const { error } = await bucket().upload(file.path, file.bytes, { contentType: file.contentType, upsert: false });
      if (!error) return "stored";
      if (isTaken(error as { message: string })) return "existing";
      throw new Error(`v2 file upload: ${error.message}`);
    },
    async get(path) {
      const { data, error } = await bucket().download(path);
      if (error) {
        const { status, statusCode, name } = error as { status?: number; statusCode?: string; name?: string };
        if (status === 404 || statusCode === "404" || /not found/i.test(error.message)) return null;
        const retryable = status === 408 || status === 429 || (status !== undefined && status >= 500)
          || name === "StorageUnknownError";
        throw new V2FileDownloadError(`v2 file download: ${error.message}`, retryable);
      }
      return new Uint8Array(await data.arrayBuffer());
    },
  };
}
