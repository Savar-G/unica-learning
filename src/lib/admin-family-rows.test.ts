// The family and email pages read only their families' dashboard rows (familyDashboardRows): through a fake PostgREST
// server and a fake Stripe, the family buildDashboard works out from them equals the one from the whole read
// (dashboardRows), every database read filters by the family or by id, and Stripe is asked only about the family's cards.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EmailView } from "@/components/admin-email";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import type { CardEvidence, StripeAnswer } from "@/lib/saved-card";

const fake = vi.hoisted(() => ({ subscriptionLists: [] as (string | null)[], cardChecks: [] as string[], metadata: {} as CardEvidence["metadata"] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/saved-card-server", () => ({ stripeCardProvider: () => ({}) }));
vi.mock("@/lib/saved-card", () => ({
  findSavedCard: async (c: { id: string }): Promise<StripeAnswer> => {
    fake.cardChecks.push(c.id);
    if (c.id !== CARD_A2) return { state: "absent" };
    const evidence: CardEvidence = {
      ref: c.id, customer: "cus_a", savedFor: null, savedAt: "2026-11-05T00:00:00.000Z", metadata: fake.metadata,
      session: "cs_fixture", setupIntent: null, paymentMethod: null,
    };
    return { state: "saved", evidence, all: [evidence] };
  },
}));
vi.mock("@/lib/stripe", () => ({
  stripe: () => ({
    subscriptions: {
      list: (p: { customer?: string }) => ({
        autoPagingToArray: async () => {
          fake.subscriptionLists.push(p.customer ?? null);
          return SUBS.filter((s) => !p.customer || s.customer === p.customer);
        },
      }),
    },
  }),
}));
import { dashboardRows, emailParent, familyDashboardRows, getEmailCopy, type AdminSession } from "@/lib/admin-store";
import { buildDashboard } from "@/lib/admin-dashboard";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(1), B = id(2), C = id(3);
const CARD_A1 = id(31), CARD_A2 = id(32);
const at = (d: number) => new Date(Date.UTC(2026, 10, d)).toISOString();
const sub = (n: number, customer: string, status: string, d: number) => ({
  id: `sub_${n}`, customer, status, start_date: Date.UTC(2026, 10, d) / 1000, created: Date.UTC(2026, 10, d) / 1000, ended_at: null, canceled_at: null,
  trial_end: Date.UTC(2026, 11, d) / 1000, items: { data: [{ quantity: 1, price: { unit_amount: 7999, currency: "cad", recurring: { interval: "month", interval_count: 1 } } }] },
});
const SUBS = [sub(1, "cus_a", "trialing", 6), sub(2, "cus_b", "active", 4), sub(3, "cus_a", "canceled", 2)];

type Row = Record<string, unknown>;
const parent = (p: string, d: number) => ({ id: p, created_at: at(d), name: `Parent ${p.slice(-1)}`, email: `p${p.slice(-1)}@example.invalid`, phone: null, postal: null, source: {} });
const child = (n: number, p: string) => ({ id: id(n), created_at: at(1), parent_id: p, first_name: `Kid ${n}`, grade: 3, province: "bc" });
const test = (n: number, p: string, c: number, d: number) => ({
  id: id(n), created_at: at(d), status: "completed", parent_id: p, child_id: id(c), grade: 3, province: "bc", started_at: at(d), completed_at: at(d), last_answer_at: at(d), answers: [{ count: 30 }],
});
const report = (n: number, test: number, p: string, c: number) => ({
  id: id(n), created_at: at(3), assessment_id: id(test), parent_id: p, child_id: id(c), emailed_at: at(3), email_id: `re_r${n}`, email_error: null, alerted_at: at(3), alert_error: null, email_clicks: 0, email_first_clicked_at: null,
});
const email = (n: number, p: string, c: number | null, testId: number | null, kind: string) => ({
  id: id(n), created_at: at(2), parent_id: p, child_id: c && id(c), assessment_id: testId && id(testId), kind, status: "sent", attempts: 1, sent_at: at(2), error: null, clicks: 0, first_clicked_at: null,
});
const card = (cid: string, p: string, c: number, customer: string, saved: string | null) => ({
  id: cid, created_at: at(4), updated_at: at(4), parent_id: p, child_id: id(c), plan: "one", price: 79.99, stripe_customer_id: customer, card_saved_at: saved,
});
const tables: Record<string, Row[]> = {
  admin_parents: [parent(A, 1), parent(B, 1), parent(C, 1)],
  admin_children: [child(11, A), child(12, B), child(13, C)],
  // B's test 22 is named by A's email below (no constraint ties an email's test to its family)
  admin_assessments: [test(21, A, 11, 2), test(22, B, 12, 3), test(23, C, 13, 3)],
  // the report of A's test is filed under B (a lookup by test id, outside the family)
  admin_reports: [report(41, 21, B, 11), report(42, 22, B, 12)],
  admin_card_setups: [card(CARD_A1, A, 11, "cus_a", at(4)), card(CARD_A2, A, 11, "cus_a", null), card(id(33), B, 12, "cus_b", null)],
  admin_waitlist_joins: [{ id: id(51), created_at: at(2), parent_id: A, child_id: id(11), province: "bc" }],
  email_log: [email(61, A, 12, 22, "continue"), email(62, A, null, null, "unsubscribe"), email(63, B, 12, null, "start")],
  email_copies: [
    { id: id(71), email_id: "re_1", email_log_id: id(61), report_id: null, report_email: null },
    { id: id(72), email_id: "re_r41", email_log_id: null, report_id: id(41), report_email: "parent" },
    // another family's copy with the same Resend id and a higher id: the whole read joins re_1's events to it
    { id: id(73), email_id: "re_1", email_log_id: id(63), report_id: null, report_email: null },
    { id: id(74), email_id: "re_9", email_log_id: id(63), report_id: null, report_email: null },
  ],
  email_events: [
    { id: id(81), email_id: "re_1", type: "delivered", occurred_at: at(2), detail: null },
    { id: id(82), email_id: "re_r41", type: "bounced", occurred_at: at(3), detail: "full" },
    { id: id(83), email_id: "re_9", type: "delivered", occurred_at: at(3), detail: null },
    { id: id(84), email_id: "re_s1", type: "bounced", occurred_at: at(4), detail: "no such user" },
    { id: id(85), email_id: "re_w1", type: "delivered", occurred_at: at(5), detail: null },
    { id: id(86), email_id: "re_plan1", type: "delivered", occurred_at: at(6), detail: null },
  ],
  // The send log: A's scan link (with a bounce), B's sign-in link, and a team digest about no family.
  email_sends: [
    { id: id(91), created_at: at(4), kind: "scan_link", parent_id: A, child_id: id(11), outcome: "sent", email_id: "re_s1", error: null, subject: "Take pictures of Kid 11's workbook pages" },
    { id: id(92), created_at: at(4), kind: "sign_in_link", parent_id: B, child_id: null, outcome: "sent", email_id: "re_s2", error: null, subject: null },
    { id: id(93), created_at: at(5), kind: "team_digest", parent_id: null, child_id: null, outcome: "sent", email_id: "re_s3", error: null, subject: "Unica daily digest" },
  ],
  workbook_emails: [
    { id: id(95), created_at: at(5), parent_id: A, child_id: id(11), kind: "dispatch", status: "sent", attempts: 1, sent_at: at(5), email_id: "re_w1", error: null, subject: "Kid 11's workbook is on its way" },
  ],
  plan_starts: [
    { card_setup_id: CARD_A1, generation: 1, parent_id: A, started_at: at(4), email_send_status: "sent", email_attempts: 1, email_claimed_at: at(5), email_sent_at: at(6), email_provider_id: "re_plan1", email_error: null, email_to: "p1@example.invalid", email_subject: "Welcome to Unica Learning: Kid 11's plan", email_text: "Your free month has started.", email_html: "<p>Your free month has started.</p>" },
    { card_setup_id: CARD_A1, generation: 2, parent_id: A, started_at: at(7), email_send_status: "unknown", email_attempts: 1, email_claimed_at: at(7), email_sent_at: null, email_provider_id: null, email_error: "No answer", email_to: "p1@example.invalid", email_subject: "Your plan restarted", email_text: "Your plan has restarted.", email_html: null },
    { card_setup_id: CARD_A2, generation: 1, parent_id: A, started_at: at(4), email_send_status: null, email_attempts: 0, email_claimed_at: null, email_sent_at: null, email_provider_id: null, email_error: null },
  ],
  test_accounts: [{ parent_id: C }],
};

function server(planRows = tables.plan_starts) {
  const requests: string[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const name = url.pathname.split("/").at(-1)!;
    requests.push(`${name}?${[...url.searchParams].filter(([k]) => !["select", "order", "offset", "limit"].includes(k)).map(([k, v]) => `${k}=${v}`).join("&")}`);
    if (name === "admin_team_ids") return Response.json([]);
    let rows = [...(name === "plan_starts" ? planRows : tables[name] ?? [])];
    for (const [key, value] of url.searchParams) {
      if (["select", "order", "offset", "limit"].includes(key)) continue;
      if (value.startsWith("eq.")) rows = rows.filter((r) => String(r[key]) === value.slice(3));
      else if (value.startsWith("in.(")) rows = rows.filter((r) => value.slice(4, -1).split(",").includes(String(r[key])));
      else if (value === "not.is.null") rows = rows.filter((r) => r[key] != null);
      else throw new Error(`fake server: filter ${key}=${value}`);
    }
    const single = new Headers(init?.headers).get("accept") === "application/vnd.pgrst.object+json";
    if (single) return Response.json(rows[0] ?? null);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return Response.json(rows.slice(offset, offset + Number(url.searchParams.get("limit") ?? rows.length)));
  };
  const db = createClient<Database>("https://example.com", "test", { global: { fetch: fetch as typeof globalThis.fetch } });
  return { admin: { db, userId: id(9999), email: "admin@example.invalid" } as AdminSession, requests };
}

const now = new Date("2026-11-10T20:00:00.000Z");
const familyOf = (rows: Awaited<ReturnType<typeof dashboardRows>>, p: string) => {
  const d = buildDashboard(rows, "7d", now, { withTests: true });
  const f = d.families.find((x) => x.id === p) ?? null;
  return { f, needs: d.needs.filter((n) => n.families.some((x) => x.id === p)).map((n) => n.title) };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  fake.subscriptionLists = [];
  fake.cardChecks = [];
  fake.metadata = {};
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each([[A], [B], [C], [A, B]])("gives family %s what the whole read gives it", async (...families) => {
  const whole = await dashboardRows(server().admin);
  const s = server();
  const scoped = await familyDashboardRows(s.admin, families);
  for (const p of families) expect(familyOf(scoped, p)).toEqual(familyOf(whole, p));
  // other families never show up
  expect(buildDashboard(scoped, "7d", now, { withTests: true }).families.map((f) => f.id).sort()).toEqual([...families].sort());
});

it("keeps the edge cases of the whole read: another family's report, test and copy", async () => {
  const { f } = familyOf(await familyDashboardRows(server().admin, [A]), A);
  // A's test has its report, filed under B; A's email names B's test and child
  expect(f!.tests[0].reportId).toBe(id(41));
  expect(f!.emails.find((e) => e.id === id(61))).toMatchObject({ childName: "Kid 12" });
  // re_1's events join B's later copy, as in the whole read, so A's email has no delivery event
  expect(f!.emails.find((e) => e.id === id(61))!.delivery).toBeNull();
  // the card found in Stripe and the family's subscriptions
  expect(f!.cards.map((c) => c.foundInStripe).sort()).toEqual([false, true]);
  expect(f!.subscriptions.map((x) => x.id)).toEqual(["sub_3", "sub_1"]);
  // the send log and the workbook emails, each with its own Resend events
  expect(f!.emails.find((e) => e.id === `${id(91)}:send`)).toMatchObject({ kind: "scan_link", childName: "Kid 11", delivery: { type: "bounced", detail: "no such user" } });
  expect(f!.emails.find((e) => e.id === `${id(95)}:workbook`)).toMatchObject({ kind: "workbook_dispatch", subject: "Kid 11's workbook is on its way", delivery: { type: "delivered" } });
});

it("lists a team email about no family in the whole read, and in a family read only when asked for by id", async () => {
  const team = `${id(93)}:send`;
  expect(buildDashboard(await dashboardRows(server().admin), "7d", now).emails.some((e) => e.id === team)).toBe(true);
  expect(buildDashboard(await familyDashboardRows(server().admin, [A]), "7d", now).emails.some((e) => e.id === team)).toBe(false);
  const s = server();
  const d = buildDashboard(await familyDashboardRows(s.admin, [], { sendIds: [id(93)] }), "7d", now);
  expect(d.emails.find((e) => e.id === team)).toMatchObject({ kind: "team_digest", familyId: null, subject: "Unica daily digest" });
  expect(s.requests.filter((r) => r.endsWith("?") && !r.startsWith("admin_team_ids") && !r.startsWith("test_accounts"))).toEqual([]);
});

it("filters every database read by the family or by id, and asks Stripe only about the family's cards", async () => {
  const s = server();
  await familyDashboardRows(s.admin, [A]);
  const unfiltered = s.requests.filter((r) => r.endsWith("?") && !r.startsWith("admin_team_ids") && !r.startsWith("test_accounts"));
  expect(unfiltered).toEqual([]);
  expect(fake.cardChecks).toEqual([CARD_A2]);
  expect(fake.subscriptionLists).toEqual(["cus_a"]);
});

it.each(["v2_attempt_id", "checkout_version"] as const)("leaves a Stripe-only v2 card unsaved on the admin dashboard (%s)", async (marker) => {
  fake.metadata = { [marker]: marker === "v2_attempt_id" ? id(25) : "v2" };
  const rows = await familyDashboardRows(server().admin, [A]);
  const card = rows.cards.find((c) => c.id === CARD_A2);
  expect(card).toMatchObject({ card_saved_at: null });
  expect(card?.saved_in_stripe_only).toBeUndefined();
});

it("the whole read still lists every subscription and checks every unsaved card", async () => {
  await dashboardRows(server().admin);
  expect(fake.subscriptionLists).toEqual([null]);
  expect(fake.cardChecks.sort()).toEqual([CARD_A2, id(33)].sort());
});

it("finds the family of an email page's email, or none", async () => {
  const { admin } = server();
  expect(await emailParent(admin, id(61))).toBe(A);
  expect(await emailParent(admin, `${id(41)}:report`)).toBe(B);
  expect(await emailParent(admin, `${id(41)}:alert`)).toBe(B);
  expect(await emailParent(admin, `${id(91)}:send`)).toBe(A);
  expect(await emailParent(admin, `${id(95)}:workbook`)).toBe(A);
  // a team email about no family has none
  expect(await emailParent(admin, `${id(93)}:send`)).toBeNull();
  for (const bad of [id(99), `${id(41)}:other`, `${id(41)}:report:x`, "nope"]) expect(await emailParent(admin, bad)).toBeNull();
});

it("shows the plan welcome, actual send time and delivery in the whole and family reads", async () => {
  for (const loaded of [await dashboardRows(server().admin), await familyDashboardRows(server().admin, [A])]) {
    const d = buildDashboard(loaded, "all", now);
    const sent = d.emails.find((e) => e.id === `${CARD_A1}:1:plan`);
    expect(sent).toMatchObject({ kind: "plan_start", subject: "Welcome to Unica Learning: Kid 11's plan", at: at(6), childName: "Kid 11", state: "sent", status: "sent", attempts: 1, delivery: { type: "delivered", at: at(6) } });
    expect(d.families.find((f) => f.id === A)?.emails).toContainEqual(sent);
    expect(d.emails.find((e) => e.id === `${CARD_A1}:2:plan`)).toMatchObject({ state: "unknown", status: "pending", error: "No answer" });
    expect(d.emails.some((e) => e.id === `${CARD_A2}:1:plan`)).toBe(false);
    expect(d.emailSummary.find((s) => s.kind === "plan_start")).toMatchObject({ sent: 1, failed: 0, pending: 1 });
  }
});

it("opens the exact plan generation and its stored copy with delivery evidence", async () => {
  const { admin } = server();
  expect(await emailParent(admin, `${CARD_A1}:1:plan`)).toBe(A);
  expect(await getEmailCopy(admin, `${CARD_A1}:1:plan`)).toMatchObject({ outcome: "sent", subject: "Welcome to Unica Learning: Kid 11's plan", to: "p1@example.invalid", text: "Your free month has started.", html: "<p>Your free month has started.</p>", events: [{ type: "delivered", at: at(6), detail: null }] });
  expect(await getEmailCopy(admin, `${CARD_A1}:2:plan`)).toMatchObject({ outcome: "unknown", subject: "Your plan restarted", events: [] });
  expect(await emailParent(admin, `${CARD_A1}:99:plan`)).toBeNull();
  for (const bad of [`${CARD_A1}:0:plan`, `${CARD_A1}:-1:plan`, `${CARD_A1}:1.5:plan`, `${CARD_A1}:1e2:plan`, `${CARD_A1}:1:plan:x`]) expect(await emailParent(admin, bad)).toBeNull();
});

it.each(["sending", "unknown"])("keeps %s truthful on the plan email detail page", async (status) => {
  const { admin } = server([{ ...tables.plan_starts[0], email_send_status: status, email_provider_id: null, email_sent_at: null }]);
  const d = buildDashboard(await familyDashboardRows(admin, [A]), "all", now);
  const e = d.emails.find((e) => e.id === `${CARD_A1}:1:plan`)!;
  const copy = await getEmailCopy(admin, e.id);
  const html = renderToStaticMarkup(createElement(EmailView, { e, copy, ctx: { path: "/admin/emails", query: {}, demo: false }, now: now.toISOString() }));
  if (status === "sending") {
    expect(html).toContain("Sending: no answer from Resend yet");
    expect(html).not.toContain("Delivery unknown");
  } else {
    expect(html).toContain("Delivery unknown");
    expect(html).not.toContain("Sending: no answer from Resend yet");
  }
});
