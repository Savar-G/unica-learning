import { describe, expect, it, vi } from "vitest";
import {
  PLAN_PRICE_CENTS, WORKBOOK_PHYSICAL_COST_CENTS, familyBounds, monthFor, parseFamilies, parseMonthKey, parseSums, readChildUnitCost,
  type CostChild, type CostFamily,
} from "@/lib/child-unit-cost";
import { memoryUnitCostReader } from "@/lib/child-unit-cost-memory";
import * as familyTime from "@/lib/family-time";

const NOW = Date.parse("2026-11-14T20:00:00Z");
const RATE = 1.4;

const child = (id: string, plan: Partial<CostChild["plan"]> = {}): CostChild => ({
  id, firstName: id.toUpperCase(), createdAt: "2026-10-01T00:00:00Z", province: "BC",
  plan: { kind: null, monthlyCents: null, endsAt: null, endingFree: false, agreedCents: null, ...plan },
});
const family = (parentId: string, children: CostChild[], more: Partial<CostFamily> = {}): CostFamily => ({
  parentId, name: `Family ${parentId}`, email: null, timeZone: "America/Vancouver", postal: null, isTest: false, children, ...more,
});
const read = (reader: ReturnType<typeof memoryUnitCostReader>, more: { withTests?: boolean; month?: string } = {}) =>
  readChildUnitCost(reader, { month: more.month ?? "2026-11", rate: RATE, withTests: more.withTests ?? false, now: NOW });

