import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { findSavedCard, recordSavedCard, recoverSavedCard } from "@/lib/saved-card";
import { memorySavedCards } from "@/lib/saved-card-memory";

// The Stripe side of the saved-card module (#66): which Checkout Session proves a saved card, and how the provider
// reads a customer's sessions. Stripe is the system boundary: a fake client answers the list and update calls.
vi.mock("server-only", () => ({}));
const { checkoutEvidence, stripeCardProvider, savedCards } = await import("@/lib/saved-card-server");

const CREATED = 1792087200; // 2026-10-15T18:00:00Z
const ROW = { id: "card-a", stripe_customer_id: "cus_1" };

type Fake = Record<string, unknown>;
const session = (over: Fake = {}, intent: Fake = {}) => ({
  id: "cs_1", object: "checkout.session", mode: "setup", status: "complete", created: CREATED, customer: "cus_1",
  client_reference_id: "card-a", metadata: { ref: "card-a", plan: "one", price: "99", source: "report" },
  setup_intent: { id: "seti_1", status: "succeeded", customer: "cus_1", payment_method: "pm_1", ...intent }, ...over,
}) as unknown as Stripe.Checkout.Session;

/** A Stripe client whose session list answers these pages in turn; every page after the last repeats it. */
function fakeStripe(pages: { data: Stripe.Checkout.Session[]; has_more?: boolean }[] | Error) {
  const list = vi.fn(async (params: Fake, options: Fake) => {
    void params; void options;
    if (pages instanceof Error) throw pages;
    const page = pages[Math.min(list.mock.calls.length - 1, pages.length - 1)];
    return { data: page.data, has_more: page.has_more ?? false };
  });
  const update = vi.fn(async () => ({}));
  return { client: { checkout: { sessions: { list } }, customers: { update } } as unknown as Stripe, list, update };
}

describe("a Checkout Session as proof of a saved card", () => {
  it("is a finished setup whose SetupIntent succeeded, on the plan and price of its metadata, at its start", () => {
    expect(checkoutEvidence(session())).toEqual({
      ref: "card-a", customer: "cus_1", savedFor: { plan: "one", price: 99 }, savedAt: "2026-10-15T18:00:00.000Z",
      metadata: { ref: "card-a", plan: "one", price: "99", source: "report" }, session: "cs_1", setupIntent: "seti_1", paymentMethod: "pm_1",
    });
  });

  it("takes the time it is given: the thank-you page passes the moment the parent came back", () => {
    expect(checkoutEvidence(session(), new Date("2026-10-15T18:07:00Z"))?.savedAt).toBe("2026-10-15T18:07:00.000Z");
  });

  it("is no proof while the session is open, or when its SetupIntent did not succeed", () => {
    expect(checkoutEvidence(session({ status: "open" }))).toBeNull();
    expect(checkoutEvidence(session({ status: "expired" }))).toBeNull();
    expect(checkoutEvidence(session({}, { status: "requires_payment_method" }))).toBeNull();
    expect(checkoutEvidence(session({ setup_intent: "seti_1" }))).toBeNull();
    expect(checkoutEvidence(session({ mode: "payment" }))).toBeNull();
  });

  it("is no proof when the ref does not match, or the SetupIntent is on another customer", () => {
    expect(checkoutEvidence(session({ client_reference_id: "card-b" }))).toBeNull();
    expect(checkoutEvidence(session({ metadata: {} }))).toBeNull();
    expect(checkoutEvidence(session({}, { customer: "cus_2" }))).toBeNull();
    expect(checkoutEvidence(session({ customer: null }))).toBeNull();
  });

  it("is proof with the session's customer when the SetupIntent names none", () => {
    expect(checkoutEvidence(session({}, { customer: null }))?.customer).toBe("cus_1");
  });

  it("has no plan when the metadata has no plan from the site, and the plan's price when the price is unreadable", () => {
    expect(checkoutEvidence(session({ metadata: { ref: "card-a", plan: "both", price: "229" } }))?.savedFor).toBeNull();
    expect(checkoutEvidence(session({ metadata: { ref: "card-a", plan: "one", price: "?" } }))?.savedFor).toEqual({ plan: "one", price: 79.99 });
  });
});

