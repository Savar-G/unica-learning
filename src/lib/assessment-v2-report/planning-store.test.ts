import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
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

function planStore() {
  const row = { workbook_1_plan: null as Workbook1Plan | null, workbook_1_plan_claimed_at: null as string | null };
  const db = createClient<Database>("https://fixture.invalid", "test-key", {
    global: { fetch: async (request, init) => {
      const filters = new URL(String(request)).searchParams;
      expect(filters.get("id")).toBe("eq.test-attempt");
      expect(filters.get("child_id")).toBe("eq.test-child");
      expect(filters.get("parent_id")).toBe("eq.test-parent");
      if (init?.method === "GET") return Response.json([{ workbook_1_plan: row.workbook_1_plan }]);
      expect(init?.method).toBe("PATCH");
      expect(filters.get("workbook_1_plan")).toBe("is.null");
      const patch = JSON.parse(String(init?.body));
      const expiry = filters.get("or")?.match(/\.lt\.([^)]+)/)?.[1];
      const owns = filters.get("workbook_1_plan_claimed_at") === `eq.${row.workbook_1_plan_claimed_at}`;
      const canClaim = expiry && (row.workbook_1_plan_claimed_at === null || row.workbook_1_plan_claimed_at < expiry);
      if (row.workbook_1_plan || (!owns && !canClaim)) return Response.json([]);
      Object.assign(row, patch);
      return Response.json([{ id: input.attemptId }]);
    } },
  });
  return { store: supabaseReportPlanningStore(db, memoryBankStore()), row };
}

it("claims the first build once across overlapping report reads and reuses the winner", async () => {
  const { store } = planStore();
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
});

it("reclaims an expired lease and releases a failed build for retry", async () => {
  const { store, row } = planStore();
  row.workbook_1_plan_claimed_at = "2020-01-01T00:00:00.000Z";
  await expect(store.planOnce(input, async () => null)).resolves.toEqual({ status: "failed" });
  expect(row.workbook_1_plan_claimed_at).toBeNull();
  await expect(store.planOnce(input, async () => plan)).resolves.toEqual({ status: "ready", plan });
});
