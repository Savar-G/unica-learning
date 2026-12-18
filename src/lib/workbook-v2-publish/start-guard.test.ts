import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { FULL_BOOK_SNAPSHOT } from "./full-book";
import { startStop } from "./start-guard";
import { readStartStop } from "./start-guard-server";
import type { LiveSnapshot } from "./workbook-start";

vi.mock("server-only", () => ({}));
const rush = vi.hoisted(() => ({ rushed: new Set<string>(), retake: new Set<string>(), down: false }));
vi.mock("@/lib/assessment-v2-attempt/supabase-store", () => ({ supabaseAssessmentV2Store: () => ({ readAttempt: async (id: string) => ({ attempt: { id } }) }) }));
vi.mock("@/lib/assessment-v2-attempt/rush-rollout", () => ({ rushDuringReportRollout: () => async (stored: { attempt: { id: string } }) => {
  if (rush.down) throw new Error("down");
  return rush.rushed.has(stored.attempt.id);
} }));
vi.mock("@/lib/assessment-v2-report/rush-server", () => ({ readReportRetake: async (_db: unknown, _parent: string, id: string) => ({ available: rush.retake.has(id) }) }));
beforeEach(() => { rush.rushed.clear(); rush.retake.clear(); rush.down = false; });

const CHILD = "44444444-4444-4444-8444-444444444444", FAMILY = "33333333-3333-4333-8333-333333333333";
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00+00:00`;
const at = (topicId: string) => ({ status: "placed", start: { levelId: `L${topicId.split("-")[0]}`, topicId } });
const CLEAR = { status: "clear", start: null };

interface Test { id: string; on: number; result: unknown; outcome?: string | null; retakeOf?: string }
interface World { tests?: Test[]; start?: { on: number; level?: string; sheet?: string | null }; reserved?: boolean; v1?: boolean; card?: boolean; live?: string[]; down?: string }

function database({ tests = [], start, reserved, v1, card, live = ["L3", "L4", "L5", "L6"], down }: World) {
  const child = { child_id: CHILD, parent_id: FAMILY };
  const tables: Record<string, Record<string, unknown>[]> = {
    workbook_v2_allocations: reserved ? [child] : [],
    child_bank_state: start ? [{ ...child, level_id: start.level ?? "L3", start_sheet_id: start.sheet ?? null, level_test_state: "not-due", created_at: day(start.on) }] : [],
    assessment_v2_attempts: tests.map((t) => ({ ...child, id: t.id, status: "completed", completed_at: day(t.on), result: t.result, start_outcome: t.outcome ?? null,
      committed_start: t.outcome ? t.outcome === "written" : null, retake_of: t.retakeOf ?? null })),
    workbooks: v1 ? [{ ...child, id: "w", generator: "v1", status: "shipped" }] : [],
    card_setups: card ? [{ ...child, card_saved_at: day(1) }] : [],
    bank_levels: [3, 4, 5, 6, 9].map((n) => ({ id: `L${n}`, status: live.includes(`L${n}`) ? "live" : "draft" })),
  };
  return createClient<Database>("https://db.example.invalid", "test", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input)), table = url.pathname.split("/").at(-1)!;
    if ((init?.method ?? "GET") !== "GET" || !(table in tables)) throw new Error(`the check may only read: ${init?.method} ${url.pathname}`);
    if (table === down) return Response.json({ message: "down" }, { status: 500 });
    let rows = tables[table];
    for (const [key, value] of url.searchParams) {
      if (value.startsWith("eq.")) rows = rows.filter((r) => r[key] === value.slice(3));
      else if (value.startsWith("neq.")) rows = rows.filter((r) => r[key] !== value.slice(4));
      else if (value.startsWith("in.(")) rows = rows.filter((r) => value.slice(4, -1).split(",").includes(String(r[key])));
    }
    if (url.searchParams.get("order")?.startsWith("completed_at.asc")) rows = [...rows].sort((x, y) => String(x.completed_at).localeCompare(String(y.completed_at)));
    return Response.json(rows);
  } } });
}
const snapshot = async (levelId: string): Promise<LiveSnapshot> => (levelId === "L3"
  ? { ok: true, snapshot: structuredClone(FULL_BOOK_SNAPSHOT) as unknown as Record<string, unknown>, hash: "h" } : { ok: false, problem: "none" });
const check = (world: World) => readStartStop(database(world), snapshot, CHILD, FAMILY);

const newer = (topic: string, used: string, whose: string) =>
  `This child's newest test starts at topic ${topic}, but this workbook would start at topic ${used}, ${whose}. No workbook was made. Ask the product team which start to use.`;