describe("Stripe as the card provider", () => {
  it("finds the first card across pages of the customer's sessions", async () => {
    const newer = session({ id: "cs_new", created: CREATED + 600 });
    const older = session({ id: "cs_old" });
    const stripe = fakeStripe([
      { data: [session({ id: "cs_open", status: "open", setup_intent: { status: "requires_payment_method" } }), newer], has_more: true },
      { data: [older] },
    ]);
    const answer = await findSavedCard(ROW, stripeCardProvider(stripe.client));
    expect(answer).toMatchObject({ state: "saved", evidence: { savedAt: "2026-10-15T18:00:00.000Z" } });
    // UNI-360: every card saved for the row, oldest first, so recovery can pass a refused one for a later one.
    expect(answer.state === "saved" && answer.all.map((e) => e.session)).toEqual(["cs_old", "cs_new"]);
    expect(stripe.list).toHaveBeenCalledTimes(2);
    expect(stripe.list.mock.calls[0][0]).toEqual({ customer: "cus_1", limit: 100, expand: ["data.setup_intent"] });
    expect(stripe.list.mock.calls[1][0]).toMatchObject({ starting_after: "cs_new" });
  });

  it("finds no card when every setup is open or expired, and payment sessions do not count", async () => {
    const stripe = fakeStripe([{ data: [
      session({ status: "open", setup_intent: { status: "requires_payment_method" } }),
      session({ status: "expired", setup_intent: { status: "canceled" } }),
      session({ mode: "payment", setup_intent: null }),
    ] }]);
    expect(await findSavedCard(ROW, stripeCardProvider(stripe.client))).toEqual({ state: "absent" });
  });

  it("cannot tell when a finished setup on the customer is for another row, or a card is still being saved", async () => {
    const other = fakeStripe([{ data: [session({ client_reference_id: "card-z", metadata: { ref: "card-z", plan: "one", price: "99" } })] }]);
    expect(await findSavedCard(ROW, stripeCardProvider(other.client))).toEqual({ state: "unknown" });
    const saving = fakeStripe([{ data: [session({ status: "open" }, { status: "processing" })] }]);
    expect(await findSavedCard(ROW, stripeCardProvider(saving.client))).toEqual({ state: "unknown" });
  });

  it("finds the row's card even when the customer also has a setup that does not add up", async () => {
    const stripe = fakeStripe([{ data: [session({ id: "cs_odd", client_reference_id: "card-z" }), session()] }]);
    expect(await findSavedCard(ROW, stripeCardProvider(stripe.client))).toMatchObject({ state: "saved", evidence: { ref: "card-a" } });
  });

  it("keeps completed evidence when the session history exceeds the page limit", async () => {
    const stripe = fakeStripe([
      { data: [session()], has_more: true },
      { data: [session({ id: "cs_open", status: "open" })], has_more: true },
    ]);
    const provider = stripeCardProvider(stripe.client);
    const store = memorySavedCards().store;
    const record = vi.spyOn(store, "record").mockResolvedValue({ state: "saved", plan: "one", recorded: true });
    expect(await recoverSavedCard(ROW, { store, provider })).toEqual({ state: "saved", plan: "one" });
    expect(record.mock.calls.map(([evidence]) => evidence.session)).toEqual(["cs_1"]);
    expect(stripe.list).toHaveBeenCalledTimes(5);

    stripe.list.mockClear();
    record.mockResolvedValue({ state: "rejected", reportId: "current" });
    expect(await recoverSavedCard(ROW, { store, provider })).toEqual({ state: "unknown" });
    expect(stripe.list).toHaveBeenCalledTimes(5);
  });

  it("cannot tell when Stripe fails, when there is no key, or when the pages do not end", async () => {
    expect(await findSavedCard(ROW, stripeCardProvider(fakeStripe(new Error("timeout")).client))).toEqual({ state: "unknown" });
    expect(await findSavedCard(ROW, stripeCardProvider(null))).toEqual({ state: "unknown" });
    const endless = fakeStripe([{ data: [session({ id: "cs_open", status: "open", setup_intent: { status: "requires_payment_method" } })], has_more: true }]);
    expect(await findSavedCard(ROW, stripeCardProvider(endless.client))).toEqual({ state: "unknown" });
    expect(endless.list).toHaveBeenCalledTimes(5);
  });

  it("moves the customer's plan to the saved card's when the site records it, and only then", async () => {
    const stripe = fakeStripe([]);
    const { store } = memorySavedCards({ rows: [{ id: "card-a", parentId: "p", childId: "c", reportId: "r", plan: "one", price: 139, stripe_customer_id: "cus_1", card_saved_at: null }] });
    const seams = { store, provider: stripeCardProvider(stripe.client) };
    const metadata = { ref: "card-a", plan: "one", price: "99", first_month_price: "69.30", subject: "Math", grade: "4", report_id: "r", assessment_id: "t", source: "report" };
    const evidence = checkoutEvidence(session({ metadata }))!;
    expect(await recordSavedCard(evidence, seams)).toEqual({ state: "saved", plan: "one" });
    expect(await recordSavedCard(evidence, seams)).toEqual({ state: "saved", plan: "one" });
    expect(stripe.update).toHaveBeenCalledTimes(1);
    expect(stripe.update.mock.calls[0]).toEqual(["cus_1", {
      description: expect.stringMatching(/^Math, grade 4, /),
      // R8 (UNI-324): a v1 setup's record, and no stale v2 attempt ("" removes the key in Stripe).
      metadata: { plan: "one", price: "99", first_month_price: "69.30", subject: "Math", grade: "4", report_id: "r", assessment_id: "t", v2_attempt_id: "" },
    }]);
  });
});


