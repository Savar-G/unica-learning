import { expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { parentWorkbookAnswerSource } from "@/lib/parent-workbook-answers-server";
import { readParentWorkbookAnswers } from "@/lib/parent-workbook-answers";
import { frozenPrintedBook } from "@/lib/printed-book.fixture";
vi.mock("server-only", () => ({}));
const PARENT = "11111111-1111-4111-8111-111111111111", CHILD = "22222222-2222-4222-8222-222222222222", BOOK = "33333333-3333-4333-8333-333333333333", FOREIGN = "44444444-4444-4444-8444-444444444444";
const NOW = Date.parse("2026-11-06T20:00:00Z");
const request = { parentId: PARENT, childId: CHILD, workbookId: BOOK };
type Row = Record<string, unknown>;
function family(cap = 1000) {
  const sample = frozenPrintedBook({ workbookId: BOOK, childId: CHILD, parentId: PARENT, qrTokens: ["sample-token-00000001", "sample-token-00000002", "sample-token-00000003"] });
  const rows: Record<string, Row[]> = {
    children: [{ id: CHILD, parent_id: PARENT, first_name: "Leah" }, { id: FOREIGN, parent_id: FOREIGN, first_name: "Another family" }],
    workbooks: [{ id: BOOK, parent_id: PARENT, child_id: CHILD, number: 1, status: "shipped", created_at: "2026-10-01", approved_at: null, printed_at: null, shipped_at: "2026-11-01", levels: [10], pdf_path: "PRIVATE PDF", profile_build: null, printed_revision: null, pdf_sha256: null, print_manifest: null }],
    workbook_pages: sample.pages.map(p => ({ id: `page-${p.number}`, workbook_id: BOOK, parent_id: PARENT, page_number: p.number, day_label: p.dayLabel, page_type: p.type, image_path: p.image?.path ?? null, image_width: p.image?.width ?? null, image_height: p.image?.height ?? null, qr_token: p.qrToken, print_contract: null })),
    workbook_questions: sample.pages.flatMap(p => p.questions.map(q => ({ id: `question-${p.number}-${q.number}`, page_id: `page-${p.number}`, workbook_id: BOOK, parent_id: PARENT, question_number: q.number, schema_version: 2, package: q.package, box_x: q.box.x, box_y: q.box.y, box_width: q.box.width, box_height: q.box.height, regions: null, teaching: null }))),
    workbook_delivery_receipts: [{ workbook_id: BOOK, parent_id: PARENT, child_id: CHILD, number: 1, delivered_at: "2026-11-03T20:00:00Z", recorded_at: "2026-11-03T21:00:00Z", local_time: "2026-11-03T13:00", time_zone: "America/Vancouver", zone_override: true, actor_id: PARENT, audit_id: 1 }],
    workbook_delivery_corrections: [],
  };
  const reads: string[] = [], writes = vi.fn(() => { throw new Error("No writes or signers"); });
  const details: URLSearchParams[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input)), params = url.searchParams, table = url.pathname.split("/").at(-1)!;
    if (init?.method !== "GET" || !url.pathname.startsWith("/rest/v1/") || !rows[table]) return writes();
    reads.push(table);
    const columns = params.get("select") ?? "";
    const values = rows[table].filter(row => [...params].every(([k, v]) => !v.startsWith("eq.") || String(row[k]) === v.slice(3)));
    const [field, order] = params.get("order")?.split(".") ?? [];
    if (field) values.sort((a, b) => String(a[field]).localeCompare(String(b[field]), "en", { numeric: true }) * (order === "desc" ? -1 : 1));
    const offset = Number(params.get("offset")), limit = Math.min(cap, Number(params.get("limit") ?? cap));
    if (columns.includes("package")) details.push(params);
    const data = values.slice(offset, offset + limit).map(row => {
      if (!columns.includes("workbook_questions(")) return row;
      const questions = rows.workbook_questions.filter(q => q.page_id === row.id && q.workbook_id === row.workbook_id && q.parent_id === row.parent_id);
      if (columns.includes("package")) return { ...row, workbook_questions: questions.slice(0, cap) };
      return { id: row.id, number: row.page_number, dayLabel: row.day_label, totals: [{ count: questions.length }],
        questions: questions.slice(0, cap).map(q => ({ number: q.question_number })) };
    });
    const counted = new Headers(init.headers).get("Prefer")?.includes("count=exact");
    return Response.json(data, { headers: { "Content-Range": `*/${counted ? values.length : "*"}` } });
  } } });
  return { rows, reads, writes, details, source: parentWorkbookAnswerSource(db, PARENT) };
}
it("uses the session source to release all eight stored answers only after the effective receipt, with no file signing", async () => {
  const f = family();
  expect((await readParentWorkbookAnswers(f.source, request, NOW))?.pages.flatMap(p => p.questions)).toHaveLength(8);
  expect(f.reads).not.toContain("scan_photos"); expect(f.writes).not.toHaveBeenCalled();
  f.rows.workbook_delivery_receipts = []; f.reads.length = 0;
  expect(await readParentWorkbookAnswers(f.source, request, NOW)).toBeNull();
  expect(f.reads).not.toContain("workbook_questions");
});
it("checks the parent's child and workbook without relying on RLS in the test database", async () => {
  const f = family();
  expect(await readParentWorkbookAnswers(f.source, { parentId: PARENT, childId: FOREIGN, workbookId: BOOK }, NOW)).toBeNull();
  f.rows.workbooks[0].parent_id = FOREIGN;
  expect(await readParentWorkbookAnswers(f.source, { parentId: PARENT, childId: CHILD, workbookId: BOOK }, NOW)).toBeNull();
  expect(f.reads).not.toContain("workbook_questions"); expect(f.writes).not.toHaveBeenCalled();
});
it("applies the latest correction and a retraction through the real delivery reader", async () => {
  const f = family();
  const original = f.rows.workbook_delivery_receipts[0];
  f.rows.workbook_delivery_corrections = [
    { ...original, id: "older", delivered_at: "2026-11-04T20:00:00Z", audit_id: 2, previous_delivered_at: original.delivered_at },
    { ...original, id: "newer", delivered_at: "2026-11-07T20:00:00Z", audit_id: 3, previous_delivered_at: original.delivered_at },
  ];
  expect(await readParentWorkbookAnswers(f.source, request, NOW)).toBeNull(); expect(f.reads).not.toContain("workbook_questions");
  f.rows.workbook_delivery_corrections[1].delivered_at = "2026-11-05T20:00:00Z";
  expect((await readParentWorkbookAnswers(f.source, request, NOW))?.pages).toHaveLength(2);
  f.rows.workbook_delivery_receipts = [];
  expect(await readParentWorkbookAnswers(f.source, request, NOW)).toBeNull();
});
it("refuses the latest malformed correction identity instead of releasing an older receipt", async () => {
  for (const change of [{ parent_id: FOREIGN }, { child_id: FOREIGN }, { number: 2 }]) {
    const f = family(), original = f.rows.workbook_delivery_receipts[0];
    f.rows.workbook_delivery_corrections = [
      { ...original, id: "valid-older", audit_id: 2, previous_delivered_at: original.delivered_at },
      { ...original, ...change, id: "invalid-latest", audit_id: 3, previous_delivered_at: original.delivered_at },
    ];
    expect(await readParentWorkbookAnswers(f.source, { parentId: PARENT, childId: CHILD, workbookId: BOOK }, NOW)).toBeNull();
    expect(f.reads).not.toContain("workbook_questions");
  }
});

