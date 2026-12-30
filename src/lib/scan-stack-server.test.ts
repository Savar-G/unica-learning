import { afterEach, describe, expect, it, vi } from "vitest";
import { buildStack, type StackPhoto } from "@/lib/scan-stack";

vi.mock("server-only", () => ({}));
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { setProductObserver, type ProductEvent } from "@/lib/product-monitoring";
import { pageMarks, readScanStack, stackCheck, withSavedPhotos, withTeamPages } from "@/lib/scan-stack-server";

const REVISION = "a".repeat(28);
const photo: Omit<StackPhoto, "check"> = {
  id: "photo", pageId: "page", workbookId: "book", book: 1, pageNumber: 5,
  state: "saved", reason: null, sentAt: null, createdAt: "2026-11-05T12:00:00Z",
};

describe("the stack's sheet-check version", () => {
  it.each([undefined, null, 0, "2", 1, 2])("counts a ready result with version %s only if it passed the current check", (sheetCheck) => {
    const check = stackCheck({ state: "ready", printed_revision: REVISION, sheetCheck }, REVISION, true);
    const stack = buildStack({ photos: [{ ...photo, check }], pages: [], uploads: [], checks: true });
    expect(check).toBe(sheetCheck === 2 ? "ready" : "checking");
    expect(stack.readyIds).toEqual(sheetCheck === 2 ? [photo.id] : []);
    expect(stack.counts.ready).toBe(sheetCheck === 2 ? 1 : 0);
  });

  it("preserves the ready state of a sent version-one photo", () => {
    const result = { state: "ready", printed_revision: REVISION, sheetCheck: 1 };
    expect(stackCheck(result, REVISION, true, true)).toBe("ready");
  });

  it("rechecks only unsent, identified retakes with matching print and no specific photo problem", () => {
    const c = { state: "refused", printed_revision: REVISION, reason: "retake", retakeCause: "unknown", qrRead: 2, qrPatches: 24 };
    expect(stackCheck(c, REVISION, true)).toBe("checking");
    expect(stackCheck(c, REVISION, true, true)).toBe("refused");
    expect(stackCheck(c, "other", true)).toBe("unavailable");
    for (const change of [{ reason: "failed" }, { qrRead: 0 }, { qrRead: 1 }, { qrPatches: 0 }, { qrPatches: "24" },
      { retakeCause: "clipped" }, { retakeCause: "blur" }, { retakeCause: "angle" }, { retakeCause: "shadow" }, { retakeCause: "dark" }]) {
      expect(stackCheck({ ...c, ...change }, REVISION, true)).toBe("refused");
    }
  });

  it("keeps revision, running, refusal and disabled-check states", () => {
    expect(stackCheck({ state: "ready", printed_revision: "other", sheetCheck: 1 }, REVISION, true)).toBe("unavailable");
    expect(stackCheck({ state: "refused", printed_revision: REVISION }, REVISION, true)).toBe("refused");
    expect(stackCheck({ state: "running", printed_revision: REVISION }, REVISION, true)).toBe("checking");
    expect(stackCheck(null, REVISION, true)).toBe("checking");
    expect(stackCheck(null, REVISION, false)).toBe("none");
  });
});

describe("a sent page's marks on the stack (#915)", () => {
  const view = (results: (string | null)[], status = "complete", teamChecks = 0, pending = 0) => ({
    completion: { status, total: results.length }, counts: { scored: results.filter((r) => r !== null).length, teamChecks, pending },
    items: results.map((result) => ({ result })),
  });
  it("counts right answers, answers to practise and answers still waiting", () => {
    expect(pageMarks(view(["right", "right", "wrong", "blank"]))).toEqual({ right: 2, scored: 4, total: 4, toPractise: 2, waiting: 0, automaticPending: 0, complete: true });
    expect(pageMarks(view(["right", null, null], "incomplete", 1, 1))).toEqual({ right: 1, scored: 1, total: 3, toPractise: 0, waiting: 2, automaticPending: 1, complete: false });
  });
});

