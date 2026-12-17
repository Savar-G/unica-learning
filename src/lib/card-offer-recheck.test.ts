import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { checkCard, findSavedCard, recordConfirmedCard, recordFoundCards, recordSavedCard, type CardEvidence, type SavedCards } from "@/lib/saved-card";

// UNI-360: a card Stripe saved from a report is recorded only while the report still offers the plan. These tests run the
// live store (supabaseCardStore) and the live decision (cardDecision, over attemptPurchase) on a database stand-in. The
// stand-in's record_report_card_v1 keeps the SQL function's rules: one call is one step that nothing can enter (the
// function's locks), it compares the decision's inputs with the rows and answers 'changed' when they differ, writes the
// saved mark (with its session) only when offered, and writes one alert per Checkout Session when not. A saved row
// answers saved at once to the session that saved it; another session's card is checked on its own. A session refused
// before stays refused. A row saved before the session was kept never changes: a session not offered gets its alert and
// answers saved, legacy_unverified.

vi.mock("server-only", () => ({}));
const newest = vi.hoisted(() => ({ lower: vi.fn() }));
vi.mock("@/lib/lower-placement", async (original) => ({ ...await original<typeof import("@/lib/lower-placement")>(), lowerPlacement: newest.lower }));

interface Child { country: string | null; province: string | null }
interface Attempt { id: string; status: "completed"; parentId: string; childId: string; reportOnly: boolean; grade: number; result: { status: "placed" | "clear"; start: { levelId: string; topicId: string } | null } }

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const CARD = "33333333-3333-4333-8333-333333333333";
const ATTEMPT = "44444444-4444-4444-8444-444444444444";
const LATER_ATTEMPT = "55555555-5555-4555-8555-555555555555";
const REPORT = "66666666-6666-4666-8666-666666666666";

const db = {
  child: { country: "CA", province: "BC" } as Child,
  attempts: new Map<string, Attempt>(),
  reports: new Map<string, { child_id: string; cta: string | null }>(),
  card: { id: CARD, parent_id: PARENT, child_id: CHILD, report_id: null as string | null, stripe_customer_id: "cus_1", card_saved_at: null as string | null, card_saved_session: null as string | null, plan: "one", price: 79.99 },
  alerts: [] as { session: string; detail: string | null; attempt: string | null }[],
  rpcCalls: 0,
  legacyRegistrations: [] as Record<string, unknown>[],
  /** report_card_methods_in_use_v1: the cards plan starts and card updates recorded for the customer. */
  methodsInUse: [] as string[],
  /** The family or child is being deleted. */
  deleting: false,
  /** Runs once, right before the next record call starts: a region write that committed after the decision's read. */
  beforeRecord: null as null | (() => void),
};

const attempt = (over: Partial<Attempt> = {}): Attempt => ({
  id: ATTEMPT, status: "completed", parentId: PARENT, childId: CHILD, reportOnly: false, grade: 4,
  result: { status: "placed", start: { levelId: "L4", topicId: "T1" } }, ...over,
});

function reset() {
  newest.lower.mockReset().mockResolvedValue(null);
  db.child = { country: "CA", province: "BC" };
  db.attempts = new Map([[ATTEMPT, attempt()]]);
  db.reports = new Map();
  db.card = { ...db.card, report_id: null, card_saved_at: null, card_saved_session: null, plan: "one", price: 79.99 };
  db.alerts = [];
  db.rpcCalls = 0;
  db.legacyRegistrations = [];
  db.methodsInUse = [];
  db.deleting = false;
  db.beforeRecord = null;
}

vi.mock("@/lib/assessment-v2-attempt/supabase-store", () => ({
  supabaseAssessmentV2Store: () => ({
    async readAttempt(id: string) {
      await Promise.resolve();
      const a = db.attempts.get(id);
      return a ? { attempt: { ...a, result: { ...a.result } }, answers: [] } : null;
    },
  }),
}));
vi.mock("@/lib/assessment-v2-report/child-reader", () => ({
  supabaseV2ChildReader: () => async (parentId: string, childId: string) => {
    await Promise.resolve();
    return parentId === PARENT && childId === CHILD ? { firstName: "Asha", ...db.child, subdivision: null, postal: null, timeZone: null } : null;
  },
}));

