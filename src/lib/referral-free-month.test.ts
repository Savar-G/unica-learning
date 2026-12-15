import { describe, expect, it, vi } from "vitest";
import { keepsOldFreeMonth, type FreeMonthCard, type FreeMonthReads } from "@/lib/referral-free-month";

type Billing = Awaited<ReturnType<FreeMonthReads["billing"]>>;
function reads(cards: FreeMonthCard[], billing: Record<string, Billing>, over: Partial<FreeMonthReads> = {}) {
  return {
    savedCards: vi.fn(async () => cards),
    billing: vi.fn(async (card: string) => billing[card]!),
    legacyCard: vi.fn(async () => "allowed"),
    window: vi.fn(async () => "new" as const),
    ...over,
  } satisfies FreeMonthReads;
}
const card = (id: string, customer: string | null = `cus-${id}`): FreeMonthCard => ({ card: id, child: `child-${id}`, customer });

describe("who keeps the old offer's free month", () => {
  it("a new family with no saved card does not", async () => {
    const r = reads([], {});
    expect(await keepsOldFreeMonth("parent", r)).toBe(false);
    expect(r.window).not.toHaveBeenCalled();
  });

  it.each(["new", "open", "unknown"] as const)("a family that saved a card under the old offer does, while its window is %s", async (window) => {
    const r = reads([card("a")], { a: { status: "legacy", explicit: true } }, { window: vi.fn(async () => window) });
    expect(await keepsOldFreeMonth("parent", r)).toBe(true);
    expect(r.window).toHaveBeenCalledWith("parent", "child-a");
    expect(r.legacyCard).not.toHaveBeenCalled();
  });

  it("an old-offer family whose free month has ended does not", async () => {
    expect(await keepsOldFreeMonth("parent", reads([card("a")], { a: { status: "legacy", explicit: true } }, { window: vi.fn(async () => "ended" as const) }))).toBe(false);
  });

  it("a family that saved its card under the new paid checkout does not", async () => {
    for (const billing of [{ status: "final" }, { status: "refused" }] as Billing[]) {
      const r = reads([card("a")], { a: billing });
      expect(await keepsOldFreeMonth("parent", r)).toBe(false);
      expect(r.window).not.toHaveBeenCalled();
    }
  });

  it("checks Stripe for an unversioned save, as the plan start does", async () => {
    expect(await keepsOldFreeMonth("parent", reads([card("a")], { a: { status: "legacy" } }))).toBe(true);
    expect(await keepsOldFreeMonth("parent", reads([card("a")], { a: { status: "legacy" } }, { legacyCard: vi.fn(async () => "report_acceptance_required") }))).toBe(false);
    expect(await keepsOldFreeMonth("parent", reads([card("a", null)], { a: { status: "legacy" } }))).toBe(false);
  });

  it("finds the old-offer card among the family's cards", async () => {
    const r = reads([card("new-terms"), card("old")], { "new-terms": { status: "final" }, old: { status: "legacy", explicit: true } });
    expect(await keepsOldFreeMonth("parent", r)).toBe(true);
    expect(r.window).toHaveBeenCalledWith("parent", "child-old");
  });

  it("makes no promise when a read fails or the window is unreadable", async () => {
    expect(await keepsOldFreeMonth("parent", reads([], {}, { savedCards: vi.fn(async () => { throw Error("Down"); }) }))).toBe(false);
    expect(await keepsOldFreeMonth("parent", reads([card("a")], {}, { billing: vi.fn(async () => { throw Error("Down"); }) }))).toBe(false);
    expect(await keepsOldFreeMonth("parent", reads([card("a")], { a: { status: "legacy", explicit: true } }, { window: vi.fn(async () => null) }))).toBe(false);
  });
});