describe("the stack before the first photo (#915 day strip)", () => {
  const fake = (books: { id: string; number: number }[]) => ({ from(table: string) {
    const rows: Record<string, unknown[]> = {
      scan_photos: [], workbooks: books,
      workbook_pages: books.length ? [{ id: "p1", workbook_id: "book", page_number: 3, day_label: "Day 1", page_type: "warm-up" }, { id: "p2", workbook_id: "book", page_number: 4, day_label: "Day 1", page_type: "practice" }] : [],
    };
    const b = { select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve) };
    return b;
  } }) as unknown as SupabaseClient<Database>;
  it("gives the pages of the child's newest shipped book, and nothing without one", async () => {
    const read = await readScanStack(fake([{ id: "book", number: 1 }]), "parent", "child", true);
    expect(read.photos).toEqual([]);
    expect(read.pages.map((p) => [p.pageNumber, p.day, p.pageOfDay, p.pagesInDay])).toEqual([[3, "Day 1", 1, 2], [4, "Day 1", 2, 2]]);
    expect(await readScanStack(fake([]), "parent", "child", true)).toEqual({ photos: [], pages: [] });
  });
});

describe("the stack's photo limit", () => {
  const read = async (unsent: number, sent: number) => {
    const row = (id: string, sent_at: string | null) => ({ id, page_id: `page-${id}`, workbook_id: "book", state: "saved", created_at: "2026-11-15T10:00:00Z", expires_at: "2027-01-01T00:00:00Z", printed_revision: REVISION, sent_at, photo_check: null });
    const photos = [...Array.from({ length: unsent }, (_, i) => row(`u${i}`, null)), ...Array.from({ length: sent }, (_, i) => row(`s${i}`, "2026-11-15T11:00:00Z"))];
    const limits: string[] = [];
    const db = createClient<Database>("https://stack.example.test", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)), limit = url.searchParams.get("limit");
      if (url.pathname.endsWith("/scan_calibrations")) return Response.json(url.searchParams.get("photo_id")!.slice(4, -1).split(",").map((id) => ({ photo_id: id, state: "ready", printed_revision: REVISION, sheetCheck: 2 })));
      if (!url.pathname.endsWith("/scan_photos")) return Response.json([]);
      expect(url.searchParams.get("order")).toBe("sent_at.desc.nullsfirst,created_at.desc");
      limits.push(limit!);
      return Response.json(photos.slice(0, Number(limit)));
    } } });
    const stack = await readScanStack(db, "parent", "child", true, Date.parse("2026-11-15T12:00:00Z"));
    return { limits, ready: stack.photos.filter((p) => !p.sentAt && p.check === "ready").length };
  };
  it("reads unsent photos before sent ones, so a pile of sent pages never hides one left to send", async () => {
    expect(await read(2, 300)).toEqual({ limits: ["100"], ready: 2 });
  });
  it("shows a larger pile of unsent photos, up to what one send takes", async () => {
    expect(await read(130, 5)).toEqual({ limits: ["100", "200"], ready: 130 });
    expect(await read(230, 0)).toEqual({ limits: ["100", "200"], ready: 200 });
  });
});

