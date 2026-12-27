import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChildHead } from "@/components/admin-child-page";
import { BookAction, ProductionBoard } from "@/components/admin-production";
import { StartCheckNote } from "@/components/admin-start-check";
import { buildBooks } from "@/lib/admin-production";
import { foundNoLimit, withStartChecks, type StartCheck } from "@/lib/admin-start-check";
import { booksWithStartChecks, startCheck, startChecks } from "@/lib/admin-start-check-server";
import type { Database } from "@/lib/database";
import * as auth from "@/lib/supabase-auth";
import { makeBook, makeBookAnswer } from "@/lib/workbook-v2-publish/make-book";
import { nextBookSource } from "@/lib/workbook-v2-publish/make-book-server";
import { memoryFiles, memoryPublishStore } from "@/lib/workbook-v2-publish/memory-store";
import { deps } from "@/lib/workbook-v2-publish/publish.fixtures";
import { memoryWorkbookStartStore } from "@/lib/workbook-v2-publish/workbook-start-memory";
import { placementStart } from "@/lib/workbook-v2-publish/workbook-start";
import { CHILD_380, ORDINARY_EARLY, PLACED, TOP_PASS } from "./admin-start-check.fixture";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => "/admin/workbooks", useSearchParams: () => new URLSearchParams() }));
beforeEach(() => vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only"));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const LINE = "The test ran out of questions before it found a topic this child couldn't do. They may know more than the start shows. Check the start before making a workbook.";
const TIMEOUT = "Some children weren't checked in time. Refresh to check them.";
const UNREAD = "The test could not be read, so we can't tell if the start is too low. Reload the page.";
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const now = new Date("2026-12-17T20:00:00.000Z");
const KID = "44444444-4444-4444-8444-444444444444", OTHER = "55555555-5555-4555-8555-555555555555", FAMILY = "33333333-3333-4333-8333-333333333333";

describe("foundNoLimit", () => {
  it.each([["child 380", CHILD_380, true], ["an ordinary early sign", ORDINARY_EARLY, false], ["a top-level pass", TOP_PASS, false], ["a placed child", PLACED, false]])("%s: %s", (_name, result, shows) => {
    expect(foundNoLimit(result)).toBe(shows);
  });
  it("counts a failed check at the start and in a higher level, and not one below the start", () => {
    const failing = (topicId: string) => ({ ...CHILD_380, topicStates: [...CHILD_380.topicStates, { topicId, verdict: false }] });
    for (const code of ["4-1", "4-9", "5-1", "10-2"]) expect(foundNoLimit(failing(code)), code).toBe(false);
    for (const code of ["3-20", "2-1"]) expect(foundNoLimit(failing(code)), code).toBe(true);
  });
  it("does not count a miss in a quick probe, or a check the test never finished", () => {
    expect(foundNoLimit({ ...CHILD_380, topicStates: [...CHILD_380.topicStates, { topicId: "5-6", verdict: null }] })).toBe(true);
  });
});

interface Kid { reserved?: boolean; tests?: { id?: string; parent?: string; at: string; result: object; outcome?: string | null }[]; start?: boolean; books?: { generator: string; status: string }[]; card?: boolean }
function database(kids: Record<string, Kid>, down: string | ((table: string, query: URLSearchParams) => boolean) = "", v2 = true,
  options: { beforeRead?: (table: string, query: URLSearchParams, signal?: AbortSignal) => void | Promise<void>; onClient?: (db: ReturnType<typeof createClient<Database>>) => void } = {}) {
  const asked: string[] = [];
  let budget: AbortSignal | undefined;
  const own = Object.entries(kids);
  const tables: Record<string, Record<string, unknown>[]> = {
    bank_levels: [{ id: "level-2", status: "draft" }],
    children: own.map(([id]) => ({ id, parent_id: FAMILY })),
    workbook_v2_allocations: own.flatMap(([child_id, k]) => (k.reserved ? [{ child_id }] : [])),
    child_bank_state: own.flatMap(([child_id, k]) => (k.start ? [{ child_id, parent_id: FAMILY }] : [])),
    assessment_v2_attempts: own.flatMap(([child_id, k]) => (k.tests ?? []).map(({ id, at, result, outcome = null, parent = FAMILY }) => ({
      id: id ?? `${child_id}-${at}`, child_id, parent_id: parent, status: "completed", completed_at: at, result, start_outcome: outcome, committed_start: outcome && outcome === "written" }))),
    workbooks: own.flatMap(([child_id, k]) => (k.books ?? []).map((book) => ({ id: "w", child_id, parent_id: FAMILY, ...book }))),
    card_setups: own.flatMap(([child_id, k]) => (k.card ? [{ child_id, card_saved_at: "2026-12-01" }] : [])),
  };
  const db = createClient<Database>("https://db.example.invalid", "test", { db: { retry: false }, auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input)), table = url.pathname.split("/").at(-1)!;
    await options.beforeRead?.(table, url.searchParams, budget);
    const fails = typeof down === "function" ? down(table, url.searchParams) : table === down;
    if (url.pathname.endsWith("/rpc/is_v2_family") && init?.method === "GET" && url.searchParams.get("p") === FAMILY) {
      asked.push(table);
      return fails ? Response.json({ message: "down" }, { status: 500 }) : Response.json(v2);
    }
    if ((init?.method ?? "GET") !== "GET" || !(table in tables)) throw new Error(`the staff line may only read: ${init?.method} ${url.pathname}`);
    asked.push(table);
    if (fails) return Response.json({ message: "down" }, { status: 500 });
    let rows = tables[table];
    for (const [key, value] of url.searchParams) {
      if (value.startsWith("eq.")) rows = rows.filter((r) => r[key] === value.slice(3));
      else if (value.startsWith("neq.")) rows = rows.filter((r) => r[key] !== value.slice(4));
      else if (value.startsWith("in.(")) rows = rows.filter((r) => value.slice(4, -1).split(",").includes(String(r[key])));
    }
    const order = url.searchParams.get("order")?.split(",") ?? [];
    rows = [...rows].sort((a, b) => {
      for (const key of order) {
        const [column, direction] = key.split(".");
        const comparison = String(a[column]).localeCompare(String(b[column]));
        if (comparison) return direction === "desc" ? -comparison : comparison;
      }
      return 0;
    });
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? rows.length);
    return Response.json(rows.slice(offset, offset + limit));
  } } });
  options.onClient?.(db);
  vi.spyOn(auth, "adminClient").mockImplementation((signal) => {
    budget = signal;
    return db;
  });
  return asked;
}
const OLD = "2026-12-01T10:00:00+00:00", NEW = "2026-12-10T10:00:00+00:00";