/** The SQL function's rules, in one synchronous step. */
function recordReportCard(p: Record<string, unknown>) {
  db.rpcCalls++;
  const before = db.beforeRecord;
  db.beforeRecord = null;
  before?.();
  const card = db.card;
  if (p.p_card !== card.id || p.p_customer !== card.stripe_customer_id) return { status: "no_match" };
  if (db.deleting) return { status: "unavailable" };
  const savedBefore = !!card.card_saved_at;
  if (savedBefore && card.card_saved_session === p.p_session) return { status: "saved", recorded: false, plan: card.plan, price: card.price };
  if (p.p_attempt) {
    const a = db.attempts.get(String(p.p_attempt));
    if (!a || a.status !== "completed" || a.parentId !== card.parent_id || a.childId !== card.child_id || a.reportOnly !== p.p_report_only) return { status: "changed" };
  }
  if (p.p_check_region && (db.child.country !== p.p_country || db.child.province !== p.p_province)) return { status: "changed" };
  const alert = () => {
    const alerted = !db.alerts.some((a) => a.session === p.p_session);
    if (alerted) db.alerts.push({ session: String(p.p_session), detail: (p.p_detail as string | null) ?? null, attempt: (p.p_attempt as string | null) ?? null });
    return alerted;
  };
  if (savedBefore && !card.card_saved_session) {
    if (!p.p_offered) alert();
    return { status: "saved", recorded: false, plan: card.plan, price: card.price, legacy_unverified: !p.p_offered };
  }
  if (!p.p_offered || db.alerts.some((a) => a.session === p.p_session)) return { status: "refused", alerted: alert(), saved_before: savedBefore };
  if (savedBefore) return { status: "saved", recorded: false, plan: card.plan, price: card.price };
  card.card_saved_at = String(p.p_saved_at);
  card.card_saved_session = String(p.p_session);
  if (p.p_plan) card.plan = String(p.p_plan);
  if (p.p_price) card.price = Number(p.p_price);
  return { status: "saved", recorded: true, plan: card.plan, price: card.price };
}

/** Just the client calls the store and the decision make: card_setups and reports reads, and the record call. */
const client = {
  from(table: string) {
    const filters: Record<string, unknown> = {};
    const query = {
      select: () => query,
      eq(column: string, value: unknown) { filters[column] = value; return query; },
      is: () => query,
      async maybeSingle() {
        await Promise.resolve();
        if (table === "card_setups") {
          const c = db.card;
          const hit = (!filters.id || filters.id === c.id) && (!filters.stripe_customer_id || filters.stripe_customer_id === c.stripe_customer_id)
            && (!filters.child_id || filters.child_id === c.child_id) && (!filters.parent_id || filters.parent_id === c.parent_id);
          return { data: hit ? { ...c } : null, error: null };
        }
        if (table === "reports") return { data: db.reports.get(String(filters.id)) ?? null, error: null };
        throw new Error(`Unexpected table ${table}`);
      },
    };
    return query;
  },
  async rpc(name: string, args: Record<string, unknown>) {
    await Promise.resolve();
    if (name === "report_card_methods_in_use_v1") return { data: args.p_customer === db.card.stripe_customer_id ? [...db.methodsInUse] : [], error: null };
    if (name === "register_report_checkout") {
      db.legacyRegistrations.push(args);
      return { data: { status: "eligible" }, error: null };
    }
    if (name !== "record_report_card_v1") throw new Error(`Unexpected rpc ${name}`);
    return { data: recordReportCard(args), error: null };
  },
} as unknown as SupabaseClient<Database>;

const { supabaseCardStore, savedCards } = await import("@/lib/saved-card-server");

const evidence = (over: Partial<CardEvidence> = {}): CardEvidence => ({
  ref: CARD, customer: "cus_1", savedFor: { plan: "one", price: 79.99 }, savedAt: "2026-12-06T18:00:00.000Z",
  metadata: { ref: CARD, plan: "one", price: "79.99", source: "report", v2_attempt_id: ATTEMPT }, session: "cs_first", setupIntent: "seti_first", paymentMethod: "pm_first", ...over,
});