describe("the words", () => {
  it("are the approved ones", () => {
    const newest = { id: "n", start: { code: "6-2", levelName: "6", open: true } };
    expect(startStop(newest, { from: "test", code: "5-4" })).toEqual({ reason: "newer-start", problem: newer("6-2", "5-4", "from an older test") });
    expect(startStop(newest, { from: "staff", code: "5-4" })).toEqual({ reason: "newer-start", problem: newer("6-2", "5-4", "which staff set before that test") });
    expect(startStop({ id: "n", start: null }, null)).toEqual({ reason: "newer-clear", problem: "This child's newest test found no topic to start at. No workbook was made. Ask the product team what to do next." });
    expect(startStop({ id: "n", start: { code: "9-3", levelName: "9", open: false } }, { from: "test", code: "5-4" }))
      .toEqual({ reason: "level-not-open", problem: "This child's newest test starts in Level 9, and Level 9 workbooks aren't open yet. No workbook was made." });
    expect(startStop(null, { from: "test", code: "5-4" })).toBeNull();
  });
});

describe("a first workbook stops", () => {
  it("when a newer test starts somewhere else than the test that saved the start", async () => {
    expect(await check({ start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("3-1"), outcome: "written" }, { id: "b", on: 5, result: at("3-2"), outcome: "has-start" }] }))
      .toEqual({ reason: "newer-start", problem: newer("3-2", "3-1", "from an older test") });
  });
  it("by the topic of the saved sheet, not the topic of the test that saved it, so the words name the real start", async () => {
    const tests: Test[] = [{ id: "a", on: 1, result: at("3-1"), outcome: "written" }, { id: "b", on: 5, result: at("3-2"), outcome: "has-start" }];
    expect(await check({ start: { on: 1, sheet: "division-brackets-2" }, tests })).toEqual({ reason: "newer-start", problem: newer("3-2", "3-5", "from an older test") });
  });
  it("when no start is saved and Prepare would take the older of two tests", async () => {
    expect(await check({ tests: [{ id: "a", on: 1, result: at("5-4"), outcome: "not-test-family" }, { id: "b", on: 5, result: at("6-2"), outcome: "not-test-family" }] }))
      .toMatchObject({ reason: "newer-start", problem: newer("6-2", "5-4", "from an older test") });
  });
  it("when the newest test is a Clear", async () => {
    expect(await check({ start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("5-4"), outcome: "written" }, { id: "b", on: 5, result: CLEAR, outcome: "clear" }] })).toMatchObject({ reason: "newer-clear" });
  });
  it("when the newest test starts in a level that is not open, with or without an older test", async () => {
    const last: Test = { id: "b", on: 5, result: at("9-3") };
    expect(await check({ tests: [last] })).toMatchObject({ reason: "level-not-open" });
    expect(await check({ start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("5-4"), outcome: "written" }, last] })).toMatchObject({ reason: "level-not-open" });
  });
  it("when a newer test disagrees with a start no test saved, whatever the start's date", async () => {
    const tests: Test[] = [{ id: "a", on: 5, result: at("3-2"), outcome: "has-start" }];
    for (const on of [3, 8]) expect(await check({ start: { on }, tests }), `saved on day ${on}`).toEqual({ reason: "newer-start", problem: newer("3-2", "3-1", "which staff set before that test") });
  });
  it("when a finished retake starts somewhere else, even a rushed one", async () => {
    rush.rushed.add("b");
    expect(await check({ start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("5-4"), outcome: "written" }, { id: "b", on: 5, result: at("6-2"), outcome: "has-start", retakeOf: "a" }] })).toMatchObject({ reason: "newer-start" });
  });
});

