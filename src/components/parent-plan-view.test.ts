import { expect, it, vi } from "vitest";
import { planCards } from "@/components/parent-plan-view";
import type { FamilyBilling } from "@/lib/billing";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/account/plan" }));

const paying = { kind: "paying", nextCharge: "2027-01-15T18:00:00Z", monthly: 79.99 } as const;
const stored = (rows: Extract<FamilyBilling, { state: "loaded" }>["plans"]): FamilyBilling => ({ state: "loaded", plans: rows, invoices: { state: "loaded", invoices: [] } });

it("uses the billing plan and its pending state where billing has the card, and the plan read where it does not", () => {
  const cards = planCards(
    [{ cardId: "a", childName: "Leah", plan: paying }, { cardId: "b", childName: "Kai", plan: paying }],
    stored([
      { childId: "c1", firstName: "Leah", cardId: "a", plan: { kind: "ended" }, pending: "restart" },
      { childId: "c3", firstName: "Mia", cardId: "c", plan: { kind: "payment_failed" } },
      { childId: "c4", firstName: "Noor", cardId: null, plan: null },
    ]),
    new Map([["b", "pause"]]),
  );
  expect(cards).toEqual([
    { cardId: "a", childName: "Leah", plan: { kind: "ended" }, cancelBy: paying, waiting: "restart" },
    { cardId: "b", childName: "Kai", plan: paying, cancelBy: paying, waiting: "pause" },
    { cardId: "c", childName: "Mia", plan: { kind: "payment_failed" }, cancelBy: { kind: "payment_failed" }, waiting: undefined },
  ]);
});

it("decides Cancel by the plan read, as the plan page did, unless that read failed", () => {
  const [card] = planCards([{ cardId: "a", childName: "Leah", plan: { kind: "unknown" } }], stored([{ childId: "c1", firstName: "Leah", cardId: "a", plan: { kind: "payment_failed" } }]));
  expect(card.cancelBy).toEqual({ kind: "payment_failed" });
  expect(planCards([{ cardId: "a", childName: "Leah", plan: paying }], { state: "unavailable" })[0].plan).toEqual(paying);
  expect(planCards(null, null)).toEqual([]);
});