/**
 * The saved-card seams on the stand-in: the live store and decision, and a Stripe that holds these sessions. `release`
 * records each removal it is asked for, with the cards the store said a plan uses.
 */
function seams(stripe: CardEvidence[]) {
  const keepPlan = vi.fn(async () => {});
  const release = vi.fn(async (e: CardEvidence, inUse: readonly string[]) => (e.paymentMethod && !inUse.includes(e.paymentMethod) ? "removed" as const : "kept" as const));
  const cards: SavedCards = { store: supabaseCardStore(client), provider: { find: async () => [...stripe].sort((a, b) => a.savedAt.localeCompare(b.savedAt)), keepPlan, release } };
  return { cards, keepPlan, release };
}
const KEY = { parentId: PARENT, childId: CHILD };
const US = { country: "US", province: "other" };

describe("the region changes to the US while Stripe's page is open", () => {
  it("records nothing when the change lands between the decision's read and the write, and alerts the team once", async () => {
    reset();
    const { cards, keepPlan } = seams([evidence()]);
    // The decision reads a Canadian child (offered). The region write commits before the record call takes its locks.
    db.beforeRecord = () => { db.child = { ...US }; };
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(db.card.card_saved_at).toBeNull();
    expect(db.rpcCalls).toBe(2);
    expect(db.alerts).toEqual([{ session: "cs_first", detail: "no-price", attempt: ATTEMPT }]);
    expect(keepPlan).not.toHaveBeenCalled();
  });

  it("writes one alert when the thank-you page, the report's check and the welcome sweep all meet the refused card", async () => {
    reset();
    db.child = { ...US };
    const { cards } = seams([evidence()]);
    const sweep = async () => {
      const answer = await findSavedCard({ id: CARD, stripe_customer_id: "cus_1" }, cards.provider);
      return answer.state === "saved" ? recordFoundCards(answer.all, cards) : answer;
    };
    const [thanks, check, swept] = await Promise.all([recordSavedCard(evidence(), cards), checkCard(KEY, cards), sweep(), recordSavedCard(evidence(), cards)]);
    expect(thanks).toEqual({ state: "refused", savedBefore: false, removed: true });
    // The report's check opens no second payment page for a card it could not record.
    expect(check).toEqual({ state: "unknown" });
    expect(swept).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(db.card.card_saved_at).toBeNull();
    expect(db.alerts).toHaveLength(1);
    // A later sweep finds the same session and writes nothing new.
    expect(await sweep()).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(db.alerts).toHaveLength(1);
  });

  it("still records a Canadian card when nothing changed, on the plan of its session, and moves the customer's plan once", async () => {
    reset();
    const { cards, keepPlan } = seams([evidence()]);
    const [a, b] = await Promise.all([recordSavedCard(evidence(), cards), recordSavedCard(evidence(), cards)]);
    expect([a, b]).toEqual([{ state: "saved", plan: "one" }, { state: "saved", plan: "one" }]);
    expect(db.card.card_saved_at).toBe("2026-12-06T18:00:00.000Z");
    expect(db.alerts).toEqual([]);
    expect(keepPlan).toHaveBeenCalledOnce();
  });

  it("keeps a card recorded before the change: the first record wins, and its own session still reads saved", async () => {
    reset();
    const { cards } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.card.card_saved_session).toBe("cs_first");
    db.child = { ...US };
    // The thank-you page loads again for the first session: still saved, and no alert.
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.alerts).toEqual([]);
  });

  it("refuses a second session's card the report no longer offers, with its alert, and keeps the first card's record", async () => {
    reset();
    // Two Checkout Sessions opened in Canada for one row. The first completes and is saved.
    const { cards, keepPlan } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "saved", plan: "one" });
    // The child moves to the US, then the second session completes, at another price.
    db.child = { ...US };
    const second = evidence({ session: "cs_second", setupIntent: "seti_second", savedAt: "2026-12-06T19:00:00.000Z",
      savedFor: { plan: "one", price: 99 }, metadata: { ...evidence().metadata, price: "99" } });
    expect(await recordSavedCard(second, cards)).toEqual({ state: "refused", savedBefore: true, removed: true });
    expect(db.alerts).toEqual([{ session: "cs_second", detail: "no-price", attempt: ATTEMPT }]);
    // The family's plan from the first card is not changed.
    expect(db.card).toMatchObject({ card_saved_at: "2026-12-06T18:00:00.000Z", card_saved_session: "cs_first", plan: "one", price: 79.99 });
    expect(keepPlan).toHaveBeenCalledOnce();
    // Again (the webhook, a reload): still refused, still one alert.
    expect(await recordSavedCard(second, cards)).toEqual({ state: "refused", savedBefore: true, removed: true });
    expect(db.alerts).toHaveLength(1);
  });

  it("answers saved, without a new record, for a second session the report still offers", async () => {
    reset();
    const { cards, keepPlan } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "saved", plan: "one" });
    expect(await recordSavedCard(evidence({ session: "cs_second", savedFor: { plan: "one", price: 99 } }), cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.card).toMatchObject({ card_saved_session: "cs_first", plan: "one", price: 79.99 });
    expect(db.alerts).toEqual([]);
    expect(keepPlan).toHaveBeenCalledOnce();
  });

  it("checks a new session on a row saved before the session was kept: offered reads saved, and the row stays as it is", async () => {
    reset();
    db.card = { ...db.card, card_saved_at: "2026-11-01T00:00:00.000Z", card_saved_session: null };
    const { cards, release } = seams([evidence()]);
    expect(await recordSavedCard(evidence({ session: "cs_new" }), cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.alerts).toEqual([]);
    expect(db.card).toMatchObject({ card_saved_at: "2026-11-01T00:00:00.000Z", card_saved_session: null, price: 79.99 });
    expect(release).not.toHaveBeenCalled();
  });

  it("alerts the team for a new session the report does not offer on a row saved before the session was kept, removes nothing, and still reads saved", async () => {
    reset();
    db.card = { ...db.card, card_saved_at: "2026-11-01T00:00:00.000Z", card_saved_session: null };
    db.child = { ...US };
    const { cards, release, keepPlan } = seams([evidence()]);
    expect(await recordSavedCard(evidence({ session: "cs_new" }), cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.alerts).toEqual([{ session: "cs_new", detail: "no-price", attempt: ATTEMPT }]);
    // Which session saved the row is not known, so its session is never written and no card is removed.
    expect(db.card).toMatchObject({ card_saved_at: "2026-11-01T00:00:00.000Z", card_saved_session: null });
    expect(release).not.toHaveBeenCalled();
    expect(keepPlan).not.toHaveBeenCalled();
    // Again (the webhook, a reload): still saved, still one alert.
    expect(await recordSavedCard(evidence({ session: "cs_new" }), cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.alerts).toHaveLength(1);
  });

  it("is unknown, and records nothing, when the decision keeps changing", async () => {
    reset();
    const { cards } = seams([evidence()]);
    let flip = false;
    const toggle = () => { flip = !flip; db.child = flip ? { ...US } : { country: "CA", province: "BC" }; db.beforeRecord = toggle; };
    db.beforeRecord = toggle;
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "unknown" });
    expect(db.card.card_saved_at).toBeNull();
    expect(db.alerts).toEqual([]);
  });

  it("refuses a check-in report and an attempt that is not this child's, without naming the cause to the parent", async () => {
    reset();
    db.attempts.set(ATTEMPT, attempt({ reportOnly: true }));
    const { cards } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(db.alerts.at(-1)).toMatchObject({ detail: "report-only" });
    db.attempts.delete(ATTEMPT);
    expect(await recordSavedCard(evidence({ session: "cs_gone" }), cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(db.alerts.at(-1)).toMatchObject({ session: "cs_gone", detail: "no-report", attempt: null });
  });

  it("asks a v1 report's stored call to action, which a region change does not move", async () => {
    reset();
    db.card.report_id = REPORT;
    db.reports.set(REPORT, { child_id: CHILD, cta: "waitlist" });
    const v1 = evidence({ metadata: { ref: CARD, plan: "one", price: "79.99", source: "report", report_id: REPORT } });
    const { cards } = seams([v1]);
    expect(await recordSavedCard(v1, cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(db.alerts.at(-1)).toMatchObject({ detail: "v1-no-card" });
    db.reports.set(REPORT, { child_id: CHILD, cta: "card" });
    db.child = { ...US };
    // A new session is recorded; the refused one stays refused (its card was removed).
    expect(await recordSavedCard({ ...v1, session: "cs_v1_again" }, cards)).toEqual({ state: "saved", plan: "one" });
  });
});

describe("a refused card is removed from the customer (UNI-360)", () => {
  it("removes the first session's card when it is refused", async () => {
    reset();
    db.child = { ...US };
    const { cards, release } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(release).toHaveBeenCalledOnce();
    expect(release.mock.calls[0][0]).toMatchObject({ session: "cs_first", paymentMethod: "pm_first" });
  });

  it("removes only the second session's card, never the first saved card", async () => {
    reset();
    const { cards, release } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "saved", plan: "one" });
    db.child = { ...US };
    const second = evidence({ session: "cs_second", paymentMethod: "pm_second", savedAt: "2026-12-06T19:00:00.000Z" });
    expect(await recordSavedCard(second, cards)).toEqual({ state: "refused", savedBefore: true, removed: true });
    expect(release.mock.calls.map(([e]) => e.paymentMethod)).toEqual(["pm_second"]);
  });

  it("keeps a refused card a plan start recorded, and the page does not say it was removed", async () => {
    reset();
    db.child = { ...US };
    db.methodsInUse = ["pm_first"];
    const { cards, release } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "refused", savedBefore: false, removed: false });
    expect(release.mock.calls[0][1]).toEqual(["pm_first"]);
    expect(db.alerts).toHaveLength(1);
  });

  it("never records a refused session later, even when the report offers the plan again: its card was removed", async () => {
    reset();
    db.child = { ...US };
    const { cards } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    db.child = { country: "CA", province: "BC" };
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(await checkCard(KEY, cards)).toEqual({ state: "unknown" });
    expect(db.card.card_saved_at).toBeNull();
    expect(db.alerts).toHaveLength(1);
  });

  it("is unknown when the removal does not finish, or the plan cards cannot be read", async () => {
    reset();
    db.child = { ...US };
    const { cards, release } = seams([evidence()]);
    release.mockRejectedValueOnce(new Error("Stripe down"));
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "unknown" });
    const failing = { ...cards, store: { ...cards.store, methodsInUse: async () => { throw new Error("read failed"); } } };
    expect(await recordSavedCard(evidence(), failing)).toEqual({ state: "unknown" });
    expect(db.alerts).toHaveLength(1);
  });
});

