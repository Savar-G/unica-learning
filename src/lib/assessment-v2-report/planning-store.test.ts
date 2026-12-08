import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { toJson, type Database, type Json } from "@/lib/database";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import type { ReportPlanningInput } from "./planning";
import type { Workbook1Plan } from "./workbook-plan";

vi.mock("server-only", () => ({}));
const { supabaseReportPlanningStore } = await import("./planning-store");

const plan: Workbook1Plan = {
  snapshotHash: "test-hash",
  start: { levelId: "level-2", levelName: "2", code: "2-20", title: "Test topic", index: 20, total: 20 },
  region: null, scenario: null, topics: [{ code: "2-20", title: "Test topic" }],
  books: [{ volume: null, sheets: [{ sheetId: "test-sheet", attempt: 1, startsDay: true }] }],
};
const input: ReportPlanningInput = {
  attemptId: "test-attempt", parentId: "test-parent", childId: "test-child",
  result: { status: "placed", start: { levelId: "level-2", topicId: "2-20" }, workingLevel: "level-2" },
  schoolGrade: 3, postal: null, pins: [], topicTitles: {},
};

const clock = "2026-12-05T18:00:00.123456Z";
const expiresBefore = "2026-12-05T17:59:00.123456Z";
const scope = { p_attempt: input.attemptId, p_parent: input.parentId, p_child: input.childId };
function planStore() {
  const finishes: ("save" | "release")[] = [];
  const row: { workbook_1_plan: Json; workbook_1_plan_claimed_at: string | null } = {
    workbook_1_plan: null, workbook_1_plan_claimed_at: null,
  };
  const db = createClient<Database>("https://fixture.invalid", "test-key", {
    global: { fetch: async (request, init) => {
      const url = new URL(String(request));
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.pathname.endsWith("/rpc/claim_report_workbook_1_plan")) {
        expect(body).toEqual({
          ...scope,
          ...(row.workbook_1_plan === null ? {} : { p_previous: row.workbook_1_plan }),
        });
        if (row.workbook_1_plan_claimed_at && row.workbook_1_plan_claimed_at > expiresBefore) return Response.json(null);
        row.workbook_1_plan = null;
        row.workbook_1_plan_claimed_at = clock;
        return Response.json(clock);
      }
      if (url.pathname.endsWith("/rpc/finish_report_workbook_1_plan")) {
        finishes.push("p_plan" in body ? "save" : "release");
        expect(init?.method).toBe("POST");
        expect(body).toMatchObject(scope);
        if ("p_plan" in body) expect(body.p_plan).toEqual(plan);
        if (row.workbook_1_plan !== null || body.p_claimed_at !== row.workbook_1_plan_claimed_at) return Response.json(false);
        row.workbook_1_plan = body.p_plan ?? null;
        row.workbook_1_plan_claimed_at = null;
        return Response.json(true);
      }
      const filters = url.searchParams;
      expect(filters.get("id")).toBe("eq.test-attempt");
      expect(filters.get("child_id")).toBe("eq.test-child");
      expect(filters.get("parent_id")).toBe("eq.test-parent");
      expect(filters.get("status")).toBe("eq.completed");
      expect(init?.method).toBe("GET");
      return Response.json([{ workbook_1_plan: row.workbook_1_plan }]);
    } },
  });
  return { store: supabaseReportPlanningStore(db, memoryBankStore()), row, finishes };
}

it("claims the first build once across overlapping report reads and reuses the winner", async () => {
  const { store, finishes } = planStore();
  let startBuild = () => {};
  let finishBuild = () => {};
  const started = new Promise<void>((resolve) => { startBuild = resolve; });
  const finish = new Promise<void>((resolve) => { finishBuild = resolve; });
  const build = vi.fn(async () => {
    startBuild();
    await finish;
    return plan;
  });
  const first = store.planOnce(input, build);
  await started;
  try {
    await expect(store.planOnce(input, build)).resolves.toEqual({ status: "busy" });
  } finally {
    finishBuild();
  }
  await expect(first).resolves.toEqual({ status: "ready", plan });
  await expect(store.planOnce(input, build)).resolves.toEqual({ status: "ready", plan });
  expect(build).toHaveBeenCalledTimes(1);
  expect(finishes).toEqual(["save"]);
});

