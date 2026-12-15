import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";

// Assessment > Placement check (UNI-334): the loader against a fake database that answers the way PostgREST does. Test
// and team families are left out of the rows as they are read and again in the comparison, so a test family's rows
// never reach a count, a child row or a question, even when the database hands them back. The team list must contain
// the signed-in admin, or the page refuses to load.

const state = vi.hoisted(() => ({ service: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase-admin", () => ({ adminClient: () => state.service }));
afterEach(() => { state.service = null; vi.restoreAllMocks(); });

const { loadPlacementCheck, readExcludedParentIds, readPlacementCheckInput } = await import("@/lib/admin-placement-check-server");

const REAL = "33333333-3333-4333-8333-333333333333";
const TEST = "11111111-1111-4111-8111-111111111111";
const TEAM = "22222222-2222-4222-8222-222222222222";
const REAL_CHILD = "44444444-4444-4444-8444-444444444444";
const TEST_CHILD = "55555555-5555-4555-8555-555555555555";
const TEAM_CHILD = "66666666-6666-4666-8666-666666666666";

type Rows = Record<string, Record<string, unknown>[]>;
interface Request { name: string; params: URLSearchParams; url: string }

/**
 * A Supabase client whose every request answers with the rows of its table or function, ignoring every filter but the
 * page (offset and limit), as PostgREST pages a response. `fail` names tables or functions that answer with an error.
 */
function fakeDb(rows: Rows, requests: Request[] = [], fail: string[] = []) {
  return createClient("https://db.example.invalid", "test", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input) => {
    const url = new URL(String(input));
    const name = url.pathname.split("/").at(-1)!;
    requests.push({ name, params: url.searchParams, url: url.toString() });
    if (fail.includes(name)) return Response.json({ message: "boom", code: "XX000" }, { status: 500 });
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : Infinity;
    return Response.json((rows[name] ?? []).slice(offset, offset + limit));
  } } });
}

const sheetIdsOf = (child: string) => ["s1", "s2", "s3", "s4"].map((s) => `${child}-${s}`);
const PINS = [{ levelId: "lvl-3", levelName: "3", position: 3, snapshotId: "snap-3-test", snapshotName: "level-3-test-v1", version: 1, contentHash: "h" }];

/** Four Week 1 sheets per child: the real child masters 3 (75%), the test child 4 (100%), the team child none (0%). */
function family(parent: string, child: string, mastered: number, name: string): Rows {
  const book = `wb-${child}`;
  const sheetIds = sheetIdsOf(child);
  return {
    assessment_v2_attempts: [{
      id: `att-${child}`, parent_id: parent, child_id: child, completed_at: "2026-11-20T10:00:00.000Z", report_only: false, committed_start: true,
      start: { levelId: "lvl-3", topicId: "3-4" }, working: "3", pins: PINS,
    }],
    assessment_v2_answers: [
      { id: `ans1-${child}`, attempt_id: `att-${child}`, question_id: "q-topic-a", level_id: "lvl-3", topic_id: "3-4", right: false },
      { id: `ans2-${child}`, attempt_id: `att-${child}`, question_id: "q-topic-b", level_id: "lvl-3", topic_id: "3-5", right: true },
    ],
    admin_children: [{ id: child, parent_id: parent, first_name: name }],
    workbooks: [{ id: book, parent_id: parent, child_id: child, created_at: "2026-11-22T10:00:00.000Z" }],
    workbook_sheets: sheetIds.map((sheet_id, i) => ({ id: `ws-${sheet_id}`, workbook_id: book, parent_id: parent, child_id: child, sheet_id, attempt: 1, day: i + 1, snapshot_id: "level-3-v1" })),
    child_sheet_results: sheetIds.map((sheet_id, i) => ({ id: `r-${sheet_id}`, workbook_id: book, parent_id: parent, child_id: child, sheet_id, attempt: 1, result: i < mastered ? "mastered" : "repeat" })),
  };
}

function merge(...parts: Rows[]): Rows {
  const out: Rows = {};
  for (const part of parts) for (const [name, rows] of Object.entries(part)) out[name] = [...(out[name] ?? []), ...rows];
  return out;
}

