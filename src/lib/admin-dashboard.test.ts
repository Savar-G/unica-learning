import { describe, expect, it, vi } from "vitest";
import { LOG_KINDS } from "@/lib/email-log-kinds";
import { PARENT_SEND_KINDS, SEND_KINDS, TEAM_SEND_KINDS } from "@/lib/email-send-kinds";
import { familyPlanWords } from "@/lib/family-plan-words";
import { EMAIL_KINDS, STAGE_ACTION, activities, buildDashboard, buildFamilies, clickable, clicksText, deliveryLine, emailFailed, dayKey, monthlyAmount, pickRange, rangeDays, shiftDay, type DashboardRows, type RawEmail, type RawSubscription } from "@/lib/admin-dashboard";

// 2026-10-12 19:00 Pacific (PDT, UTC-7)
const NOW = new Date("2026-10-13T02:00:00Z");
const DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * DAY - hours * 3_600_000).toISOString();

function rows(over: Partial<DashboardRows> = {}): DashboardRows {
  return { parents: [], children: [], tests: [], reports: [], cards: [], waitlist: [], emails: [], deliveries: [], subscriptions: [], testIds: [], stripeNote: null, stripeMode: null, ...over };
}
const parent = (id: string, created: string) => ({ id, created_at: created, name: `Parent ${id}`, email: `${id}@example.com`, postal: "V3S 1A1", source: null });
const child = (id: string, parentId: string, province: "BC" | "ON" = "BC") => ({ id, created_at: ago(30), parent_id: parentId, first_name: `Kid ${id}`, grade: 3, province });
const test = (id: string, parentId: string, childId: string, started: string, completed: string | null, status: "in_progress" | "completed" | "expired" = completed ? "completed" : "in_progress") => ({
  id, created_at: started, status, parent_id: parentId, child_id: childId, grade: 3, province: "BC" as const, started_at: started, completed_at: completed, last_answer_at: completed ?? started, answered: 20,
});
const card = (id: string, parentId: string, created: string, saved: string | null, customer = `cus_${id}`) => ({
  id, created_at: created, updated_at: saved ?? created, parent_id: parentId, child_id: "c", plan: "one" as const, price: 99, stripe_customer_id: customer, card_saved_at: saved,
});
const email = (id: string, parentId: string, kind: RawEmail["kind"], at: string, status: RawEmail["status"] = "sent"): RawEmail => ({
  id, created_at: at, parent_id: parentId, child_id: "k1", assessment_id: null, kind, status, attempts: status === "failed" ? 3 : 1, sent_at: status === "sent" ? at : null, error: status === "failed" ? "429" : null, clicks: 0, first_clicked_at: null,
});

const sub = (customer: string, status: string, created: string, over: Partial<RawSubscription> = {}): RawSubscription => ({
  id: `sub_${customer}_${status}`, customer, status, created, endedAt: null, trialEnd: null, amount: 9900, quantity: 1, interval: "month", intervalCount: 1, currency: "cad", ...over,
});

