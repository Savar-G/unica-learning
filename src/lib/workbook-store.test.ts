import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { deskView } from "@/lib/desk";
import { QUESTION_PACKAGE_VERSION, type Item } from "@/lib/question-package";
import { workbookLevelsText, type WorkbookInput, type WorkbookRendering, type WorkbookStore } from "@/lib/workbook-content";
import {
  buildPrintContract,
  printedRevision,
  printContractForPhoto,
  type PagePrintContract,
  type PrintedRegion,
  type ScanManifest,
  type TeachingContext,
} from "@/lib/workbook-print-contract";
import { sampleWorkbook } from "@/lib/workbook-sample";
import { workbookStore } from "@/lib/workbook-store";
import { memoryWorkbookStore } from "@/lib/workbook-store-memory";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const OTHER_PARENT = "33333333-3333-4333-8333-333333333333";
const OTHER_CHILD = "44444444-4444-4444-8444-444444444444";
const WORKBOOK = "55555555-5555-4555-8555-555555555555";
const SECOND = "66666666-6666-4666-8666-666666666666";
const NOW = "2026-10-29T18:00:00.000Z";
const CHILDREN = [{ id: CHILD, parentId: PARENT }, { id: OTHER_CHILD, parentId: OTHER_PARENT }];

const tokens = (prefix: string) => [1, 2, 3].map((n) => `${prefix}-page-token-${n}`.padEnd(20, "x"));
const sample = (o: Partial<{ workbookId: string; childId: string; parentId: string; number: number; prefix: string }> = {}): WorkbookInput =>
  sampleWorkbook({ workbookId: o.workbookId ?? WORKBOOK, childId: o.childId ?? CHILD, parentId: o.parentId ?? PARENT, number: o.number, qrTokens: tokens(o.prefix ?? "first") });

type Row = Record<string, unknown>;
interface Tables { workbooks: Row[]; workbook_pages: Row[]; workbook_questions: Row[] }

const UNIQUE: Record<keyof Tables, [string[], (r: Row) => string][]> = {
  workbooks: [[["id"], () => "the workbook id is already used"], [["child_id", "number"], (r) => `the child already has workbook ${r.number}`]],
  workbook_pages: [[["workbook_id", "page_number"], () => "a page number is used twice"], [["qr_token"], () => "a QR token is already used"]],
  workbook_questions: [[["page_id", "question_number"], () => "a question number is used twice on a page"], [["workbook_id", "question_key"], () => "a question id is used twice"]],
};

let counter = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

function writeWorkbook(tables: Tables, w: WorkbookInput): unknown {
  const child = CHILDREN.find((c) => c.id === w.childId);
  if (!child) return { status: "refused", reason: "the child is not known" };
  const paths = [w.pdfPath, ...w.pages.map((p) => p.image?.path ?? null)].filter((p): p is string => p !== null);
  if (paths.some((p) => !p.startsWith(`${child.parentId}/${w.id}/`))) return { status: "refused", reason: "a file is not in the family's folder" };
  const staged: Tables = { workbooks: [...tables.workbooks], workbook_pages: [...tables.workbook_pages], workbook_questions: [...tables.workbook_questions] };
  const insert = (table: keyof Tables, row: Row): string | null => {
    for (const [cols, reason] of UNIQUE[table]) {
      if (staged[table].some((r) => cols.every((c) => r[c] === row[c]))) return reason(row);
    }
    staged[table].push(row);
    return null;
  };
  const refused = insert("workbooks", {
    id: w.id, created_at: NOW, parent_id: child.parentId, child_id: w.childId, number: w.number, levels: w.levels, status: "draft",
    pdf_path: w.pdfPath, profile_build: w.profileBuild, approved_at: null, printed_at: null, shipped_at: null,
    printed_revision: w.printedRevision ?? null, pdf_sha256: w.pdfSha256 ?? null, print_manifest: w.printManifest ?? null,
  }) ?? w.pages.reduce<string | null>((done, p) => done ?? (() => {
    const pageId = uuid();
    return insert("workbook_pages", {
      id: pageId, workbook_id: w.id, parent_id: child.parentId, page_number: p.number, day_label: p.dayLabel, page_type: p.type,
      image_path: p.image?.path ?? null, image_width: p.image?.width ?? null, image_height: p.image?.height ?? null, qr_token: p.qrToken, print_contract: p.printContract ?? null,
    }) ?? p.questions.reduce<string | null>((d, q) => d ?? insert("workbook_questions", {
      id: uuid(), workbook_id: w.id, page_id: pageId, parent_id: child.parentId, question_number: q.number, question_key: q.package.id,
      schema_version: QUESTION_PACKAGE_VERSION, package: q.package, box_x: q.box.x, box_y: q.box.y, box_width: q.box.width, box_height: q.box.height,
      regions: q.regions ?? null, teaching: q.teaching ?? null,
    }), null);
  })(), null);
  if (refused) return { status: "refused", reason: refused };
  Object.assign(tables, staged);
  return { status: "written", workbookId: w.id };
}

