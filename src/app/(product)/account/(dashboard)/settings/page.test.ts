import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/account/settings", useRouter: () => ({}), redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); } }));
const f = vi.hoisted(() => ({ dashboard: null as unknown, manage: false, closed: null as null | { reason: string; child: string | null } }));
vi.mock("@/lib/parent-dashboard-server", () => ({ parentDashboard: async () => f.dashboard }));
vi.mock("@/lib/parent-dashboard-access", () => ({ planManagementAccess: async () => f.manage }));
vi.mock("@/components/plan-closed-note", () => ({
  closedNoteFor: async (_parent: string, dashboard: boolean) => (f.closed ? { closed: f.closed, dashboardOpen: dashboard } : null),
  PlanClosedNote: ({ on, dashboardOpen }: { on: string; dashboardOpen?: boolean }) => `Your plan is closed, on ${on}${dashboardOpen ? ", dashboard open" : ""}`,
}));
vi.mock("@/components/account-child-details", () => ({
  childRows: async () => [{ id: "c1", first_name: "Leah" }],
  childFacts: () => "Grade 3 · BC",
  ChildDetailsView: () => "Child details",
  ChildDetailsUnavailable: () => "Children unavailable",
}));
vi.mock("@/components/family-delete", () => ({ FamilyDelete: ({ child }: { child?: { name: string } }) => (child ? `Delete ${child.name}` : "Delete this family") }));
vi.mock("@/components/sign-out", () => ({ SignOut: () => null }));
vi.mock("@/components/account-add-child", () => ({ AddChild: () => null }));
vi.mock("@/lib/supabase-auth", () => ({
  parentId: async () => "p1",
  sessionClient: async () => ({
    from: () => ({
      select: () => {
        const query = { order: () => query, maybeSingle: async () => ({ data: { postal: null, time_zone: "America/Vancouver" } }), then: (resolve: (r: { data: unknown[] }) => unknown) => resolve({ data: [{ card_saved_at: "2026-10-01" }] }) };
        return query;
      },
    }),
  }),
}));
import AccountSettings from "./page";

const page = async (query: Record<string, string> = {}) => renderToStaticMarkup(await AccountSettings({ searchParams: Promise.resolve(query), params: Promise.resolve({}) }));
beforeEach(() => { f.dashboard = null; f.manage = false; f.closed = null; });

it("a closed family with a plan gets its children, sign-in links and the deletes, with a plain note and no dashboard", async () => {
  f.manage = true; f.closed = { reason: "payment_failed", child: "Leah" };
  const out = await page();
  for (const text of ["Your plan is closed, on account", "Child details", "Delete Leah", "Delete this family", 'href="/account/password"', 'href="/account/pin"', 'href="/account/maya-notice"']) expect(out).toContain(text);
  expect(out).not.toContain("Update card");
});

it.each(["updated", "unchanged", "failed"])("sends the card notice '%s' from Stripe's return on to Plan and billing", async (card) => {
  f.manage = true;
  await expect(page({ card })).rejects.toThrow(`REDIRECT /account/plan?card=${card}`);
});

it("keeps the retry session on the way to Plan and billing, and ignores unknown notices", async () => {
  f.manage = true;
  await expect(page({ card: "unconfirmed", retryCard: "cs_test_abc" })).rejects.toThrow("REDIRECT /account/plan?card=unconfirmed&retryCard=cs_test_abc");
  expect(await page({ card: "other" })).toContain("Child details");
});

it("checks access before it forwards a card notice", async () => {
  await expect(page({ card: "updated" })).rejects.toThrow("REDIRECT /account");
  await expect(page({ card: "updated" })).rejects.not.toThrow("/account/plan");
});

it("a family with no plan and no dashboard goes to Parent home, as before", async () => {
  await expect(page()).rejects.toThrow("REDIRECT /account");
});

it("a dashboard family sees no closed note", async () => {
  f.dashboard = { children: [] };
  const out = await page();
  expect(out).not.toContain("Your plan is closed");
  expect(out).toContain("Child details");
});

it("a stopped family whose dashboard stays open (the switch on) still reads why, without the dashboard named (#709)", async () => {
  f.dashboard = { children: [] }; f.closed = { reason: "payment_failed", child: "Leah" };
  expect(await page()).toContain("Your plan is closed, on account, dashboard open");
});

it("a paying family whose dashboard read failed gets the page with no closed note", async () => {
  f.manage = true; f.closed = null;
  const out = await page();
  expect(out).not.toContain("Your plan is closed");
  expect(out).toContain("Child details");
});