/**
 * The frozen topics. The book's snapshot (level-3-v1) has topic-a as 3-4 (sheets s1, s2) and topic-b as 3-5 (s3, s4);
 * the test's pinned snapshot (level-3-test-v1) has the same codes unless `swapped`, where a freeze renumbered them.
 */
function topics(children: string[], swapped = false): Rows {
  const sheets = (pick: number[]) => children.flatMap((c) => pick.map((i) => sheetIdsOf(c)[i]));
  return {
    bank_snapshots: [{ id: "snap-3", name: "level-3-v1", level_id: "lvl-3" }],
    bank_snapshot_items: [
      { snapshot_id: "snap-3", key: "topic-a", code: "3-4", sheets: sheets([0, 1]) },
      { snapshot_id: "snap-3", key: "topic-b", code: "3-5", sheets: sheets([2, 3]) },
      { snapshot_id: "snap-3-test", key: "topic-a", code: swapped ? "3-5" : "3-4", sheets: [] },
      { snapshot_id: "snap-3-test", key: "topic-b", code: swapped ? "3-4" : "3-5", sheets: [] },
    ],
  };
}

const all = (): Rows => merge(
  family(REAL, REAL_CHILD, 3, "Real child"),
  family(TEST, TEST_CHILD, 4, "Test child"),
  family(TEAM, TEAM_CHILD, 0, "Team child"),
  topics([REAL_CHILD, TEST_CHILD, TEAM_CHILD]),
  { admin_team_ids: [TEAM] as never, test_accounts: [{ parent_id: TEST }] },
);

const session = (db: ReturnType<typeof fakeDb>, userId = TEAM) => ({ db, userId, email: "admin@example.invalid" }) as AdminSession;
const inList = (r: Request | undefined, column: string) => (r?.params.get(column) ?? "").replace(/^in\.\(|\)$/g, "").split(",").filter(Boolean);

describe("the placement check loader", () => {
  it("leaves a test_accounts family and an admin_team_ids() family out of counts, child rows and questions", async () => {
    const requests: Request[] = [];
    const db = fakeDb(all(), requests);
    state.service = db;
    const load = await loadPlacementCheck(session(db));
    if (!load.ok) throw new Error("expected a check");
    const { check } = load;
    expect(check.totals).toEqual({ children: 1, started_right: 1, too_high: 0, too_low: 0, pending: 0 });
    expect(check.children.map((c) => [c.name, c.percent, c.band])).toEqual([["Real child", 75, "started_right"]]);
    expect(check.levels).toEqual([{ levelId: "lvl-3", label: "Level 3", started_right: 1, too_high: 0, too_low: 0, pending: 0, total: 1 }]);
    // Topic a: 2 of 2 mastered (breezed), answered wrong. Topic b: 1 of 2 mastered (struggled), answered right.
    expect(check.questions).toEqual([
      { questionId: "q-topic-a", levelId: "lvl-3", topicId: "3-4", topicKey: "topic-a", compared: 1, disagreements: 1, wrongButBreezed: 1, rightButStruggled: 0, rate: 100 },
      { questionId: "q-topic-b", levelId: "lvl-3", topicId: "3-5", topicKey: "topic-b", compared: 1, disagreements: 1, wrongButBreezed: 0, rightButStruggled: 1, rate: 100 },
    ]);

    // Only committed, non-report-only attempts are read; no left-out id goes into a request.
    const attempts = requests.find((r) => r.name === "assessment_v2_attempts")!;
    expect(attempts.params.get("status")).toBe("eq.completed");
    expect(attempts.params.get("committed_start")).toBe("eq.true");
    expect(attempts.params.get("report_only")).toBe("eq.false");
    expect(requests.some((r) => r.url.includes(TEST) || r.url.includes(TEAM))).toBe(false);
    // Week 1 only: first tries of days 1 to 5.
    const sheets = requests.find((r) => r.name === "workbook_sheets")!;
    expect(sheets.params.get("attempt")).toBe("eq.1");
    expect(sheets.params.get("day")).toBe("lte.5");
    // Question words are never read.
    const answers = requests.find((r) => r.name === "assessment_v2_answers")!;
    expect(answers.params.get("select")).toBe("id,attempt_id,question_id,level_id,topic_id,right");
  });

  it("gives a clean empty check on day 1 and stops after the first read", async () => {
    const requests: Request[] = [];
    const db = fakeDb({ admin_team_ids: [TEAM] as never, test_accounts: [] }, requests);
    state.service = db;
    const load = await loadPlacementCheck(session(db));
    expect(load).toEqual({ ok: true, check: expect.objectContaining({ totals: { children: 0, started_right: 0, too_high: 0, too_low: 0, pending: 0 }, levels: [], children: [], questions: [] }) });
    expect(requests.map((r) => r.name).sort()).toEqual(["admin_team_ids", "assessment_v2_attempts", "test_accounts"]);
  });

  it("says unavailable without the secret key, and reads nothing", async () => {
    const requests: Request[] = [];
    const db = fakeDb(all(), requests);
    state.service = null;
    expect(await loadPlacementCheck(session(db))).toEqual({ ok: false, reason: "unavailable" });
    expect(requests).toEqual([]);
  });

  it("drops a test family's rows that the database hands back", async () => {
    const db = fakeDb(all());
    const input = await readPlacementCheckInput({ session: db, service: db }, [TEST, TEAM]);
    expect(new Set(input.attempts.map((a) => a.parentId))).toEqual(new Set([REAL]));
    expect(new Set(input.children.map((c) => c.parentId))).toEqual(new Set([REAL]));
    expect(new Set([...input.workbooks, ...input.sheets, ...input.results].map((r) => r.parentId))).toEqual(new Set([REAL]));
    expect(new Set(input.answers.map((a) => a.attemptId))).toEqual(new Set([`att-${REAL_CHILD}`]));
    expect(input.sheetTopics.filter((t) => t.sheetId.startsWith(REAL_CHILD))).toEqual([
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s1`, levelId: "lvl-3", topicId: "3-4", topicKey: "topic-a" },
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s2`, levelId: "lvl-3", topicId: "3-4", topicKey: "topic-a" },
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s3`, levelId: "lvl-3", topicId: "3-5", topicKey: "topic-b" },
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s4`, levelId: "lvl-3", topicId: "3-5", topicKey: "topic-b" },
    ]);
  });
});