describe("which test the line follows", () => {
  it("a saved start: the test that set it, so a retake neither clears nor raises the line", async () => {
    database({ [KID]: { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "written" }, { at: NEW, result: PLACED, outcome: "has-start" }] },
      [OTHER]: { start: true, tests: [{ at: OLD, result: PLACED, outcome: "written" }, { at: NEW, result: CHILD_380, outcome: "has-start" }] } });
    expect([...(await startChecks([KID, OTHER, KID])).checks]).toEqual([[KID, "check"]]);
  });
  it("a saved start that no test set: nothing", async () => {
    database({ [KID]: { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "has-start" }] }, [OTHER]: { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }] } });
    expect([...(await startChecks([KID, OTHER])).checks]).toEqual([]);
  });
  it("goes once staff set the start of a child whose test left none", async () => {
    const tests = [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }];
    database({ [KID]: { tests } }); expect(await startCheck(KID)).toBe("check");
    database({ [KID]: { tests, start: true } }); expect(await startCheck(KID)).toBeNull();
  });
  it("no saved start: the test Prepare saves the start from, whichever order the two tests came in", async () => {
    const at = (result: typeof CHILD_380 | typeof PLACED) => result.start!.topicId;
    for (const [first, second, shows] of [[CHILD_380, PLACED, "check"], [PLACED, CHILD_380, null]] as const) {
      expect(at(first)).not.toBe(at(second));
      const store = memoryWorkbookStartStore(), asked: string[] = [];
      store.testFamilies.add(FAMILY);
      const attempts = [["first", first], ["second", second]].map(([id, result]) => ({ id: id as string, result: result as typeof CHILD_380, outcome: "not-test-family" as const }));
      for (const { id, result } of attempts) store.attempts.set(id, { completed: true, childId: KID, parentId: FAMILY, result, decision: { committed: false, outcome: "not-test-family" } });
      await placementStart({ ...store, commit: async (id, sheet) => { asked.push(id); return store.commit(id, sheet); } }, attempts, async () => ({ v1: false, v2: false }));
      expect(asked).toEqual(["first"]);
      database({ [KID]: { tests: [{ id: "first", at: OLD, result: first, outcome: "not-test-family" }, { id: "second", at: NEW, result: second, outcome: "not-test-family" }] } });
      expect(await startCheck(KID)).toBe(shows);
    }
  });
  it("follows Prepare on older books: none while one is open, the test again once it is voided", async () => {
    const tests = [{ at: OLD, result: CHILD_380, outcome: "v1-child" }];
    database({ [KID]: { tests, books: [{ generator: "v1", status: "approved" }] } }); expect(await startCheck(KID)).toBeNull();
    database({ [KID]: { tests, books: [{ generator: "v1", status: "voided" }] } }); expect(await startCheck(KID)).toBe("check");
  });
  it("says nothing with no finished test, one Prepare can't use yet, an ordinary early sign or a top-level pass", async () => {
    database({}); expect(await startCheck(KID)).toBeNull();
    database({ [KID]: { tests: [{ at: OLD, result: CHILD_380 }] } }); expect(await startCheck(KID)).toBeNull();
    for (const result of [ORDINARY_EARLY, TOP_PASS]) {
      database({ [KID]: { start: true, tests: [{ at: OLD, result, outcome: "written" }] } }); expect(await startCheck(KID)).toBeNull();
    }
  });
  it("goes once the first workbook is reserved", async () => {
    for (const kid of [{ start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "written" }] }, { tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }] }]) {
      database({ [KID]: kid }); expect(await startCheck(KID)).toBe("check");
      database({ [KID]: { ...kid, reserved: true } }); expect(await startCheck(KID)).toBeNull();
    }
  });
  it("reads only the tests under the child's current parent, as Prepare does", async () => {
    database({ [KID]: { tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family", parent: "another-parent" }, { at: NEW, result: PLACED, outcome: "not-test-family" }] } });
    expect(await startCheck(KID)).toBeNull();
    database({ [KID]: { tests: [{ at: OLD, result: PLACED, outcome: "not-test-family", parent: "another-parent" }, { at: NEW, result: CHILD_380, outcome: "not-test-family" }] } });
    expect(await startCheck(KID)).toBe("check");
  });
  it("one child whose test cannot be read never marks another", async () => {
    const good = { tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }] }, fine = { tests: [{ at: OLD, result: PLACED, outcome: "not-test-family" }] };
    database({ bad: { tests: [{ at: OLD, result: CHILD_380, outcome: "an outcome this code does not know" }] }, [KID]: good, [OTHER]: fine });
    expect([...(await startChecks(["bad", KID, OTHER])).checks].sort()).toEqual([[KID, "check"], ["bad", "unread"]]);
  });
  it("logs a malformed no-start attempt and marks only that child unread", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    database({
      [KID]: { tests: [{ at: OLD, result: {}, outcome: "not-test-family" }] },
      [OTHER]: { tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }] },
    });
    expect((await startChecks([KID, OTHER])).checks).toEqual(new Map([[KID, "unread"], [OTHER, "check"]]));
    expect(log.mock.calls).toEqual([["[admin] start check malformed assessment result"]]);
  });
  it("log labels distinguish a route lookup failure from malformed assessment data", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    database({ [KID]: { tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }] } }, "is_v2_family");
    expect(await startCheck(KID)).toBe("unread");
    expect(log.mock.calls).toEqual([["[admin] start check read failed"]]);
  });
  it("uses the first 50 attempts without a saved start and looks up a saved start through all history", async () => {
    const clear = { result: { status: "clear", start: null }, outcome: "clear" };
    const older = Array.from({ length: 49 }, (_, i) => ({
      ...clear, id: `old-${String(i).padStart(2, "0")}`, at: OLD,
    })).reverse();
    const cutoff = { ...clear, id: "a-tied", at: NEW };
    const warning = { id: "b-tied", at: NEW, result: CHILD_380, outcome: "not-test-family" };
    const orders: (string | null)[] = [];
    const captureOrder = (table: string, query: URLSearchParams) => {
      if (table === "assessment_v2_attempts") orders.push(query.get("order"));
      return false;
    };
    database({ [KID]: { tests: [warning, ...older, cutoff] } }, captureOrder);
    expect(await startCheck(KID)).toBeNull();
    database({ [KID]: { tests: [cutoff, ...older, { ...warning, id: "0-tied" }] } }, captureOrder);
    expect(await startCheck(KID)).toBe("check");
    database({ [KID]: { start: true, tests: [{ ...warning, outcome: "written" }, ...older, cutoff] } });
    expect(await startCheck(KID)).toBe("check");
    expect(orders).toEqual([
      "completed_at.asc,id.asc", "completed_at.asc,id.asc", "completed_at.desc.nullslast,id.desc",
    ]);
  });
  it("predicts a start only when v2 Prepare is enabled for that family", async () => {
    const kids = { [KID]: { tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }] } };
    database(kids, "", false);
    expect(await startCheck(KID)).toBeNull();
    vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "");
    database(kids);
    expect(await startCheck(KID)).toBeNull();
  });
  it("leaves the fallback silent when Prepare refuses the same newer below-live placement", async () => {
    const tests = [
      { at: OLD, result: CHILD_380, outcome: "not-test-family" },
      { at: NEW, result: { status: "placed", start: { levelId: "level-2", topicId: "2-4" } }, outcome: null },
    ];
    const store = memoryPublishStore({ children: [{ id: KID, parentId: FAMILY }], testParents: [FAMILY] });
    let source!: ReturnType<typeof nextBookSource>;
    database({ [KID]: { tests } }, "", true, { onClient: (db) => { source = nextBookSource(db); } });
    const placement = vi.spyOn(source, "placement");
    const result = await makeBook({
      enabled: true, job: deps(store, memoryFiles()), source,
      report: vi.fn(), notices: { scanCoverage: async () => "noted" },
    }, KID);
    expect(makeBookAnswer(result)).toMatchObject({ status: 409, body: { ok: false, reason: "placed-lower" } });
    expect(placement).not.toHaveBeenCalled();
    expect(store.tables.allocations).toHaveLength(0);
    expect(await startCheck(KID)).toBeNull();
    database({ [KID]: { start: true, tests: [{ ...tests[0], outcome: "written" }, tests[1]] } });
    expect(await startCheck(KID)).toBe("check");
    database({ [KID]: { reserved: true, tests } });
    expect(await startCheck(KID)).toBeNull();
  });
  it.each(["group", "child"] as const)("uses one page budget when a %s read is cancelled mid-page", async (scope) => {
    vi.useFakeTimers();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ids = Array.from({ length: 201 }, (_, i) => `kid-${i}`);
    const [verified, malformed, failed] = ids;
    const cancelled = ids[100], anotherVerified = ids[101], untouched = ids[200];
    const saved = { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "written" }] };
    let blocked = false;
    const groups: string[] = [];
    database({
      [verified]: saved,
      [malformed]: { tests: [{ at: OLD, result: {}, outcome: "not-test-family" }] },
      [failed]: { tests: [{ at: OLD, result: CHILD_380, outcome: "not-test-family" }] },
      [cancelled]: { tests: [{ at: OLD, result: CHILD_380, outcome: "v1-child" }] },
      [anotherVerified]: saved, [untouched]: saved,
    }, "is_v2_family", true, { beforeRead: async (table, query, signal) => {
      const group = query.get("child_id");
      if (table === "workbook_v2_allocations" && group) groups.push(group);
      if (table === "assessment_v2_attempts" && group?.startsWith(`in.(${verified},`)) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1000));
      }
      const shouldBlock = scope === "group"
        ? table === "assessment_v2_attempts" && group?.startsWith(`in.(${cancelled},`)
        : table === "workbooks" && group === `eq.${cancelled}`;
      if (shouldBlock) {
        blocked = true;
        await new Promise<void>((_resolve, reject) => {
          signal!.addEventListener("abort", () => reject(signal!.reason), { once: true });
        });
      }
    } });
    const books = ids.map((childId) => ({
      childId, parentId: FAMILY, child: childId, family: "Made-up family", test: false, number: 1,
      stage: "none" as const, at: OLD, tries: [],
    }));
    const result = booksWithStartChecks(books);
    await vi.advanceTimersByTimeAsync(4999);
    expect(blocked).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    const expected = new Map([[verified, "check"], [malformed, "unread"], [failed, "unread"]]);
    if (scope === "child") expected.set(anotherVerified, "check");
    const checked = await result;
    expect(checked.startChecksTimedOut).toBe(true);
    expect(new Map(checked.books.flatMap(({ childId, startCheck: check }) => check ? [[childId, check] as const] : []))).toEqual(expected);
    const board = text(renderToStaticMarkup(createElement(ProductionBoard, { ...checked, now, runner: "mac" })));
    expect(board.split(TIMEOUT)).toHaveLength(2);
    expect(board).toContain(LINE);
    expect(board.indexOf(TIMEOUT)).toBeLessThan(board.indexOf(LINE));
    expect(board.split(UNREAD)).toHaveLength(3);
    expect(timeout.mock.calls).toEqual([[5000]]);
    expect(groups).toEqual([`in.(${ids.slice(0, 100).join(",")})`, `in.(${ids.slice(100, 200).join(",")})`]);
    expect(log.mock.calls.map(([message]) => message).sort()).toEqual([
      "[admin] start check malformed assessment result", "[admin] start check read failed",
    ]);
  });
  it("keeps successful reads when an assessment query for a later chunk fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const ids = Array.from({ length: 100 }, (_, i) => `kid-${i}`);
    const kid = { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "written" }] };
    database({ [ids[0]]: kid, [OTHER]: kid }, (table, query) =>
      table === "assessment_v2_attempts" && query.get("child_id") === `in.(${OTHER})`);
    expect(await startChecks([...ids, OTHER])).toEqual({
      checks: new Map([[ids[0], "check"], [OTHER, "unread"]]), timedOut: false,
    });
  });
  it("reads many children in four requests", async () => {
    const asked = database(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`kid-${i}`, { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "written" }] }])));
    expect((await startChecks(Array.from({ length: 60 }, (_, i) => `kid-${i}`))).checks.size).toBe(60);
    expect(asked.sort()).toEqual(["assessment_v2_attempts", "child_bank_state", "children", "workbook_v2_allocations"]);
  });
  it("says so when a read fails or the test is damaged, and never throws", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const table of ["children", "child_bank_state", "assessment_v2_attempts", "workbook_v2_allocations"]) { database({ [KID]: {} }, table); expect(await startCheck(KID), table).toBe("unread"); }
    expect(log.mock.calls.flat().join(" ")).not.toContain(KID);
    for (const broken of [{ status: "early-sign" }, { ...CHILD_380, topicStates: undefined }, { ...CHILD_380, topicStates: [null] }, { ...CHILD_380, topicStates: [{ topicId: "?", verdict: false }] }, {}]) {
      database({ [KID]: { start: true, tests: [{ at: OLD, result: broken, outcome: "written" }] } }); expect(await startCheck(KID), JSON.stringify(broken)).toBe("unread");
    }
    vi.spyOn(auth, "adminClient").mockReturnValue(null); expect(await startCheck(KID)).toBe("unread");
  });
});