describe("family stage", () => {
  const stageOf = (r: DashboardRows) => buildFamilies(r).map((f) => f.stage);

  it("is the furthest step each family reached", () => {
    const r = rows({
      parents: ["a", "b", "c", "d", "e", "f"].map((id) => parent(id, ago(10))),
      tests: [
        test("tb", "b", "kb", ago(9), null),
        test("tc", "c", "kc", ago(9), ago(9)),
        test("td", "d", "kd", ago(9), ago(9)),
        test("te", "e", "ke", ago(9), ago(9)),
        test("tf", "f", "kf", ago(9), ago(9)),
      ],
      cards: [card("d", "d", ago(8), null), card("e", "e", ago(8), ago(8)), card("f", "f", ago(8), ago(8))],
      subscriptions: [sub("cus_f", "active", ago(2))],
    });
    expect(stageOf(r)).toEqual(["account", "started", "finished", "card_started", "card_saved", "paying"]);
  });

  it("counts only a live Stripe subscription as paying; an ended one is cancelled", () => {
    const r = rows({
      parents: [parent("a", ago(10)), parent("b", ago(10))],
      cards: [card("a", "a", ago(8), ago(8)), card("b", "b", ago(8), ago(8))],
      subscriptions: [
        sub("cus_a", "canceled", ago(3)),
        sub("cus_b", "canceled", ago(1)),
        sub("cus_b", "past_due", ago(5)),
      ],
    });
    const [a, b] = buildFamilies(r);
    expect(a.stage).toBe("cancelled");
    expect(b.stage).toBe("paying");
    expect(b.subscription?.status).toBe("past_due");
  });

  it("puts a finished non-BC family on the waitlist, unless it went on to a card", () => {
    const r = rows({
      parents: [parent("a", ago(10)), parent("b", ago(10))],
      tests: [test("ta", "a", "ka", ago(9), ago(9)), test("tb", "b", "kb", ago(9), ago(9))],
      waitlist: [{ id: "w1", created_at: ago(8), parent_id: "a", child_id: "ka", province: "ON" }, { id: "w2", created_at: ago(8), parent_id: "b", child_id: "kb", province: "ON" }],
      cards: [card("b", "b", ago(7), null)],
    });
    expect(stageOf(r)).toEqual(["waitlist", "card_started"]);
  });

  it("dates the stage from the first time it was reached, and flags an expired-only family", () => {
    const r = rows({
      parents: [parent("a", ago(10))],
      tests: [test("t1", "a", "k1", ago(9), null, "expired"), test("t2", "a", "k1", ago(3), null, "expired")],
    });
    const [f] = buildFamilies(r);
    expect(f.stage).toBe("started");
    expect(f.stageAt).toBe(ago(9));
    expect(f.expired).toBe(true);
    expect(f.tests.map((t) => t.id)).toEqual(["t2", "t1"]);
  });

  it("keeps the signup source and the saved promo separately on the admin family", () => {
    const r = rows({ parents: [
      { ...parent("a", ago(1)), source: { utm_source: "booth", signup_promo_code: "STMATTHEWS" } },
      { ...parent("b", ago(1)), source: { utm_source: "STMATTHEWS" } },
    ] });
    const [discount, sourceOnly] = buildFamilies(r);
    expect(discount).toMatchObject({ source: "booth", promoCode: "STMATTHEWS" });
    expect(sourceOnly.promoCode).toBeUndefined();
  });

  it("names the source from utm_source, else the referrer's host", () => {
    const r = rows({ parents: [{ ...parent("a", ago(1)), source: { referrer: "https://www.google.com/search?q=x" } }, { ...parent("b", ago(1)), source: { utm_source: "facebook", referrer: "https://l.facebook.com/" } }, parent("c", ago(1))] });
    expect(buildFamilies(r).map((f) => f.source)).toEqual(["google.com", "facebook", null]);
  });
});

it.each(["claimed", "sent", "failed"] as const)("R421W-4: a %s weekly email has a complete admin subject", (status) => {
  const families = buildFamilies(rows({ parents: [parent("a", ago(10))], emails: [{ ...email("weekly", "a", "maya_weekly", ago(1), status), child_id: null }] }));
  expect(families[0].emails[0].subject).toBe("Weekly Maya email");
});