it("loads packages only for the requested day and keeps the printed order and every nonempty day", async () => {
  const f = family(4);
  const { workbook_pages: pages, workbook_questions: questions } = f.rows;
  pages[0].day_label = "Cover";
  pages[1].day_label = "Extra practice";
  pages.push({ ...pages[1], id: "continued", page_number: 17 }, { ...pages[2], id: "unlabelled", day_label: null, page_number: 19 });
  questions[0].schema_version = 1;
  questions[1].schema_version = 99;
  questions.push({ ...questions[0], page_id: "continued", question_number: 6 }, { ...questions[0], page_id: "unlabelled" });
  pages.reverse();
  questions.reverse();
  const day = "Extra practice";
  const selected = await readParentWorkbookAnswers(f.source, { ...request, day }, NOW);
  expect(f.details.map(params => [params.get("workbook_id"), params.get("parent_id"), params.get("day_label")]))
    .toEqual([[`eq.${BOOK}`, `eq.${PARENT}`, `eq.${day}`]]);
  expect(f.reads).not.toContain("workbook_questions");
  expect(f.reads.filter(t => t === "workbook_delivery_receipts")).toHaveLength(2);
  expect(f.writes).not.toHaveBeenCalled();
  expect(selected?.days).toEqual(["Extra practice", "Day 2"]);
  expect(selected?.pages.map(p => p.number)).toEqual([2, 17]);
  expect(selected?.pages[0].questions.slice(0, 2)).toMatchObject([{ number: 1, kind: "fixed" }, { number: 2, kind: "unavailable" }]);
  expect(selected?.pages[1].questions).toMatchObject([{ number: 6, kind: "unavailable", answers: [] }]);
  const full = await readParentWorkbookAnswers(f.source, request, NOW);
  expect(selected).toEqual({ ...full, pages: full?.pages.filter(p => p.dayLabel === day) });
});