describe("the team family list fails closed", () => {
  it("refuses to load when admin_team_ids() comes back empty, before reading any family row", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const requests: Request[] = [];
    const db = fakeDb({ ...all(), admin_team_ids: [] }, requests);
    state.service = db;
    expect(await loadPlacementCheck(session(db))).toEqual({ ok: false, reason: "exclusions_unverified" });
    expect(requests.map((r) => r.name).sort()).toEqual(["admin_team_ids", "test_accounts"]);
  });

  it("refuses to load when admin_team_ids() leaves out the signed-in admin", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = fakeDb({ ...all(), admin_team_ids: ["77777777-7777-4777-8777-777777777777"] as never });
    state.service = db;
    expect(await loadPlacementCheck(session(db, TEAM))).toEqual({ ok: false, reason: "exclusions_unverified" });
  });

  it("throws (the error page) when admin_team_ids() or test_accounts fails, and never builds a check", async () => {
    for (const broken of ["admin_team_ids", "test_accounts"]) {
      const requests: Request[] = [];
      const db = fakeDb(all(), requests, [broken]);
      state.service = db;
      await expect(loadPlacementCheck(session(db))).rejects.toThrow(/placement-check/);
      expect(requests.some((r) => r.name === "assessment_v2_attempts")).toBe(false);
    }
  });

  it("reads every page of the team and test lists", async () => {
    const marked = Array.from({ length: 1234 }, (_, i) => ({ parent_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` }));
    const db = fakeDb({ admin_team_ids: [TEAM] as never, test_accounts: marked });
    const excluded = await readExcludedParentIds(session(db));
    expect(excluded.ok && excluded.ids.length).toBe(1235);
  });
});

describe("a large exclusion set", () => {
  it("keeps more than 500 left-out families out without a not-in filter or a long URL", async () => {
    const marked = Array.from({ length: 600 }, (_, i) => ({ parent_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` }));
    const requests: Request[] = [];
    const db = fakeDb({ ...all(), test_accounts: [{ parent_id: TEST }, ...marked] }, requests);
    state.service = db;
    const load = await loadPlacementCheck(session(db));
    if (!load.ok) throw new Error("expected a check");
    expect(load.check.children.map((c) => c.childId)).toEqual([REAL_CHILD]);
    expect(requests.some((r) => r.params.toString().includes("not.in"))).toBe(false);
    expect(Math.max(...requests.map((r) => r.url.length))).toBeLessThan(8_000);
  });
});

