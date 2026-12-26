import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { TIME_LOG_MINUTES } from "@/lib/scan-marking-time-log";
import { SCAN_MANIFEST_VERSION, storedScanPrintContract } from "@/lib/workbook-print-contract";
import type { PaceHistory } from "./types";

const BOOKS_PER_READ = 10;
const MAX_BOOK_NUMBER = 1000;
const PACE_SUMMARY_TIMEOUT_MS = 250;
type Tables = Database["public"]["Tables"];
type PrintedPage = Pick<Tables["workbook_pages"]["Row"], "id" | "page_number" | "image_width" | "image_height" | "print_contract">;
type IssuedSheet = Pick<Tables["workbook_sheets"]["Row"], "day" | "sheet_id" | "attempt" | "front_page_number" | "back_page_number" | "starts_day">;
type TimeLog = Pick<Tables["workbook_time_logs"]["Row"], "day" | "first_sheet_id" | "page_id">;
type IssuedBook = Pick<Tables["workbooks"]["Row"], "id" | "number" | "print_manifest"> & {
  pages: PrintedPage[];
  sheets: IssuedSheet[];
};

function verifiedPageCount(book: IssuedBook, log: TimeLog): number {
  const { day } = log;
  const unknown = () => new Error(`v2 pace history: workbook ${book.number}, day ${day} has inconsistent printed practice pages`);
  const sheets = book.sheets.filter((sheet) => sheet.day === day).sort((a, b) => a.front_page_number - b.front_page_number);
  const first = sheets[0];
  const pages = new Map(book.pages.map((page) => [page.page_number, page]));
  if (!first || first.sheet_id !== log.first_sheet_id || pages.get(first.front_page_number)?.id !== log.page_id) throw unknown();

  const verified = new Set<number>();
  for (const [i, sheet] of sheets.entries()) {
    const front = first.front_page_number + 2 * i;
    if (sheet.front_page_number !== front || sheet.back_page_number !== front + 1 || sheet.starts_day !== (i === 0)) throw unknown();
    for (const side of ["front", "back"] as const) {
      const number = side === "front" ? front : front + 1;
      const page = pages.get(number);
      if (!page || page.image_width === null || page.image_height === null) throw unknown();
      const contract = storedScanPrintContract(page.print_contract, {
        workbookId: book.id, page: number, image: { width: page.image_width, height: page.image_height },
      }, "v2");
      if (!contract || contract === "unsupported" || contract.day !== day
        || contract.pageOfDay !== number - first.front_page_number + 1 || contract.layout?.side !== side
        || contract.label !== `${sheet.sheet_id}/${sheet.attempt}/${side}`
        || (contract.captures?.some((capture) => capture.kind === "time-log") ?? false) !== (number === first.front_page_number)) throw unknown();
      verified.add(number);
    }
  }

  const manifest = book.print_manifest;
  const required = manifest?.version === SCAN_MANIFEST_VERSION && Array.isArray(manifest.days) ? manifest.days.find((entry) => entry?.day === day)?.pages : null;
  if (!Array.isArray(required) || required.length === 0 || new Set(required).size !== required.length || required.some((page) => !verified.has(page))) throw unknown();
  for (const { print_contract: contract, page_number } of book.pages) {
    if (contract && typeof contract === "object" && !Array.isArray(contract) && contract.day === day && !verified.has(page_number)) throw unknown();
  }
  return verified.size;
}

export async function readPaceHistory(db: SupabaseClient<Database>, childId: string, parentId: string): Promise<PaceHistory> {
  const shippedBooks = <Columns extends string>(columns: Columns) =>
    db.from("workbooks").select(columns, { count: "exact" })
      .eq("child_id", childId).eq("parent_id", parentId).eq("generator", "v2").eq("status", "shipped")
      .eq("times.reading_state", "read").eq("times.child_id", childId).eq("times.parent_id", parentId)
      .order("number", { ascending: false });

  const { data: books, count, error: summaryError } = await shippedBooks(
    "number,pages_per_day,times:workbook_time_logs!workbook_time_logs_workbook_child_fkey(day)",
  ).limit(1, { referencedTable: "times" }).limit(MAX_BOOK_NUMBER)
    .retry(false).abortSignal(AbortSignal.timeout(PACE_SUMMARY_TIMEOUT_MS));
  if (!summaryError && Array.isArray(books) && books.length === count && books.every((book, i) =>
    Number.isSafeInteger(book?.number) && book.number > 0 && book.number <= MAX_BOOK_NUMBER
    && (i === 0 || book.number < books[i - 1].number)
    && (book.pages_per_day === null || Number.isSafeInteger(book.pages_per_day))
    && Array.isArray(book.times) && book.times.length === 0
  )) return { priorPaces: books.map(book => book.pages_per_day), readDays: [] };

  const history: PaceHistory = { priorPaces: [], readDays: [] };
  let before: number | null = null;
  for (;;) {
    const query = shippedBooks(
      "id,number,pages_per_day,print_manifest,times:workbook_time_logs!workbook_time_logs_workbook_child_fkey(day,first_sheet_id,page_id,minutes),sheets:workbook_sheets!workbook_sheets_workbook_child_fkey(day,sheet_id,attempt,front_page_number,back_page_number,starts_day),pages:workbook_pages!workbook_pages_workbook_fkey(id,page_number,image_width,image_height,print_contract)",
    ).eq("sheets.child_id", childId).eq("sheets.parent_id", parentId)
      .eq("pages.page_type", "practice")
      .order("day", { referencedTable: "times" }).limit(BOOKS_PER_READ);
    if (before !== null) query.lt("number", before);
    const { data, error, count: remaining } = await query;
    if (error || !data) throw new Error(`v2 pace history: ${error?.message ?? "missing workbook rows"}`);

    for (const book of data) {
      history.priorPaces.push(book.pages_per_day);
      for (const log of book.times) {
        const { minutes } = log;
        if (minutes === null || !Number.isInteger(minutes)
          || minutes < TIME_LOG_MINUTES.min || minutes > TIME_LOG_MINUTES.max) continue;
        history.readDays.push({ minutes, pages: verifiedPageCount(book, log) });
      }
    }
    if (Number.isSafeInteger(remaining) ? data.length === remaining : data.length < BOOKS_PER_READ) return history;
    const last = data.at(-1);
    if (!last || !Number.isSafeInteger(last.number) || (before !== null && last.number >= before)) {
      throw new Error("v2 pace history: missing workbook rows");
    }
    before = last.number;
  }
}
