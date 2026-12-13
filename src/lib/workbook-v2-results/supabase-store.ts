// The BookStore in Supabase (migrations 20261127205443_child_sheet_results & child_sheet_results_hardening). Pass a
// client with the secret key: the tables have no browser writes, and write_child_sheet_results is service-only. Every
// multi-row read uses keyset pagination over fixed workbook IDs so concurrent publication never duplicates or drops
// boundary rows past PostgREST's cap of 1,000 rows.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { hasPairsReference } from "@/lib/workbook-v2-publish/allocation-approval";
import type { savedApprovedInputReader } from "@/lib/workbook-v2-publish/saved-approved-input";
import { sourceHistory } from "./composed-history";
import { QUEUE_REASONS, type QueueReason } from "@/lib/workbook-v2/assemble/position";
import { SHEET_RESULTS, type SheetResultKind } from "@/lib/workbook-v2/results/sheet-results";
import { LEVEL_TEST_STATES, PAGES_REQUESTS, type BookRow, type BookStore, type ChildBankState, type LevelTestState, type MarkSource, type PagesRequest, type WriteResultsOutcome } from "./types";

/** Rows of one read; PostgREST never gives more than 1,000, whatever the limit asks. */
export const BOOK_PAGE_ROWS = 1000;

type Page<T> = PromiseLike<{ data: T[] | null; count?: number | null; error: { message: string } | null }>;
export type RunPage = <T>(page: () => Promise<T>) => Promise<T>;

/** The visible remainder grew between requests. Other count mismatches still fail as incomplete. */
export class KeysetCountGrew extends Error {
  constructor(what: string) { super(`book store read ${what}: incomplete rows (count grew)`); }
}

/** Keyset pagination over a strictly ascending cursor key so concurrent inserts cannot shift page offsets. */
export async function allKeysetPages<T, K extends string | number>(what: string, page: (after: K | null) => Page<T>, keyOf: (row: T) => K, counted = false, run: RunPage = (read) => read()): Promise<T[]> {
  const rows: T[] = [];
  let after: K | null = null;
  let remaining: number | null = null;
  for (;;) {
    const done = await run(async () => {
      const { data, error, count } = await page(after);
      if (error) throw new Error(`book store read ${what}: ${error.message}`);
      const chunk = data ?? [];
      for (const row of chunk) {
        const key = keyOf(row);
        if ((typeof key !== "string" && !Number.isSafeInteger(key)) || (after !== null && key <= after)) {
          throw new Error(`book store read ${what}: invalid row order`);
        }
        after = key;
      }
      rows.push(...chunk);
      if (!counted) return chunk.length < BOOK_PAGE_ROWS;
      if (!data || count == null || !Number.isSafeInteger(count) || chunk.length > count || !chunk.length && count > 0) {
        throw new Error(`book store read ${what}: incomplete rows`);
      }
      if (remaining !== null && count !== remaining) {
        if (count > remaining) throw new KeysetCountGrew(what);
        throw new Error(`book store read ${what}: incomplete rows`);
      }
      remaining = count - chunk.length;
      return remaining === 0;
    });
    if (done) return rows;
  }
}