describe("a family or child being deleted", () => {
  it("answers unavailable, not unknown, so the webhook takes the event; nothing is recorded, alerted or removed", async () => {
    reset();
    db.deleting = true;
    const { cards, release, keepPlan } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toEqual({ state: "unavailable" });
    expect(await recordConfirmedCard(evidence(), cards)).toEqual({ state: "unavailable" });
    // The report's check and the sweep open no payment page for it.
    expect(await checkCard(KEY, cards)).toEqual({ state: "unknown" });
    expect(db.card.card_saved_at).toBeNull();
    expect(db.alerts).toEqual([]);
    expect(release).not.toHaveBeenCalled();
    expect(keepPlan).not.toHaveBeenCalled();
  });
});

describe("recovery with more than one Checkout Session", () => {
  it("records a newer session the report offers after an older one it refused, so the family is not stranded", async () => {
    reset();
    // The first card came back from a report that is now a check-in; the parent then bought from a later report.
    db.attempts.set(ATTEMPT, attempt({ reportOnly: true }));
    db.attempts.set(LATER_ATTEMPT, attempt({ id: LATER_ATTEMPT }));
    const older = evidence();
    const newer = evidence({ session: "cs_second", savedAt: "2026-12-06T19:00:00.000Z", metadata: { ...evidence().metadata, v2_attempt_id: LATER_ATTEMPT } });
    const { cards } = seams([newer, older]);
    expect(await checkCard(KEY, cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.card.card_saved_at).toBe("2026-12-06T19:00:00.000Z");
    expect(db.alerts.map((a) => a.session)).toEqual(["cs_first"]);
  });

  it("records the oldest session when the report offers it: the first card saved keeps its plan", async () => {
    reset();
    const older = evidence();
    const newer = evidence({ session: "cs_second", savedAt: "2026-12-06T19:00:00.000Z" });
    const { cards } = seams([newer, older]);
    expect(await recordFoundCards([older, newer], cards)).toEqual({ state: "saved", plan: "one" });
    expect(db.card.card_saved_at).toBe("2026-12-06T18:00:00.000Z");
  });
});


it("registers the verified return from a pre-R7 v1 link so the legacy writer can save it", async () => {
  reset();
  db.reports.set(REPORT, { child_id: CHILD, cta: "card" });
  const { store } = savedCards(client, null);
  const legacy = evidence({ metadata: { source: "report", report_id: REPORT } });
  db.beforeRecord = () => expect(db.legacyRegistrations).toEqual([{
    p_card: CARD, p_customer: "cus_1", p_session: legacy.session, p_version: "v1", p_report: REPORT,
  }]);
  expect(await store.record(legacy)).toMatchObject({ state: "saved", recorded: true });
});

it("keeps the refusal path for an older v1 report that no longer offers the card", async () => {
  reset();
  db.reports.set(REPORT, { child_id: CHILD, cta: "waitlist" });
  const { store } = savedCards(client, null);
  expect(await store.record(evidence({ metadata: { source: "report", report_id: REPORT } }))).toMatchObject({ state: "refused" });
  expect(db.legacyRegistrations).toEqual([]);
});

// UNI-383: the child's latest finished test is below the levels sold, so a card saved from an earlier report is refused.
describe("a child since placed in Level 2", () => {
  const LOWER = { levelId: "L2", levelName: "2", live: false };
  const v1 = evidence({ metadata: { ref: CARD, plan: "one", price: "79.99", source: "report", report_id: REPORT } });
  const unnamed = evidence({ metadata: { ref: CARD, plan: "one", price: "79.99" } });

  it.each([["an earlier v2 report", evidence()], ["an older report", v1], ["a card that names no report", unnamed]])("refuses the card of %s and records nothing", async (_from, saved) => {
    reset();
    db.reports.set(REPORT, { child_id: CHILD, cta: "card" });
    newest.lower.mockResolvedValue(LOWER);
    const { cards, keepPlan } = seams([saved]);
    expect(await recordSavedCard(saved, cards)).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(db.card.card_saved_at).toBeNull();
    expect(db.alerts).toMatchObject([{ detail: "waitlist" }]);
    expect(keepPlan).not.toHaveBeenCalled();
    expect(newest.lower.mock.calls[0][1]).toBe(CHILD);
  });

  it.each([["an earlier v2 report", evidence()], ["an older report", v1]])("records nothing for %s when the newest test cannot be read", async (_from, saved) => {
    reset();
    db.reports.set(REPORT, { child_id: CHILD, cta: "card" });
    newest.lower.mockRejectedValue(new Error("down"));
    const { cards, keepPlan } = seams([saved]);
    const answer = await recordSavedCard(saved, cards).catch(() => "threw");
    expect(answer).not.toMatchObject({ state: "saved" });
    expect(db.card.card_saved_at).toBeNull();
    expect(keepPlan).not.toHaveBeenCalled();
  });

  it("refuses the card of the Level 2 result itself", async () => {
    reset();
    db.attempts.set(ATTEMPT, attempt({ result: { status: "placed", start: { levelId: "L2", topicId: "2-7" } } }));
    const { cards } = seams([evidence()]);
    expect(await recordSavedCard(evidence(), cards)).toMatchObject({ state: "refused" });
    expect(db.card.card_saved_at).toBeNull();
  });
});