describe("cost per child", () => {
  it("counts a free month as paid 0, so the margin is the cost taken away", async () => {
    const reader = memoryUnitCostReader({
      families: [family("p1", [child("a", { kind: "free_month", monthlyCents: 7999 })])],
      ai: [{ parentId: "p1", childId: "a", at: "2026-11-05T18:00:00Z", provider: "openrouter", costUsd: 1 }],
    });
    const v = await read(reader);
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({ plan: "free month", aiCents: 140, paidCents: 0, totalCents: 140, marginCents: -140 });
    expect(v.paying).toEqual({ children: 0, avgCostCents: null, priceCents: PLAN_PRICE_CENTS });
  });

  it("charges a paying child its monthly price, and adds Maya's voice estimate and the workbooks shipped", async () => {
    const reader = memoryUnitCostReader({
      families: [family("p1", [child("a", { kind: "paying", monthlyCents: 7999 })])],
      ai: [{ parentId: "p1", childId: "a", at: "2026-11-05T18:00:00Z", provider: "openrouter", costUsd: 2.5 }],
      maya: [
        { parentId: "p1", childId: "a", at: "2026-11-06T18:00:00Z", what: "speech_to_text", costMicros: 300_000 },
        { parentId: "p1", childId: "a", at: "2026-11-06T18:00:00Z", what: "voice", costMicros: 200_000 },
      ],
      shipped: [{ parentId: "p1", childId: "a", at: "2026-11-10T18:00:00Z" }],
    });
    const v = await read(reader);
    const r = v.rows[0];
    expect(r).toMatchObject({ plan: "paying", aiCents: 350, voiceCents: 50, workbooks: 1, physicalCents: WORKBOOK_PHYSICAL_COST_CENTS, paidCents: 7999 });
    expect(r.totalCents).toBe(350 + 50 + WORKBOOK_PHYSICAL_COST_CENTS);
    expect(r.marginCents).toBe(7999 - r.totalCents);
    expect(v.paying).toEqual({ children: 1, avgCostCents: r.totalCents, priceCents: 7999 });
    expect(v.physical).toMatchObject({ workbooks: 1, estimateCents: WORKBOOK_PHYSICAL_COST_CENTS });
  });

  it("turns US dollars into cents once, on the total, not call by call", async () => {
    const ai = [1, 2, 3].map((d) => ({ parentId: "p1", childId: "a", at: `2026-11-0${d}T18:00:00Z`, provider: "openrouter" as const, costUsd: 0.003 }));
    const v = await read(memoryUnitCostReader({ families: [family("p1", [child("a")])], ai }));
    expect(v.rows[0].aiCents).toBe(1);
    expect(v.rows[0].totalCents).toBe(1);
  });

  it("leaves test families out unless they are shown, and asks the database for no test family", async () => {
    const data = {
      families: [family("real", [child("a")]), family("test", [child("t")], { isTest: true })],
      ai: [
        { parentId: "real", childId: "a", at: "2026-11-05T18:00:00Z", provider: "openrouter" as const, costUsd: 1 },
        { parentId: "test", childId: "t", at: "2026-11-05T18:00:00Z", provider: "openrouter" as const, costUsd: 5 },
      ],
    };
    const reader = memoryUnitCostReader(data);
    const v = await read(reader);
    expect(v.rows.map((r) => r.parentId)).toEqual(["real"]);
    expect(reader.asked[0].map((b) => b.parentId)).toEqual(["real"]);
    expect(v.totals.costCents).toBe(140);
    const all = await read(memoryUnitCostReader(data), { withTests: true });
    expect(all.rows.map((r) => r.parentId)).toEqual(["test", "real"]);
  });

  it("counts subscription calls but never adds them to the cost", async () => {
    const reader = memoryUnitCostReader({
      families: [family("p1", [child("a")])],
      ai: [
        { parentId: "p1", childId: "a", at: "2026-11-05T18:00:00Z", provider: "subscription", costUsd: null, calls: 4 },
        { parentId: "p1", childId: "a", at: "2026-11-05T18:00:00Z", provider: "openrouter", costUsd: null },
      ],
    });
    const v = await read(reader);
    expect(v.rows[0]).toMatchObject({ calls: 5, subscriptionCalls: 4, unpricedCalls: 1, totalCents: 0 });
    expect(v.totals.subscriptionCalls).toBe(4);
  });

  it("reads each family's month in its own zone", async () => {
    const at = "2026-11-01T05:00:00Z";
    const reader = memoryUnitCostReader({
      families: [family("west", [child("w")]), family("east", [child("e")], { timeZone: "America/Halifax" })],
      ai: [
        { parentId: "west", childId: "w", at, provider: "openrouter", costUsd: 1 },
        { parentId: "east", childId: "e", at, provider: "openrouter", costUsd: 1 },
      ],
    });
    const v = await read(reader);
    expect(v.rows.map((r) => r.parentId)).toEqual(["east"]);
    const october = await read(reader, { month: "2026-10" });
    expect(october.rows.map((r) => r.parentId)).toEqual(["west"]);
    expect(october.pastMonth).toBe(true);
  });

  it("computes one pair of dates per zone even when only the month end differs", ({ onTestFinished }) => {
    const localDateTime = vi.spyOn(familyTime, "localDateTime");
    onTestFinished(() => localDateTime.mockRestore());
    const families = [
      family("a", [], { timeZone: null, postal: "P0V 1G0" }),
      family("b", [], { timeZone: "America/Winnipeg" }),
      family("c", [], { timeZone: null, postal: "P0V 1B0" }),
      family("d", [], { timeZone: null, postal: "P0V 2V0" }),
    ];
    const november = familyBounds(families, "2026-11");
    const from = "2026-11-01T05:00:00.000Z";
    expect(november).toEqual([
      { parentId: "a", from, to: "2026-12-01T06:00:00.000Z" },
      { parentId: "b", from, to: "2026-12-01T05:00:00.000Z" },
      { parentId: "c", from, to: "2026-12-01T06:00:00.000Z" },
      { parentId: "d", from, to: "2026-12-01T05:00:00.000Z" },
    ]);
    expect(localDateTime).toHaveBeenCalledTimes(4);
    expect(familyBounds(families, "2026-12").map((b) => b.from)).toEqual(november.map((b) => b.to));
  });

  it("keeps a family's calls with no child on their own line, and shows the budget's printing beside the estimate", async () => {
    const reader = memoryUnitCostReader({
      families: [family("p1", [child("a")])],
      ai: [{ parentId: "p1", childId: null, at: "2026-11-05T18:00:00Z", provider: "openrouter", costUsd: 0.5 }],
      budget: [{ name: "Printing", date: "2026-11-04", cents: 1503 }, { name: "Printing", date: "2026-10-04", cents: 999 }],
    });
    const v = await read(reader);
    expect(v.rows).toMatchObject([{ childId: null, childName: "No child named", totalCents: 70 }]);
    expect(v.physical).toMatchObject({ budgetCents: 1503, budget: [{ name: "Printing", cents: 1503, entries: 1 }] });
  });

  it("charges an ending plan its agreed price until its end, and a free ending plan nothing", async () => {
    const reader = memoryUnitCostReader({
      families: [family("p1", [
        child("a", { kind: "ending", endsAt: "2026-11-20T00:00:00Z", agreedCents: PLAN_PRICE_CENTS }),
        child("b", { kind: "ending", endsAt: "2026-11-20T00:00:00Z", endingFree: true }),
        child("c", { kind: "ending", endsAt: "2026-10-20T00:00:00Z" }),
      ])],
    });
    const v = await read(reader);
    expect(v.rows.map((r) => [r.childId, r.paidCents])).toEqual([["a", PLAN_PRICE_CENTS]]);
  });

  it("keeps a sibling's agreed price when its plan is cancelled (the stored price is cleared)", async () => {
    const paying = child("a", { kind: "paying", monthlyCents: 5999, agreedCents: 5999 });
    const ending = child("a", { kind: "ending", endsAt: "2026-11-20T18:00:00Z", agreedCents: 5999 });
    const before = await read(memoryUnitCostReader({ families: [family("p1", [paying])] }));
    const after = await read(memoryUnitCostReader({ families: [family("p1", [ending])] }));
    expect(before.totals.paidCents).toBe(5999);
    expect(after.totals.paidCents).toBe(5999);
    expect(after.rows[0]).toMatchObject({ paidCents: 5999, marginCents: 5999 });
  });

  it("shows an unknown price as unknown, never the plan price, and leaves it out of the margin and the average", async () => {
    const reader = memoryUnitCostReader({
      families: [family("p1", [
        child("a", { kind: "ending", endsAt: "2026-11-20T18:00:00Z" }),
        child("b", { kind: "paying" }),
        child("c", { kind: "paying", monthlyCents: 7999 }),
      ])],
      ai: [
        { parentId: "p1", childId: "a", at: "2026-11-05T18:00:00Z", provider: "openrouter", costUsd: 1 },
        { parentId: "p1", childId: "c", at: "2026-11-05T18:00:00Z", provider: "openrouter", costUsd: 2 },
      ],
    });
    const v = await read(reader);
    const by = new Map(v.rows.map((r) => [r.childId, r]));
    expect(by.get("a")).toMatchObject({ paidCents: null, marginCents: null, totalCents: 140 });
    expect(by.get("b")).toMatchObject({ paidCents: null, marginCents: null });
    expect(v.totals).toMatchObject({ costCents: 140 + 280, paidCents: 7999, marginCents: 7999 - 280, unknownPaid: 2 });
    expect(v.paying).toMatchObject({ children: 1, avgCostCents: 280 });
  });

  it("rounds each exact half-cent conversion up at rate 1.40 (20 cases)", async () => {
    const wrong: { usd: number; actual: number; expected: number }[] = [];
    for (let milliUsd = 25; milliUsd < 1000; milliUsd += 50) {
      const v = await read(memoryUnitCostReader({
        families: [family("p1", [child("a")])],
        ai: [{ parentId: "p1", childId: "a", at: "2026-11-05T18:00:00Z", provider: "openrouter", costUsd: milliUsd / 1000 }],
      }));
      const expected = Math.floor((milliUsd * 14 + 50) / 100);
      if (v.rows[0].totalCents !== expected || v.rows[0].aiCents !== expected) wrong.push({ usd: milliUsd / 1000, actual: v.rows[0].totalCents, expected });
    }
    expect(wrong).toEqual([]);
  });

  it("reads the budget tracker's printing total even when every family is left out", async () => {
    const reader = memoryUnitCostReader({
      families: [family("p1", [child("a")], { isTest: true })],
      budget: [{ name: "Printing", date: "2026-11-04", cents: 1503 }],
    });
    const v = await read(reader);
    expect(v.rows).toEqual([]);
    expect(v.physical.budgetCents).toBe(1503);
    expect(reader.asked).toEqual([[]]);
  });
});