describe("a first workbook goes ahead", () => {
  it.each<[string, World]>([
    ["with one test", { start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("3-1"), outcome: "written" }] }],
    ["with one test and no saved start yet", { tests: [{ id: "a", on: 1, result: at("5-4"), outcome: "not-test-family" }] }],
    ["when both tests start at the same topic", { start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("3-1"), outcome: "written" }, { id: "b", on: 5, result: at("3-1"), outcome: "has-start" }] }],
    ["when staff set the same topic before the test", { start: { on: 3, sheet: "add-and-take-away" }, tests: [{ id: "a", on: 5, result: at("3-1"), outcome: "has-start" }] }],
    ["with no test", { start: { on: 1 } }],
  ])("%s", async (_, world) => expect(await check(world)).toBeNull());

  it("when the newer test is rushed and can still be taken again, and stops once it cannot", async () => {
    const world: World = { start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("3-1"), outcome: "written" }, { id: "b", on: 5, result: at("3-2"), outcome: "has-start" }] };
    rush.rushed.add("b"); rush.retake.add("b");
    expect(await check(world)).toBeNull();
    rush.retake.clear();
    expect(await check(world)).toMatchObject({ reason: "newer-start" });
  });
});

describe("the product team clears a stop", () => {
  const tests: Test[] = [{ id: "a", on: 1, result: at("3-1"), outcome: "written" }, { id: "b", on: 5, result: at("3-2"), outcome: "has-start" }];
  it("to use the newest test: the saved start moves to the first sheet of its topic, and Prepare goes ahead", async () => {
    expect(await check({ start: { on: 1 }, tests })).toMatchObject({ reason: "newer-start" });
    expect(await check({ start: { on: 1, sheet: "division-brackets" }, tests })).toBeNull();
  });
  it("to keep the older start: there is no way in this check, so it stays stopped whatever the saved start's date", async () => {
    for (const on of [1, 9]) expect(await check({ start: { on }, tests })).toMatchObject({ reason: "newer-start" });
  });
  it("a Clear, and a level that is not open, stay stopped wherever the start is moved", async () => {
    for (const result of [CLEAR, at("9-3")]) {
      for (const sheet of [null, "division-brackets"]) {
        expect(await check({ start: { on: 1, sheet }, tests: [tests[0], { id: "b", on: 5, result, outcome: "has-start" }] })).toMatchObject({ reason: result === CLEAR ? "newer-clear" : "level-not-open" });
      }
    }
  });
});

describe("the check leaves alone", () => {
  const tests: Test[] = [{ id: "a", on: 1, result: at("5-4"), outcome: "written" }, { id: "b", on: 5, result: at("6-2"), outcome: "has-start" }];
  it("a child with a workbook reserved, so a retry and a second book are unchanged", async () => {
    expect(await check({ start: { on: 1 }, tests, reserved: true })).toBeNull();
    expect(await check({ tests, reserved: true, down: "assessment_v2_attempts" })).toBeNull();
  });
  it("a child on the older workbooks", async () => {
    const decided = tests.map((t) => ({ ...t, outcome: "v1-child" }));
    expect(await check({ tests: decided, v1: true })).toBeNull();
    expect(await check({ tests: decided, card: true })).toBeNull();
  });
});

describe("a read that fails stops Prepare", () => {
  it.each(["workbook_v2_allocations", "assessment_v2_attempts", "child_bank_state", "bank_levels"])("%s", async (down) => {
    await expect(check({ start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("5-4"), outcome: "written" }], down })).rejects.toThrow();
  });
  it("a newest result, or its rush, that cannot be read", async () => {
    await expect(check({ start: { on: 1 }, tests: [{ id: "a", on: 1, result: { status: "odd" } }] })).rejects.toThrow();
    rush.down = true;
    await expect(check({ start: { on: 1 }, tests: [{ id: "a", on: 1, result: at("5-4"), outcome: "written" }] })).rejects.toThrow();
  });
});
