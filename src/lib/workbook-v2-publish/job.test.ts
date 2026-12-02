import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { PRINT_CONTRACT_VERSION, SCAN_MANIFEST_VERSION, SCAN_MARKS } from "@/lib/workbook-print-contract";
import { buildBook, PART_OF_BOOK, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { writeBook } from "./contract-writer";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { allocationOf, bookInput } from "./input";
import { publishOnce, publishV2Book, type JobDeps } from "./job";
import { memoryFiles, memoryPublishStore } from "./memory-store";
import { CHILD, PARENT, REAL_CHILD, REAL_PARENT, SECOND_CHILD, STORE_OPTIONS, deps, fakeSupabase, memory, request, type IssuedBookFixture } from "./publish.fixtures";
import { replayBook } from "./replay";
import { v2Files, v2PublishStore } from "./supabase-store";
import type { PacedPublishRequest, PaceHistory, PublishPayload, ReadPracticeDay, V2PublishStore } from "./types";

// The v2 book job (UNI-141): its order, test families only, one book for one input, and a lost answer read before a retry.

/** A store and a file store that log each call, in order. */
function logged() {
  const { store, files } = memory();
  const log: string[] = [];
  const wrap = <T extends object>(name: string, target: T): T => new Proxy(target, {
    get: (t, key) => {
      const value = Reflect.get(t, key);
      return typeof value === "function" ? (...args: unknown[]) => {
        const first = args[0] as { contentType?: string } | undefined;
        log.push(`${name}.${String(key)}${first?.contentType ? `:${first.contentType}` : ""}`);
        return value.apply(t, args);
      } : value;
    },
  });
  return { store, files, log, wrappedStore: wrap("store", store), wrappedFiles: wrap("files", files) };
}

describe("the v2 book job", () => {
  it("allocates and saves the input before the build, then uploads, then writes once (P1)", async () => {
    const { log, wrappedStore, wrappedFiles, store, files } = logged();
    const d = deps(wrappedStore, wrappedFiles);
    const renderer: JobDeps["renderer"] = async () => { log.push("build"); return fakeRenderer(); };
    const result = await publishV2Book({ ...d, renderer }, request());
    expect(result.status).toBe("published");
    const firstPng = log.indexOf("files.put:image/png");
    expect(log.slice(0, 6)).toEqual(["store.family", "store.allocate", "store.findByInputHash", "files.put:application/json", "build", "store.family"]);
    expect(log[6]).toBe("files.put:application/pdf");
    expect(firstPng).toBe(7);
    expect(log.at(-1)).toBe("store.publish");
    expect(log.filter((l) => l === "store.publish")).toHaveLength(1);
    // Every file is in the family's folder of this workbook, named by its hash.
    const { workbookId, inputHash } = store.tables.allocations[0];
    expect([...files.files.keys()].every((p) => p.startsWith(`${PARENT}/${workbookId}/`))).toBe(true);
    expect(files.files.has(`${PARENT}/${workbookId}/${inputHash}.json`)).toBe(true);
    expect(files.files.size).toBe(1 + 1 + 8);
  });

  it("gives the next workbook number of the child and records each count, byte and time", async () => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), request());
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    const { record } = result;
    expect(store.tables.allocations[0].workbookNumber).toBe(3);
    expect(record).toMatchObject({ httpStatus: 201, status: "published", counts: { pages: 8, questions: 78, itemAnswers: 78, sheets: 4, timeLogs: 2 } });
    expect(record.bytes.pdf + record.bytes.images + record.bytes.input).toBe(record.bytes.total);
    const t = record.timingMs;
    expect(t.allocate + t.build + t.upload + t.publish + t.overhead).toBe(t.total);
    expect(Object.values(t).every((v) => Number.isInteger(v) && v >= 0)).toBe(true);
  });

  it("keeps the sums of the record whatever the clock gives (property)", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.double({ min: 0, max: 5000, noNaN: true }), { minLength: 40, maxLength: 40 }), async (steps) => {
      const { store, files } = memory();
      let t = 0;
      let i = 0;
      const d = { ...deps(store, files), clock: () => (t += steps[i++ % steps.length]) };
      const result = await publishV2Book(d, request({ sheets: request().sheets.slice(0, 2) }));
      if (result.status !== "published") return false;
      const { timingMs: x, bytes: b } = result.record;
      return x.allocate + x.build + x.upload + x.publish + x.overhead === x.total && x.overhead >= 0 && b.pdf + b.images + b.input === b.total;
    }), { numRuns: 15, seed: 141 });
  });

  it("builds nothing and writes nothing new on a second run of the same request (P2)", async () => {
    const { store, files } = memory();
    const first = await publishV2Book(deps(store, files), request());
    const d = deps(store, files, { seed: "b" });
    const failingFiles = { ...files, put: async () => { throw new Error("storage outage"); } };
    const second = await publishV2Book({ ...d, files: failingFiles }, request());
    if (first.status !== "published" || second.status !== "existing") throw new Error(JSON.stringify([first.status, second.status]));
    expect(second.record.workbookId).toBe(first.record.workbookId);
    expect(second.record.printedRevision).toBe(first.record.printedRevision);
    expect(second.record.httpStatus).toBe(200);
    expect(second.record.bytes).toEqual({ pdf: 0, images: 0, input: 0, total: 0 });
    expect(d.opened()).toBe(0);
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books).toHaveLength(1);
    expect(files.files.size).toBe(10);
  });

  it("refuses to upload built files if test-family status is removed during the build", async () => {
    const { store, files } = memory();
    let familyCalls = 0;
    const revokingStore: V2PublishStore = {
      ...store,
      family: async (childId) => (++familyCalls === 1 ? store.family(childId) : { status: "not-test" }),
    };
    const result = await publishV2Book(deps(revokingStore, files), request());
    expect(result).toMatchObject({ status: "refused", reason: "not-test-family" });
    // Only the pre-build input file was written; neither the PDF nor any page PNG was uploaded.
    expect([...files.files.keys()].every((p) => p.endsWith(".json"))).toBe(true);
    expect(store.tables.books).toHaveLength(0);
  });

  it("stops launching new uploads and waits for in-flight uploads before rejecting", async () => {
    const { store, files } = memory();
    let active = 0;
    let calls = 0;
    const flakyFiles = {
      get: files.get,
      put: async (file: Parameters<typeof files.put>[0]) => {
        if (file.contentType === "application/json") return files.put(file);
        const n = ++calls;
        active++;
        await new Promise((r) => setTimeout(r, n === 1 ? 5 : 20));
        active--;
        if (n === 1) throw new Error("upload failed");
        return files.put(file);
      },
    };
    await expect(publishV2Book(deps(store, flakyFiles), request())).rejects.toThrow("upload failed");
    expect(active).toBe(0);
    expect(calls).toBeLessThan(9);
  });

  it("builds again after a run that stopped before its write, with the same ids and tokens", async () => {
    const { store, files } = memory();
    const failing: V2PublishStore = { ...store, publish: async () => { throw new Error("the function stopped"); }, findByInputHash: store.findByInputHash };
    await expect(publishV2Book(deps(failing, files), request())).rejects.toThrow("the function stopped");
    const result = await publishV2Book(deps(store, files, { seed: "c" }), request());
    if (result.status !== "published") throw new Error(result.status);
    expect(result.record.workbookId).toBe(store.tables.allocations[0].workbookId);
    expect(store.tables.books[0].payload.pages.map((p) => p.qrToken)).toEqual(store.tables.allocations[0].allocation.qrTokens);
  });

  it("saves the repeat reason and refuses to change it on a retry", async () => {
    const { store, files } = memory();
    const sheets = request().sheets.map((s, i) => i === 0 ? { ...s, attempt: 2, reason: "unscanned" as const } : s);
    const first = await publishV2Book(deps(store, files), request({ sheets }));
    expect(first.status).toBe("published");
    expect(store.tables.books[0].payload.sheets[0].reason).toBe("unscanned");
    const changed = sheets.map((s, i) => i === 0 ? { ...s, reason: "repeat" as const } : s);
    const retry = await publishV2Book(deps(store, files, { seed: "d" }), request({ sheets: changed }));
    expect(retry).toEqual({ status: "invalid", problems: ["the request key was used for another book"] });
  });

  it("refuses a request key that was used for another book", async () => {
    const { store, files } = memory();
    await publishV2Book(deps(store, files), request());
    const other = await publishV2Book(deps(store, files, { seed: "d" }), request({ region: "CA" }));
    expect(other).toEqual({ status: "invalid", problems: ["the request key was used for another book"] });
    expect(store.tables.books).toHaveLength(1);
  });

  it("refuses a retry that changes the pages per day of the same sheets", async () => {
    const { store, files } = memory();
    const sheets = request().sheets.slice(0, 2).map((sheet, i) => ({ ...sheet, startsDay: i === 0, day: 1 }));
    expect(await publishV2Book(deps(store, files), request({ sheets, pagesPerDay: 2 }))).toMatchObject({ status: "published" });
    const retry = deps(store, files, { seed: "d" });
    expect(await publishV2Book(retry, request({ sheets, pagesPerDay: 2 }))).toMatchObject({ status: "existing" });
    expect(await publishV2Book(retry, request({ sheets, pagesPerDay: 4 }))).toEqual({
      status: "invalid", problems: ["the request key was used for another book"],
    });
  });

  it("returns an already published book when its old sheet order fails the new preflight", async () => {
    const { store, files } = memory();
    const first = deps(store, files);
    const good = request();
    const legacy = request({ sheets: good.sheets.map((sheet, i) => ({ ...good.sheets[[1, 0, 2, 3][i]], day: sheet.day, startsDay: sheet.startsDay })) });
    const workbookId = first.uuid();
    const qrTokens = Array.from({ length: good.sheets.length * 2 }, () => first.token());
    const planned = allocationOf(good, { parentId: PARENT, workbookId, qrTokens, allocatedAt: first.now().toISOString() });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const book = bookInput(legacy, workbookId, qrTokens);
    const built = await buildBook({ snapshot: legacy.snapshot, book }, fakeRenderer(), PART_OF_BOOK);
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    const inputHash = built.record.inputHash;
    const allocation = await store.allocate({
      ...planned.candidate, inputHash, inputPath: `${PARENT}/${workbookId}/${inputHash}.json`,
      allocation: { ...planned.candidate.allocation, book },
    });
    if (allocation.status !== "allocated") throw new Error(allocation.status);
    const retry = deps(store, files, { seed: "d" });
    expect(await publishV2Book(retry, legacy)).toMatchObject({ status: "invalid", problems: [expect.stringContaining("later in the level")] });
    const stored = await store.publish(writeBook(built, allocation).payload);
    expect(stored.status).toBe("published");
    expect(await publishV2Book(retry, legacy)).toMatchObject({ status: "existing", record: { workbookId, inputHash } });
    expect(await publishV2Book(retry, { ...legacy, scenario: "sports" })).toMatchObject({ status: "invalid" });
    expect(store.tables.allocations).toHaveLength(1);
    expect(files.files.size).toBe(0);
    expect(retry.opened()).toBe(0);
  });

  it.each([
    ["a child of a family that is not a test family", REAL_CHILD, "not-test-family"],
    ["a child that is not known", "66666666-6666-4666-8666-666666666666", "unknown-child"],
  ])("refuses %s, with no row, no file and no build (M2)", async (_case, childId, reason) => {
    const { store, files } = memory();
    const d = deps(store, files);
    const result = await publishV2Book(d, request({ childId }));
    expect(result).toMatchObject({ status: "refused", reason });
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
    expect(d.opened()).toBe(0);
  });

  it.each<[string, Parameters<typeof request>[0], number]>([
    // At 2 pages a day, days of 1, 1 and 2 sheets: the last day takes one more sheet so that the book has an even number.
    ["a last day with one more sheet", { sheets: request().sheets.map((s, i) => ({ ...s, startsDay: i < 3, day: Math.min(i, 2) + 1 })) }, 2],
    // A book of one day: 1 sheet a day and one more, which only the pages a day that the request sets can say.
    ["a book of one day with one more sheet", { pagesPerDay: 2, sheets: request().sheets.slice(0, 2).map((s, i) => ({ ...s, startsDay: i === 0, day: 1 })) }, 2],
  ])("publishes %s, and saves the pages a day of the request", async (_case, change, pagesPerDay) => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), request(change));
    expect(result.status).toBe("published");
    expect(store.tables.allocations.map((a) => a.allocation.pagesPerDay)).toEqual([pagesPerDay]);
    expect(store.tables.books.map((b) => b.payload.workbook.pagesPerDay)).toEqual([pagesPerDay]);
  });

  it.each([
    ["a request key that is too short", { requestKey: "short" }, /request key/],
    ["a repeat without a queue reason", { sheets: request().sheets.map((s, i) => i === 0 ? { ...s, attempt: 2 } : s) }, /queue reason/],
    ["pages that are not a multiple of 4", { sheets: request().sheets.slice(0, 3) }, /multiple of 4/],
    ["a day that does not start with its first sheet", { sheets: request().sheets.map((s, i) => ({ ...s, startsDay: i === 1 })) }, /each day starts/],
    ["a sheet the snapshot does not have", { sheets: request().sheets.map((s, i) => (i === 0 ? { ...s, sheetId: "no-such-sheet" } : s)) }, /no sheet/],
    // 60 sheets are 120 pages, and with the 4 of the cover 124: more than a book has.
    ["more than 120 pages with the cover", { sheets: Array.from({ length: 30 }, (_, d) => request().sheets.slice(0, 2).map((s, i) => ({ ...s, startsDay: i === 0, day: d + 1 }))).flat() }, /the pages of a book and the 4 of its cover are a multiple of 4, up to 120, and this book has 124/],
    ["a middle day with more sheets than the pages a day set for the book", { pagesPerDay: 2, sheets: request().sheets.map((s, i) => ({ ...s, startsDay: i === 0 || i === 2, day: i < 2 ? 1 : 2 })) }, /^day 1 has 2 sheets, and at 2 pages a day each day has 1 \(the last day may have one more/m],
    ["pages a day that are not even", { pagesPerDay: 3 }, /pages a day is an even whole number from 2 to 20, and this book has 3/],
    ["new sheets out of the level order", { sheets: request().sheets.map((s, i, all) => ({ ...all[[1, 0, 2, 3][i]], startsDay: s.startsDay, day: s.day })) }, /^Level check, sheet "times-facts", page 1, slot "page": this new sheet comes after a new sheet that is later in the level\.$/m],
  ])("refuses %s before anything is written", async (_case, change, problem) => {
    const { store, files } = memory();
    const result = await publishV2Book(deps(store, files), request(change));
    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.problems.join("\n")).toMatch(problem);
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });
});