it("reclaims an expired lease and releases a failed build for retry", async () => {
  const { store, row, finishes } = planStore();
  row.workbook_1_plan_claimed_at = "2020-01-01T00:00:00.000Z";
  await expect(store.planOnce(input, async () => null)).resolves.toEqual({ status: "failed" });
  expect(row.workbook_1_plan_claimed_at).toBeNull();
  await expect(store.planOnce(input, async () => plan)).resolves.toEqual({ status: "ready", plan });
  expect(finishes).toEqual(["release", "save"]);
});

it("releases the lease even when the planner throws", async () => {
  const { store, row } = planStore();
  await expect(store.planOnce(input, async () => { throw new Error("planner failed"); })).rejects.toThrow("planner failed");
  expect(row.workbook_1_plan_claimed_at).toBeNull();
  await expect(store.planOnce(input, async () => plan)).resolves.toEqual({ status: "ready", plan });
});

it("rebuilds a malformed saved plan and reuses the replacement", async () => {
  const { store, row } = planStore();
  row.workbook_1_plan = toJson({ ...plan, books: [] });
  const build = vi.fn(async () => plan);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(store.planOnce(input, build)).resolves.toEqual({ status: "ready", plan });
    await expect(store.planOnce(input, build)).resolves.toEqual({ status: "ready", plan });
    expect(build).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("report_plan_failed");
  } finally {
    log.mockRestore();
  }
});

it("reads a saved plan for a level that is not live without claiming or releasing a lease", async () => {
  const { store, row, finishes } = planStore();
  if (!store.savedPlan) throw new Error("Expected savedPlan");
  await expect(store.savedPlan(input)).resolves.toBeNull();
  row.workbook_1_plan = toJson(plan);
  await expect(store.savedPlan(input)).resolves.toEqual(plan);
  await expect(store.savedPlan(input, () => false)).resolves.toBeNull();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    row.workbook_1_plan = toJson({ ...plan, books: [] });
    await expect(store.savedPlan(input)).resolves.toBeNull();
    expect(log).toHaveBeenCalledWith("report_plan_failed");
  } finally {
    log.mockRestore();
  }
  expect(row.workbook_1_plan_claimed_at).toBeNull();
  expect(finishes).toEqual([]);
});

it("uses the database claim timestamp at full precision and leaves a successor's claim alone", async () => {
  const { store, row } = planStore();
  await expect(store.planOnce(input, async () => {
    expect(row.workbook_1_plan_claimed_at).toBe(clock);
    row.workbook_1_plan_claimed_at = "2026-12-05T18:01:01.987654Z";
    return plan;
  })).resolves.toEqual({ status: "busy" });
  expect(row).toEqual({ workbook_1_plan: null, workbook_1_plan_claimed_at: "2026-12-05T18:01:01.987654Z" });
});

