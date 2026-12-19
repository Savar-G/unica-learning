import { createHash } from "node:crypto";
import { levelOrder } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { rebuildSheetResults } from "@/lib/workbook-v2-results/rebuild";
import { memoryBookStore } from "@/lib/workbook-v2-results/memory-store";
import type { ChildMark } from "@/lib/workbook-v2-results/types";
import { makeBook, type ChildBook, type ChildLevel, type MakeBookDeps } from "./make-book";
import type { JobDeps } from "./job";
import { memoryFiles, memoryPublishStore, type MemoryStoreOptions } from "./memory-store";
import { PARENT, STORE_OPTIONS, deps } from "./publish.fixtures";
import type { Allocation, PublishPayload } from "./types";

export const PATTERNS = ["right", "repeats", "barely", "more", "fewer"] as const;
export type Pattern = (typeof PATTERNS)[number];

export interface CohortBook { number: number; outcome: string; reserved: number; saved: number; repeats: string[]; sheets: number; detail?: string }
export interface CohortRow { child: number; childId: string; start: string; pattern: Pattern; books: CohortBook[];   inputs: Uint8Array[] }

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

type Choice = ChildLevel["pagesRequest"];
interface CohortOptions {
  region: "CA" | "US";
  renderer?: JobDeps["renderer"];
  first?: Choice;
  next?: Choice;
  unscanned?: true;
  inspect?: (book: PublishPayload, allocation: Allocation, input: Uint8Array) => Promise<void>;
  refusal?: (number: number, writes: { allocations: number; files: number; publications: number; levelReads: string[] }) => void;
}

