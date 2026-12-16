// Shared pieces of the v2 publish tests: invented ids, small and full-size requests, deterministic job seams, and a fake
// Supabase (PostgREST and Storage) whose two functions keep the rules of the memory store, so the Supabase adapter is
// tested through the wire it really uses.
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { PageModel } from "@/lib/workbook-v2/contract";
import { decimalConformanceRows } from "@/lib/workbook-v2/testing/decimal-conformance";
import { fakeRenderer, type FakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { lateStartSnapshot } from "@/lib/workbook-v2/testing/late-start";
import { FULL_BOOK_SNAPSHOT, LEGACY_FULL_BOOK_SNAPSHOT, fullBookPlan, type PlannedBookSheet } from "./full-book";
import { sha256 } from "@/lib/workbook-v2/hash";
import { sameApproval } from "./approved-request";
import type { FirstBookBinding, JobDeps } from "./job";
import { memoryFiles, memoryPublishStore, type MemoryStoreOptions } from "./memory-store";
import type { AllocatePairResult, PublishPayload, PublishRequest, V2File, V2PublishStore, V2Storage } from "./types";

export const PARENT = "11111111-1111-4111-8111-111111111111";
export const CHILD = "22222222-2222-4222-8222-222222222222";
export const REAL_PARENT = "33333333-3333-4333-8333-333333333333";
export const REAL_CHILD = "44444444-4444-4444-8444-444444444444";
export const SECOND_CHILD = "55555555-5555-4555-8555-555555555555";

export const STORE_OPTIONS: MemoryStoreOptions = {
  children: [{ id: CHILD, parentId: PARENT }, { id: SECOND_CHILD, parentId: PARENT }, { id: REAL_CHILD, parentId: REAL_PARENT }],
  testParents: [PARENT],
  numbers: { [CHILD]: [1, 2] },
};

/** Two days of two new sheets in level order: facts and brackets, then bar models and word problems (8 pages, 78 questions). */
export const SMALL_PLAN: PlannedBookSheet[] = [
  { sheetId: "times-facts", attempt: 1, startsDay: true, day: 1 },
  { sheetId: "division-brackets", attempt: 1, startsDay: false, day: 1 },
  { sheetId: "equal-groups", attempt: 1, startsDay: true, day: 2 },
  { sheetId: "story-problems", attempt: 1, startsDay: false, day: 2 },
];

export const request = (o: Partial<PublishRequest> = {}): PublishRequest => ({
  requestKey: "test-book-0001", childId: CHILD, snapshot: structuredClone(FULL_BOOK_SNAPSHOT), sheets: SMALL_PLAN, region: "US", ...o,
});

// The Level 3 scope under D-347 keeps existing story selection. Keep story rows for region tests
// and the larger arithmetic pools for publisher scheduling and history checks.
const storySheet = LEGACY_FULL_BOOK_SNAPSHOT.sheets.find(sheet => sheet.id === "story-problems")!;
export const STORY_BOOK_SNAPSHOT = {
  ...FULL_BOOK_SNAPSHOT,
  id: "invented-publisher-story-bank",
  sheets: FULL_BOOK_SNAPSHOT.sheets.map(sheet => sheet.id === "story-problems"
    ? storySheet
    : sheet),
};

export const storyRequest = (o: Partial<PublishRequest> = {}): PublishRequest =>
  request({ snapshot: structuredClone(STORY_BOOK_SNAPSHOT), ...o });

export const fullRequest = (o: Partial<PublishRequest> = {}): PublishRequest => request({ requestKey: "test-full-book-0001", sheets: fullBookPlan(), region: "CA", ...o });

/** A request of the late-start level (workbook-v2/testing/late-start.ts): the first sheets of `queue`, in days of `lengths` sheets. */
export function lateRequest(queue: readonly { sheetId: string }[], lengths: readonly number[], pagesPerDay: number): PublishRequest {
  const days = lengths.flatMap((n, d) => Array.from({ length: n }, (_, i) => ({ day: d + 1, startsDay: i === 0 })));
  return request({ requestKey: "test-late-start-0001", snapshot: lateStartSnapshot(), pagesPerDay, region: undefined, sheets: days.map((d, i) => ({ sheetId: queue[i].sheetId, attempt: 1, ...d })) });
}

/** Exercise decimal answers in the conformance book while preserving the publish route's frozen input. */
export function scanConformanceRequest(): PublishRequest {
  const sheets = CONFORMANCE_SNAPSHOT.sheets.map(sheet => {
    if (sheet.id !== "add-and-take-away") return sheet;
    const rows = [...sheet.back.rows.filter(row => row.id !== "reduce-once" && row.id !== "reduce"),
      { id: "grouped-fractions", shape: "frac.expression", items: 2, limits: { expressions: ["(1/2 + 1/4) ÷ 2", "(1/4 + 1/8) × 2"] } },
      ...decimalConformanceRows];
    return { ...sheet, back: { ...sheet.back, instruction: "Answer each question.", template: "expressions-wide-1x10", rows } };
  });
  return fullRequest({ snapshot: { ...CONFORMANCE_SNAPSHOT, sheets } });
}

/** Every page model that a test renderer of `deps` drew, newest last: the layout that the scan fixtures read answers from. */
export const drawnPages: PageModel[] = [];

function recording(renderer: FakeRenderer): FakeRenderer {
  const keep = (pages: readonly PageModel[]) => { drawnPages.push(...structuredClone(pages)); };
  return { ...renderer,
    render: async (pages) => { keep(pages); return renderer.render(pages); },
    images: async (pages) => { keep(pages); return renderer.images(pages); },
    report: async (pages) => { keep(pages); return renderer.report(pages); },
  };
}

/** Job seams with a counter for ids and tokens and a clock that moves 7 ms each time it is read. */
export function deps(store: V2PublishStore, files: V2Storage, o: { renderer?: JobDeps["renderer"]; seed?: string; historyWriter?: JobDeps["historyWriter"] } = {}): JobDeps & { opened: () => number } {
  let n = 0;
  let t = 1000;
  let opened = 0;
  const seed = o.seed ?? "a";
  return {
    store, files, historyWriter: o.historyWriter ?? "compact",
    renderer: o.renderer ?? (async () => { opened++; return recording(fakeRenderer()); }),
    opened: () => opened,
    now: () => new Date("2026-11-27T02:35:00.000Z"),
    clock: () => (t += 7),
    uuid: () => `00000000-0000-4000-8${seed.padEnd(3, "0")}-${String(++n).padStart(12, "0")}`,
    token: () => `${seed}tok${String(++n).padStart(20, "0")}`,
  };
}

/** Files for a job that reserves its book and saves the input, then stops at its first upload. */
export const stopsBeforeUpload = <T extends V2Storage>(files: T, error: Error): T => ({ ...files, put: async (file: V2File) => {
  if (file.contentType === "application/pdf") throw error;
  return files.put(file);
} });

export const memory = () => ({ store: memoryPublishStore(STORE_OPTIONS), files: memoryFiles() });

/** Stage check for publisher unit tests. The private operation tests exercise session and grant checks. */
export function approvedDeps(store: V2PublishStore, files: V2Storage, options?: Parameters<typeof deps>[2]) {
  const bindFirstBook: FirstBookBinding = async (keys, saved) => {
    const a = await store.findAllocation(keys.requestKey, keys.childId, saved.parentId);
    if (!a || a.workbookNumber !== 1 || a.workbookId !== saved.workbookId || a.inputHash !== saved.inputHash
      || a.inputPath !== saved.inputPath || a.allocation.inputDigest !== saved.inputDigest
      || a.allocation.approval?.id !== keys.approvalId || !sameApproval(a.allocation.approval, saved.approval)) return false;
    const bytes = await files.get(saved.inputPath);
    return bytes !== null && sha256(bytes) === saved.inputDigest;
  };
  return { ...deps(store, files, options), bindFirstBook };
}

// ---------- A fake Supabase for the Supabase adapters ----------

type Row = Record<string, unknown>;

/** The rows of today's workbook tables that a published payload becomes, as publish_v2_workbook writes them. */
export function rowsOf(payload: PublishPayload, parentId: string): { workbooks: Row[]; workbook_pages: Row[]; workbook_questions: Row[] } {
  const w = payload.workbook;
  const pageId = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
  return {
    workbooks: [{
      id: w.id, created_at: "2026-11-27T02:35:00+00:00", parent_id: parentId, child_id: w.childId, number: w.number, levels: w.levels, level_name: w.levelName, status: "draft", pdf_path: w.pdfPath,
      profile_build: null, approved_at: null, printed_at: null, shipped_at: null, pdf_sha256: w.pdfSha256, print_manifest: w.printManifest, printed_revision: w.printedRevision,
      generator: "v2", input_hash: w.inputHash, input_path: w.inputPath, engine_version: w.engineVersion, renderer_version: w.rendererVersion, font_hashes: w.fontHashes,
    }],
    workbook_pages: payload.pages.map((p) => ({
      id: pageId(p.number), workbook_id: w.id, parent_id: parentId, page_number: p.number, day_label: p.dayLabel, page_type: p.type, image_path: p.image.path,
      image_width: p.image.width, image_height: p.image.height, qr_token: p.qrToken, print_contract: p.printContract,
    })),
    workbook_questions: payload.questions.map((q, i) => ({
      id: `00000000-0000-4000-a000-${String(i + 1).padStart(12, "0")}`, workbook_id: w.id, page_id: pageId(q.pageNumber), parent_id: parentId, question_number: q.number,
      question_key: q.package.id, schema_version: payload.schemaVersion, package: q.package, box_x: q.box.x, box_y: q.box.y, box_width: q.box.width, box_height: q.box.height,
      regions: q.regions, teaching: null,
    })),
  };
}

/** PostgREST's answer to a read: filters, order by one column, offset and limit, at most 1000 rows. */
function select(rows: Row[], params: URLSearchParams, counted = false): Row[] {
  let out = rows.filter((r) => [...params].every(([k, v]) => {
    if (["select", "order", "limit", "offset"].includes(k) || k.includes(".")) return true;
    if (v.startsWith("eq.")) return String(r[k]) === v.slice(3);
    if (v.startsWith("gt.")) return typeof r[k] === "number" ? r[k] > Number(v.slice(3)) : String(r[k]) > v.slice(3);
    if (v.startsWith("lt.")) return Number(r[k]) < Number(v.slice(3));
    return false;
  }));
  const order = params.get("order");
  if (order) {
    const [col, dir] = order.split(".");
    out = [...out].sort((a, b) => (typeof a[col] === "number" ? (a[col] as number) - (b[col] as number) : String(a[col]).localeCompare(String(b[col]))) * (dir === "desc" ? -1 : 1));
  }
  if (counted) return out;
  const offset = Number(params.get("offset") ?? 0);
  return out.slice(offset, offset + Math.min(Number(params.get("limit") ?? 1000), 1000));
}

function selectEmbed(rows: Row[], params: URLSearchParams, alias: string): Row[] {
  const fields = [...params].flatMap(([k, v]) => k.startsWith(`${alias}.`) ? [[k.slice(alias.length + 1), v]] : []);
  return select(rows, new URLSearchParams(fields));
}

/** allocate_v2_workbook_pair answers with each volume in the shape of allocate_v2_workbook's answer. */
function pairAnswer(result: AllocatePairResult) {
  if (result.status === "refused") return result;
  if (result.status === "existing") return { status: "existing", first: { status: "existing", ...result.first } };
  return { status: "allocated", first: { status: "allocated", ...result.first }, second: { status: "allocated", ...result.second } };
}

export type IssuedBookFixture = Row & { times: Row[]; pages: Row[]; sheets?: Row[] };

export interface FakeSupabase {
  db: ReturnType<typeof createClient<Database>>;
  memory: ReturnType<typeof memory>;
  calls: string[];
  /** Set to make the next call of this RPC write and then lose its answer (a 504 after the write). */
  loseNext: Set<string>;
  /** Parent ids on the v2 list (public.workbook_v2_families, UNI-408): is_v2_family answers true for them too. */
  v2List: Set<string>;
}

export function fakeSupabase(
  postal: string | null = null,
  tableRead?: (url: URL, respond: () => Response) => Response | Promise<Response>,
  paceBooks: IssuedBookFixture[] = [],
): FakeSupabase {
  const m = memory();
  const calls: string[] = [];
  const loseNext = new Set<string>();
  const v2List = new Set<string>();
  const json = (status: number, body: unknown) => Response.json(body, { status });
  const tables = () => {
    const rows = { children: STORE_OPTIONS.children.map((c) => ({ id: c.id, parent_id: c.parentId })), test_accounts: STORE_OPTIONS.testParents.map((p) => ({ parent_id: p })),
      parents: [{ id: PARENT, postal }, { id: REAL_PARENT, postal: null }], workbooks: [] as Row[], workbook_pages: [] as Row[], workbook_questions: [] as Row[], workbook_item_answers: [] as Row[], workbook_sheets: [] as Row[],
      workbook_v2_allocations: m.store.tables.allocations.map(a => ({ child_id: a.childId, parent_id: a.parentId, request_key: a.requestKey,
        workbook_id: a.workbookId, workbook_number: a.workbookNumber, input_hash: a.inputHash, input_path: a.inputPath,
        allocated_at: a.allocatedAt, allocation: a.allocation })) };
    for (const book of m.store.tables.books) {
      const r = rowsOf(book.payload, book.parentId);
      rows.workbooks.push(...r.workbooks);
      rows.workbook_pages.push(...r.workbook_pages);
      rows.workbook_questions.push(...r.workbook_questions);
      const { workbook, itemAnswers, sheets } = book.payload;
      rows.workbook_sheets.push(...sheets.map((s, i) => ({
        id: `${workbook.id}-${i}`, workbook_id: workbook.id, parent_id: book.parentId, child_id: workbook.childId,
        sheet_id: s.sheetId, attempt: s.attempt, front_page_number: s.frontPageNumber, back_page_number: s.backPageNumber,
        snapshot_id: s.snapshotId,
      })));
      rows.workbook_item_answers.push(...itemAnswers.map((a, i) => ({
        id: `${workbook.id}-${String(i).padStart(5, "0")}`, workbook_id: workbook.id, child_id: workbook.childId, parent_id: book.parentId,
        printed_revision: workbook.printedRevision, item_id: a.itemId, sheet_id: a.sheetId, row_id: a.rowId, attempt: a.attempt,
        page_id: r.workbook_pages[a.pageNumber - 1]?.id, page_number: a.pageNumber, question_number: a.questionNumber, shape: a.shape, params: a.params,
        shape_version: a.shapeVersion, question_id: a.questionId, phrasing_id: a.phrasingId, scenario_id: a.scenarioId, snapshot_id: a.snapshotId, engine_version: a.engineVersion,
      })));
    }
    return rows as Record<string, Row[]>;
  };
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    const path = decodeURIComponent(url.pathname);
    calls.push(`${method} ${path}`);
    // is_v2_family, read with GET: a test family (test_accounts) or one on the v2 list. The memory store's gate is testParents.
    if (method === "GET" && path === "/rest/v1/rpc/is_v2_family") {
      const p = url.searchParams.get("p") ?? "";
      return json(200, STORE_OPTIONS.testParents.includes(p) || v2List.has(p));
    }
    if (method === "POST" && path.startsWith("/rest/v1/rpc/")) {
      const name = path.slice("/rest/v1/rpc/".length);
      const body = JSON.parse(String(init?.body));
      if (name === "publish_v2_workbook" && body.p_payload.confirmApproved) {
        const result = await m.store.confirmApproved(body.p_payload);
        return json(200, result.status === "existing" ? { ...result, confirmedApproved: true } : result);
      }
      const answer = name === "allocate_v2_workbook" ? await m.store.allocate(body.p_allocation)
        : name === "allocate_v2_workbook_pair" ? pairAnswer(await m.store.allocatePair(body.p_first, body.p_second))
        : name === "publish_v2_workbook" ? await m.store.publish(body.p_payload) : null;
      if (answer === null) throw new Error(`rpc ${name} is not modelled`);
      if (loseNext.delete(name)) return json(504, { message: "upstream timed out" });
      return json(200, answer);
    }
    const object = "/storage/v1/object/workbook-pages/";
    if (path.startsWith(object)) {
      const key = path.slice(object.length);
      if (method === "GET") {
        const bytes = await m.files.get(key);
        return bytes ? new Response(new Uint8Array(bytes)) : json(400, { statusCode: "404", error: "not_found", message: "Object not found" });
      }
      const raw = init?.body;
      const bytes = new Uint8Array(await new Response(raw as BodyInit).arrayBuffer());
      const stored = await m.files.put({ path: key, contentType: new Headers(init?.headers).get("content-type") as never, bytes });
      return stored === "stored" ? json(200, { Key: `workbook-pages/${key}` }) : json(400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
    }
    const respond = () => {
      const table = path.replace("/rest/v1/", "");
      const all = tables();
      if (method !== "GET" || !(table in all)) throw new Error(`${method} ${path} is not modelled`);
      if (table === "workbooks" && url.searchParams.get("select")?.includes("times:workbook_time_logs!")) {
        const books = select(paceBooks, url.searchParams) as IssuedBookFixture[];
        return json(200, books.map((book) => ({
          ...book,
          times: selectEmbed(book.times, url.searchParams, "times"),
          pages: selectEmbed(book.pages, url.searchParams, "pages"),
          sheets: selectEmbed(book.sheets ?? [], url.searchParams, "sheets"),
        })));
      }
      const rows = select(all[table], url.searchParams).map((r) => JSON.parse(JSON.stringify(r)));
      if (new Headers(init?.headers).get("accept") === "application/vnd.pgrst.object+json") {
        return rows.length === 1 ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" });
      }
      return Response.json(rows, { headers: { "Content-Range": `*/${select(all[table], url.searchParams, true).length}` } });
    };
    return tableRead ? tableRead(url, respond) : respond();
  };
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
  return { db, memory: m, calls, loseNext, v2List };
}