describe("the stack's marks read", () => {
  const book = "44444444-4444-4444-8444-444444444444", sheet = "55555555-5555-4555-8555-555555555555", at = "2026-11-15T10:00:00Z";
  const read = async (state: { refuse?: boolean; failMarks?: boolean; refuseAfterRead?: boolean }) => {
    const no = { eligible: false, reason: "no-teaching-context" }, identity = { workbookId: book, pageId: sheet, printedRevision: REVISION, itemId: "q1" };
    const actions: string[] = [], events: ProductEvent[] = [];
    let marksRead = false;
    const rows: Record<string, unknown[]> = {
      scan_photos: [{ id: "photo", page_id: sheet, workbook_id: book, state: "saved", created_at: at, expires_at: "2027-01-01T00:00:00Z", printed_revision: REVISION, sent_at: at, photo_check: null }],
      workbooks: [{ id: book, number: 1 }],
      workbook_pages: [{ id: sheet, workbook_id: book, page_number: 23, day_label: "Day 4", page_type: "practice" }],
      scan_calibrations: [{ photo_id: "photo", state: "ready", printed_revision: REVISION, sheetCheck: 2 }],
      scan_marking_jobs: [],
      scan_marking_items: [{ id: "item", evidence_at: at, model: null, prompt: null, original_event: null, event_id: null,
        expected: { identity, number: 1, method: "code", scoredRegions: ["a"], mastery: no, teaching: null },
        observation: { version: 1, identity, evidence: null, readAnswerText: "7", regions: [], certainty: "certain", state: "parent-checked", method: "parent",
          result: "right", teaching: null, mastery: no, help: "none", actor: "parent", resultVersion: 2 } }],
    };
    const db = createClient<Database>("https://stack.example.test", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
      const table = new URL(String(input)).pathname.split("/").at(-1)!;
      if (table === "scan_marking_command") {
        actions.push(JSON.parse(String(init?.body)).p_action);
        return Response.json(state.refuse || (marksRead && state.refuseAfterRead) ? null : 7);
      }
      if (table === "scan_marking_items") marksRead = true;
      if (table === "scan_marking_items" && state.failMarks) return new Response("busy", { status: 503 });
      return Response.json(rows[table], { headers: { "content-range": `0-0/${rows[table].length}` } });
    } } });
    setProductObserver((event) => { events.push(event); });
    const stack = await readScanStack(db, "parent", "child", true, Date.parse("2026-11-15T10:01:00Z"));
    return { photo: stack.photos[0], actions, events };
  };
  afterEach(() => setProductObserver(null));
  it("shows the marks of its own pages without reading the child's whole history", async () => {
    const got = await read({});
    expect(got.photo.marks).toMatchObject({ right: 1, scored: 1, total: 1, complete: true });
    expect(got.actions).toEqual(["revision", "revision"]);
    expect(got.events).toEqual([]);
  });
  it.each([{ refuse: true }, { failMarks: true }, { refuseAfterRead: true }])("keeps the photo, shows no marks and reports it when the marks are refused or fail: %j", async (state) => {
    const got = await read(state);
    expect(got.photo).toMatchObject({ id: "photo", marks: null });
    expect(got.events).toEqual([{ code: "dashboard.request_failed", attributes: { step: "marking" } }]);
  });
});

