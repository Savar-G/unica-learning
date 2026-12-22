import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ParentPlanView, planCards } from "@/components/parent-plan-view";
import { familyZone } from "@/lib/family-time";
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

it("asks for the agreement only on a plan that has not started and waits for it", () => {
  const ask = "Before we can start this plan, please read and agree to how Maya, our AI Teaching Assistant, works.";
  const page = (kind: "not_started" | "ended", waits: boolean) => renderToStaticMarkup(createElement(ParentPlanView, {
    plans: [{ cardId: "a", childName: "Leah", plan: { kind } }], zone: familyZone({ timeZone: null, postal: null }), controls: false, unagreed: new Set(waits ? ["a"] : ["b"]),
  }));
  expect(page("not_started", true).replace(/<[^>]+>/g, "")).toContain(ask);
  expect(page("not_started", true)).toContain('href="/account/maya-notice"');
  for (const html of [page("not_started", false), page("ended", true)]) expect(html.replace(/<[^>]+>/g, "")).not.toContain(ask);
});