describe("months and parsing", () => {
  it("names this month in Vancouver and moves back", () => {
    expect(monthFor("0", NOW)).toBe("2026-11");
    expect(monthFor("2", NOW)).toBe("2026-09");
    expect(parseMonthKey("1")).toBe("1");
    expect(parseMonthKey("x")).toBe("0");
  });
  it("reads the functions' JSON, with numbers as strings", () => {
    const f = parseFamilies([{ parent_id: "p", is_test: true, children: [{ id: "c", first_name: "Ann", plan_kind: "paying", monthly_cents: "7999" }] }, { name: "no id" }]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ isTest: true, children: [{ firstName: "Ann", plan: { kind: "paying", monthlyCents: 7999, agreedCents: null } }] });
    expect(parseFamilies([{ parent_id: "p", children: [{ id: "c", plan_kind: "ending", agreed_cents: "5999" }] }])[0].children[0].plan.agreedCents).toBe(5999);
    expect(parseFamilies([{ parent_id: "p", children: [{ id: "c", province: "other", country: "CA", subdivision: "QC" }] }])[0].children[0]).toMatchObject({ province: "other", country: "CA", subdivision: "QC" });
    expect(parseFamilies([{ parent_id: "p", children: [{ id: "c", province: "BC" }] }])[0].children[0]).toMatchObject({ province: "BC", country: null, subdivision: null });
    const s = parseSums({ sums: [{ parent_id: "p", child_id: null, ai_usd: "0.5089", voice_micros: 10 }], budget: [{ name: "Printing", cents: 6045, entries: 4 }] });
    expect(s.sums[0]).toMatchObject({ childId: null, aiUsd: 0.5089, voiceMicros: 10, calls: 0 });
    expect(s.budget).toEqual([{ name: "Printing", cents: 6045, entries: 4 }]);
    expect(parseSums(null)).toEqual({ sums: [], budget: [] });
  });
});
