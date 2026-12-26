import { prerender } from "react-dom/static";
import { beforeEach, expect, it, vi } from "vitest";
import PlanPage from "./page";
import type { ChildPlan } from "@/lib/parent-plan-server";
import { canCancel, type KnownPlan } from "@/lib/parent-plan";
import type { BillingStore, FamilyBillingSeams } from "@/lib/billing";
import { memoryBilling } from "@/lib/billing-memory";
import { memoryPlanStates } from "@/lib/plan-state-memory";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/plan", useRouter: () => ({}), redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); } }));
const f = vi.hoisted(() => ({ dashboard: null as unknown, plans: [] as unknown[] | null, pending: new Map<string, "pause" | "restart" | "cancel">(), manage: false, closed: null as null | { reason: string; child: string | null }, seams: "mirror" as unknown, billingCalls: 0 }));
vi.mock("@/lib/parent-dashboard-access", () => ({ planManagementAccess: async () => f.manage }));
vi.mock("@/components/plan-closed-note", () => ({
  closedNoteFor: async (_parent: string, dashboard: boolean) => (f.closed ? { closed: f.closed, dashboardOpen: dashboard } : null),
  PlanClosedNote: ({ on, dashboardOpen }: { on: string; dashboardOpen?: boolean }) => `Your plan is closed, on ${on}${dashboardOpen ? ", dashboard open" : ""}`,
}));
vi.mock("@/lib/parent-dashboard-server", () => ({ parentDashboard: async () => f.dashboard }));
vi.mock("@/lib/plan-controls-server", () => ({ familyPendingControls: async () => f.pending }));
vi.mock("@/lib/parent-plan-server", () => ({ familyPlans: async () => f.plans }));
vi.mock("@/lib/billing-server", () => ({ liveFamilyBilling: () => { f.billingCalls++; return f.seams; } }));
vi.mock("@/components/account-billing", () => ({ AccountBilling: () => "Invoices from billing" }));
vi.mock("@/components/referral-card", () => ({ ReferralCard: () => "Family referrals" }));
vi.mock("@/lib/supabase-auth", () => ({
  parentId: async () => "p1",
  sessionClient: async () => ({
    from: () => ({
      select: () => {
        const query = { order: () => query, maybeSingle: async () => ({ data: { postal: null, time_zone: "America/Vancouver" } }), then: (resolve: (r: { data: unknown[] }) => unknown) => resolve({ data: [{ id: "c1", created_at: "2026-01-01", province: "BC" }] }) };
        return query;
      },
    }),
  }),
}));

type Stored = { cardId: string; childName: string; plan: KnownPlan | null };
function billingSeams(rows: Stored[], store: Partial<BillingStore> = {}): FamilyBillingSeams {
  const children = rows.map(({ cardId, childName }, i) => ({ parentId: "p1", childId: `c${i + 1}`, firstName: childName, card: { id: cardId, customer: `cus_${i + 1}`, saved: true } }));
  const money = memoryBilling({ children });
  const plans = memoryPlanStates({ cards: children.map(c => ({ parentId: "p1", childId: c.childId, customer: c.card.customer, cardSaved: true })) });
  rows.forEach(({ plan }, i) => { if (plan) plans.rows.push({ parentId: "p1", childId: `c${i + 1}`, plan, eventAt: "2026-11-01T00:00:00Z", eventId: `evt_${i + 1}`, readOrder: 1 }); });
  if (rows.some(row => !row.plan)) plans.fail.plan = new Error("Stripe read timed out");
  return { store: { ...money.store, ...store }, provider: money.provider, plans };
}
const mirror = () => billingSeams(((f.plans ?? []) as ChildPlan[]).map(({ cardId, childName, plan }) => ({ cardId, childName, plan: plan.kind === "unknown" ? null : plan })));

const failed: ChildPlan = { cardId: "card-1", childName: "Leah", plan: { kind: "payment_failed" } };
const page = async (query: Record<string, string> = {}) => {
  if (f.seams === "mirror") f.seams = mirror();
  const { prelude } = await prerender(await PlanPage({ searchParams: Promise.resolve(query), params: Promise.resolve({}) }));
  return (await new Response(prelude).text()).replaceAll("<!-- -->", "");
};
const count = (out: string, text: string) => out.split(text).length - 1;

beforeEach(() => { f.dashboard = null; f.plans = [failed]; f.pending = new Map(); f.manage = false; f.closed = null; f.seams = "mirror"; f.billingCalls = 0; });