describe("the stack's separate photo check", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([true, false])("returns a bounded view and distinguishes unclaimed checks from disabled checks (%s)", async (required) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PHOTO_CHECK_FAKE", required ? "clear" : "");
    vi.stubEnv("DECISIONS_OPENROUTER_API_KEY", undefined);
    const rows: Record<string, Record<string, unknown>[]> = {
      scan_photos: [{ id: "photo", page_id: "page", workbook_id: "book", state: "saved", created_at: "2026-11-15T10:00:00Z", expires_at: "2027-01-01T00:00:00Z", printed_revision: REVISION, sent_at: null, photo_check: { state: "pending", token: "private-claim", at: "2026-11-15T10:00:00Z" } }],
      workbooks: [{ id: "book", number: 1 }],
      workbook_pages: [{ id: "page", workbook_id: "book", page_number: 23, day_label: "Day 4", page_type: "practice" }],
      scan_calibrations: [{ photo_id: "photo", state: "ready", printed_revision: REVISION, sheetCheck: 2 }],
    };
    const db = { from(table: string) {
      const b = { select: () => b, eq: () => b, in: () => b, order: () => b, limit: () => b,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve) };
      return b;
    } } as unknown as SupabaseClient<Database>;
    const read = await readScanStack(db, "parent", "child", true, Date.parse("2026-11-15T10:01:00Z"));
    expect(read.photos[0]).toMatchObject({ pageNumber: 23, check: "ready", photoCheck: { state: "pending" } });
    expect(read.photos[0].photoCheck).toEqual({ state: "pending" });
    rows.scan_photos[0].photo_check = null;
    expect((await readScanStack(db, "parent", "child", true, Date.parse("2026-11-15T10:01:00Z"))).photos[0]).toMatchObject({ photoCheck: null, photoCheckRequired: required });
    rows.scan_calibrations[0] = { photo_id: "photo", state: "refused", printed_revision: REVISION, reason: "retake", qrRead: 2, qrPatches: 38, retakeCause: "unknown" };
    const stackPhoto = async () => (await readScanStack(db, "parent", "child", true, Date.parse("2026-11-15T10:01:00Z"))).photos[0];
    expect(await stackPhoto()).toMatchObject({ check: "checking", reason: null });
    rows.scan_calibrations[0] = { photo_id: "photo", state: "ready", printed_revision: REVISION, review: "retake", sheetCheck: 2 };
    expect(await stackPhoto()).toMatchObject({ check: "ready", teamReview: true, manualSend: true });
    rows.scan_calibrations[0].review = "page-mismatch";
    expect(await stackPhoto()).toMatchObject({ check: "ready", teamReview: true, manualSend: true });
    rows.scan_calibrations[0] = { photo_id: "photo", state: "ready", printed_revision: REVISION, sheetCheck: 2 };
    rows.scan_photos[0].send_undone_at = "2026-11-15T10:00:50Z";
    expect(await stackPhoto()).toMatchObject({ check: "ready", manualSend: true });
    expect(await stackPhoto()).not.toHaveProperty("teamReview");
    expect((await readScanStack(db, "parent", "child", false, Date.parse("2026-11-15T10:01:00Z"))).photos[0]).not.toHaveProperty("photoCheck");
  });
});