describe("answers are read only for attributed attempts", () => {
  const UNLINKED_CHILD = "88888888-8888-4888-8888-888888888888";
  const LATE_CHILD = "99999999-9999-4999-8999-999999999999";
  const WAITING_CHILD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  it("reads answers and Week 1 sheets for the linked attempt and book only", async () => {
    const rows = merge(
      family(REAL, REAL_CHILD, 3, "Real child"),
      family(TEST, TEST_CHILD, 4, "Test child"),
      // Its book has no committed attempt (the database hands the attempt back anyway): unlinked.
      family(REAL, UNLINKED_CHILD, 4, "Unlinked"),
      // Its committed attempt finished after the book was made: unlinked.
      family(REAL, LATE_CHILD, 4, "Late"),
      // A committed start with no Workbook 1 yet: waiting, no answers needed.
      { ...family(REAL, WAITING_CHILD, 0, "Waiting"), workbooks: [], workbook_sheets: [], child_sheet_results: [] },
      topics([REAL_CHILD, TEST_CHILD, UNLINKED_CHILD, LATE_CHILD]),
      { admin_team_ids: [TEAM] as never, test_accounts: [{ parent_id: TEST }] },
    );
    rows.assessment_v2_attempts = rows.assessment_v2_attempts.map((a) => (a.child_id === UNLINKED_CHILD ? { ...a, committed_start: null }
      : a.child_id === LATE_CHILD ? { ...a, completed_at: "2026-11-23T10:00:00.000Z" } : a));
    const requests: Request[] = [];
    const db = fakeDb(rows, requests);
    state.service = db;
    const load = await loadPlacementCheck(session(db));
    if (!load.ok) throw new Error("expected a check");

    const answerReads = requests.filter((r) => r.name === "assessment_v2_answers");
    expect(answerReads.flatMap((r) => inList(r, "attempt_id"))).toEqual([`att-${REAL_CHILD}`]);
    for (const table of ["workbook_sheets", "child_sheet_results"]) {
      expect(requests.filter((r) => r.name === table).flatMap((r) => inList(r, "workbook_id"))).toEqual([`wb-${REAL_CHILD}`]);
    }
    expect(load.check.children.map((c) => [c.childId, c.band])).toEqual([[REAL_CHILD, "started_right"], [WAITING_CHILD, "pending"]]);
    expect(load.check.questions.map((q) => q.compared)).toEqual([1, 1]);
  });

  it("matches answers to Week 1 sheets by the stable topic id when a freeze renumbered the topics", async () => {
    // The test's pinned snapshot calls topic-a 3-5 and topic-b 3-4: answers carry those codes.
    const rows = merge(family(REAL, REAL_CHILD, 3, "Real child"), topics([REAL_CHILD], true), { admin_team_ids: [TEAM] as never, test_accounts: [] });
    rows.assessment_v2_answers = [
      { id: "a1", attempt_id: `att-${REAL_CHILD}`, question_id: "q-topic-a", level_id: "lvl-3", topic_id: "3-5", right: false },
      { id: "a2", attempt_id: `att-${REAL_CHILD}`, question_id: "q-topic-b", level_id: "lvl-3", topic_id: "3-4", right: true },
    ];
    const db = fakeDb(rows);
    state.service = db;
    const load = await loadPlacementCheck(session(db));
    if (!load.ok) throw new Error("expected a check");
    // Same disagreements as with unchanged codes: wrong on breezed topic-a, right on struggled topic-b.
    expect(load.check.questions).toEqual([
      expect.objectContaining({ questionId: "q-topic-b", topicKey: "topic-b", topicId: "3-4", wrongButBreezed: 0, rightButStruggled: 1 }),
      expect.objectContaining({ questionId: "q-topic-a", topicKey: "topic-a", topicId: "3-5", wrongButBreezed: 1, rightButStruggled: 0 }),
    ]);
  });
});