it("keeps today's words for a family the dashboard's switch does not open to", async () => {
  const out = await page();
  expect(out).toContain("Your last payment did not go through. To update your card, email");
  expect(out).not.toContain('href="/account/settings"');
  expect(out).not.toContain("Update card");
  expect(out).not.toContain("Invoices from billing");
  expect(out).not.toContain("Family referrals");
  expect(canCancel(failed.plan)).toBe(true);
  expect(out).toContain("Cancel plan");
});

it("gives a closed family with a failed payment the way to pay, the cancel button and a plain note, with no dashboard", async () => {
  f.manage = true; f.closed = { reason: "payment_failed", child: "Leah" };
  const out = await page();
  expect(out).toContain("Your plan is closed, on plan");
  expect(out).toContain("Please update your card.");
  expect(out).toContain(">Update card<");
  expect(out).toContain("Cancel plan");
  expect(out).toContain("Invoices from billing");
  expect(out).not.toContain("To update your card, email");
  expect(out).not.toContain("did not go through");
});

it("keeps the card's reason when the note does not give it", async () => {
  f.manage = true; f.closed = null;
  expect(await page()).toContain("Your last payment did not go through.");
  f.closed = { reason: "unknown", child: null }; f.seams = "mirror";
  expect(await page()).toContain("Your last payment did not go through.");
  f.closed = { reason: "payment_failed", child: "Mia" }; f.seams = "mirror";
  expect(await page()).toContain("Your last payment did not go through.");
});

it("a stopped family whose dashboard stays open (the switch on) still reads why on the plan page (#709)", async () => {
  f.manage = true; f.dashboard = { children: [] }; f.closed = { reason: "payment_failed", child: "Leah" };
  expect(await page()).toContain("Your plan is closed, on plan, dashboard open");
});

it("offers Restart to a closed family whose plan ended", async () => {
  f.manage = true; f.closed = { reason: "ended", child: "Leah" }; f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "ended" } }];
  const out = await page();
  expect(out).toContain("Your plan is closed, on plan");
  expect(out).toContain("Restart plan");
  expect(out).toContain('aria-label="Update card for Leah"');
});

it("has no card button for a cancelled plan that is still running", async () => {
  f.manage = true; f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "ending", endsOn: null, free: false } }];
  expect(await page()).not.toContain("Update card");
});

it("gives a dashboard family the card update, the cancel button, referrals and invoices on this one page", async () => {
  f.dashboard = { children: [] };
  const out = await page();
  expect(out).toContain("Please update your card.");
  expect(out).toContain(">Update card<");
  expect(out).not.toContain('href="/account/settings"');
  expect(out).not.toContain("To update your card, email");
  expect(out).toContain("Cancel plan");
  expect(out).toContain("Family referrals");
  expect(out).toContain("Invoices from billing");
});

it.each([
  ["updated", "Your new card is saved."],
  ["unchanged", "Your card did not change."],
  ["failed", "We could not update your card."],
])("says what happened after Stripe's card page: %s", async (card, words) => {
  f.dashboard = { children: [] };
  expect(await page({ card })).toContain(words);
  f.dashboard = null;
  expect(await page({ card })).not.toContain(words);
});

it("offers the retry link only for a real Stripe session", async () => {
  f.manage = true;
  expect(await page({ card: "unconfirmed", retryCard: "cs_test_abc123" })).toContain('href="/api/account/card-update/return?session_id=cs_test_abc123"');
  expect(await page({ card: "unconfirmed", retryCard: "https://evil.example" })).not.toContain("evil.example");
});

it("keeps the recovery action visible after a lost pause response, including when the provider is already paused", async () => {
  f.dashboard = { children: [] }; f.pending.set("card-1", "pause");
  f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "paused", resumesOn: "2026-12-01T18:00:00Z", monthly: 79.99 } }];
  expect(await page()).toContain("Check pause");
});

it("keeps Update card from the stored failed payment when the plan read times out, as the account page did", async () => {
  f.manage = true; f.closed = { reason: "payment_failed", child: "Leah" };
  f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "unknown" } }];
  f.seams = billingSeams([{ cardId: "card-1", childName: "Leah", plan: { kind: "payment_failed" } }]);
  const out = await page();
  expect(out).toContain("Your plan is closed, on plan");
  expect(count(out, 'aria-label="Update card for Leah"')).toBe(1);
  expect(out).toContain("Please update your card.");
  expect(out).not.toContain("We cannot show this plan right now");
  expect(count(out, ">Cancel plan<")).toBe(1);
  expect(out).toContain("Invoices from billing");
  expect(f.billingCalls).toBe(1);
});