describe("pages scanned before the photos the stack lists", () => {
  const NOW = Date.parse("2026-11-15T12:00:00Z"), sent = "2026-08-01T10:00:00Z";
  const row = (id: string, fields: Record<string, unknown> = {}) => ({ id, page_id: `page-${id}`, workbook_id: "book", state: "saved", created_at: "2026-11-15T10:00:00Z", expires_at: "2027-01-01T00:00:00Z", printed_revision: REVISION, sent_at: null, photo_check: null, ...fields });
  const database = (rows: ReturnType<typeof row>[], o: { listed?: number; fail?: boolean } = {}) => {
    const asked: URL[] = [];
    const db = createClient<Database>("https://stack.example.test", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)), table = url.pathname.split("/").at(-1);
      asked.push(url);
      if (table === "scan_photos" && url.searchParams.has("or")) return o.fail ? new Response("busy", { status: 503 })
        : Response.json(rows, { headers: { "content-range": `0-${rows.length - 1}/${rows.length}` } });
      if (table === "scan_photos" && url.searchParams.has("limit")) return Response.json(rows.filter((r) => r.state === "saved" || r.state === "pending").slice(0, o.listed ?? 100));
      if (table === "scan_photos") return Response.json([{ id: "asked", page_id: "page-team", retake_of: "old" }]);
      if (table === "scan_marking_jobs" && url.searchParams.get("state") === "eq.finished") return Response.json([{ page_id: "page-deleted-marked" }]);
      if (table === "workbooks") return Response.json(url.searchParams.has("limit") ? [{ id: "newer" }, { id: "book" }].slice(0, Number(url.searchParams.get("limit"))) : [{ id: "book", number: 1, print_manifest: { days: [{ day: 1, pages: [3] }] } }, { id: "newer", number: 2, print_manifest: null }]);
      if (table === "workbook_pages") return Response.json(["book", "newer"].flatMap((id) => [3, 4].map((n) => ({ id: `${id}-${n}`, workbook_id: id, page_number: n, day_label: "Day 1", page_type: "practice" }))));
      return Response.json([]);
    } } });
    return { db, asked };
  };
  it("counts live, submitted and marked pages, not ones whose photo went before it was sent or marked", async () => {
    const { db, asked } = database([
      row("listed"), row("past-the-list", { sent_at: sent }), row("expired-sent", { state: "expired", sent_at: sent }), row("out-of-date", { expires_at: "2026-11-01T00:00:00Z" }),
      row("stale-pending", { state: "pending", created_at: "2026-11-10T10:00:00Z" }), row("deleted-marked", { state: "deleted", sent_at: sent }), row("deleted-unmarked", { state: "deleted", sent_at: sent }),
    ], { listed: 1 });
    expect((await readScanStack(db, "parent", "child", false, NOW)).scanned).toEqual(["page-past-the-list", "page-expired-sent", "page-deleted-marked"]);
    const read = asked.find((url) => url.searchParams.has("or"))!.searchParams;
    expect([read.get("parent_id"), read.get("child_id"), read.get("workbook_id")]).toEqual(["eq.parent", "eq.child", "in.(book,newer)"]);
    const jobs = asked.find((url) => url.pathname.endsWith("/scan_marking_jobs"))!.searchParams;
    expect([jobs.get("state"), jobs.get("or")]).toEqual(["eq.finished", "(blocked_reason.is.null,blocked_reason.eq.attempts)"]);
  });
  it("still reads the book before an unstarted newer one once none of its photos are listed", async () => {
    const { db, asked } = database([row("deleted-marked", { state: "deleted", sent_at: sent })]);
    const read = await readScanStack(db, "parent", "child", false, NOW);
    expect([read.photos, read.scanned]).toEqual([[], ["page-deleted-marked"]]);
    expect(asked.find((url) => url.searchParams.has("or"))!.searchParams.get("workbook_id")).toBe("in.(newer,book)");
    expect(read.pages.map((p) => [p.workbookId, p.pageNumber, Boolean(p.required)])).toEqual([["book", 3, true], ["book", 4, false], ["newer", 3, false], ["newer", 4, false]]);
  });
  it("says it does not know when that read fails, and still gives the photos", async () => {
    const read = await readScanStack(database([row("listed")], { fail: true }).db, "parent", "child", false, NOW);
    expect([read.photos.length, read.scanned]).toEqual([1, null]);
  });
  it("says which saved photo a photo our team can check was meant to replace", async () => {
    const offers = [{ photo_id: "asked", page_number: 7, requested: true, placed: false }, { photo_id: "unmatched", page_number: null, requested: false, placed: false }];
    const { db, asked } = database([]);
    expect(await withSavedPhotos(db, "parent", offers)).toEqual([{ ...offers[0], retake_of: "old" }, { ...offers[1], retake_of: null }]);
    expect([asked[0].searchParams.get("parent_id"), asked[0].searchParams.get("id")]).toEqual(["eq.parent", "in.(asked,unmatched)"]);
    expect([await withSavedPhotos(db, "parent", []), asked.length]).toEqual([[], 1]);
  });
  it("adds the page of a photo our team is checking", async () => {
    const offer = { photo_id: "asked", page_number: 7, requested: true, placed: false, retake_of: null };
    const { db, asked } = database([]);
    expect(await withTeamPages(db, "parent", ["page-a"], [offer])).toEqual(["page-a", "page-team"]);
    expect(asked.map((url) => url.searchParams.get("id"))).toEqual(["in.(asked)"]);
    expect(await withTeamPages(db, "parent", [], [{ ...offer, requested: false }, { ...offer, placed: true }, { ...offer, page_number: null }])).toEqual([]);
    expect(await withTeamPages(db, "parent", null, [offer])).toBeNull();
  });
});