it("recovers a later eligible session when the database rejects the older report", async () => {
  const first = session({ id: "cs_old" });
  const second = session({ id: "cs_current", created: CREATED + 10 }, { payment_method: "pm_winner" });
  const { client, update } = fakeStripe([{ data: [second, first] }]);
  const store = memorySavedCards().store;
  const record = vi.spyOn(store, "record")
    .mockResolvedValueOnce({ state: "rejected", reportId: "current" })
    .mockResolvedValueOnce({ state: "saved", plan: "one", recorded: true });
  expect(await recoverSavedCard(ROW, { store, provider: stripeCardProvider(client) })).toEqual({ state: "saved", plan: "one" });
  expect(record.mock.calls.map(([evidence]) => evidence.session)).toEqual(["cs_old", "cs_current"]);
  expect(update).toHaveBeenCalledOnce();
});

it("skips a signed-in card update while recovering the report's card", async () => {
  const older = session({ id: "cs_old" });
  const update = session({ id: "cs_update", created: CREATED + 5, metadata: { ref: "card-a", source: "card_update" } }, { payment_method: "pm_update" });
  const current = session({ id: "cs_current", created: CREATED + 10 }, { payment_method: "pm_winner" });
  const { client } = fakeStripe([{ data: [current, update, older] }]);
  const store = memorySavedCards().store;
  const record = vi.spyOn(store, "record")
    .mockResolvedValueOnce({ state: "rejected", reportId: "current" })
    .mockResolvedValueOnce({ state: "saved", plan: "one", recorded: true });
  expect(await recoverSavedCard(ROW, { store, provider: stripeCardProvider(client) })).toEqual({ state: "saved", plan: "one" });
  expect(record.mock.calls.map(([evidence]) => evidence.session)).toEqual(["cs_old", "cs_current"]);
});

it("stays unknown when every completed candidate is rejected while another setup is still saving", async () => {
  const older = session({ id: "cs_old" });
  const saving = session({ id: "cs_saving", status: "open", created: CREATED + 10 }, { status: "processing" });
  const { client } = fakeStripe([{ data: [saving, older] }]);
  const store = memorySavedCards().store;
  vi.spyOn(store, "record").mockResolvedValue({ state: "rejected", reportId: "current" });
  expect(await recoverSavedCard(ROW, { store, provider: stripeCardProvider(client) })).toEqual({ state: "unknown" });
  // With nothing unresolved, the same rejection is a conclusive absence.
  const settled = fakeStripe([{ data: [older] }]);
  expect(await recoverSavedCard(ROW, { store, provider: stripeCardProvider(settled.client) })).toEqual({ state: "absent" });
});

it("returns the saved row's plan when it differs from the Checkout choice", async () => {
  const rpc = vi.fn().mockResolvedValue({ data: { status: "saved", plan: "both", recorded: false }, error: null });
  const store = savedCards({ rpc } as unknown as Parameters<typeof savedCards>[0], null).store;
  const evidence = checkoutEvidence(session({ metadata: {
    ref: "card-a", source: "report", plan: "one", checkout_version: "v2", v2_attempt_id: "attempt", report_key: "attempt",
  } }))!;
  expect(evidence.savedFor?.plan).toBe("one");
  expect(await store.record(evidence)).toEqual({ state: "saved", plan: "both", recorded: false });
  expect(rpc).toHaveBeenCalledExactlyOnceWith("record_report_checkout_with_events", expect.objectContaining({
    p_session: evidence.session, p_setup_intent: evidence.setupIntent,
  }));
});

it.each(["PGRST202", "57014"])("keeps R7 completion available for a missing wrapper only (%s)", async (code) => {
  const error = { code, message: "checkout RPC failed" };
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: null, error })
    .mockResolvedValueOnce({ data: { status: "saved", plan: "one", recorded: true }, error: null });
  const store = savedCards({ rpc } as unknown as Parameters<typeof savedCards>[0], null).store;
  const evidence = checkoutEvidence(session({ metadata: {
    ref: "card-a", source: "report", plan: "one", checkout_version: "v2", v2_attempt_id: "attempt", report_key: "attempt",
  } }))!;
  if (code === "PGRST202") {
    expect(await store.record(evidence)).toEqual({ state: "saved", plan: "one", recorded: true });
    expect(rpc.mock.calls).toEqual([
      ["record_report_checkout_with_events", expect.objectContaining({ p_setup_intent: "seti_1", p_session: evidence.session })],
      ["record_report_checkout", rpc.mock.calls[0][1]],
    ]);
  } else {
    await expect(store.record(evidence)).rejects.toThrow(error.message);
    expect(rpc).toHaveBeenCalledOnce();
  }
});