it("applies the family's own pause and cancel state before it offers the card button", async () => {
  f.manage = true;
  f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "paying", nextCharge: "2027-01-15T18:00:00Z", monthly: 79.99 } }];
  const cancelled = billingSeams([{ cardId: "card-1", childName: "Leah", plan: { kind: "paying", nextCharge: "2027-01-15T18:00:00Z", monthly: 79.99 } }], {
    adjustedPlan: async () => ({ kind: "ending", endsOn: "2027-01-15T18:00:00Z", free: false }),
    pendingControl: async () => "cancel",
  });
  f.seams = cancelled; f.pending.set("card-1", "cancel");
  let out = await page();
  expect(out).not.toContain("Update card");
  expect(count(out, "Cancellation is not confirmed.")).toBe(1);

  f.pending = new Map([["card-1", "pause"]]);
  f.seams = billingSeams([{ cardId: "card-1", childName: "Leah", plan: { kind: "paying", nextCharge: "2027-01-15T18:00:00Z", monthly: 79.99 } }], {
    adjustedPlan: async (_p, _c, plan) => (plan.kind === "paying" ? { ...plan, nextCharge: "2027-02-12T18:00:00Z" } : plan),
    pendingControl: async () => "pause",
  });
  out = await page();
  expect(count(out, 'aria-label="Update card for Leah"')).toBe(1);
  expect(count(out, ">Check pause<")).toBe(1);
});

it("shows a billing plan the plan read missed, and falls back to the plan read when billing cannot load", async () => {
  f.manage = true; f.plans = null;
  f.seams = billingSeams([{ cardId: "card-1", childName: "Leah", plan: { kind: "payment_failed" } }]);
  let out = await page();
  expect(out).not.toContain("We cannot show your plan right now.");
  expect(out).toContain("Leah&#x27;s plan");
  expect(count(out, 'aria-label="Update card for Leah"')).toBe(1);

  f.plans = [failed]; f.seams = null;
  out = await page();
  expect(out).toContain("Cancel plan");
  expect(count(out, 'aria-label="Update card for Leah"')).toBe(1);
});

it("keeps Restart plan for a stored ended plan while the plan read times out", async () => {
  f.manage = true; f.closed = { reason: "ended", child: "Leah" };
  f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "unknown" } }];
  f.seams = billingSeams([{ cardId: "card-1", childName: "Leah", plan: { kind: "ended" } }]);
  const out = await page();
  expect(out).toContain("This plan has ended. We will not charge your card.");
  expect(count(out, ">Restart plan<")).toBe(1);
  expect(count(out, 'aria-label="Update card for Leah"')).toBe(1);
});

it("shows the charge date an applied pause moved, not the one the plan read still has", async () => {
  f.manage = true;
  const before = { kind: "paying", nextCharge: "2027-01-15T18:00:00Z", monthly: 79.99 } as const;
  f.plans = [{ cardId: "card-1", childName: "Leah", plan: before }];
  f.seams = billingSeams([{ cardId: "card-1", childName: "Leah", plan: before }], {
    adjustedPlan: async (_p, _c, plan) => (plan.kind === "paying" ? { ...plan, nextCharge: "2027-02-12T18:00:00Z" } : plan),
  });
  const out = await page();
  expect(out).toContain("Next charge: <b>February 12, 2027</b>.");
  expect(out).not.toContain("January 15, 2027</b>");
  expect(count(out, ">Pause plan<")).toBe(1);
});

it("lets the billing plan win over the plan read for a card both return, and keeps the plan read for a family it does not manage", async () => {
  f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "paying", nextCharge: "2027-01-15T18:00:00Z", monthly: 79.99 } }];
  f.manage = true;
  f.seams = billingSeams([{ cardId: "card-1", childName: "Leah", plan: { kind: "paused", resumesOn: "2027-03-01T18:00:00Z", monthly: 79.99 } }]);
  let out = await page();
  expect(out).toContain("Paused. We will try to resume your plan");
  expect(out).not.toContain("Next charge");
  expect(out).not.toContain(">Pause plan<");
  expect(count(out, 'aria-label="Update card for Leah"')).toBe(1);
  expect(count(out, ">Cancel plan<")).toBe(1);

  f.manage = false; f.seams = "mirror"; f.billingCalls = 0;
  f.plans = [{ cardId: "card-1", childName: "Leah", plan: { kind: "paying", nextCharge: "2027-01-15T18:00:00Z", monthly: 79.99 } }];
  out = await page();
  expect(out).toContain("Next charge: <b>January 15, 2027</b>.");
  expect(out).not.toContain("Update card");
  expect(f.billingCalls).toBe(0);
});
