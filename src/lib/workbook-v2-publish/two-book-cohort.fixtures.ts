// Invented children who each get Workbook 1, have it marked, and get Workbook 2, all through makeBook as the team runs it.
// Every book must be published, or refused before anything is reserved for it.
import { createHash } from "node:crypto";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { rebuildSheetResults } from "@/lib/workbook-v2-results/rebuild";
import { memoryBookStore } from "@/lib/workbook-v2-results/memory-store";
import type { ChildMark } from "@/lib/workbook-v2-results/types";
import { makeBook, type ChildBook, type MakeBookDeps } from "./make-book";
import { memoryFiles, memoryPublishStore } from "./memory-store";
import { PARENT, STORE_OPTIONS, deps } from "./publish.fixtures";
import type { PublishPayload } from "./types";

/**
 * How a child leaves Workbook 1. "right": every answer right. "repeats": every fifth sheet wrong, so those sheets come back.
 * "barely": one page in five scanned and nothing marked. "more" and "fewer": every answer right and a new page count.
 */
export const PATTERNS = ["right", "repeats", "barely", "more", "fewer"] as const;
export type Pattern = (typeof PATTERNS)[number];

/** `reserved` and `saved`: the reservations made and the files saved for this book. */
export interface CohortBook { number: number; outcome: string; reserved: number; saved: number; repeats: string[]; sheets: number; detail?: string }
export interface CohortRow { child: number; childId: string; start: string; pattern: Pattern; books: CohortBook[]; /** The saved input of each published book. */ inputs: Uint8Array[] }

export const inventedChild = (n: number): string => {
  const hex = createHash("sha256").update(`made-up-child-${n}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

export function topicStarts(snapshot: unknown): { id: string; code: string }[] {
  const bank = validateSnapshot(structuredClone(snapshot));
  if (!bank.ok) throw new Error(bank.problems.join("\n"));
  const order = levelOrder(bank.snapshot);
  return order.filter((sheet, i) => i === 0 || order[i - 1].topic.id !== sheet.topic.id).map(sheet => ({ id: sheet.id, code: sheet.topic.code }));
}

/** Workbook 1 and Workbook 2 of one invented child. `teach` turns on the prototype of taught-forms.ts. */
export async function twoBooks(snapshot: { level: { id: string; name: string } }, child: number, start: { id: string; code: string }, pattern: Pattern, teach = false): Promise<CohortRow> {
  const childId = inventedChild(child), files = memoryFiles(), results = memoryBookStore();
  const store = memoryPublishStore({ ...STORE_OPTIONS, children: [{ id: childId, parentId: PARENT }], numbers: {}, issuedPaceBooks: [] });
  results.tables.children.set(childId, PARENT);
  const shipped: ChildBook[] = [], marks: ChildMark[] = [], row: CohortRow = { child, childId, start: start.code, pattern, books: [], inputs: [] };
  let version = 0;
  const add = <T>(table: Map<string, T[]>, rows: T[]) => { table.set(childId, [...(table.get(childId) ?? []), ...rows]); };

  const ship = ({ workbook, sheets, itemAnswers }: PublishPayload) => {
    const { id: workbookId, number, printedRevision } = workbook;
    shipped.push({ workbookId, number, status: "shipped" });
    add(results.tables.books, [{ workbookId, parentId: PARENT, number, printedRevision, levels: [Number(snapshot.level.name)] }]);
    add(results.tables.sheets, sheets.map(s => ({ workbookId, sheetId: s.sheetId, attempt: s.attempt, frontPage: s.frontPageNumber, backPage: s.backPageNumber, reason: s.reason ?? "new" })));
    add(results.tables.items, itemAnswers.map(i => ({ workbookId, printedRevision, pageId: `p${i.pageNumber}`, itemId: i.itemId, sheetId: i.sheetId, attempt: i.attempt, shape: i.shape })));
    add(results.tables.receipts, sheets.flatMap(s => [s.frontPageNumber, s.backPageNumber]).filter(page => pattern !== "barely" || page % 5 === 0).map(pageNumber => ({ workbookId, pageNumber })));
    const wrong = new Set(pattern === "repeats" ? sheets.filter((s, i) => s.attempt === 1 && i % 5 === 2).map(s => s.sheetId) : []);
    if (pattern !== "barely") for (const i of itemAnswers) marks.push({ workbookId, printedRevision, itemId: i.itemId, firstTry: wrong.has(i.sheetId) ? "wrong" : "right" });
    version++;
  };

  for (const number of [1, 2]) {
    const job: MakeBookDeps = {
      enabled: true, job: { ...deps(store, files, { seed: String.fromCharCode(96 + number) }), ...(teach && { issuedInputs: async () => row.inputs }) },
      report: () => {}, notices: { scanCoverage: async () => "noted" },
      source: {
        levels: async () => [{ levelId: snapshot.level.id, startSheetId: start.id, levelTestState: "not-due", pagesRequest: number === 2 && (pattern === "more" || pattern === "fewer") ? pattern : "same" }],
        interests: async () => [], books: async () => structuredClone(shipped), snapshot: async () => ({ ok: true, snapshot: structuredClone(snapshot) }), results,
        resultsCurrent: async () => shipped.length === 0 || (results.tables.resultsRevision.get(childId) ?? -1) >= version,
        placement: async () => ({ status: "none", problem: "The invented child has a level already." }),
      },
    };
    const before = store.tables.allocations.length, filesBefore = files.files.size;
    const made = await makeBook(job, childId);
    const reserved = store.tables.allocations.length - before, saved = files.files.size - filesBefore;
    if (made.status !== "published") {
      row.books.push({ number, outcome: made.status, reserved, saved, repeats: [], sheets: 0, detail: "problems" in made ? made.problems.join(" | ") : made.status });
      break;
    }
    for (const id of made.workbookIds) {
      const { payload } = store.tables.books.find(book => book.payload.workbook.id === id)!;
      row.books.push({ number: payload.workbook.number, outcome: "published", reserved, saved, sheets: payload.sheets.length, repeats: payload.sheets.filter(s => s.attempt > 1).map(s => s.sheetId) });
      row.inputs.push((await files.get((await store.storedBook(id))!.inputPath))!);
      ship(payload);
    }
    const rebuilt = await rebuildSheetResults({ books: results, marks: { version: async () => version, marks: async () => marks } }, childId);
    if (rebuilt.status !== "written") throw new Error(`The results of Workbook ${number} were not written: ${JSON.stringify(rebuilt)}`);
    if (number === 1 && topicStarts(snapshot).at(-1)!.id === start.id) break; // The level ends in Workbook 1.
  }
  return row;
}

/** One line for a person to act on: the child, start, marking, workbook, what happened and the command that runs it again. */
export function failureLine(row: CohortRow, command: string): string {
  const book = row.books.at(-1)!;
  const stage = book.reserved > 0 ? `after reserving ${book.reserved}` : "before any reservation";
  return `child ${row.child} (${row.childId}), start ${row.start}, ${row.pattern}, Workbook ${book.number}: ${book.outcome} ${stage}: ${book.detail}\n  Run again: ${command}`;
}
