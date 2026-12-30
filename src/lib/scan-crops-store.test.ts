import { describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { buildLookAlikeRows, storeLookAlikeRows } from "@/lib/scan-look-alikes-store";
import { publishV2Book } from "@/lib/workbook-v2-publish/job";
import { CONFORMANCE_SNAPSHOT } from "@/lib/workbook-v2-publish/conformance-book.fixtures";
import { deps, memory, rowsOf, request, PARENT as BOOK_PARENT } from "@/lib/workbook-v2-publish/publish.fixtures";
import { sha256Hex } from "@/lib/workbook-print-contract";
import { lookAlikeKey } from "@/lib/scan-look-alikes";
import { sheetWriting } from "@/lib/scan-sheet-writing";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/scan-photo-server", () => ({ SCAN_BUCKET: "scan-photos", scanPath: (parent: string, photo: string) => `${parent}/${photo}/photo.jpg` }));
import { scanCropStore } from "@/lib/scan-crops-store";
import { readScanPreview } from "@/lib/scan-crops";

const PARENT = "11111111-1111-4111-8111-111111111111", CHILD = "22222222-2222-4222-8222-222222222222", PHOTO = "33333333-3333-4333-8333-333333333333";
const BOOK = "44444444-4444-4444-8444-444444444444", PAGE = "55555555-5555-4555-8555-555555555555";
const SIZE = { image_width: 1275, image_height: 1650 };
type Row = Record<string, unknown>;
const pageId = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, "0")}`;

function fakeDb(tables: Record<string, Row[]>, o: { maxRows?: number; failPagesAfter?: number; fail?: string } = {}) {
  const reads: string[] = [];
  let pageReads = 0;
  const query = (table: string) => {
    reads.push(table);
    const tests: ((r: Row) => boolean)[] = [];
    let sorted: string | null = null, limit = Infinity, offset = 0;
    const builder = {
      select: () => builder,
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return builder; },
      neq: (c: string, v: unknown) => { tests.push((r) => r[c] !== v); return builder; },
      gt: (c: string, v: string) => { tests.push((r) => String(r[c]) > v); return builder; },
      in: (c: string, v: unknown[]) => { tests.push((r) => v.includes(r[c])); return builder; },
      not: (c: string) => { tests.push((r) => r[c] !== null); return builder; },
      order: (c: string) => { sorted = c; return builder; },
      limit: (n: number) => { limit = n; return builder; },
      range: (from: number, to: number) => { offset = from; limit = to - from + 1; return builder; },
      upsert: async (rows: Row[], { onConflict }: { onConflict: string }) => {
        for (const row of rows) {
          const existing = tables[table].find((current) => current[onConflict] === row[onConflict]);
          const scoped = { ...row, "workbook_pages.parent_id": tables.workbook_pages.find((page) => page.id === row.page_id)?.parent_id };
          if (existing) Object.assign(existing, scoped);
          else tables[table].push(scoped);
        }
        return { error: null };
      },
      rows: () => {
        const found = tables[table].filter((r) => tests.every((t) => t(r)));
        if (sorted) found.sort((a, b) => (String(a[sorted!]) < String(b[sorted!]) ? -1 : 1));
        return found.slice(offset, offset + Math.min(limit, o.maxRows ?? 1000));
      },
      maybeSingle: async () => table === o.fail ? { data: null, error: { message: "down" } } : { data: builder.rows()[0] ?? null, error: null },
      then: (done: (v: unknown) => unknown) => {
        if (table === "workbook_pages" && ++pageReads > (o.failPagesAfter ?? Infinity)) return Promise.resolve({ data: null, error: { message: "down" } }).then(done);
        return Promise.resolve({ data: builder.rows(), error: null }).then(done);
      },
    };
    return builder;
  };
  return { db: { from: query } as unknown as SupabaseClient<Database>, reads };
}

function family(pages: Row[]) {
  return {
    scan_photos: [{ id: PHOTO, parent_id: PARENT, state: "saved", created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), printed_revision: "r", page_id: PAGE, workbook_id: BOOK }],
    workbooks: [{ id: BOOK, parent_id: PARENT, child_id: CHILD, printed_revision: "r" }],
    workbook_questions: [],
    scan_page_look_alikes: [] as Row[],
    workbook_pages: [{ id: PAGE, parent_id: PARENT, workbook_id: BOOK, page_number: 5, page_type: "practice", image_path: "self.png", print_contract: null, qr_token: "t", ...SIZE }, ...pages],
  };
}
const other = (n: number, path = `other-${n}.png`, more: Row = {}) => ({ id: pageId(n), parent_id: PARENT, workbook_id: BOOK, page_number: n, page_type: "practice", image_path: path, ...SIZE, ...more });
const othersOf = async (db: SupabaseClient<Database>) => (await scanCropStore(db).frame({ parent: PARENT, photo: PHOTO }))!.page.others;

const earlyPrintContract = {
  version: 1, workbookId: BOOK, page: 5, label: "invented/1/front", day: 2, pageOfDay: 1,
  coordinates: {
    units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait",
    image: { width: 1275, height: 1650 }, cssPage: { width: 612, height: 792 }, scale: { x: 150 / 72, y: 150 / 72 },
  },
  marks: { anchor: "outer-corner", order: ["tl", "tr", "br", "bl"], points: {
    tl: { x: 187.5, y: 75 }, tr: { x: 1200, y: 75 }, br: { x: 1200, y: 1575 }, bl: { x: 187.5, y: 1575 },
  } },
  fingerprints: { content: "invented", image: "f".repeat(64) },
};

describe("reading a saved scan preview", () => {
  const ref = { parent: PARENT, photo: PHOTO };
  it("only reopens the exact refused check that was read, leaving photos and newer checks alone", async () => {
    const requests: { path: string; method?: string; body: unknown; filters: Record<string, string> }[] = [];
    const db = createClient<Database>("https://scan.example.test", "synthetic", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        requests.push({ path: url.pathname, method: init?.method, body: JSON.parse(String(init?.body)), filters: Object.fromEntries(url.searchParams) });
        return new Response(null, { status: 204 });
      } },
    });
    await scanCropStore(db).reopenRefusal({ ...ref, token: "prior", revision: "r" });
    expect(requests).toEqual([{ path: "/rest/v1/scan_calibrations", method: "PATCH",
      body: { state: "running", result: null, lease_until: "1970-01-01T00:00:00.000Z", attempts: 1 }, filters: {
      parent_id: `eq.${PARENT}`, photo_id: `eq.${PHOTO}`, printed_revision: "eq.r", lease_token: "eq.prior",
      state: "eq.refused", "result->>reason": "eq.retake",
    } }]);
  });

  it.each([[500, {}], [400, { statusCode: "404" }]])("retries a printed page it could not download, unless it is gone (%s)", async (status, body) => {
    const db = createClient<Database>("https://scan.example.test", "synthetic", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async () => Response.json({ message: "synthetic", ...body }, { status }) },
    });
    const read = scanCropStore(db).printedBytes("page.png");
    if (status === 400) expect(await read).toBeNull();
    else await expect(read).rejects.toThrow("scan crops: printed page");
  });

  const crop = { part: "crop-1", number: 1, width: 230, height: 180 };
  const ready = { status: "ready", straight: { part: "straight", width: 1275, height: 1650 }, crops: [crop], notSupported: [2], cutOff: [3] };
  function saved() {
    const tables = family([other(1)]);
    return {
      ...tables,
      scan_photos: [{ ...tables.scan_photos[0], child_id: CHILD, sent_at: null }],
      workbooks: [{ ...tables.workbooks[0], generator: "v2" }],
      workbook_pages: [{ ...tables.workbook_pages[0], print_contract: earlyPrintContract }, ...tables.workbook_pages.slice(1)],
      scan_calibrations: [{
        parent_id: PARENT, photo_id: PHOTO, printed_revision: "r", state: "ready", lease_token: "token",
        result: { sheetCheck: 2, calibration: { version: 2, revision: "r" }, straight: { width: 1275, height: 1650 },
          crops: [{ ...crop, itemId: "private" }], notSupported: [2], cutOff: [3, 4], held: [{ number: 4, issue: "covered" }] },
      }],
    };
  }

  it("reads only the bound photo, calibration, workbook and page", async () => {
    const { db, reads } = fakeDb(saved());
    expect(await readScanPreview(scanCropStore(db), ref)).toEqual(ready);
    expect(reads.sort()).toEqual(["scan_calibrations", "scan_photos", "workbook_pages", "workbooks"]);
  });

  it.each([
    ["scan_photos", "photo"], ["scan_calibrations", "calibration"], ["workbooks", "page"], ["workbook_pages", "page"],
  ])("propagates a failed %s read", async (fail, reason) => {
    const { db } = fakeDb(saved(), { fail });
    await expect(readScanPreview(scanCropStore(db), ref)).rejects.toThrow(`scan crops: ${reason}`);
  });

  it.each([
    ["scan_photos", { parent_id: CHILD }, "photo-ended"],
    ["scan_photos", { id: CHILD }, "photo-ended"],
    ["scan_photos", { state: "deleted" }, "photo-ended"],
    ["scan_photos", { expires_at: new Date(0).toISOString() }, "photo-ended"],
    ["scan_photos", { state: "pending", created_at: new Date(0).toISOString() }, "photo-ended"],
    ["scan_photos", { page_id: null }, "no-contract"],
    ["scan_photos", { workbook_id: null }, "no-contract"],
    ["workbooks", { parent_id: CHILD }, "no-contract"],
    ["workbooks", { id: CHILD }, "no-contract"],
    ["workbook_pages", { parent_id: CHILD }, "no-contract"],
    ["workbook_pages", { id: CHILD }, "no-contract"],
    ["workbook_pages", { workbook_id: CHILD }, "no-contract"],
    ["workbook_pages", { image_width: 42 }, "no-contract"],
    ["workbook_pages", { page_number: 7 }, "no-contract"],
    ["workbook_pages", { print_contract: null }, "no-contract"],
    ["workbook_pages", { print_contract: { ...earlyPrintContract, version: 99 } }, "no-contract"],
    ["workbook_pages", { print_contract: { ...earlyPrintContract, layout: { version: 99, side: "front" } } }, "no-contract"],
    ["workbooks", { printed_revision: "new" }, "other-revision"],
    ["scan_calibrations", { printed_revision: "old" }, "other-revision"],
  ] as const)("rejects %s with %j", async (table, change, reason) => {
    const tables = saved();
    Object.assign(tables[table][0], change);
    expect(await readScanPreview(scanCropStore(fakeDb(tables).db), ref)).toEqual({ status: "unavailable", reason });
  });

  it("rejects a v2 layout on a v1 book", async () => {
    const tables = saved();
    tables.workbooks[0].generator = "v1";
    Object.assign(tables.workbook_pages[0], { print_contract: { ...earlyPrintContract, layout: { version: 2, side: "front" } } });
    expect(await readScanPreview(scanCropStore(fakeDb(tables).db), ref)).toEqual({ status: "unavailable", reason: "no-contract" });
  });

  it("rechecks sent status before accepting a version-one sheet check", async () => {
    const tables = saved(), store = scanCropStore(fakeDb(tables).db);
    tables.scan_calibrations[0].result.sheetCheck = 1;
    expect(await readScanPreview(store, ref)).toEqual({ status: "not-started" });
    Object.assign(tables.scan_photos[0], { sent_at: new Date().toISOString() });
    expect(await readScanPreview(store, ref)).toEqual(ready);
    tables.scan_calibrations[0].result.sheetCheck = 0;
    expect(await readScanPreview(store, ref)).toEqual({ status: "not-started" });
  });

  it.each([{ revision: "old", version: 2 }, { revision: "r", version: 99 }])("refuses stale or unsupported calibration geometry %j", async (calibration) => {
    const tables = saved();
    tables.scan_calibrations[0].result.calibration = calibration;
    expect(await readScanPreview(scanCropStore(fakeDb(tables).db), ref)).toEqual({ status: "refused", reason: "failed" });
  });

  it.each([
    [{ photo_id: CHILD }, { status: "not-started" }],
    [{ parent_id: CHILD }, { status: "not-started" }],
    [{ state: "running" }, { status: "busy" }],
    [{ state: "refused", result: { reason: "retake", details: { retakeCause: "blur" } } }, { status: "refused", reason: "retake", retakeCause: "blur" }],
    [{ result: { sheetCheck: 2 } }, { status: "refused", reason: "failed" }],
  ])("handles stored calibration %j", async (change, expected) => {
    const tables = saved();
    Object.assign(tables.scan_calibrations[0], change);
    expect(await readScanPreview(scanCropStore(fakeDb(tables).db), ref)).toEqual(expected);
  });
});

it("reads early v2 page rows in the crop frame and refuses an explicit unsupported layout", async () => {
  const tables = family([]);
  Object.assign(tables.workbooks[0], { generator: "v2" });
  const read = async (contract: object) => {
    Object.assign(tables.workbook_pages[0], { print_contract: contract });
    const frame = await scanCropStore(fakeDb(tables).db).frame({ parent: PARENT, photo: PHOTO });
    expect(frame?.book.printedRevision).toBe("r");
    return frame?.page.printContract;
  };
  expect(await read(earlyPrintContract)).toMatchObject({ layout: { version: 2, side: "front" }, captures: [{ id: "invented/1/front/time-log" }] });
  expect(await read({ ...earlyPrintContract, layout: { version: 99, side: "front" } })).toBeNull();
});

it("builds and stores a list from published v2 rows and resolves it with answer and time-capture boxes", async () => {
  const { store, files } = memory();
  const result = await publishV2Book(deps(store, files), request({ snapshot: structuredClone(CONFORMANCE_SNAPSHOT) }));
  expect(result).toMatchObject({ status: "published" });
  const [{ payload }] = store.tables.books;
  const published = rowsOf(payload, BOOK_PARENT);
  const { id: workbookId, printedRevision } = payload.workbook;
  const [source] = published.workbook_pages;
  const image = await files.get(payload.pages[0].image.path);
  if (!image) throw new Error("Missing published page image");
  const imageHash = await sha256Hex(image);
  expect(source.image_path).toBe(`${BOOK_PARENT}/${workbookId}/${imageHash}.png`);
  const { scan_photos, scan_page_look_alikes } = family([]);
  Object.assign(scan_photos[0], { parent_id: BOOK_PARENT, page_id: source.id, workbook_id: workbookId, printed_revision: printedRevision });
  const { db } = fakeDb({ ...published, scan_photos, scan_page_look_alikes });
  const read = () => scanCropStore(db).frame({ parent: BOOK_PARENT, photo: PHOTO });
  const before = await read();
  expect(before?.page.others).toHaveLength(published.workbook_pages.length - 1);
  expect(before?.page.questions.some((q) => q.regions?.some((r) => r.box))).toBe(true);
  expect(before?.page.printContract?.captures?.[0]?.fields.length).toBeGreaterThan(0);

  const built = await buildLookAlikeRows(db, { workbookId, printedRevision }, files.get);
  expect(built.pages).toBe(published.workbook_pages.length);
  expect(built.rows).toHaveLength(built.pages);
  await storeLookAlikeRows(db, built.rows);
  expect((await read())?.page.others).toEqual([]);

  const answer = payload.questions.find((q) => q.pageNumber === 1 && q.regions.some((r) => r.box));
  const question = published.workbook_questions.find((q) => q.page_id === source.id && q.question_number === answer?.number);
  if (!answer || !question) throw new Error("Missing a published answer box");
  question.regions = answer.regions.map((r) => ({ ...r, box: r.box && { ...r.box, width: r.box.width - 1 } }));
  expect((await read())?.page.others).toEqual(before?.page.others);
  question.regions = answer.regions;

  const contract = payload.pages[0].printContract;
  if (!contract.captures?.length) throw new Error("Missing a published time capture");
  source.print_contract = { ...contract, captures: contract.captures.map((c) => ({
    ...c, fields: c.fields.map((f) => ({ ...f, box: { ...f.box, width: f.box.width - 1 } })),
  })) };
  expect((await read())?.page.others).toEqual(before?.page.others);
});

describe("the child's other pages", () => {
  it("uses the book's list for the current revision and keeps the comparisons with another book", async () => {
    const olderBook = "77777777-7777-4777-8777-777777777777";
    const own = [other(1), other(2)];
    const tables = family([...own, other(3, "older.png", { workbook_id: olderBook })]);
    tables.workbooks.push({ id: olderBook, parent_id: PARENT, child_id: CHILD, printed_revision: "old" });
    Object.assign(tables.workbooks[0], { generator: "v2" });
    Object.assign(tables.workbook_pages[0], { print_contract: earlyPrintContract });
    const { db } = fakeDb(tables);
    const fallback = await scanCropStore(db).frame({ parent: PARENT, photo: PHOTO });
    const contract = fallback?.page.printContract;
    if (!contract) throw new Error("Missing fixture print contract");
    const source = { id: PAGE, image_path: "self.png" };
    const row = {
      page_id: PAGE, "workbook_pages.parent_id": PARENT, printed_revision: "r", look_alike_ids: [own[1].id],
      comparison_key: lookAlikeKey([source, ...own], source, contract, sheetWriting(fallback.page.questions, contract)),
    };
    tables.scan_page_look_alikes.push(row);
    expect(await othersOf(db)).toEqual(["other-2.png", "older.png"]);
    row.look_alike_ids = [];
    expect(await othersOf(db)).toEqual(["older.png"]);
    row.printed_revision = "stale";
    expect(await othersOf(db)).toEqual(["other-1.png", "other-2.png", "older.png"]);
  });

  it("finds the only near twin when it is candidate 1,001 of 1,001", async () => {
    const pages = Array.from({ length: 1000 }, (_, i) => other(i + 1));
    const { db } = fakeDb(family([...pages, other(1001, "the-twin.png")]));
    const found = await othersOf(db);
    expect(found).toHaveLength(1001);
    expect(found).toContain("the-twin.png");
  });

  it("gets every page in the same order, whatever order the database holds them in", async () => {
    const pages = Array.from({ length: 1203 }, (_, i) => other(i + 1));
    const a = await othersOf(fakeDb(family(pages)).db), b = await othersOf(fakeDb(family([...pages].reverse())).db);
    expect(new Set(a).size).toBe(1203);
    expect(b).toEqual(a);
  });

  it("gets every page when the database's limit is smaller than a read asks for", async () => {
    const { db } = fakeDb(family(Array.from({ length: 250 }, (_, i) => other(i + 1))), { maxRows: 100 });
    expect(await othersOf(db)).toHaveLength(250);
  });

  it("fails the job when a later read fails, so no page goes unchecked", async () => {
    const { db } = fakeDb(family(Array.from({ length: 1001 }, (_, i) => other(i + 1))), { failPagesAfter: 2 });
    await expect(othersOf(db)).rejects.toThrow(/other pages/);
  });

  it("leaves out another size, another kind, another child's book and this page", async () => {
    const pages = [other(1), other(2, "wide.png", { image_width: 2000 }), other(3, "review.png", { page_type: "review" }), other(4, "their.png", { workbook_id: "77777777-7777-4777-8777-777777777777" })];
    expect(await othersOf(fakeDb(family(pages)).db)).toEqual(["other-1.png"]);
  });
});
