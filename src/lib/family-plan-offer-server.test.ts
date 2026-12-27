import { readdirSync, readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ db: null as SupabaseClient<Database> | null }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => f.db }));
import { familyKeepsFreeMonth, loadFamilyPlanOffer, recordCheckoutTerms } from "@/lib/family-plan-offer-server";

const answers = (reply: (path: string, body: Record<string, unknown>) => unknown) => createClient<Database>("https://fixture.invalid", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) =>
  Response.json(reply(new URL(String(input)).pathname, init?.body ? JSON.parse(String(init.body)) : {})) } });

it.each(["new", "own", "none", "ended"] as const)("loads the %s family offer for the owned child before a card exists", async window => {
  f.db = answers((path, body) => {
    expect(path).toBe("/rest/v1/rpc/family_plan_offer_v3");
    expect(body).toEqual({ p_parent: "parent", p_child: "child", p_agreed_cents: 7999 });
    return { monthly_cents: 5999, window, ends_at: null };
  });
  expect(await loadFamilyPlanOffer("parent", "child")).toEqual({ monthly: 59.99, window });
});

it("names the free month's end on the family's own date", async () => {
  f.db = answers(path => path.endsWith("family_plan_offer_v3") ? { monthly_cents: 5999, window: "open", ends_at: "2026-12-11T04:00:00Z" } : []);
  expect(await loadFamilyPlanOffer("parent", "child")).toEqual({ monthly: 59.99, window: "open", endsAt: "2026-12-11T04:00:00Z", endsOn: "December 10, 2026" });
});

it("saves the exact terms of the payment page", async () => {
  const sent: unknown[] = [];
  const db = answers((path, body) => { expect(path).toBe("/rest/v1/rpc/record_plan_checkout_terms_v2"); sent.push(body); return true; });
  expect(await recordCheckoutTerms(db, { cardId: "card", sessionId: "cs_1", offer: { monthly: 79.99, window: "none" } })).toBe(true);
  expect(await recordCheckoutTerms(db, { cardId: "card", sessionId: "cs_2", offer: { monthly: 59.99, window: "open", endsAt: "2026-12-11T04:00:00Z", endsOn: "December 10, 2026" } })).toBe(true);
  expect(sent).toEqual([
    { p_card: "card", p_session: "cs_1", p_agreed_cents: 7999, p_monthly_cents: 7999, p_window: "none", p_currency: "CAD" },
    { p_card: "card", p_session: "cs_2", p_agreed_cents: 7999, p_monthly_cents: 5999, p_window: "open", p_currency: "CAD", p_ends_at: "2026-12-11T04:00:00Z" },
  ]);
  expect(await recordCheckoutTerms(answers(() => false), { cardId: "card", sessionId: "cs_3", offer: { monthly: 79.99, window: "new" } })).toBe(false);
});

it.each([["new", true], ["own", true], ["none", false], ["ended", false]] as const)("reads whether a family keeps a free month: %s", async (window, keeps) => {
  const db = answers(path => path.endsWith("/children") ? [{ id: "child" }] : path.endsWith("/tell_family_plan_offer_v2") ? { monthly_cents: 7999, window, ends_at: null } : null);
  expect(await familyKeepsFreeMonth(db, "parent")).toBe(keeps);
});

it.each([null, { monthly_cents: 5999, window: "unknown" }, { monthly_cents: 0, window: "new" }, { monthly_cents: 5999, window: "open", ends_at: null }, { monthly_cents: 5999, window: "bad" }])("keeps unreadable or uncertain terms unavailable: %j", async answer => {
  f.db = createClient<Database>("https://fixture.invalid", "synthetic", { global: { fetch: async () => Response.json(answer) } });
  expect(await loadFamilyPlanOffer("parent", "child")).toBeNull();
});

it("keeps a failed database read unavailable", async () => {
  f.db = createClient<Database>("https://fixture.invalid", "synthetic", { global: { fetch: async () => Response.json({ message: "Synthetic failure" }, { status: 403 }) } });
  expect(await loadFamilyPlanOffer("parent", "child")).toBeNull();
  f.db = null;
  expect(await loadFamilyPlanOffer("parent", "child")).toBeNull();
});

it("keeps the read that records nothing out of everything a parent sees", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).map(file => file.replaceAll("\\", "/")).filter(file => /\.tsx?$/.test(file) && !/\.(test|fixture)\.tsx?$/.test(file));
  const readers = files.filter(file => /\b(loadFamilyPlanOffer|readFamilyPlanOffer)\b/.test(readFileSync(`src/${file}`, "utf8")));
  expect(readers.sort()).toEqual(["app/api/admin/cards/[id]/start/route.ts", "lib/admin-store.ts", "lib/family-plan-offer-server.ts", "lib/signup-discount-server.ts"]);
});
