import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import PlanPage from "./page";
import type { ChildPlan } from "@/lib/parent-plan-server";
import { canCancel } from "@/lib/parent-plan";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/plan", useRouter: () => ({}), redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); } }));
const f = vi.hoisted(() => ({ dashboard: null as unknown, plans: [] as unknown[], pending: new Map<string, "pause" | "restart" | "cancel">(), manage: false, closed: null as null | { reason: string; child: string | null } }));
vi.mock("@/lib/parent-dashboard-access", () => ({ planManagementAccess: async () => f.manage }));
vi.mock("@/components/plan-closed-note", () => ({
  closedNoteFor: async (_parent: string, dashboard: boolean) => (f.closed ? { closed: f.closed, dashboardOpen: dashboard } : null),
  PlanClosedNote: ({ on, dashboardOpen }: { on: string; dashboardOpen?: boolean }) => `Your plan is closed, on ${on}${dashboardOpen ? ", dashboard open" : ""}`,
}));
vi.mock("@/lib/parent-dashboard-server", () => ({ parentDashboard: async () => f.dashboard }));
vi.mock("@/lib/plan-controls-server", () => ({ familyPendingControls: async () => f.pending }));
vi.mock("@/lib/parent-plan-server", () => ({ familyPlans: async () => f.plans }));
vi.mock("@/components/account-billing-section", () => ({ BillingSection: () => "Invoices from billing" }));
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

const failed: ChildPlan = { cardId: "card-1", childName: "Leah", plan: { kind: "payment_failed" } };
const page = async (query: Record<string, string> = {}) => renderToStaticMarkup(await PlanPage({ searchParams: Promise.resolve(query), params: Promise.resolve({}) }));

beforeEach(() => { f.dashboard = null; f.plans = [failed]; f.pending = new Map(); f.manage = false; f.closed = null; });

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
  f.closed = { reason: "unknown", child: null };
  expect(await page()).toContain("Your last payment did not go through.");
  f.closed = { reason: "payment_failed", child: "Mia" };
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