const pageEstimate = (days: readonly ReadPracticeDay[]) => days.reduce((sum, d) => sum + d.minutes, 0) / days.reduce((sum, d) => sum + d.pages, 0);
const levelConfig = { pagesPerDay: 4, minutesPerPage: 2, masteryPercent: 90, days: 2 };

function pacedRequest(change: Partial<PacedPublishRequest> = {}): PacedPublishRequest {
  const queue = FULL_BOOK_SNAPSHOT.topics.flatMap((topic) => topic.sheets.map((sheetId) => ({ sheetId, attempt: 1, reason: "new" as const })));
  return {
    requestKey: "paced-book-001", childId: CHILD, snapshot: structuredClone(FULL_BOOK_SNAPSHOT), levelConfig,
    position: { ok: true, childId: CHILD, queue, done: [], assumedPassed: [], teamNotices: [], mayaNudges: [] },
    minimumReadDays: 2, estimateMinutesPerPage: pageEstimate, ...change,
  };
}

function issuedBook(number: number, days: { pages: number; minutes: number | null; state?: string }[] = [], change: Partial<IssuedBookFixture> = {}): IssuedBookFixture {
  const { child_id = CHILD, parent_id = PARENT } = change;
  const id = `issued-${number}`;
  const book: IssuedBookFixture = {
    number, id, generator: "v2", child_id, parent_id, status: "shipped", pages_per_day: 12,
    times: [], pages: [], sheets: [],
  };
  const manifestDays: { day: number; pages: number[] }[] = [];
  let page = 1;
  for (const [index, { pages, minutes, state = "read" }] of days.entries()) {
    const day = index + 1;
    const firstSheet = `${id}-sheet-${page}`;
    manifestDays.push({ day, pages: Array.from({ length: pages }, (_, i) => page + i) });
    book.times.push({ day, first_sheet_id: firstSheet, page_id: `page-${page}`, reading_state: state, minutes, child_id, parent_id });
    for (let i = 0; i < pages; i++, page++) {
      const front = i % 2 === 0;
      const sheetId = `${id}-sheet-${front ? page : page - 1}`;
      if (front) book.sheets!.push({ day, sheet_id: sheetId, attempt: 1, front_page_number: page, back_page_number: page + 1, starts_day: i === 0, child_id, parent_id });
      const image = { width: 612, height: 792 };
      book.pages.push({
        id: `page-${page}`, page_number: page, day_label: `Day ${day}`, page_type: "practice", image_width: image.width, image_height: image.height,
        print_contract: {
          version: PRINT_CONTRACT_VERSION, workbookId: id, page, day, pageOfDay: i + 1, label: `${sheetId}/1/${front ? "front" : "back"}`,
          coordinates: { units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait", image, scale: { x: 1, y: 1 } },
          marks: { anchor: "outer-corner", order: SCAN_MARKS, points: { tl: { x: 1, y: 1 }, tr: { x: 610, y: 1 }, br: { x: 610, y: 790 }, bl: { x: 1, y: 790 } } },
          fingerprints: { content: "test", image: "a".repeat(64) },
        },
      });
    }
  }
  return { ...book, print_manifest: { version: SCAN_MANIFEST_VERSION, days: manifestDays }, ...change };
}

describe("a paced book through the publish job", () => {
  it("uses actual practice pages from read days of earlier shipped books and refuses exactly 25 minutes", async () => {
    const shortBook = issuedBook(2, [
      { pages: 4, minutes: 14 },
      { pages: 12, minutes: 1, state: "blank" },
      { pages: 12, minutes: 1, state: "unclear" },
      { pages: 12, minutes: null },
      { pages: 12, minutes: 1, state: "pending" },
    ]);
    shortBook.pages.push({ id: "cover", day_label: "Day 1", page_type: "cover" });
    const { db, memory: saved } = fakeSupabase([
      issuedBook(1, [{ pages: 12, minutes: 36 }]),
      shortBook,
      issuedBook(3, [{ pages: 12, minutes: 1 }], { child_id: SECOND_CHILD }),
      issuedBook(4, [{ pages: 12, minutes: 1 }], { parent_id: REAL_PARENT }),
      issuedBook(5, [{ pages: 12, minutes: 1 }], { status: "draft" }),
      issuedBook(6, [{ pages: 12, minutes: 1 }], { generator: "v1" }),
    ]);
    const store = v2PublishStore(db);
    const files = v2Files(db);
    const estimate = vi.fn(pageEstimate);
    const result = await publishV2Book(deps(store, files), pacedRequest({ estimateMinutesPerPage: estimate }));
    if (result.status !== "published") throw new Error(JSON.stringify(result));
    expect(estimate).toHaveBeenCalledExactlyOnceWith([{ minutes: 14, pages: 4 }, { minutes: 36, pages: 12 }]);
    expect(saved.store.tables.allocations[0].allocation.pagesPerDay).toBe(6);
    const payload = saved.store.tables.books[0].payload;
    expect(payload.workbook.pagesPerDay).toBe(6);
    expect(payload.pages.map((page) => page.dayLabel)).toEqual([...Array<string>(6).fill("Day 1"), ...Array<string>(6).fill("Day 2")]);
    const data = await files.get(result.record.inputPath);
    const input = JSON.parse(new TextDecoder().decode(data!));
    expect(input.checks).toEqual(wholeBook(6));
    const expected = await store.storedBook(result.record.workbookId);
    if (!expected) throw new Error("No stored book");
    const fingerprints = { ...expected, pdfSha256: expected.pdfSha256!, pageSha256s: expected.pages.map((page) => page.imageSha256!) };
    expect(await replayBook(input, fingerprints, fakeRenderer())).toMatchObject({ ok: true, pages: 12 });
    expect(await replayBook({ ...input, checks: wholeBook(8) }, fingerprints, fakeRenderer())).toMatchObject({ ok: false, firstDifference: { kind: "build" } });
  });

  it.each([
    { priorPaces: [21, 6, 4], readDays: [{ minutes: 1, pages: 4 }], cap: 2000, want: 6 },
    { priorPaces: [6, 2], readDays: [{ minutes: 1, pages: 4 }], cap: 90, want: 2 },
    { priorPaces: [8, 6], readDays: [], cap: 150, want: 4 },
    { priorPaces: [null, 3], readDays: [], cap: 2000, want: 4 },
    { priorPaces: [6, 2], readDays: [], cap: 79, want: null },
  ])("uses the first fitting prior pace or level default ($want pages, $cap item cap)", async ({ want, priorPaces, readDays, cap }) => {
    const store = memoryPublishStore({ ...STORE_OPTIONS, issuedPaceBooks: priorPaces.map((pagesPerDay, index) => ({
      childId: CHILD, parentId: PARENT, number: priorPaces.length - index, pagesPerDay, readDays: index === 0 ? readDays : [],
    })) });
    const estimate = vi.fn(pageEstimate);
    const files = memoryFiles();
    const result = await publishV2Book(deps(store, files), pacedRequest({ estimateMinutesPerPage: estimate, levelConfig: { ...levelConfig, maxItemsPerBook: cap } }));
    if (want === null) {
      expect(result).toMatchObject({ status: "invalid" });
      expect(store.tables.allocations).toHaveLength(0);
      expect(files.files.size).toBe(0);
    } else {
      expect(result.status).toBe("published");
      expect(store.tables.books[0].payload.workbook.pagesPerDay).toBe(want);
    }
    expect(estimate).not.toHaveBeenCalled();
  });

  it("reads older issued books past the first history page", async () => {
    const { db, memory: saved } = fakeSupabase([
      issuedBook(1, [{ pages: 4, minutes: 16 }, { pages: 4, minutes: 16 }]),
      ...Array.from({ length: 50 }, (_, index) => issuedBook(index + 2)),
    ]);
    const result = await publishV2Book(deps(v2PublishStore(db), v2Files(db)), pacedRequest());
    expect(result.status).toBe("published");
    expect(saved.store.tables.books[0].payload.workbook.pagesPerDay).toBe(6);
  });

  it("ignores an edited display label on a verified practice page", async () => {
    const book = issuedBook(1, [{ pages: 4, minutes: 12 }]);
    book.pages[1].day_label = "Day 2";
    const { db, memory: saved } = fakeSupabase([book]);
    const estimate = vi.fn(pageEstimate);
    const result = await publishV2Book(deps(v2PublishStore(db), v2Files(db)), pacedRequest({ minimumReadDays: 1, estimateMinutesPerPage: estimate }));
    expect(result.status).toBe("published");
    expect(estimate).toHaveBeenCalledExactlyOnceWith([{ minutes: 12, pages: 4 }]);
    expect(saved.store.tables.books[0].payload.workbook.pagesPerDay).toBe(8);
  });

  it.each<[string, (book: IssuedBookFixture) => unknown]>([
    ["the log names a later front page", (book) => book.times[0].page_id = book.pages[2].id],
    ["the log names a later sheet", (book) => book.times[0].first_sheet_id = book.sheets![1].sheet_id],
    ["a back page is missing", (book) => book.pages.pop()],
    ["a sheet pair is missing", (book) => book.sheets!.pop()],
    ["a required sheet and both its pages are missing", (book) => { book.sheets!.pop(); book.pages.splice(-2); }],
    ["a practice page lacks its print contract", (book) => book.pages[1].print_contract = null],
  ])("reports unknown page evidence before it writes when %s", async (_name, damage) => {
    const book = issuedBook(1, [{ pages: 4, minutes: 12 }]);
    damage(book);
    const { db, memory: saved } = fakeSupabase([book]);
    const estimate = vi.fn(pageEstimate);
    await expect(publishV2Book(deps(v2PublishStore(db), v2Files(db)), pacedRequest({ minimumReadDays: 1, estimateMinutesPerPage: estimate })))
      .rejects.toThrow(/v2 pace history: workbook 1, day 1/);
    expect(estimate).not.toHaveBeenCalled();
    expect(saved.store.tables.allocations).toHaveLength(0);
    expect(saved.files.files.size).toBe(0);
  });

  it.each([
    { minutes: 16, days: 3, maxItemsPerBook: 2000, want: 4 }, // At 6 pages a day, the last day needs a fourth sheet.
    { minutes: 8, days: 2, maxItemsPerBook: 80, want: 2 },
    { minutes: 4, days: 10, maxItemsPerBook: 2000, want: 10 }, // Twelve pages for ten days leaves no room for a cover.
    { minutes: 1, days: 2, maxItemsPerBook: 2000, want: 20 },
  ])("fits the actual days and the book limits ($want pages)", async ({ minutes, days, maxItemsPerBook, want }) => {
    const { store, files } = memory();
    const history = { priorPaces: [4], readDays: [{ minutes, pages: 4 }] };
    const result = await publishV2Book(deps({ ...store, paceHistory: async () => history }, files), pacedRequest({
      minimumReadDays: 1, levelConfig: { ...levelConfig, days, maxItemsPerBook },
    }));
    expect(result.status).toBe("published");
    expect(store.tables.books[0].payload.workbook.pagesPerDay).toBe(want);
  });

  it("stops before allocation when a single sheet cannot fit or history cannot be read", async () => {
    const { store, files } = memory();
    const slow = { ...store, paceHistory: async () => ({ priorPaces: [4], readDays: [{ minutes: 50, pages: 4 }] }) };
    expect(await publishV2Book(deps(slow, files), pacedRequest({ minimumReadDays: 1 }))).toMatchObject({ status: "invalid", problems: [expect.stringContaining("No permitted pace")] });
    const broken = { ...store, paceHistory: async () => { throw new Error("history unavailable"); } };
    await expect(publishV2Book(deps(broken, files), pacedRequest())).rejects.toThrow("history unavailable");
    expect(store.tables.allocations).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  it("checks the family and position before reading history", async () => {
    const { store, files } = memory();
    const paceHistory = vi.fn(store.paceHistory);
    const d = deps({ ...store, paceHistory }, files);
    expect(await publishV2Book(d, pacedRequest({ childId: REAL_CHILD }))).toMatchObject({ status: "refused", reason: "not-test-family" });
    expect(await publishV2Book(d, pacedRequest({ childId: SECOND_CHILD }))).toMatchObject({ status: "invalid", problems: [expect.stringContaining("belong to this child")] });
    expect(paceHistory).not.toHaveBeenCalled();
    expect(store.tables.allocations).toHaveLength(0);
  });

  it("reuses the selected pace after an interrupted build and rejects a changed plan with the same key", async () => {
    const { store, files } = memory();
    const paceHistory = vi.fn(async (): Promise<PaceHistory> => ({ priorPaces: [], readDays: [{ minutes: 12, pages: 4 }] }));
    const pacedStore = { ...store, paceHistory };
    const req = pacedRequest({ minimumReadDays: 1 });
    const interrupted = deps(pacedStore, files, { renderer: async () => { throw new Error("interrupted"); } });
    await expect(publishV2Book(interrupted, req)).rejects.toThrow("interrupted");
    const [allocation] = store.tables.allocations;
    expect(allocation.allocation.pagesPerDay).toBe(8);
    paceHistory.mockRejectedValue(new Error("history unavailable"));
    const d = deps(pacedStore, files, { seed: "b" });
    expect(await publishV2Book(d, { ...req, estimateMinutesPerPage: () => 6 })).toMatchObject({ status: "published", record: { inputHash: allocation.inputHash, workbookId: allocation.workbookId } });
    expect(await publishV2Book(d, req)).toMatchObject({ status: "existing", record: { workbookId: allocation.workbookId } });
    expect(await publishV2Book(d, { ...req, levelConfig: { ...levelConfig, days: 3 } })).toMatchObject({ status: "invalid" });
    expect(paceHistory).toHaveBeenCalledTimes(1);
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books).toHaveLength(1);
    paceHistory.mockResolvedValue({ priorPaces: [8], readDays: [{ minutes: 12, pages: 4 }] });
    const fresh = { ...req, requestKey: "paced-book-002", position: { ...req.position, queue: req.position.queue.slice(8) }, estimateMinutesPerPage: () => 6 };
    expect(await publishV2Book(d, fresh)).toMatchObject({ status: "published" });
    expect(store.tables.books.map((book) => book.payload.workbook.pagesPerDay)).toEqual([8, 4]);
  });

  it("checks for the winning allocation after a retake makes the paused plan invalid", async () => {
    const { store, files } = memory();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const request = pacedRequest({ minimumReadDays: 1 });
    let minutes = 12;
    const paceHistory = async () => ({ priorPaces: [], readDays: [{ minutes, pages: 4 }] });
    const slow = { ...store, paceHistory: async () => { entered.resolve(); await release.promise; return paceHistory(); } };
    const pending = publishV2Book(deps(slow, files), request);
    await entered.promise;
    try {
      const winner = await publishV2Book(deps({ ...store, paceHistory }, files, { seed: "b" }), request);
      if (winner.status !== "published") throw new Error(JSON.stringify(winner));
      minutes = 50;
      release.resolve();
      expect(await pending).toMatchObject({ status: "existing", record: { inputHash: winner.record.inputHash, workbookId: winner.record.workbookId } });
      expect(store.tables.allocations).toHaveLength(1);
    } finally {
      release.resolve();
    }
  });

  it("refuses a different key that overlaps a pending allocation before the loser writes files", async () => {
    const { store, files } = memory();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const winning = publishV2Book(deps(store, files, { renderer: async () => { entered.resolve(); await release.promise; return fakeRenderer(); } }), pacedRequest());
    await entered.promise;
    const loserFiles = memoryFiles();
    try {
      const loser = await publishV2Book(deps(store, loserFiles, { seed: "b" }), pacedRequest({ requestKey: "another-key" }));
      expect(loser).toMatchObject({ status: "refused", reason: "database" });
      expect(loserFiles.files.size).toBe(0);
      expect(store.tables.allocations).toHaveLength(1);
    } finally {
      release.resolve();
      await winning;
    }
    expect(await winning).toMatchObject({ status: "published" });
  });

  it("uses one allocation when concurrent runs see different read times", async () => {
    const { store, files } = memory();
    const bothReading = Promise.withResolvers<void>();
    let reads = 0;
    const paceHistory = async (): Promise<PaceHistory> => {
      const reading = ++reads;
      if (reading === 2) bothReading.resolve();
      await bothReading.promise;
      return { priorPaces: [], readDays: [{ minutes: reading === 1 ? 12 : 20, pages: 4 }] };
    };
    const allocate = vi.fn(store.allocate);
    const pacedStore = { ...store, paceHistory, allocate };
    const req = pacedRequest({ minimumReadDays: 1 });
    const results = await Promise.all(["a", "b"].map((seed) => publishV2Book(deps(pacedStore, files, { seed }), req)));
    expect(allocate.mock.calls.map(([candidate]) => candidate.allocation.pagesPerDay).sort()).toEqual([4, 8]);
    expect(results.map((result) => result.status).sort()).toEqual(["existing", "published"]);
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books.map((book) => book.payload.workbook.pagesPerDay)).toEqual([store.tables.allocations[0].allocation.pagesPerDay]);
  });
});

describe("one write under the input hash (P2: a lost answer)", () => {
  async function payloadOf() {
    const { store, files } = memory();
    let captured: PublishPayload | null = null;
    const spy: V2PublishStore = { ...store, publish: async (p) => { captured = p; return store.publish(p); }, findByInputHash: store.findByInputHash };
    await publishV2Book(deps(spy, files), request({ childId: CHILD }));
    return { store, payload: captured! };
  }

  it("reads the book after a lost answer and gives it back, with no second write", async () => {
    const { payload, store } = await payloadOf();
    store.tables.books.length = 0;
    let writes = 0;
    const lossy: V2PublishStore = { ...store, findByInputHash: store.findByInputHash, publish: async (p) => { writes++; await store.publish(p); throw new Error("the answer was lost"); } };
    const result = await publishOnce(lossy, payload);
    expect(result).toEqual({ status: "existing", ref: { workbookId: payload.workbook.id, printedRevision: payload.workbook.printedRevision } });
    expect(writes).toBe(1);
    expect(store.tables.books).toHaveLength(1);
  });

  it("tries one more time when the first write did not happen, and reads again when that fails too", async () => {
    const { payload, store } = await payloadOf();
    store.tables.books.length = 0;
    let writes = 0;
    let reads = 0;
    const flaky: V2PublishStore = { ...store, findByInputHash: async (h) => { reads++; return store.findByInputHash(h); }, publish: async (p) => { writes++; if (writes === 1) throw new Error("network"); return store.publish(p); } };
    expect((await publishOnce(flaky, payload)).status).toBe("published");
    expect([writes, reads]).toEqual([2, 1]);
    const broken: V2PublishStore = { ...flaky, publish: async () => { writes++; throw new Error("down"); } };
    writes = 0;
    reads = 0;
    store.tables.books.length = 0;
    await expect(publishOnce(broken, payload)).rejects.toThrow("down");
    expect([writes, reads]).toEqual([2, 2]);
  });
});
