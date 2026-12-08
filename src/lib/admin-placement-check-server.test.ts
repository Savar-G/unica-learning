import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";

// Families > Placement check (UNI-334): the loader against a fake database that answers the way PostgREST does. Test
// and team families are left out of the reads and again in the comparison, so a test family's rows never reach a count,
// a child row or a question, even when the database hands them back.

const state = vi.hoisted(() => ({ service: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase-admin", () => ({ adminClient: () => state.service }));
afterEach(() => { state.service = null; });

const { loadPlacementCheck, readPlacementCheckInput } = await import("@/lib/admin-placement-check-server");

const REAL = "33333333-3333-4333-8333-333333333333";
const TEST = "11111111-1111-4111-8111-111111111111";
const TEAM = "22222222-2222-4222-8222-222222222222";
const REAL_CHILD = "44444444-4444-4444-8444-444444444444";
const TEST_CHILD = "55555555-5555-4555-8555-555555555555";
const TEAM_CHILD = "66666666-6666-4666-8666-666666666666";

type Rows = Record<string, Record<string, unknown>[]>;
interface Request { name: string; params: URLSearchParams }

/** A Supabase client whose every request answers with the rows of its table or function, ignoring every filter. */
function fakeDb(rows: Rows, requests: Request[] = []) {
  return createClient("https://db.example.invalid", "test", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input) => {
    const url = new URL(String(input));
    const name = url.pathname.split("/").at(-1)!;
    requests.push({ name, params: url.searchParams });
    return Response.json(rows[name] ?? []);
  } } });
}

/** Four Week 1 sheets per child: the real child masters 3 (75%), the test child 4 (100%), the team child none (0%). */
function family(parent: string, child: string, mastered: number, name: string): Rows {
  const book = `wb-${child}`;
  const sheetIds = ["s1", "s2", "s3", "s4"].map((s) => `${child}-${s}`);
  return {
    assessment_v2_attempts: [{ id: `att-${child}`, parent_id: parent, child_id: child, completed_at: "2026-11-20T10:00:00.000Z", start: { levelId: "lvl-3", topicId: "3-4" }, working: "3" }],
    assessment_v2_answers: [
      { id: `ans1-${child}`, attempt_id: `att-${child}`, question_id: "q-topic-3-4", level_id: "lvl-3", topic_id: "3-4", right: false },
      { id: `ans2-${child}`, attempt_id: `att-${child}`, question_id: "q-topic-3-5", level_id: "lvl-3", topic_id: "3-5", right: true },
    ],
    admin_children: [{ id: child, parent_id: parent, first_name: name }],
    workbooks: [{ id: book, parent_id: parent, child_id: child, created_at: "2026-11-22T10:00:00.000Z" }],
    workbook_sheets: sheetIds.map((sheet_id, i) => ({ id: `ws-${sheet_id}`, workbook_id: book, parent_id: parent, child_id: child, sheet_id, attempt: 1, day: i + 1, snapshot_id: "level-3-v1" })),
    child_sheet_results: sheetIds.map((sheet_id, i) => ({ id: `r-${sheet_id}`, workbook_id: book, parent_id: parent, child_id: child, sheet_id, attempt: 1, result: i < mastered ? "mastered" : "repeat" })),
    bank_snapshot_items: [
      { snapshot_id: "snap-3", key: `t34-${child}`, code: "3-4", sheets: sheetIds.slice(0, 2) },
      { snapshot_id: "snap-3", key: `t35-${child}`, code: "3-5", sheets: sheetIds.slice(2) },
    ],
  };
}

function merge(...parts: Rows[]): Rows {
  const out: Rows = {};
  for (const part of parts) for (const [name, rows] of Object.entries(part)) out[name] = [...(out[name] ?? []), ...rows];
  return out;
}

const all = (): Rows => merge(
  family(REAL, REAL_CHILD, 3, "Real child"),
  family(TEST, TEST_CHILD, 4, "Test child"),
  family(TEAM, TEAM_CHILD, 0, "Team child"),
  {
    bank_snapshots: [{ id: "snap-3", name: "level-3-v1", level_id: "lvl-3" }],
    admin_team_ids: [TEAM] as never,
    test_accounts: [{ parent_id: TEST }],
  },
);

const session = (db: ReturnType<typeof fakeDb>) => ({ db, userId: TEAM, email: "admin@example.invalid" }) as AdminSession;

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
    // Topic 3-4: 2 of 2 mastered (breezed), answered wrong. Topic 3-5: 1 of 2 mastered (struggled), answered right.
    expect(check.questions).toEqual([
      { questionId: "q-topic-3-4", levelId: "lvl-3", topicId: "3-4", compared: 1, disagreements: 1, wrongButBreezed: 1, rightButStruggled: 0, rate: 100 },
      { questionId: "q-topic-3-5", levelId: "lvl-3", topicId: "3-5", compared: 1, disagreements: 1, wrongButBreezed: 0, rightButStruggled: 1, rate: 100 },
    ]);

    // The attempts read itself asks the database to leave both families out.
    const attempts = requests.find((r) => r.name === "assessment_v2_attempts")!;
    expect(attempts.params.getAll("parent_id")).toContain(`not.in.(${[TEST, TEAM].sort().join(",")})`);
    expect(attempts.params.get("status")).toBe("eq.completed");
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
    expect(input.sheetTopics.filter((t) => t.sheetId.startsWith(REAL_CHILD))).toEqual([
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s1`, levelId: "lvl-3", topicId: "3-4" },
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s2`, levelId: "lvl-3", topicId: "3-4" },
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s3`, levelId: "lvl-3", topicId: "3-5" },
      { snapshotId: "level-3-v1", sheetId: `${REAL_CHILD}-s4`, levelId: "lvl-3", topicId: "3-5" },
    ]);
  });
});