function saveRendering(tables: Tables, r: WorkbookRendering): unknown {
  const book = tables.workbooks.find((b) => b.id === r.workbookId);
  if (!book) return { status: "refused", reason: "the workbook is not known" };
  const pages = tables.workbook_pages.filter((p) => p.workbook_id === r.workbookId);
  const numbers = (list: { number: number }[]) => list.map((x) => x.number).sort((a, b) => a - b).join(",");
  if (numbers(r.pages) !== pages.map((p) => p.page_number as number).sort((a, b) => a - b).join(",")) {
    return { status: "refused", reason: "the pages are not the workbook's pages" };
  }
  for (const p of r.pages) {
    const row = pages.find((x) => x.page_number === p.number)!;
    const stored = tables.workbook_questions.filter((q) => q.page_id === row.id).map((q) => q.question_number as number).sort((a, b) => a - b).join(",");
    if (numbers(p.questions) !== stored) return { status: "refused", reason: `page ${p.number}: the questions are not the page's questions` };
  }
  const folder = `${book.parent_id}/${r.workbookId}/`;
  if (![r.pdfPath, ...r.pages.map((p) => p.image.path)].every((path) => path.startsWith(folder))) {
    return { status: "refused", reason: "a file is not in the family's folder" };
  }
  Object.assign(book, { pdf_path: r.pdfPath, pdf_sha256: r.pdfSha256 ?? null, printed_revision: null });
  for (const p of r.pages) {
    const row = pages.find((x) => x.page_number === p.number)!;
    Object.assign(row, { image_path: p.image.path, image_width: p.image.width, image_height: p.image.height, print_contract: p.printContract ?? null });
    for (const q of p.questions) {
      const qRow = tables.workbook_questions.find((x) => x.page_id === row.id && x.question_number === q.number)!;
      Object.assign(qRow, { box_x: q.box.x, box_y: q.box.y, box_width: q.box.width, box_height: q.box.height, regions: q.regions ?? null });
    }
  }
  return { status: "written", workbookId: r.workbookId };
}

const MAX_ROWS = 1000;

function select(rows: Row[], params: URLSearchParams, counted = false, maxRows = MAX_ROWS): Row[] {
  let out = rows.filter((r) => [...params].every(([k, v]) => ["select", "order", "limit", "offset"].includes(k) || (v.startsWith("eq.") && String(r[k]) === v.slice(3))));
  const order = params.get("order");
  if (order) {
    const keys = order.split(",").map((o) => o.split("."));
    const compare = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)));
    out = [...out].sort((a, b) => keys.reduce((d, [col, dir]) => d || compare(a[col], b[col]) * (dir === "desc" ? -1 : 1), 0));
  }
  if (counted) return out;
  const offset = Number(params.get("offset") ?? 0);
  const limit = Math.min(Number(params.get("limit") ?? maxRows), maxRows);
  return out.slice(offset, offset + limit).map((r) => JSON.parse(JSON.stringify(r)));
}

function supabase(tables: Tables = { workbooks: [], workbook_pages: [], workbook_questions: [] }, maxRows = MAX_ROWS) {
  const reads: URL[] = [];
  const db = createClient("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method === "POST" && url.pathname === "/rest/v1/rpc/write_workbook") {
      return Response.json(writeWorkbook(tables, JSON.parse(String(init?.body)).p_workbook));
    }
    if (method === "POST" && url.pathname === "/rest/v1/rpc/save_workbook_rendering") {
      return Response.json(saveRendering(tables, JSON.parse(String(init?.body)).p_rendering));
    }
    const table = url.pathname.replace("/rest/v1/", "") as keyof Tables;
    if (method !== "GET" || !(table in tables)) throw new Error(`unexpected ${method} ${url.pathname}`);
    reads.push(url);
    const rows = select(tables[table], url.searchParams, false, maxRows);
    if (table === "workbook_pages" && url.searchParams.get("select") === "page_number,questions:workbook_questions(count)") {
      for (const page of rows) page.questions = [{ count: tables.workbook_questions.filter(q => q.page_id === page.id).length }];
    }
    if (new Headers(init?.headers).get("accept") === "application/vnd.pgrst.object+json") {
      return rows.length ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "no rows" }, { status: 406 });
    }
    return Response.json(rows, { headers: { "Content-Range": `*/${select(tables[table], url.searchParams, true).length}` } });
  } } });
  return { store: workbookStore(db), tables, reads };
}

const stores: [string, () => WorkbookStore][] = [
  ["Supabase", () => supabase().store],
  ["in memory", () => memoryWorkbookStore({ children: CHILDREN, now: () => new Date(NOW) })],
];