describe("the line beside the button", () => {
  const books = () => buildBooks({ runs: [], workbooks: [], deliveries: [], plans: [], cards: [{ childId: KID, parentId: FAMILY, savedAt: "2026-12-16T20:00:00.000Z" }],
    children: [{ id: KID, parentId: FAMILY, firstName: "Remi" }], parents: [{ id: FAMILY, name: "Made-up family" }], tests: { show: true, isTest: () => false } }, now);
  const head = (check: StartCheck) => text(renderToStaticMarkup(createElement(ChildHead, { book: null, childId: KID, child: "Remi", runner: "mac", now, restart: null, startCheck: check, facts: [] })));
  it("uses the approved words, or says the test could not be read, or nothing", () => {
    expect(text(renderToStaticMarkup(createElement(StartCheckNote, { check: "check" }))).trim()).toBe(LINE);
    expect(text(renderToStaticMarkup(createElement(StartCheckNote, { check: "unread" }))).trim()).toBe(UNREAD);
    expect(renderToStaticMarkup(createElement(StartCheckNote, { check: null }))).toBe("");
  });
  it("shows on the child's page and leaves the button on", () => {
    expect(head("check")).toContain(LINE);
    expect(head("check")).toContain("Prepare next workbook");
    expect(head(null)).not.toContain("ran out of questions");
    expect(renderToStaticMarkup(createElement(ChildHead, { book: null, childId: KID, child: "Remi", runner: "mac", now, restart: null, startCheck: "check", facts: [] }))).not.toContain("disabled");
  });
  it("suppresses the notice after reservation even if another assessment read fails, and leaves Prepare available", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const asked = database({ [KID]: { reserved: true }, [OTHER]: {} }, "assessment_v2_attempts");
    const { checks } = await startChecks([KID, OTHER]);
    expect(asked).toContain("assessment_v2_attempts");
    expect(checks).toEqual(new Map([[OTHER, "unread"]]));
    const markup = head(checks.get(KID) ?? null);
    expect(markup).not.toContain(UNREAD);
    expect(markup).not.toContain(LINE);
    expect(markup).toContain("Prepare next workbook");
  });
  it("shows on Production for a child with no workbook yet, and only there", async () => {
    database({ [KID]: { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "written" }] } });
    const checked = await booksWithStartChecks(books());
    const board = text(renderToStaticMarkup(createElement(ProductionBoard, { ...checked, now, runner: "mac" })));
    expect(board).toContain(LINE);
    expect(board).not.toContain(TIMEOUT);
    expect(board).toContain("Prepare workbook");
    expect(renderToStaticMarkup(createElement(BookAction, { book: checked.books[0], runner: "mac" }))).not.toContain("disabled");
    const made = books().map((book) => ({ ...book, stage: "approved" as const }));
    expect(withStartChecks(made, new Map([[KID, "check"]]))[0].startCheck).toBeUndefined();
  });
  it("keeps an unread result from a genuine query error without the timeout note", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    database({ [KID]: {} }, "assessment_v2_attempts");
    const checked = await booksWithStartChecks(books());
    const board = text(renderToStaticMarkup(createElement(ProductionBoard, { ...checked, now, runner: "mac" })));
    expect(board).toContain(UNREAD);
    expect(board).not.toContain(TIMEOUT);
  });
  it("shows no timeout note if the page timer fires after the reads completed", async () => {
    vi.useFakeTimers();
    const budget = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      setTimeout(() => budget.abort(), ms);
      return budget.signal;
    });
    database({ [KID]: { start: true, tests: [{ at: OLD, result: CHILD_380, outcome: "written" }] } });
    const checked = await booksWithStartChecks(books());
    await vi.advanceTimersByTimeAsync(5000);
    expect(budget.signal.aborted).toBe(true);
    const board = text(renderToStaticMarkup(createElement(ProductionBoard, { ...checked, now, runner: "mac" })));
    expect(board).toContain(LINE);
    expect(board).not.toContain(TIMEOUT);
  });
  it("reads nothing when every child has a workbook", async () => {
    const asked = database({});
    const checked = await booksWithStartChecks(books().map((book) => ({ ...book, stage: "approved" as const })));
    const board = text(renderToStaticMarkup(createElement(ProductionBoard, { ...checked, now, runner: "mac" })));
    expect(asked).toEqual([]);
    expect(board).not.toContain(TIMEOUT);
  });
});

describe("parents never get it", () => {
  it("only admin files hold the words or import the check", () => {
    const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    const found = files.filter((f) => /ran out of questions before it found|admin-start-check/.test(readFileSync(join("src", f), "utf8")));
    expect(found.length).toBeGreaterThan(3);
    for (const f of found) expect(f.replaceAll("\\", "/")).toMatch(/^(app\/\(product\)\/admin\/|components\/admin-|lib\/admin-)/);
  });
});