describe("emails", () => {
  const r = rows({
    parents: [parent("a", ago(10))],
    children: [child("k1", "a")],
    tests: [test("t1", "a", "k1", ago(9), ago(5))],
    reports: [
      { id: "r1", created_at: ago(5), assessment_id: "t1", parent_id: "a", child_id: "k1", emailed_at: null, email_id: null, email_error: "Resend 500", alerted_at: ago(5), alert_error: null, email_clicks: 0, email_first_clicked_at: null },
    ],
    emails: [email("e1", "a", "start", ago(9, 1)), email("e2", "a", "continue", ago(8), "failed"), email("e3", "a", "unsubscribe", ago(7), null)],
  });

  it("joins reminder emails, report emails and alerts, newest first, with their subjects", () => {
    const [f] = buildFamilies(r);
    expect(f.emails.map((e) => [e.kind, e.status])).toEqual([
      ["report", "failed"], ["alert", "sent"], ["unsubscribe", "sent"], ["continue", "failed"], ["start", "sent"],
    ]);
    expect(f.emails.find((e) => e.kind === "start")?.subject).toBe("Kid k1's free math check is ready");
    expect(f.emails.find((e) => e.kind === "alert")?.subject).toBe("Test finished: Kid k1, grade 3, working at ...");
    expect(f.lastEmail?.kind).toBe("report");
    expect(f.unsubscribed).toBe(true);
  });

  it("sums each email kind: sent, failed and the last send", () => {
    const d = buildDashboard(r, "all", NOW);
    const row = (kind: string) => d.emailSummary.find((e) => e.kind === kind)!;
    expect(row("start")).toMatchObject({ sent: 1, failed: 0, last: ago(9, 1) });
    expect(row("continue")).toMatchObject({ sent: 0, failed: 1, last: null });
    expect(row("report")).toMatchObject({ sent: 0, failed: 1 });
    expect(d.needs.map((n) => n.title)).toContain("Email failed");
  });

  // B13: emailed_at is the claim time, so only the email id proves the report email went (report-row-ledger.ts).
  it("shows a report email as sent only when it has an email id, and an unknown send as unknown", () => {
    const report = (id: string, over: object) => ({ id, created_at: ago(5), assessment_id: "t1", parent_id: "a", child_id: "k1", emailed_at: ago(5), email_id: null, email_error: null, alerted_at: ago(5), alert_error: null, email_clicks: 0, email_first_clicked_at: null, ...over });
    const d = rows({
      parents: [parent("a", ago(10))], children: [child("k1", "a")], tests: [test("t1", "a", "k1", ago(9), ago(5))],
      reports: [report("claimed", {}), report("unknown", { email_error: "timeout" }), report("sent", { email_id: "re_1" })],
      emails: [{ ...email("e1", "a", "continue", ago(8), "claimed"), error: "timeout" }, email("e2", "a", "come_back", ago(7), "claimed")],
    });
    const byId = Object.fromEntries(buildFamilies(d, NOW)[0].emails.map((e) => [e.id, [e.state, e.status]]));
    expect(byId).toMatchObject({
      "claimed:report": ["claimed", "pending"], "unknown:report": ["unknown", "pending"], "sent:report": ["sent", "sent"],
      e1: ["unknown", "pending"], e2: ["claimed", "pending"],
    });
    expect(buildDashboard(d, "all", NOW).emailSummary.find((e) => e.kind === "report")).toMatchObject({ sent: 1, failed: 0, pending: 2 });
  });
});