describe.each(stores)("the %s workbook store", (_name, make) => {
  it("reads only the workbook's identity, owners and status for a shipment check", async () => {
    const store = make();
    await store.write(sample());
    const key = { workbookId: WORKBOOK, parentId: PARENT, childId: CHILD };
    expect(await store.shipment(key)).toEqual({ ...key, status: "draft" });
    expect(await store.shipment({ ...key, workbookId: SECOND })).toBeNull();
    expect(await store.shipment({ ...key, workbookId: "not-a-workbook" })).toBeNull();
    expect(await store.shipment({ ...key, parentId: OTHER_PARENT })).toBeNull();
    expect(await store.shipment({ ...key, childId: OTHER_CHILD })).toBeNull();
  });

  it("writes a whole workbook and reads it back", async () => {
    const store = make();
    const input = sample();
    expect(await store.write(input)).toEqual({ status: "written", workbookId: WORKBOOK });
    const book = await store.workbook(WORKBOOK);
    if (!book) throw new Error("the workbook was not read back");
    expect(book).toMatchObject({
      id: WORKBOOK, parentId: PARENT, childId: CHILD, number: 1, levels: [10], status: "draft", pdfPath: null, profileBuild: null,
      createdAt: NOW, approvedAt: null, printedAt: null, shippedAt: null,
    });
    expect(book.pages.map((p) => [p.number, p.type, p.dayLabel, p.questions.length])).toEqual([[1, "cover", null, 0], [2, "practice", "Day 1", 4], [3, "practice", "Day 2", 4]]);
    expect(book.pages[1].image).toEqual({ path: `${PARENT}/${WORKBOOK}/page-2.png`, width: 850, height: 1100 });
    expect(book.pages[1].qrToken).toBe(tokens("first")[1]);
    const q = book.pages[2].questions[1];
    expect(q.number).toBe(2);
    expect(q.box).toEqual({ x: 440, y: 230, width: 350, height: 360 });
    expect(q.content.status === "found" && q.content.package).toEqual(input.pages[2].questions[1].package);
  });

  it("reads a question by page number and question number as its package", async () => {
    const store = make();
    await store.write(sample());
    const result = await store.question({ source: "workbook", workbookId: WORKBOOK, page: 2, question: 3 });
    if (result.status !== "found") throw new Error(`expected a package, got ${JSON.stringify(result)}`);
    expect(result.package.text).toBe("419 + 193 = ?");
    expect(result.package.answer?.value).toEqual({ type: "number", value: 612 });
    expect(result.package.ref).toEqual({ source: "workbook", workbookId: WORKBOOK, page: 2, question: 3 });
    expect(result.package.easierExample?.text).toBe("57 + 26 = ?");
    const subtraction = await store.question({ source: "workbook", workbookId: WORKBOOK, page: 3, question: 2 });
    expect(subtraction.status === "found" && subtraction.package.answer?.value).toEqual({ type: "number", value: 448 });
  });

  it("does not find a question, page or workbook that is not there", async () => {
    const store = make();
    await store.write(sample());
    const ref = { source: "workbook" as const, workbookId: WORKBOOK, page: 2, question: 5 };
    expect(await store.question(ref)).toEqual({ status: "not-found" });
    expect(await store.question({ ...ref, page: 9, question: 1 })).toEqual({ status: "not-found" });
    expect(await store.question({ ...ref, page: 1, question: 1 })).toEqual({ status: "not-found" });
    expect(await store.question({ ...ref, workbookId: SECOND })).toEqual({ status: "not-found" });
    expect(await store.question({ ...ref, workbookId: "not-a-workbook" })).toEqual({ status: "not-found" });
    expect(await store.page(WORKBOOK, 4)).toBeNull();
    expect(await store.workbook(SECOND)).toBeNull();
    expect(await store.workbook("not-a-workbook")).toBeNull();
  });

  it("reads one page with its questions", async () => {
    const store = make();
    await store.write(sample());
    const page = await store.page(WORKBOOK, 3);
    expect(page?.dayLabel).toBe("Day 2");
    expect(page?.questions.map((q) => q.content.status === "found" && q.content.package.text)).toEqual(["532 − 178 = ?", "704 − 256 = ?", "615 − 349 = ?", "823 − 467 = ?"]);
  });

  it("lists a workbook's page numbers in order with each page's question count, and nothing for a workbook not there", async () => {
    const store = make();
    await store.write(sample());
    await store.write(sample({ workbookId: SECOND, number: 2, prefix: "second" }));
    expect(await store.pageIndex(WORKBOOK)).toEqual([{ number: 1, questions: 0 }, { number: 2, questions: 4 }, { number: 3, questions: 4 }]);
    expect(await store.pageIndex(OTHER_CHILD)).toEqual([]);
    expect(await store.pageIndex("not-a-workbook")).toEqual([]);
  });

  it("finds a page by the token in its QR code, with its workbook", async () => {
    const store = make();
    await store.write(sample());
    await store.write(sample({ workbookId: SECOND, number: 2, prefix: "second" }));
    const found = await store.pageByToken(tokens("second")[2]);
    expect(found?.page).toBe(3);
    expect(found?.workbook).toMatchObject({ id: SECOND, parentId: PARENT, childId: CHILD, number: 2, status: "draft" });
    expect(await store.pageByToken("no-such-page-token-here")).toBeNull();
    expect(await store.pageByToken("not a token")).toBeNull();
  });

  it("lists a child's workbooks, newest first", async () => {
    const store = make();
    await store.write(sample());
    await store.write(sample({ workbookId: SECOND, number: 2, prefix: "second" }));
    expect((await store.childWorkbooks(CHILD)).map((w) => [w.id, w.number])).toEqual([[SECOND, 2], [WORKBOOK, 1]]);
    expect(await store.childWorkbooks(OTHER_CHILD)).toEqual([]);
    expect(await store.childWorkbooks("not-a-child")).toEqual([]);
  });

  it.each([
    ["a page number used twice", (w: WorkbookInput) => { w.pages[2].number = 2; }, /page number 2 is used twice/],
    ["a question number used twice on a page", (w: WorkbookInput) => { w.pages[1].questions[1].number = 1; }, /question number 1 is used twice on page 2/],
    ["a package that names another place", (w: WorkbookInput) => { w.pages[1].questions[0].package.ref = { source: "workbook", workbookId: WORKBOOK, page: 3, question: 1 }; }, /names page 3, question 1/],
    ["a package with a wrong answer", (w: WorkbookInput) => { w.pages[1].questions[0].package.answer!.value = { type: "number", value: 424 }; }, /page 2, question 1: the question's answer is not what its operation gives/],
    ["a box outside the page image", (w: WorkbookInput) => { w.pages[1].questions[3].box.y = 900; }, /page 2, question 4: the box is not inside the page image/],
    ["a page with questions and no image", (w: WorkbookInput) => { w.pages[1].image = null; }, /page 2 has questions but no image/],
    ["a QR token used twice", (w: WorkbookInput) => { w.pages[2].qrToken = w.pages[1].qrToken; }, /a QR token is used twice/],
    ["a level outside U1 to U30", (w: WorkbookInput) => { w.levels = [31]; }, /levels/],
    ["no pages", (w: WorkbookInput) => { w.pages = []; }, /no pages/],
    ["more than 1000 questions", (w: WorkbookInput) => { w.pages[1].questions = Array.from({ length: 1001 }, () => w.pages[1].questions[0]); }, /more than 1000 questions/],
    ["an image outside the workbook's folder", (w: WorkbookInput) => { w.pages[0].image!.path = `${PARENT}/${SECOND}/page-1.png`; }, /a file is not in the workbook's folder/],
  ])("refuses %s and stores nothing", async (_case, change, reason) => {
    const store = make();
    const input = sample();
    change(input);
    const result = await store.write(input);
    expect(result.status).toBe("refused");
    if (result.status === "refused") expect(result.reason).toMatch(reason);
    expect(await store.workbook(WORKBOOK)).toBeNull();
  });

  it("refuses a workbook for a child that is not known", async () => {
    const store = make();
    expect(await store.write(sample({ childId: "77777777-7777-4777-8777-777777777777" }))).toEqual({ status: "refused", reason: "the child is not known" });
  });

  it("refuses files in another family's folder", async () => {
    const store = make();
    expect(await store.write(sample({ parentId: OTHER_PARENT }))).toEqual({ status: "refused", reason: "a file is not in the family's folder" });
    expect(await store.workbook(WORKBOOK)).toBeNull();
  });

  it("refuses a second workbook with the same number for the child, or the same id", async () => {
    const store = make();
    await store.write(sample());
    expect(await store.write(sample({ workbookId: SECOND, prefix: "second" }))).toEqual({ status: "refused", reason: "the child already has workbook 1" });
    expect(await store.write(sample({ number: 2, prefix: "second" }))).toEqual({ status: "refused", reason: "the workbook id is already used" });
    expect(await store.workbook(SECOND)).toBeNull();
  });

  it("stores nothing when the last page's QR token is already used: the write is one unit", async () => {
    const store = make();
    await store.write(sample());
    const second = sample({ workbookId: SECOND, number: 2, prefix: "second" });
    second.pages[2].qrToken = tokens("first")[0];
    expect(await store.write(second)).toEqual({ status: "refused", reason: "a QR token is already used" });
    expect(await store.workbook(SECOND)).toBeNull();
    expect(await store.page(SECOND, 1)).toBeNull();
    expect((await store.childWorkbooks(CHILD)).map((w) => w.id)).toEqual([WORKBOOK]);
  });

  it("keeps what it stored apart from the caller's objects", async () => {
    const store = make();
    const input = sample();
    await store.write(input);
    input.pages[1].questions[0].package.text = "changed";
    const read = await store.question({ source: "workbook", workbookId: WORKBOOK, page: 2, question: 1 });
    expect(read.status === "found" && read.package.text).toBe("268 + 157 = ?");
  });

  describe("the print contract (#536)", () => {
    const SHA = "a".repeat(64);
    const IMAGE = { width: 1275, height: 1650 };
    const contractOf = (workbookId: string, page: number): PagePrintContract => {
      const css = { width: 816, height: 1056 };
      const rect = (name: string, x: number, y: number) => ({ name, visible: true, x, y, width: 18, height: 18 });
      const { contract, problem } = buildPrintContract({
        workbookId, css, image: { ...IMAGE, sha256: SHA },
        page: { number: page, dayLabel: null, type: "practice", qrToken: "t", questions: [] },
        marks: [rect("scan-tl", 22, 22), rect("scan-tr", 776, 22), rect("scan-br", 776, 1016), rect("scan-bl", 22, 1016)],
      });
      if (!contract) throw new Error(problem);
      return contract;
    };
    const REGIONS: PrintedRegion[] = [{ id: "answer", kind: "box", box: { x: 10.5, y: 20.25, width: 100, height: 50 } }, { id: "work", kind: "work", box: null }];
    const TEACHING: TeachingContext = {
      version: 1, curriculum: { key: "bc", version: "v1" }, practiceType: "now-you", part: "new-idea", slot: "1.1", extra: false, track: "A",
      plannedStep: { unit: "2.4", skill: "2.4-add", step: 3 }, itemStep: { unit: "2.4", skill: "2.4-add", step: 3 }, reviewSteps: [], eligibility: { format: "write-number", scorable: true, parentChecked: false, mastery: true, reason: null },
    };
    const contracted = (): WorkbookInput => {
      const base = sample();
      const pages = base.pages.map((p, i) => ({
        ...p, dayLabel: i === 0 ? null : "Day 1", image: { path: p.image!.path, ...IMAGE }, printContract: contractOf(base.id, p.number),
        questions: p.questions.map((q) => ({ ...q, regions: REGIONS, teaching: TEACHING })),
      }));
      const withQuestions = pages.filter((p) => p.questions.length > 0).map((p) => p.number);
      const printManifest: ScanManifest = { version: 1, curriculum: { key: "bc", version: "v1" }, testWorkbook: false, snapshotDay: 7, days: [{ day: 1, pages: withQuestions }], levelTest: null };
      const whole: WorkbookInput = { ...base, pdfPath: `${PARENT}/${base.id}/workbook.pdf`, pages, pdfSha256: SHA, printManifest };
      return { ...whole, printedRevision: printedRevision(whole) };
    };

    it("writes and reads back every part of the contract", async () => {
      const store = make();
      const input = contracted();
      expect(input.printedRevision).toMatch(/^[0-9a-f]{28}$/);
      expect(await store.write(input)).toEqual({ status: "written", workbookId: WORKBOOK });
      const w = (await store.workbook(WORKBOOK))!;
      expect(w).toMatchObject({ printedRevision: input.printedRevision, pdfSha256: SHA, printManifest: input.printManifest });
      expect(w.pages.map((p) => p.printContract)).toEqual(input.pages.map((p) => p.printContract));
      expect(w.pages[1].questions[0]).toMatchObject({ regions: REGIONS, teaching: TEACHING });
      const page = await store.page(WORKBOOK, 2);
      expect(page?.printContract).toEqual(input.pages[1].printContract);
      expect(page?.questions[0].regions).toEqual(REGIONS);
      expect(printContractForPhoto(w, page!, { printedRevision: input.printedRevision! })).toMatchObject({ status: "available" });
    });

    it("a workbook written with none of the new fields reads as a legacy book, with no contract", async () => {
      const store = make();
      expect(await store.write(sample())).toEqual({ status: "written", workbookId: WORKBOOK });
      const w = (await store.workbook(WORKBOOK))!;
      expect(w).toMatchObject({ printedRevision: null, pdfSha256: null, printManifest: null });
      expect(w.pages.every((p) => p.printContract === null && p.questions.every((q) => q.regions === null && q.teaching === null))).toBe(true);
      expect(printContractForPhoto(w, w.pages[0], { printedRevision: "2026-11-01 00:00:00+00" })).toEqual({ status: "unavailable", reason: "no-contract" });
    });

    it("refuses a contract that does not fit, and stores nothing", async () => {
      const page = (w: WorkbookInput, change: (p: WorkbookInput["pages"][number]) => void) => { change(w.pages[1]); return w; };
      const mark = (w: WorkbookInput, x: number) => page(w, (p) => { p.printContract!.marks.points.bl.x = x; });
      const cases: [string, WorkbookInput, RegExp][] = [
        ["another page", page(contracted(), (p) => { p.printContract!.page = 99; }), /names another page/],
        ["another image size", page(contracted(), (p) => { p.printContract!.coordinates.image.width = 500; }), /image size/],
        ["other coordinates", page(contracted(), (p) => { (p.printContract!.coordinates as { origin: string }).origin = "centre"; }), /declared ones/],
        ["no rectangle", mark(contracted(), 300), /do not form a rectangle/],
        ["a mark off the image", mark(contracted(), 5000), /not on the page image/],
        ["a version this code does not read", page(contracted(), (p) => { p.printContract!.version = 2; }), /does not read/],
        ["a region off the image", page(contracted(), (p) => { p.questions[0].regions = [{ id: "a", kind: "box", box: { x: 1270, y: 0, width: 100, height: 5 } }]; }), /not inside the page image/],
        ["a region twice", page(contracted(), (p) => { p.questions[0].regions = [{ id: "a", kind: "box", box: null }, { id: "a", kind: "box", box: null }]; }), /listed twice/],
        ["teaching of another version", page(contracted(), (p) => { p.questions[0].teaching = { ...TEACHING, version: 9 }; }), /teaching context/],
        ["an item step in part", page(contracted(), (p) => { p.questions[0].teaching = { ...TEACHING, itemStep: { unit: "", skill: "2.4-add", step: 3 } }; }), /teaching context/],
        ["a planned step with no number", page(contracted(), (p) => { p.questions[0].teaching = { ...TEACHING, plannedStep: { unit: "2.4", skill: "2.4-add", step: null as unknown as number } }; }), /teaching context/],
        ["mastery with no item step", page(contracted(), (p) => { p.questions[0].teaching = { ...TEACHING, itemStep: null }; }), /teaching context/],
        ["a cover in a required set", { ...contracted(), printManifest: { ...contracted().printManifest!, days: [{ day: 1, pages: [1] }] } }, /not a page of Day 1/],
        ["a revision of other contents", page(contracted(), (p) => { p.questions[0].regions = []; }), /printed revision is not this workbook's/],
        ["a timestamp for a revision", { ...contracted(), printedRevision: "2026-11-01 00:00:00+00" }, /printed revision is not this workbook's/],
        ["a PDF fingerprint that is not one", { ...contracted(), pdfSha256: "x" }, /fingerprint/],
      ];
      for (const [name, w, reason] of cases) {
        const store = make();
        const r = await store.write(w);
        expect(r.status, name).toBe("refused");
        expect(r.status === "refused" ? r.reason : "", name).toMatch(reason);
        expect(await store.workbook(WORKBOOK), name).toBeNull();
      }
    });

    it("a new rendering ends the printed revision and replaces the geometry as one unit; content and teaching stay", async () => {
      const store = make();
      const input = contracted();
      await store.write(input);
      const before = (await store.workbook(WORKBOOK))!;
      const rendering: WorkbookRendering = {
        workbookId: WORKBOOK, pdfPath: `${PARENT}/${WORKBOOK}/workbook-r2.pdf`, pdfSha256: "b".repeat(64),
        pages: input.pages.map((p) => ({
          number: p.number, image: { path: `${PARENT}/${WORKBOOK}/page-${p.number}-r2.png`, ...IMAGE }, printContract: { ...contractOf(WORKBOOK, p.number), label: "r2" },
          questions: p.questions.map((q) => ({ number: q.number, box: q.box, regions: [{ id: "answer", kind: "box", box: null }] })),
        })),
      };
      expect(await store.saveRendering(rendering)).toEqual({ status: "written", workbookId: WORKBOOK });
      const after = (await store.workbook(WORKBOOK))!;
      expect(after.printedRevision).toBeNull();
      expect(after.pdfSha256).toBe("b".repeat(64));
      expect(after.pages[1].printContract?.label).toBe("r2");
      expect(after.pages[1].questions[0].regions).toEqual([{ id: "answer", kind: "box", box: null }]);
      expect(after.pages[1].questions[0].teaching).toEqual(TEACHING);
      expect(after.printManifest).toEqual(before.printManifest);
      expect(printContractForPhoto(after, after.pages[1], { printedRevision: before.printedRevision })).toEqual({ status: "unavailable", reason: "no-contract" });
    });

    it("a new rendering from a caller with no contract clears the old one: stale calibration is never kept", async () => {
      const store = make();
      const input = contracted();
      await store.write(input);
      const { printedRevision: _r, printManifest: _m, pdfSha256: _s, ...old } = input;
      void [_r, _m, _s];
      await store.saveRendering({
        workbookId: WORKBOOK, pdfPath: `${PARENT}/${WORKBOOK}/workbook-r3.pdf`,
        pages: old.pages.map((p) => ({ number: p.number, image: { path: `${PARENT}/${WORKBOOK}/page-${p.number}-r3.png`, ...IMAGE }, questions: p.questions.map((q) => ({ number: q.number, box: q.box })) })),
      });
      const w = (await store.workbook(WORKBOOK))!;
      expect(w).toMatchObject({ printedRevision: null, pdfSha256: null });
      expect(w.pages.every((p) => p.printContract === null && p.questions.every((q) => q.regions === null))).toBe(true);
    });
  });

  describe("saving a new rendering of a stored workbook", () => {
    const folder = `${PARENT}/${WORKBOOK}`;
    const rendering = (w: WorkbookInput): WorkbookRendering => ({
      workbookId: w.id,
      pdfPath: `${PARENT}/${w.id}/workbook-r2.pdf`,
      pages: w.pages.map((p) => ({
        number: p.number,
        image: { path: `${PARENT}/${w.id}/page-${p.number}-r2.png`, width: 1275, height: 1650 },
        questions: p.questions.map((q) => ({ number: q.number, box: { x: 10 * q.number, y: 20 * q.number, width: 500, height: 480 } })),
      })),
    });

    it("replaces the PDF, the page images and the boxes, keeping the workbook's id, tokens, content and status", async () => {
      const store = make();
      const input = sample();
      await store.write(input);
      const before = await store.workbook(WORKBOOK);
      expect(await store.saveRendering(rendering(input))).toEqual({ status: "written", workbookId: WORKBOOK });
      const after = await store.workbook(WORKBOOK);
      expect(after?.pdfPath).toBe(`${folder}/workbook-r2.pdf`);
      expect(after?.pages.map((p) => p.image?.path)).toEqual([1, 2, 3].map((n) => `${folder}/page-${n}-r2.png`));
      expect(after?.pages[1].questions.map((q) => q.box)).toEqual([1, 2, 3, 4].map((n) => ({ x: 10 * n, y: 20 * n, width: 500, height: 480 })));
      const kept = (w: typeof after) => ({
        id: w?.id, status: w?.status, createdAt: w?.createdAt, number: w?.number,
        pages: w?.pages.map((p) => ({ number: p.number, qrToken: p.qrToken, type: p.type, content: p.questions.map((q) => q.content) })),
      });
      expect(kept(after)).toEqual(kept(before));
    });

    it("refuses a rendering that does not match the stored workbook, and changes nothing", async () => {
      const store = make();
      const input = sample();
      await store.write(input);
      const before = await store.workbook(WORKBOOK);
      const good = rendering(input);
      const cases: [WorkbookRendering, string][] = [
        [rendering(sample({ workbookId: SECOND })), "the workbook is not known"],
        [{ ...good, pages: good.pages.slice(1) }, "the pages are not the workbook's pages"],
        [{ ...good, pages: good.pages.map((p) => (p.number === 2 ? { ...p, questions: p.questions.slice(1) } : p)) }, "page 2: the questions are not the page's questions"],
        [{ ...good, pdfPath: `${OTHER_PARENT}/${WORKBOOK}/workbook-r2.pdf` }, "a file is not in the family's folder"],
        [{ ...good, pages: good.pages.map((p) => ({ ...p, questions: p.questions.map((q) => ({ ...q, box: { ...q.box, x: 1200 } })) })) }, "page 2, question 1: the box is not inside the page image"],
        [{ ...good, pdfPath: `${PARENT}/${SECOND}/workbook.pdf` }, "a file is not in the workbook's folder"],
      ];
      for (const [r, reason] of cases) expect(await store.saveRendering(r)).toEqual({ status: "refused", reason });
      expect(await store.workbook(WORKBOOK)).toEqual(before);
    });
  });
});

describe("the Supabase workbook store reading a Calc book's level (UNI-335)", () => {
  it("reads workbooks.level_name for a book with no level number, and shows it where the levels go", async () => {
    const { store, tables } = supabase();
    await store.write(sample());
    Object.assign(tables.workbooks[0], { levels: [], level_name: "Calc 1" });
    const book = await store.workbook(WORKBOOK);
    expect(book).toMatchObject({ levels: [], levelName: "Calc 1" });
    expect(workbookLevelsText(book!)).toBe("Calc 1");
    expect([workbookLevelsText({ levels: [3, 4] }), workbookLevelsText({ levels: [] })]).toEqual(["U3, U4", ""]);
  });
});

describe("the Supabase workbook store reading a stored print contract (#536)", () => {
  it("reads a contract or regions it cannot trust as none, and the page and its question still read", async () => {
    const { store, tables } = supabase();
    await store.write(sample());
    const page = tables.workbook_pages.find((p) => p.page_number === 2)!;
    page.print_contract = { version: 99, workbookId: WORKBOOK, page: 2 };
    const question = tables.workbook_questions.find((q) => q.page_id === page.id)!;
    question.regions = [{ id: "a", kind: "box", box: { x: 5000, y: 0, width: 5, height: 5 } }];
    question.teaching = { version: 99 };
    const read = await store.page(WORKBOOK, 2);
    expect(read?.printContract).toBeNull();
    expect(read?.questions[0].regions).toBeNull();
    expect(read?.questions[0].teaching).toBeNull();
    expect(read?.questions[0].content.status).toBe("found");
  });
});

describe("the Supabase workbook store reading a book of more than 1000 questions (UNI-141)", () => {
  async function bigBook() {
    const { store, tables } = supabase();
    await store.write(sample());
    const [first] = tables.workbook_questions;
    const pageIds = tables.workbook_pages.filter((p) => p.workbook_id === WORKBOOK).map((p) => p.id as string);
    tables.workbook_questions = Array.from({ length: 2012 }, (_, i) => {
      const page = pageIds[i % 3];
      const number = Math.floor(i / 3) + 1;
      const pageNumber = (tables.workbook_pages.find((p) => p.id === page)!.page_number as number);
      return { ...first, id: uuid(), page_id: page, question_number: number, question_key: `q-${i}`,
        package: { ...(first.package as object), id: `q-${i}`, ref: { source: "workbook", workbookId: WORKBOOK, page: pageNumber, question: number } } };
    });
    return store;
  }

  it("reads all 2,012 questions of a workbook over three responses", async () => {
    const book = await (await bigBook()).workbook(WORKBOOK);
    expect(book?.pages.map((p) => p.questions.length)).toEqual([671, 671, 670]);
    expect(book?.pages.flatMap((p) => p.questions).length).toBe(2012);
    expect(book?.pages[0].questions.map((q) => q.number)).toEqual(Array.from({ length: 671 }, (_, i) => i + 1));
    expect(book?.pages.every((p) => p.questions.every((q) => q.content.status === "found"))).toBe(true);
  });

  it("counts all 2,012 questions in the page index", async () => {
    const index = await (await bigBook()).pageIndex(WORKBOOK);
    expect(index.map((p) => p.questions)).toEqual([671, 671, 670]);
  });
});

describe("the Supabase workbook page index", () => {
  it("opens the first practice page on the desk without downloading other pages' questions", async () => {
    const { store, tables, reads } = supabase();
    await store.write(sample());
    tables.workbooks[0].status = "shipped";
    const view = await deskView(store, { parentId: PARENT, childId: CHILD }, { receipt: async () => ({
      workbookId: WORKBOOK, parentId: PARENT, childId: CHILD, number: 1, deliveredAt: NOW,
      localTime: "2026-10-29T11:00", timeZone: "America/Vancouver", recordedAt: NOW, actorId: PARENT, auditId: 1,
    }) }, Date.parse(NOW));
    expect(view).toMatchObject({ status: "ready", pages: [1, 2, 3], page: { number: 2 } });
    expect(reads.map(url => url.pathname.split("/").at(-1))).toEqual(["workbooks", "workbook_pages", "workbook_pages", "workbook_questions"]);
    expect(Object.fromEntries(reads[1].searchParams)).toMatchObject({
      select: "page_number,questions:workbook_questions(count)", workbook_id: `eq.${WORKBOOK}`, order: "page_number.asc",
    });
    expect(reads[3].searchParams.get("page_id")).toBe(`eq.${tables.workbook_pages[1].id}`);
  });

  function indexWithResponse(respond: () => Response) {
    const db = createClient("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async () => respond() } });
    return workbookStore(db).pageIndex(WORKBOOK);
  }

  it.each([
    undefined, null, [], [null], [{}], [{ count: "0" }], [{ count: -1 }], [{ count: 0.5 }],
    [{ count: Number.MAX_SAFE_INTEGER + 1 }], [{ count: 1 }, { count: 2 }],
  ].map(questions => ({ questions })))("rejects an invalid question aggregate $questions", async ({ questions }) => {
    await expect(indexWithResponse(() => Response.json([{ page_number: 1, questions }], { headers: { "Content-Range": "0-0/1" } })))
      .rejects.toThrow("workbook page index load: invalid question count");
  });

  it("rejects a truncated page index", async () => {
    const rows = [{ page_number: 1, questions: [{ count: 0 }] }];
    await expect(indexWithResponse(() => Response.json(rows.splice(0), { headers: { "Content-Range": "*/2" } })))
      .rejects.toThrow("workbook page index load: incomplete row read");
  });

  it("propagates a failed page read", async () => {
    await expect(indexWithResponse(() => Response.json({ message: "permission denied" }, { status: 403 })))
      .rejects.toThrow("workbook page index load: permission denied");
  });
});

it("reads each page and its questions through a reduced server page size", async () => {
  const { store } = supabase(undefined, 2);
  await store.write(sample());
  expect.soft((await store.workbook(WORKBOOK))?.pages.map(p => p.questions.length)).toEqual([0, 4, 4]);
  expect.soft((await store.pageIndex(WORKBOOK)).map(p => p.questions)).toEqual([0, 4, 4]);
  expect.soft((await store.page(WORKBOOK, 3))?.questions.map(q => q.number)).toEqual([1, 2, 3, 4]);
});

describe("the Supabase workbook store reading stored packages", () => {
  async function stored(change: (row: Row) => void) {
    const { store, tables } = supabase();
    await store.write(sample());
    change(tables.workbook_questions[0]);
    return store.question({ source: "workbook", workbookId: WORKBOOK, page: 2, question: 1 });
  }

  it("says content unavailable for a package of a schema version code cannot read", async () => {
    expect(await stored((r) => { r.schema_version = QUESTION_PACKAGE_VERSION + 1; })).toEqual({
      status: "unavailable", reason: "invalid-package", detail: `code cannot read question packages of version ${QUESTION_PACKAGE_VERSION + 1}`,
    });
  });

  it("reads a package stored in version 1, before items (#362)", async () => {
    const read = await stored((r) => { r.schema_version = 1; });
    expect(read.status === "found" && read.package.text).toBe("268 + 157 = ?");
  });

  it("says content unavailable for a version 1 package with an item", async () => {
    expect(await stored((r) => {
      r.schema_version = 1;
      (r.package as { item: unknown }).item = MIXED_SET_ITEM;
    })).toEqual({ status: "unavailable", reason: "invalid-package", detail: "a version 1 package has no item" });
  });

  it("says content unavailable for a stored package that does not pass the check", async () => {
    expect(await stored((r) => { (r.package as { steps: unknown[] }).steps = []; })).toEqual({
      status: "unavailable", reason: "invalid-package", detail: "the question's worked steps are not the steps of its operation",
    });
  });

  it("says content unavailable for a stored package that names another place", async () => {
    expect(await stored((r) => { (r.package as { ref: { question: number } }).ref.question = 4; })).toEqual({
      status: "unavailable", reason: "invalid-package", detail: "the stored package names page 2, question 4",
    });
  });
});

const MIXED_SET_ITEM: Item = {
  format: "tick-and-number", scorable: true, parentChecked: false,
  regions: [
    { id: "operation", kind: "choice", mark: "tick", label: "Tick the operation:", choices: ["+", "−"], answer: "+" },
    { id: "answer", kind: "box", label: "Write the answer:", answer: { type: "number", value: 425 } },
    { id: "work", kind: "work", label: "SHOW YOUR WORK" },
  ],
  checks: [{ kind: "operation-sign", region: "operation" }, { kind: "operation", region: "answer" }],
  error: null,
};

const WRITTEN_REASON = {
  text: "Is 18 even? How do you know?",
  answer: null, operation: null, steps: [], wrongAnswers: [], easierExample: null,
  item: {
    format: "written-reason", scorable: false, parentChecked: false,
    regions: [{ id: "reason", kind: "lines", label: "How do you know?" }], checks: [], error: null,
  } satisfies Item,
};

describe.each(stores)("the %s workbook store with item formats (#362)", (_name, make) => {
  it("stores a question with its item and reads it back", async () => {
    const store = make();
    const input = sample();
    input.pages[1].questions[0].package.item = MIXED_SET_ITEM;
    expect(await store.write(input)).toEqual({ status: "written", workbookId: WORKBOOK });
    const read = await store.question({ source: "workbook", workbookId: WORKBOOK, page: 2, question: 1 });
    expect(read.status === "found" && read.package.item).toEqual(MIXED_SET_ITEM);
  });

  it("stores an item code does not mark, such as a written reason, and reads it back as found", async () => {
    const store = make();
    const input = sample();
    input.pages[1].questions[0].package = { ...input.pages[1].questions[0].package, ...WRITTEN_REASON };
    expect(await store.write(input)).toEqual({ status: "written", workbookId: WORKBOOK });
    const read = await store.question({ source: "workbook", workbookId: WORKBOOK, page: 2, question: 1 });
    expect(read.status === "found" && read.package.item).toEqual(WRITTEN_REASON.item);
  });

  it("refuses an unscorable item that says it is scorable", async () => {
    const input = sample();
    input.pages[1].questions[0].package = { ...input.pages[1].questions[0].package, ...WRITTEN_REASON, item: { ...WRITTEN_REASON.item, scorable: true } };
    expect(await make().write(input)).toEqual({ status: "refused", reason: "page 2, question 1: a written-reason item is never scorable" });
  });

  it("refuses a question whose item has a wrong answer", async () => {
    const input = sample();
    input.pages[1].questions[0].package.item = { ...MIXED_SET_ITEM, regions: MIXED_SET_ITEM.regions.map((r) => (r.kind === "choice" ? { ...r, answer: "−" } : r)) };
    expect(await make().write(input)).toEqual({
      status: "refused", reason: "page 2, question 1: the region \"operation\" holds −, but the operation's sign is +",
    });
  });
});