export async function twoBooks(snapshot: { level: { id: string; name: string } }, child: number, start: { id: string; code: string }, pattern: Pattern, options?: CohortOptions): Promise<CohortRow> {
  const childId = inventedChild(child), files = memoryFiles(), results = memoryBookStore();
  const issuedPaceBooks: NonNullable<MemoryStoreOptions["issuedPaceBooks"]> = [];
  const store = memoryPublishStore({ ...STORE_OPTIONS, children: [{ id: childId, parentId: PARENT }], numbers: {}, issuedPaceBooks });
  const writes = { allocations: 0, files: 0, publications: 0, levelReads: [] as string[] };
  if (options) {
    const { allocate, allocatePair, publish } = store;
    store.family = async () => ({ status: "test", parentId: PARENT, region: options.region });
    store.allocate = async candidate => { writes.allocations++; return allocate(candidate); };
    store.allocatePair = async (first, second) => { writes.allocations += 2; return allocatePair(first, second); };
    store.publish = async payload => { writes.publications++; return publish(payload); };
    const put = files.put;
    files.put = async file => { writes.files++; return put(file); };
  }
  results.tables.children.set(childId, PARENT);
  const shipped: ChildBook[] = [], marks: ChildMark[] = [], row: CohortRow = { child, childId, start: start.code, pattern, books: [], inputs: [] };
  let version = 0;
  const add = <T>(table: Map<string, T[]>, rows: T[]) => { table.set(childId, [...(table.get(childId) ?? []), ...rows]); };

  const ship = ({ workbook, sheets, itemAnswers }: PublishPayload) => {
    const { id: workbookId, number, printedRevision } = workbook;
    shipped.push({ workbookId, number, status: "shipped" });
    if (options) {
      const pace = store.tables.allocations.find(allocation => allocation.workbookId === workbookId)!.allocation.pagesPerDay;
      issuedPaceBooks.push({ childId, parentId: PARENT, number, pagesPerDay: pace, readDays: [] });
    }
    add(results.tables.books, [{ workbookId, parentId: PARENT, number, printedRevision, levels: [Number(snapshot.level.name)] }]);
    add(results.tables.sheets, sheets.map(s => ({ workbookId, sheetId: s.sheetId, attempt: s.attempt, frontPage: s.frontPageNumber, backPage: s.backPageNumber, reason: s.reason ?? "new" })));
    add(results.tables.items, itemAnswers.map(i => ({ workbookId, printedRevision, pageId: `p${i.pageNumber}`, itemId: i.itemId, sheetId: i.sheetId, attempt: i.attempt, shape: i.shape })));
    add(results.tables.receipts, sheets.flatMap(s => [s.frontPageNumber, s.backPageNumber]).filter(page => !options?.unscanned && (pattern !== "barely" || page % 5 === 0)).map(pageNumber => ({ workbookId, pageNumber })));
    const wrong = new Set(pattern === "repeats" ? sheets.filter((s, i) => s.attempt === 1 && i % 5 === 2).map(s => s.sheetId) : []);
    if (!options?.unscanned && pattern !== "barely") for (const i of itemAnswers) marks.push({ workbookId, printedRevision, itemId: i.itemId, firstTry: wrong.has(i.sheetId) ? "wrong" : "right" });
    version++;
  };

  for (const number of [1, 2]) {
    const job: MakeBookDeps = {
      enabled: true, job: deps(store, files, {
        seed: String.fromCharCode(96 + number), renderer: options?.renderer,
      }),
      report: () => {}, notices: { scanCoverage: async () => "noted" },
      source: {
        placedLower: async () => null,
        levels: async () => [{ levelId: snapshot.level.id, startSheetId: start.id, levelTestState: "not-due", pagesRequest: (number === 1 ? options?.first : options?.next) ?? (number === 2 && (pattern === "more" || pattern === "fewer") ? pattern : "same") }],
        interests: async () => [], books: async () => structuredClone(shipped), snapshot: async (levelId) => {
          if (options && levelId !== null) writes.levelReads.push(levelId);
          return { ok: true, snapshot: structuredClone(snapshot) };
        }, results,
        resultsCurrent: async () => shipped.length === 0 || (results.tables.resultsRevision.get(childId) ?? -1) >= version,
        placement: async () => ({ status: "none", problem: "The invented child has a level already." }),
      },
    };
    const before = store.tables.allocations.length, filesBefore = files.files.size;
    writes.allocations = writes.files = writes.publications = 0;
    writes.levelReads = [];
    const made = await makeBook(job, childId);
    const reserved = store.tables.allocations.length - before, saved = files.files.size - filesBefore;
    if (made.status !== "published") {
      options?.refusal?.(number, writes);
      row.books.push({ number, outcome: made.status, reserved, saved, repeats: [], sheets: 0, detail: "problems" in made ? made.problems.join(" | ") : made.status });
      break;
    }
    for (const id of made.workbookIds) {
      const { payload } = store.tables.books.find(book => book.payload.workbook.id === id)!;
      row.books.push({ number: payload.workbook.number, outcome: "published", reserved, saved, sheets: payload.sheets.length, repeats: payload.sheets.filter(s => s.attempt > 1).map(s => s.sheetId) });
      const input = (await files.get((await store.storedBook(id))!.inputPath))!;
      row.inputs.push(input);
      if (options?.inspect) await options.inspect(payload, store.tables.allocations.find(a => a.workbookId === id)!, input);
      ship(payload);
    }
    const rebuilt = await rebuildSheetResults({ books: results, marks: { version: async () => version, marks: async () => marks } }, childId);
    if (rebuilt.status !== "written") throw new Error(`The results of Workbook ${number} were not written: ${JSON.stringify(rebuilt)}`);
    if (!options && number === 1 && topicStarts(snapshot).at(-1)!.id === start.id) break;
  }
  return row;
}

export function failureLine(row: CohortRow, command: string): string {
  const book = row.books.at(-1)!;
  const stage = book.reserved > 0 ? `after reserving ${book.reserved}` : "before any reservation";
  return `child ${row.child} (${row.childId}), start ${row.start}, ${row.pattern}, Workbook ${book.number}: ${book.outcome} ${stage}: ${book.detail}\n  Run again: ${command}`;
}