describe("days and ranges", () => {
  it("uses Pacific days", () => {
    expect(dayKey("2026-10-13T06:59:00Z")).toBe("2026-10-12");
    expect(dayKey("2026-10-13T07:00:00Z")).toBe("2026-10-13");
  });

  it("steps calendar days across a DST change without skipping one", () => {
    expect(shiftDay("2026-11-02", -1)).toBe("2026-11-01");
    expect(shiftDay("2026-03-01", 1)).toBe("2026-03-02");
    // BC no longer falls back. 07:30 UTC is November 3, not November 2.
    const days = rangeDays("7d", new Date("2026-11-03T07:30:00Z"), null);
    expect(days).toEqual(["2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]);
  });

  it("starts all time at the first signup, with at least 14 days", () => {
    expect(rangeDays("all", NOW, ago(3))).toHaveLength(14);
    const long = rangeDays("all", NOW, ago(40));
    expect(long[0]).toBe(dayKey(ago(40)));
    expect(long.at(-1)).toBe("2026-10-12");
    expect(rangeDays("today", NOW, null)).toEqual(["2026-10-12"]);
  });

  it("reads only known ranges from the address", () => {
    expect(pickRange("30d")).toBe("30d");
    expect(pickRange("toString")).toBe("7d");
    expect(pickRange(undefined)).toBe("7d");
  });
});

describe("dashboard numbers", () => {
  const r = rows({
    parents: [parent("a", ago(1)), parent("b", ago(2)), parent("c", ago(9)), parent("d", ago(40))],
    tests: [test("ta", "a", "ka", ago(1), ago(1)), test("tb", "b", "kb", ago(2), null), test("tc", "c", "kc", ago(9), ago(9))],
    cards: [card("c", "c", ago(9), ago(8))],
  });

  it("counts the range and the same number of days before it", () => {
    const d = buildDashboard(r, "7d", NOW);
    const k = Object.fromEntries(d.kpis.map((x) => [x.key, x]));
    expect([k.accounts.value, k.accounts.prev]).toEqual([2, 1]);
    expect([k.started.value, k.finished.value, k.completion.value]).toEqual([2, 1, 50]);
    expect([k.saved.value, k.saved.prev]).toEqual([0, 1]);
    expect(k.accounts.spark).toHaveLength(7);
    expect(d.series.reduce((n, s) => n + s.accounts, 0)).toBe(2);
  });

  it("has no previous period for all time", () => {
    const d = buildDashboard(r, "all", NOW);
    expect(d.kpis.every((k) => k.prev === null)).toBe(true);
    expect(d.kpis.find((k) => k.key === "accounts")?.value).toBe(4);
  });

  it("builds the funnel from families that got at least that far", () => {
    const d = buildDashboard(r, "all", NOW);
    expect(d.funnel.map((s) => s.ever)).toEqual([4, 3, 2, 1, 1, 0, 0]);
    expect(buildDashboard(r, "7d", NOW).funnel.map((s) => s.inRange)).toEqual([2, 2, 1, 0, 0, 0, 0]);
    expect(d.stageCounts).toMatchObject({ account: 1, started: 1, finished: 1, card_saved: 1, paying: 0 });
    expect(d.needs.find((n) => n.title === "Start a subscription")?.families.map((f) => f.id)).toEqual(["c"]);
  });

  it("lists the activity newest first, one event per step", () => {
    const events = activities(buildFamilies(r));
    expect(events[0]).toMatchObject({ familyId: "a" });
    expect(events.filter((e) => e.familyId === "c").map((e) => e.kind).sort()).toEqual(["account", "card_saved", "card_start", "test_finish", "test_start"]);
    expect(events.map((e) => e.at)).toEqual([...events.map((e) => e.at)].sort().reverse());
  });
});

describe("team and test families", () => {
  const r = rows({
    parents: [parent("a", ago(1)), parent("team", ago(1)), parent("t", ago(40))],
    tests: [test("ta", "a", "ka", ago(1), ago(1)), test("tt", "team", "kt", ago(1), ago(1))],
    testIds: ["team", "t"],
  });

  it("leaves them out of every number unless asked", () => {
    const d = buildDashboard(r, "all", NOW);
    expect(d.families.map((f) => f.id)).toEqual(["a"]);
    expect(d.kpis.find((k) => k.key === "finished")?.value).toBe(1);
    expect(d.activity.every((a) => a.familyId === "a")).toBe(true);
    expect({ ...d.tests, ids: [...d.tests.ids].sort() }).toEqual({ count: 2, shown: false, ids: ["t", "team"] });
    expect(d.real.families.map((f) => f.id)).toEqual(["a"]);
    expect(d.days).toHaveLength(14);
  });

  it("lists and marks them when asked, and still leaves them out of every number", () => {
    const d = buildDashboard(r, "all", NOW, { withTests: true });
    const real = buildDashboard(r, "all", NOW);
    expect(d.families).toHaveLength(3);
    expect(d.families.filter((f) => f.test).map((f) => f.id).sort()).toEqual(["t", "team"]);
    expect(d.kpis.map((k) => [k.key, k.value])).toEqual(real.kpis.map((k) => [k.key, k.value]));
    expect(d.kpis.find((k) => k.key === "finished")?.value).toBe(1);
    expect(d.funnel).toEqual(real.funnel);
    expect(d.stageCounts).toEqual(real.stageCounts);
    expect(d.days).toEqual(real.days);
    expect(d.days[0]).not.toBe(dayKey(ago(40)));
    expect({ ...d.tests, ids: [...d.tests.ids].sort() }).toEqual({ count: 2, shown: true, ids: ["t", "team"] });
    // the lists hold the test families; the real lists that every count reads do not
    expect(d.real.families.map((f) => f.id)).toEqual(real.families.map((f) => f.id));
    expect(d.real.emails).toEqual(real.emails);
    expect(d.real.activity).toEqual(real.activity);
  });
});

describe("accuracy rules", () => {
  it("shows a family whose subscription ended as cancelled, never as one to start", () => {
    const r = rows({
      parents: [parent("a", ago(20)), parent("b", ago(20))],
      cards: [card("a", "a", ago(15), ago(15)), card("b", "b", ago(15), ago(15))],
      subscriptions: [sub("cus_a", "canceled", ago(10), { endedAt: ago(3) }), sub("cus_b", "incomplete_expired", ago(10))],
    });
    const d = buildDashboard(r, "all", NOW);
    const a = d.families.find((f) => f.id === "a")!;
    const b = d.families.find((f) => f.id === "b")!;
    expect(a.stage).toBe("cancelled");
    expect(a.stageAt).toBe(ago(3));
    expect(b.stage).toBe("card_saved");
    expect(b.subscriptions).toHaveLength(0);
    expect(d.needs.find((n) => n.title === "Start a subscription")?.families.map((f) => f.id)).toEqual(["b"]);
    expect(d.funnel.find((s) => s.stage === "paying")?.ever).toBe(1);
    expect(d.kpis.find((k) => k.key === "paying")?.value).toBe(0);
  });

  it("shows the free trial as its own stage, and paying only after the first charge (D-139)", () => {
    const r = rows({
      parents: [parent("a", ago(20)), parent("b", ago(30))],
      cards: [card("a", "a", ago(15), ago(15)), card("b", "b", ago(25), ago(25))],
      subscriptions: [
        sub("cus_a", "trialing", ago(5), { trialEnd: ago(-9) }),
        sub("cus_b", "active", ago(20), { trialEnd: ago(6), amount: 7999 }),
      ],
    });
    const d = buildDashboard(r, "all", NOW);
    expect(d.families.find((f) => f.id === "a")?.stage).toBe("trial");
    const b = d.families.find((f) => f.id === "b")!;
    expect(b.stage).toBe("paying");
    expect(b.stageAt).toBe(ago(6));
    expect(d.kpis.find((k) => k.key === "trial")?.value).toBe(1);
    expect(d.kpis.find((k) => k.key === "paying")?.value).toBe(1);
    expect(d.kpis.find((k) => k.key === "mrr")?.value).toBe(79.99);
  });

  it("shows a family in a new free trial as in the trial, not paying, after an older paid plan ended", () => {
    const r = rows({
      parents: [parent("a", ago(120))],
      cards: [card("a", "a", ago(110), ago(110))],
      subscriptions: [
        sub("cus_a", "canceled", ago(100), { endedAt: ago(40), amount: 9900 }),
        sub("cus_a", "trialing", ago(5), { trialEnd: ago(-25), amount: 7999 }),
      ],
    });
    const d = buildDashboard(r, "all", NOW);
    const a = d.families.find((f) => f.id === "a")!;
    expect(a.stage).toBe("trial");
    expect(a.stageAt).toBe(ago(5));
    expect(d.kpis.find((k) => k.key === "trial")?.value).toBe(1);
    expect(d.kpis.find((k) => k.key === "paying")?.value).toBe(0);
    expect(d.kpis.find((k) => k.key === "mrr")?.value).toBe(0);
  });

  it("adds monthly revenue from paying subscriptions only, spread over their billing period", () => {
    expect(monthlyAmount(sub("x", "active", ago(1), { amount: 9900, quantity: 2 }))).toBe(198);
    expect(monthlyAmount(sub("x", "active", ago(1), { amount: 120000, interval: "year" }))).toBe(100);
    expect(monthlyAmount(sub("x", "active", ago(1), { amount: 9900, interval: "month", intervalCount: 3 }))).toBe(33);
    const r = rows({
      parents: [parent("a", ago(20)), parent("b", ago(20)), parent("c", ago(20))],
      cards: [card("a", "a", ago(15), ago(15)), card("b", "b", ago(15), ago(15)), card("c", "c", ago(15), ago(15))],
      subscriptions: [sub("cus_a", "active", ago(10)), sub("cus_b", "past_due", ago(10), { amount: 17900 }), sub("cus_c", "canceled", ago(10), { endedAt: ago(2) })],
    });
    const d = buildDashboard(r, "30d", NOW);
    const k = Object.fromEntries(d.kpis.map((x) => [x.key, x]));
    expect([k.paying.value, k.mrr.value, k.subscribed.value]).toEqual([2, 278, 3]);
    expect(d.needs.find((n) => n.title === "Payment failing")?.families.map((f) => f.id)).toEqual(["b"]);
  });

  it("counts each saved card, not each family", () => {
    const r = rows({ parents: [parent("a", ago(5))], cards: [card("a1", "a", ago(4), ago(4)), card("a2", "a", ago(3), ago(2))] });
    expect(buildDashboard(r, "7d", NOW).kpis.find((k) => k.key === "saved")?.value).toBe(2);
  });

  it("works out the finish rate from the tests started in the range, so it never passes 100%", () => {
    // started 9 days ago and finished 5 days ago: not in a 7-day cohort
    const r = rows({
      parents: [parent("a", ago(10))],
      tests: [test("old", "a", "k", ago(9), ago(5)), test("t1", "a", "k", ago(3), ago(3)), test("t2", "a", "k", ago(2), null)],
    });
    const k = Object.fromEntries(buildDashboard(r, "7d", NOW).kpis.map((x) => [x.key, x]));
    expect([k.finished.value, k.started.value, k.completion.value]).toEqual([2, 2, 50]);
  });

  it("compares today with yesterday up to the same time of day", () => {
    // NOW is 19:00 Pacific; yesterday at 17:00 counts, yesterday at 21:00 does not yet
    const r = rows({ parents: [parent("a", ago(0, 1)), parent("b", ago(1, 2)), parent("c", ago(1, -2))] });
    const k = buildDashboard(r, "today", NOW).kpis.find((x) => x.key === "accounts")!;
    expect([k.value, k.prev]).toEqual([1, 1]);
  });
});

// The next start reminder in the family drawer (D-102): the job's own rules, from the email log.
describe("next start reminder", () => {
  const H = 3_600_000;
  const added = ago(2);
  const family = (over: Partial<DashboardRows> = {}) =>
    rows({ parents: [{ ...parent("p", added), email: "priya@family.ca" }], children: [{ ...child("k1", "p"), created_at: added }], ...over });
  const next = (r: DashboardRows) => buildFamilies(r, NOW)[0].nextReminders;
  const startSent = (at: string) => email("e1", "p", "start", at);

  it("is the first one, 24 hours after the child was added, until it is logged", () => {
    expect(next(family())).toEqual([{ childName: "Kid k1", kind: "start", at: new Date(Date.parse(added) + 24 * H).toISOString() }]);
  });

  it("shows the same eligible cohort as the reminder job", () => {
    try {
      vi.stubEnv("SIGNUP_PAUSE_FROM", added);
      expect(next(family())).toEqual([]);
      vi.stubEnv("SIGNUP_PAUSE_FROM", new Date(Date.parse(added) + 1).toISOString());
      expect(next(family())).toMatchObject([{ kind: "start" }]);
      vi.stubEnv("SIGNUP_PAUSE_FROM", "malformed");
      expect(next(family())).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is the last one on day 3 once the first is logged, and none once both are", () => {
    const first = new Date(Date.parse(added) + 24 * H).toISOString();
    expect(next(family({ emails: [startSent(first)] }))).toEqual([{ childName: "Kid k1", kind: "start_followup", at: new Date(Date.parse(added) + 72 * H).toISOString() }]);
    expect(next(family({ emails: [startSent(first), email("e2", "p", "start_followup", ago(0))] }))).toEqual([]);
  });

  it("is 48 hours after a first one that went late", () => {
    const late = new Date(Date.parse(added) + 47 * H).toISOString();
    expect(next(family({ emails: [startSent(late)] }))).toMatchObject([{ kind: "start_followup", at: new Date(Date.parse(late) + 48 * H).toISOString() }]);
  });

  it("is none after an unsubscribe, for a child with a test, or for an address that cannot get email", () => {
    expect(next(family({ emails: [startSent(ago(1)), email("u", "p", "unsubscribe", ago(1))] }))).toEqual([]);
    expect(next(family({ tests: [test("t1", "p", "k1", ago(1), null)] }))).toEqual([]);
    expect(next(family({ parents: [parent("p", added)] }))).toEqual([]);
  });
});

// Resend's delivery events (D-104), joined to the email list through the kept copies.
describe("email delivery", () => {
  const report = { id: "r1", created_at: ago(1), assessment_id: "t1", parent_id: "p", child_id: "k1", emailed_at: ago(1), email_id: "re_1", email_error: null, alerted_at: ago(1), alert_error: null, email_clicks: 0, email_first_clicked_at: null };
  const r = (deliveries: DashboardRows["deliveries"]) => rows({
    parents: [parent("p", ago(5))], children: [child("k1", "p")], tests: [test("t1", "p", "k1", ago(2), ago(1))], reports: [report],
    emails: [email("e1", "p", "start", ago(3))], deliveries,
  });
  const at = (h: number) => ago(0, h);
  const log = { email_log_id: "e1", report_id: null, report_email: null };
  const byId = (d: DashboardRows) => Object.fromEntries(buildFamilies(d, NOW)[0].emails.map((e) => [e.id, e]));

  it("shows each email's newest event: a reminder, the report email and the alert each get their own", () => {
    const emails = byId(r([
      { ...log, type: "delivered", occurred_at: at(5), detail: null },
      { ...log, type: "complained", occurred_at: at(2), detail: null },
      { email_log_id: null, report_id: "r1", report_email: "parent", type: "bounced", occurred_at: at(3), detail: "Permanent: no such user" },
      { email_log_id: null, report_id: "r1", report_email: "alert", type: "delivered", occurred_at: at(3), detail: null },
    ]));
    expect(emails.e1.delivery).toEqual({ type: "complained", at: at(2), detail: null });
    expect(deliveryLine(emails["r1:report"])).toEqual({ text: "Bounced: Permanent: no such user", bad: true });
    expect(deliveryLine(emails["r1:alert"])).toEqual({ text: "Delivered", bad: false });
  });

  it("counts a bounced or spam-marked email as failed, and lists the family under Email failed", () => {
    const d = r([{ ...log, type: "bounced", occurred_at: at(2), detail: null }]);
    const e = byId(d).e1;
    expect(e.status).toBe("sent");
    expect(emailFailed(e)).toBe(true);
    expect(buildDashboard(d, "7d", NOW).needs.find((n) => n.title === "Email failed")?.families.map((f) => f.id)).toEqual(["p"]);
  });

  it("is nothing before an event arrives; a delay or a delivery is not a failure", () => {
    expect(byId(r([])).e1.delivery).toBeNull();
    expect(emailFailed(byId(r([{ ...log, type: "delivery_delayed", occurred_at: at(2), detail: null }])).e1)).toBe(false);
    expect(buildDashboard(r([{ ...log, type: "delivered", occurred_at: at(2), detail: null }]), "7d", NOW).needs.find((n) => n.title === "Email failed")).toBeUndefined();
  });
});

// Our own click tracking (D-105): the parent's visits from an email's button.
describe("email clicks", () => {
  const report = { id: "r1", created_at: ago(1), assessment_id: "t1", parent_id: "p", child_id: "k1", emailed_at: ago(1), email_id: "re_1", email_error: null, alerted_at: ago(1), alert_error: null, email_clicks: 3, email_first_clicked_at: ago(0, 20) };
  const d = rows({
    parents: [parent("p", ago(5))], children: [child("k1", "p")], tests: [test("t1", "p", "k1", ago(2), ago(1))], reports: [report],
    emails: [{ ...email("e1", "p", "start", ago(3)), clicks: 1, first_clicked_at: ago(2, 20) }, email("e2", "p", "start_followup", ago(1))],
  });
  const byId = Object.fromEntries(buildFamilies(d, NOW)[0].emails.map((e) => [e.id, e]));

  it("shows how many times the parent clicked each email, and when first", () => {
    expect(byId.e1.clicks).toEqual({ count: 1, first: ago(2, 20) });
    expect(clicksText(byId.e1)).toBe("Clicked once");
    expect(clicksText(byId["r1:report"])).toBe("Clicked 3 times");
    expect(byId.e2.clicks).toBeNull();
    expect(byId["r1:alert"].clicks).toBeNull();
  });

  it("counts the clicked emails of each kind in the summary", () => {
    const summary = Object.fromEntries(buildDashboard(d, "7d", NOW).emailSummary.map((k) => [k.kind, k]));
    expect([summary.start.clicked, summary.start_followup.clicked, summary.report.clicked]).toEqual([1, 0, 1]);
  });
});

describe("every email log kind (B1)", () => {
  it("has admin words for each kind the email log allows, in the admin's order", () => {
    expect(EMAIL_KINDS.map((k) => k.kind)).toEqual([
      "start", "start_followup", "continue", "come_back", "report", "alert", "unsubscribe", "maya_daily", "maya_weekly",
      "maya_unsubscribe", "monthly_summary", "monthly_summary_unsubscribe", "scan_inactivity", "first_pages",
      ...PARENT_SEND_KINDS, "workbook_welcome", "workbook_ready", "workbook_dispatch", ...TEAM_SEND_KINDS,
    ]);
    for (const kind of [...LOG_KINDS, ...SEND_KINDS]) expect(EMAIL_KINDS.some((k) => k.kind === kind)).toBe(true);
    // Each kind says who gets it: a parent, the team, or nobody (an unsubscribe).
    for (const kind of TEAM_SEND_KINDS) expect(EMAIL_KINDS.find((k) => k.kind === kind)?.to).toBe("You");
    for (const kind of PARENT_SEND_KINDS) expect(EMAIL_KINDS.find((k) => k.kind === kind)?.to).toBe("Parent");
  });

  it.each(LOG_KINDS)("builds the dashboard with a %s row", (kind) => {
    const r = rows({ parents: [parent("a", ago(10))], children: [child("k1", "a")], emails: [{ ...email("e", "a", kind, ago(1)), child_id: kind === "scan_inactivity" ? null : "k1" }] });
    const d = buildDashboard(r, "all", NOW);
    expect(d.emails).toHaveLength(1);
    expect(d.emailSummary.find((k) => k.kind === kind)?.sent).toBe(1);
  });

  it("names the scan reminder by its subject, and counts no click for it", () => {
    const [f] = buildFamilies(rows({ parents: [parent("a", ago(10))], emails: [{ ...email("e", "a", "scan_inactivity", ago(1)), child_id: null }] }));
    expect(f.emails[0].subject).toBe("Ready to scan your next page?");
    expect(clickable(f.emails[0])).toBe(false);
  });
});

it("names the admin's start button by its real text in the card saved step", () => {
  expect(STAGE_ACTION.card_saved).toContain(`press "${familyPlanWords.adminAction}" under Plans and delivery`);
  expect(familyPlanWords.adminAction).toBe("Workbook delivered: start plan");
  expect(STAGE_ACTION.card_saved).not.toContain("start free month");
});