/** Keep the workbook ID filter within the request URL limit even for long histories. */
async function pagesByBook<T>(ids: string[], read: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  const batches: T[][] = [];
  const batchSize = 100;
  for (let start = 0; start < ids.length; start += batchSize) {
    batches.push(await read(ids.slice(start, start + batchSize)));
  }
  return batches.flat();
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const oneOf = <T extends string>(list: readonly T[], value: string, what: string): T => {
  if (!(list as readonly string[]).includes(value)) throw new Error(`book store read: unexpected ${what} ${JSON.stringify(value)}`);
  return value as T;
};

/** write_child_sheet_results's answer, checked: a change of its shape fails here, not in a caller. */
export function writeAnswer(data: unknown): WriteResultsOutcome {
  if (isObject(data) && data.status === "refused" && typeof data.reason === "string") return { status: "refused", reason: data.reason };
  if (isObject(data) && data.status === "written" && isCount(data.written) && isCount(data.stale) && (data.marksVersion === null || isCount(data.marksVersion))) {
    return { status: "written", written: data.written, stale: data.stale, marksVersion: data.marksVersion };
  }
  throw new Error("child sheet results: unexpected answer");
}

export function supabaseBookStore(
  db: SupabaseClient<Database>, shipped?: { parentId: string; throughBook: number }, readMarks?: MarkSource["marks"],
  requestInput?: ReturnType<typeof savedApprovedInputReader>,
): BookStore {
  const books = async (childId: string): Promise<BookRow[]> => (await allKeysetPages("books", (after: number | null) => {
    const q = db.from("workbooks").select("id, parent_id, number, printed_revision, levels, level_name, bank_snapshot_id, bank_snapshot_hash, input_hash, input_path", { count: "exact" })
      .eq("child_id", childId).eq("generator", "v2").order("number", { ascending: true }).limit(BOOK_PAGE_ROWS);
    if (shipped) q.eq("parent_id", shipped.parentId).eq("status", "shipped").lte("number", shipped.throughBook);
    return after === null ? q : q.gt("number", after);
  }, (r) => r.number, true)).map((b) => {
    const { bank_snapshot_id: snapshotId, bank_snapshot_hash: snapshotHash, input_hash: inputHash, input_path: inputPath } = b;
    return {
      workbookId: b.id, parentId: b.parent_id, number: b.number, printedRevision: b.printed_revision, levels: b.levels,
      // A book with no level number (Calc 1, Calc 2) is named by workbooks.level_name, which the database requires then.
      ...(b.levels.length === 0 && b.level_name ? { levelName: b.level_name } : {}),
      ...(snapshotId && snapshotHash ? { publication: { snapshotId, snapshotHash, inputHash, inputPath } } : {}),
    };
  });

  const store: BookStore = {
    books,

    async composedHistory(childId, book, physical) {
      if (!readMarks) throw new Error("composed book history requires a mark reader");
      const [{ data, error }, items, marks] = await Promise.all([
        db.from("workbook_v2_allocations").select("allocation, input_hash, input_path, workbook_number")
          .eq("child_id", childId).eq("parent_id", book.parentId).eq("workbook_id", book.workbookId).maybeSingle(),
        store.bookItems(childId, [book]),
        readMarks(book.parentId, childId),
      ]);
      if (error) throw new Error(`composed book history: ${error.message}`);
      if (!data || data.workbook_number !== book.number || data.input_hash !== book.publication?.inputHash ||
        data.input_path !== book.publication?.inputPath) throw new Error("composed book history: source reservation differs");
      const allocation = data.allocation;
      if (!hasPairsReference(allocation.approval)) return sourceHistory(book, physical, allocation, items, marks);
      const { approval, inputDigest } = allocation;
      if (!inputDigest || !data.input_hash || data.input_path !== `${book.parentId}/${book.workbookId}/${data.input_hash}.json`) {
        throw new Error("composed book history: invalid input identity");
      }
      let readInput = requestInput;
      if (!readInput) {
        // Marking also uses this store. Only compact composed history needs the publisher's replay dependencies.
        const [{ savedApprovedInputReader: createReader }, { v2Files }] = await Promise.all([
          import("@/lib/workbook-v2-publish/saved-approved-input"),
          import("@/lib/workbook-v2-publish/supabase-store"),
        ]);
        readInput = createReader(v2Files(db));
      }
      const saved = await readInput(data.input_path, inputDigest, approval);
      if (saved.book.bookId !== book.workbookId || saved.book.childId !== childId) {
        throw new Error("composed book history: saved book identity differs");
      }
      return sourceHistory(book, physical, { ...allocation, approval: saved.approval }, items, marks);
    },

    async issuedSheets(childId, scope) {
      const own = scope ?? await books(childId);
      const ids = own.map((b) => b.workbookId);
      const count = scope === undefined ? undefined : "exact";
      return (await pagesByBook(ids, (batch) => allKeysetPages("sheets", (after: string | null) => {
        const q = db.from("workbook_sheets")
          .select("id, workbook_id, sheet_id, attempt, front_page_number, back_page_number, queue_reason", { count })
          .eq("child_id", childId).in("workbook_id", batch).order("id", { ascending: true }).limit(BOOK_PAGE_ROWS);
        return after === null ? q : q.gt("id", after);
      }, (r) => r.id, count !== undefined))).map((s) => ({
        workbookId: s.workbook_id, sheetId: s.sheet_id, attempt: s.attempt, frontPage: s.front_page_number, backPage: s.back_page_number,
        reason: s.queue_reason === null ? null : oneOf<QueueReason>(QUEUE_REASONS, s.queue_reason, "queue reason"),
      }));
    },

    async bookItems(childId, scope) {
      const own = scope ?? await books(childId);
      if (own.length === 0) return [];
      const revisionOf = new Map(own.map((b) => [b.workbookId, b.printedRevision]));
      const ids = [...revisionOf.keys()];
      const parent = own[0].parentId;
      if (own.some(book => book.parentId !== parent)) throw new Error("book store read items: conflicting parents");
      const rows = await pagesByBook(ids, (batch) => allKeysetPages("items", (after: string | null) => {
        const query = db.from("workbook_item_answers")
          .select("id, workbook_id, page_id, printed_revision, item_id, sheet_id, attempt, shape", { count: "exact" })
          .eq("parent_id", parent).eq("child_id", childId).in("workbook_id", batch).order("id").limit(BOOK_PAGE_ROWS);
        return after === null ? query : query.gt("id", after);
      }, row => row.id, true));
      return rows.flatMap(i => revisionOf.get(i.workbook_id) === i.printed_revision
        ? [{ workbookId: i.workbook_id, printedRevision: i.printed_revision, pageId: i.page_id, itemId: i.item_id, sheetId: i.sheet_id, attempt: i.attempt, shape: i.shape }]
        : []);
    },

    async receipts(childId) {
      const own = await books(childId);
      if (own.length === 0) return [];
      const revisionOf = new Map(own.map((b) => [b.workbookId, b.printedRevision]));
      const ids = [...revisionOf.keys()];
      const [receipts, pages] = await Promise.all([
        allKeysetPages("receipts", (after: string | null) => {
          const q = db.from("workbook_scan_receipts")
            .select("id, workbook_id, page_id, printed_revision")
            .eq("child_id", childId).eq("status", "accepted").in("workbook_id", ids).order("id", { ascending: true }).limit(BOOK_PAGE_ROWS);
          return after === null ? q : q.gt("id", after);
        }, (r) => r.id),
        allKeysetPages("pages", (after: string | null) => {
          const q = db.from("workbook_pages").select("id, page_number")
            .in("workbook_id", ids).order("id", { ascending: true }).limit(BOOK_PAGE_ROWS);
          return after === null ? q : q.gt("id", after);
        }, (r) => r.id),
      ]);
      const numberOf = new Map(pages.map((p) => [p.id, p.page_number]));
      return receipts.flatMap((r) => {
        const pageNumber = numberOf.get(r.page_id);
        return revisionOf.get(r.workbook_id) === r.printed_revision && pageNumber !== undefined ? [{ workbookId: r.workbook_id, pageNumber }] : [];
      });
    },

    async sheetResults(childId, scope) {
      const own = scope ?? await books(childId);
      const revisionOf = new Map(own.map((b) => [b.workbookId, b.printedRevision]));
      const ids = [...revisionOf.keys()];
      const count = scope === undefined ? undefined : "exact";
      return (await pagesByBook(ids, (batch) => allKeysetPages("results", (after: string | null) => {
        const q = db.from("child_sheet_results")
          .select("id, workbook_id, printed_revision, sheet_id, attempt, items_total, items_scored, mistakes, result, marks_version", { count })
          .eq("child_id", childId).in("workbook_id", batch).order("id", { ascending: true }).limit(BOOK_PAGE_ROWS);
        return after === null ? q : q.gt("id", after);
      }, (r) => r.id, count !== undefined))).flatMap((r) => (revisionOf.get(r.workbook_id) === r.printed_revision
        ? [{
          workbookId: r.workbook_id, printedRevision: r.printed_revision, sheetId: r.sheet_id, attempt: r.attempt, itemsTotal: r.items_total,
          itemsScored: r.items_scored, mistakes: r.mistakes, result: oneOf<SheetResultKind>(SHEET_RESULTS, r.result, "result"), marksVersion: r.marks_version,
        }]
        : []));
    },

    async writeSheetResults(childId, marksVersion, rows) {
      const { data, error } = await db.rpc("write_child_sheet_results", {
        p_child: childId, p_marks_version: marksVersion,
        p_results: rows.map((r) => ({ workbookId: r.workbookId, printedRevision: r.printedRevision, sheetId: r.sheetId, attempt: r.attempt, itemsTotal: r.itemsTotal, itemsScored: r.itemsScored, mistakes: r.mistakes, result: r.result })),
      });
      if (error) throw new Error(`child sheet results: ${error.message}`);
      return writeAnswer(data);
    },

    async recordResultsRevision(childId, marksVersion) {
      const { data, error } = await db.rpc("mark_sheet_results_revision", { p_child: childId, p_marks_version: marksVersion });
      if (error) throw new Error(`sheet results revision: ${error.message}`);
      if (!isObject(data) || data.status !== "recorded") throw new Error(`sheet results revision: ${isObject(data) && typeof data.reason === "string" ? data.reason : "unexpected answer"}`);
    },

    async childState(childId, levelId): Promise<ChildBankState | null> {
      const { data, error } = await db.from("child_bank_state").select("child_id, level_id, start_sheet_id, level_test_state, pages_request")
        .eq("child_id", childId).eq("level_id", levelId).maybeSingle();
      if (error) throw new Error(`child bank state: ${error.message}`);
      return data && {
        childId: data.child_id, levelId: data.level_id, startSheetId: data.start_sheet_id,
        levelTestState: oneOf<LevelTestState>(LEVEL_TEST_STATES, data.level_test_state, "level-test state"),
        pagesRequest: oneOf<PagesRequest>(PAGES_REQUESTS, data.pages_request, "pages request"),
      };
    },

    async saveChildState(state) {
      const { data: child, error: childError } = await db.from("children").select("parent_id").eq("id", state.childId).maybeSingle();
      if (childError) throw new Error(`child bank state: ${childError.message}`);
      if (!child) throw new Error("child bank state: the child is not known");
      const { error } = await db.from("child_bank_state").upsert({
        child_id: state.childId, parent_id: child.parent_id, level_id: state.levelId, start_sheet_id: state.startSheetId,
        level_test_state: state.levelTestState, pages_request: state.pagesRequest,
      }, { onConflict: "child_id,level_id" });
      if (error) throw new Error(`child bank state: ${error.message}`);
    },

    async applyLevelTestState({ childId, levelId, outcome, nextLevel }) {
      const { data, error } = await db.rpc("apply_level_test_bank_state", {
        p_child: childId,
        p_level: levelId,
        p_outcome: outcome,
        ...(nextLevel ? { p_next_level: nextLevel.levelId, p_next_start_sheet: nextLevel.startSheetId } : {}),
      });
      if (error) throw new Error(`child bank state: ${error.message}`);
      if (isObject(data) && (data.status === "applied" || data.status === "already-passed" || data.status === "missing")) {
        return data.status;
      }
      throw new Error(`child bank state: ${isObject(data) && typeof data.reason === "string" ? data.reason : "unexpected answer"}`);
    },
  };
  return store;
}