type StartRow = { level_id: string; start_sheet_id: string; created_at: string };
function stateStore(options: { book?: "v1" | "v2"; cardSaved?: boolean; cardVersion?: "v2" | "pre-r7"; openPlan?: boolean; starts?: StartRow[]; missingColumn?: boolean } = {}) {
  const calls: string[] = [];
  const db = createClient<Database>("https://fixture.invalid", "test-key", {
    global: { fetch: async (request) => {
      const url = new URL(String(request));
      const table = url.pathname.split("/").at(-1);
      if (!table) throw new Error("missing table");
      calls.push(table);
      const query = url.searchParams;
      expect(query.get("parent_id")).toBe("eq.test-parent");
      expect(query.get("child_id")).toBe("eq.test-child");
      switch (table) {
        case "workbooks":
          expect(query.has("generator")).toBe(false);
          return Response.json(options.book ? [{ id: "test-book", generator: options.book }] : []);
        case "card_setups":
          expect(query.get("card_saved_at")).toBe("not.is.null");
          if (query.has("or")) {
            expect(query.get("or")).toBe("(checkout_version.is.null,checkout_version.neq.v2)");
            if (options.cardVersion === "pre-r7") {
              return Response.json({ code: "42703", message: "column does not exist" }, { status: 400 });
            }
            if (options.cardVersion === "v2") return Response.json([]);
          }
          return Response.json(options.cardSaved ? [{ id: "test-card" }] : []);
        case "child_plan_states":
          return Response.json(options.openPlan ? [{ kind: "paying", next_charge_at: clock, monthly_cents: 1000 }] : []);
        case "child_bank_state": {
          expect(query.get("start_sheet_id")).toBe("not.is.null");
          expect(query.get("level_test_state")).toBe("neq.passed");
          expect(query.get("order")).toBe("created_at.asc,level_id.asc");
          expect(query.get("limit")).toBe("1");
          const sorted = [...(options.starts ?? [])].sort((a, b) =>
            a.created_at.localeCompare(b.created_at) || a.level_id.localeCompare(b.level_id));
          return Response.json(sorted.slice(0, 1));
        }
        case "assessment_v2_attempts":
          expect(query.get("id")).toBe("eq.test-attempt");
          expect(query.get("select")).toBe("committed_start");
          return options.missingColumn
            ? Response.json({ code: "42703", message: "column does not exist" }, { status: 400 })
            : Response.json([{ committed_start: false }]);
        default: throw new Error(`Unexpected table ${table}`);
      }
    } },
  });
  return { store: supabaseReportPlanningStore(db, memoryBankStore()), calls };
}

it.each([{ book: "v1" }, { book: "v2" }, { cardSaved: true }, { openPlan: true }] as const)(
  "counts existing enrolment from %j",
  async (options) => {
    const { store, calls } = stateStore(options);
    await expect(store.state(input)).resolves.toEqual({ enrolment: "book" in options && options.book === "v2" ? "v2-book" : "existing", committed: null });
    expect(calls).not.toContain("assessment_v2_attempts");
  },
);

it("recognizes legacy saved cards before the checkout version column lands", async () => {
  const { store } = stateStore({ cardSaved: true, cardVersion: "pre-r7" });
  await expect(store.state(input)).resolves.toMatchObject({ enrolment: "existing" });
});

it("does not mistake a v2 card setup for a legacy plan", async () => {
  const { store } = stateStore({ cardSaved: true, cardVersion: "v2" });
  await expect(store.state(input)).resolves.toMatchObject({ enrolment: "none" });
});

it.each([
  ["different times", "2026-12-02", "2026-12-01", "level-3"],
  ["the same time", "2026-12-01", "2026-12-01", "level-2"],
])("selects the first of two open starts with %s", async (_, level2Time, level3Time, expectedLevel) => {
  const starts = [3, 2].map((level) => ({
    level_id: `level-${level}`, start_sheet_id: `test-sheet-${level}`, created_at: level === 2 ? level2Time : level3Time,
  }));
  const { store } = stateStore({ starts });
  await expect(store.state(input)).resolves.toEqual({
    enrolment: "none",
    committed: { levelId: expectedLevel, sheetId: `test-sheet-${expectedLevel.at(-1)}`, fromAttempt: false },
  });
});

it("surfaces a missing committed_start column as a failed read", async () => {
  const { store } = stateStore({
    starts: [{ level_id: "level-2", start_sheet_id: "test-sheet", created_at: clock }],
    missingColumn: true,
  });
  await expect(store.state(input)).rejects.toThrow("start decision read");
});