it("uses the full key for missing, empty, unknown and unusable days or a capped list of questions", async () => {
  const all = await readParentWorkbookAnswers(family().source, request, NOW);
  for (const day of [undefined, "", "Unknown", "Day 1\0", "d".repeat(10_000), "Cover"]) {
    const f = family();
    f.rows.workbook_pages[0].day_label = "Cover";
    expect(await readParentWorkbookAnswers(f.source, { ...request, day }, NOW)).toEqual(all);
    expect(f.reads).toContain("workbook_questions");
    if (!day || day.length > 40 || day.includes("\0")) expect(f.details.map(p => p.get("day_label"))).toEqual([null]);
  }
  const capped = family(2);
  expect(await readParentWorkbookAnswers(capped.source, { ...request, day: "Day 1" }, NOW)).toEqual(all);
  expect(capped.reads).toContain("workbook_questions");
});

it("refuses invalid and duplicate positions even outside the selected day", async () => {
  for (const [table, field, value] of [
    ["workbook_pages", "page_number", 0], ["workbook_pages", "page_number", 3],
    ["workbook_questions", "question_number", -1], ["workbook_questions", "question_number", 2],
  ] as const) {
    const f = family();
    f.rows[table][0][field] = value;
    expect(await readParentWorkbookAnswers(f.source, { ...request, day: "Day 2" }, NOW)).toBeNull();
  }
});

it("requires delivery before either page query and checks for retraction after loading the day", async () => {
  const f = family(), day = "Day 1";
  const [receipt] = f.rows.workbook_delivery_receipts.splice(0);
  expect(await readParentWorkbookAnswers(f.source, { ...request, day }, NOW)).toBeNull();
  expect(f.reads).not.toContain("workbook_pages");
  f.rows.workbook_delivery_receipts.push(receipt);
  const load = f.source.content;
  f.source.content = async (...args) => {
    const content = await load(...args);
    f.rows.workbook_delivery_receipts = [];
    return content;
  };
  expect(await readParentWorkbookAnswers(f.source, { ...request, day }, NOW)).toBeNull();
  expect(f.details.map(p => p.get("day_label"))).toEqual(["eq.Day 1"]);
});

it("refuses a day if the shipped book changes hands, number or status during the read", async () => {
  for (const change of [{ parent_id: FOREIGN }, { child_id: FOREIGN }, { number: 2 }, { status: "voided" }]) {
    const f = family(), load = f.source.content;
    f.source.content = (...args) => {
      Object.assign(f.rows.workbooks[0], change);
      return load(...args);
    };
    expect(await readParentWorkbookAnswers(f.source, { ...request, day: "Day 1" }, NOW)).toBeNull();
    expect(f.reads.filter(table => table === "workbooks")).toHaveLength(2);
  }
});
