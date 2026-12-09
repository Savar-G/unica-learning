import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { keepSavedPlan, reportCardCustomer, reportCardCheckout, type ReportCardSetup } from "@/lib/stripe";

vi.mock("server-only", () => ({}));

const setup: ReportCardSetup = {
  ref: "card-ref", name: "Test Parent", email: "parent@example.com", plan: "one", subject: "Math",
  grade: 3, price: 79.99, curriculum: "bc", postal: null, origin: "https://unica.test",
  parentId: "parent", childId: "child", assessmentId: "assessment", reportId: "report", v2AttemptId: null,
  customerId: "cus_shipping", cancelPath: "/account/reports/report",
};

describe("shipping at card setup", () => {
  it("collects and saves a Canadian shipping address without starting a charge", async () => {
    const requests: { url: string; body: URLSearchParams }[] = [];
    const client = new Stripe("sk_test_shipping", {
      httpClient: Stripe.createFetchHttpClient(async (url, init) => {
        requests.push({ url: String(url), body: new URLSearchParams(String(init?.body)) });
        return new Response(JSON.stringify(String(url).endsWith("/customers")
          ? { id: "cus_shipping" }
          : { id: "cs_test_shipping", url: "https://checkout.stripe.com/test-shipping" }), { status: 200 });
      }),
    });
    await reportCardCheckout(client, "cus_shipping", setup);

    const checkout = requests.find((r) => r.url.endsWith("/checkout/sessions"))?.body;
    expect(checkout).toBeDefined();
    expect(checkout?.get("shipping_address_collection[allowed_countries][0]")).toBe("CA");
    expect(checkout?.get("customer_update[shipping]")).toBe("auto");
    expect(checkout?.get("customer")).toBe("cus_shipping");
    expect(checkout?.get("custom_text[shipping_address][message]")).toContain("ship your workbook");
    expect(checkout?.get("mode")).toBe("setup");
    expect(checkout?.get("custom_text[submit][message]")).toContain("Your family gets one free month. It starts when your first workbook arrives.");
    expect(requests.some((r) => /\/(subscriptions|payment_intents)$/.test(r.url))).toBe(false);
  });
});

describe("card setup metadata", () => {
  const checkoutOf = async (p: ReportCardSetup) => {
    const requests: { url: string; body: URLSearchParams }[] = [];
    const client = new Stripe("sk_test_metadata", {
      httpClient: Stripe.createFetchHttpClient(async (url, init) => {
        requests.push({ url: String(url), body: new URLSearchParams(String(init?.body)) });
        return new Response(JSON.stringify({ id: "cs_test_metadata", url: "https://checkout.stripe.com/test-metadata" }), { status: 200 });
      }),
    });
    await reportCardCheckout(client, "cus_shipping", p);
    return requests.find((r) => r.url.endsWith("/checkout/sessions"))!.body;
  };

  it("names the v1 test and report", async () => {
    const body = await checkoutOf({ ...setup, reportEventKey: "opaque-key" });
    expect(body.get("metadata[report_event_key]")).toBeNull();
    expect(body.get("metadata[assessment_id]")).toBe("assessment");
    expect(body.get("metadata[report_id]")).toBe("report");
    expect(body.get("metadata[checkout_version]")).toBe("v1");
    expect(body.get("metadata[report_key]")).toBe("report");
    expect(body.get("metadata[v2_attempt_id]")).toBeNull();
  });

  it("names a v2 attempt (UNI-324), never as a v1 report or test", async () => {
    const body = await checkoutOf({ ...setup, assessmentId: null, reportId: null, v2AttemptId: "attempt-1" });
    expect(body.get("metadata[report_event_key]")).toBe("unavailable");
    expect(body.get("metadata[v2_attempt_id]")).toBe("attempt-1");
    expect(body.get("metadata[report_key]")).toBe("attempt-1");
    expect(body.get("metadata[checkout_version]")).toBe("v2");
    expect(body.get("setup_intent_data[metadata][report_key]")).toBe("attempt-1");
    expect(body.get("metadata[report_id]")).toBeNull();
    expect(body.get("metadata[assessment_id]")).toBeNull();
    expect(body.get("currency")).toBe("cad");
  });

  it("saves the opaque attribution key on the Session and SetupIntent without changing the R7 binding", async () => {
    const body = await checkoutOf({
      ...setup, assessmentId: null, reportId: null, v2AttemptId: "attempt-1", reportEventKey: "opaque-key",
    });
    expect(body.get("metadata[report_event_key]")).toBe("opaque-key");
    expect(body.get("setup_intent_data[metadata][report_event_key]")).toBe("opaque-key");
    expect(body.get("metadata[report_key]")).toBe("attempt-1");
  });
});

// R8: the child's customer names the record of the setup that saved the card. Stripe merges metadata on update and
// removes a key sent as "", as this fake does. The reviewer's case is the first row: open A, open B, finish A.
describe("the customer's record after a card is saved", () => {
  const RECORD = ["assessment_id", "report_id", "v2_attempt_id"];
  function fakeStripe() {
    const customers = new Map<string, Record<string, string>>();
    const sessions: Record<string, string>[] = [];
    const client = new Stripe("sk_test_record", {
      httpClient: Stripe.createFetchHttpClient(async (url, init) => {
        const path = new URL(String(url)).pathname;
        const metadata = [...new URLSearchParams(String(init?.body ?? ""))].flatMap(([k, v]) => {
          const key = /^metadata\[(.+)\]$/.exec(k)?.[1];
          return key ? [[key, v] as const] : [];
        });
        const merge = (id: string) => {
          const current = customers.get(id) ?? {};
          for (const [k, v] of metadata) if (v === "") delete current[k]; else current[k] = v;
          customers.set(id, current);
        };
        if (path === "/v1/customers") { merge("cus_child"); return Response.json({ id: "cus_child" }); }
        const customer = /^\/v1\/customers\/([^/]+)$/.exec(path)?.[1];
        if (customer) { merge(customer); return Response.json({ id: customer }); }
        if (path === "/v1/checkout/sessions") { sessions.push(Object.fromEntries(metadata)); return Response.json({ id: `cs_${sessions.length}`, url: "https://checkout.stripe.com/x" }); }
        return Response.json({}, { status: 404 });
      }),
    });
    return { client, customers, sessions };
  }
  const v1 = (n: string) => ({ ...setup, assessmentId: `assessment-${n}`, reportId: `report-${n}`, v2AttemptId: null });
  const v2 = (n: string) => ({ ...setup, assessmentId: null, reportId: null, v2AttemptId: `attempt-${n}`, plan: "one", price: 69.99 });
  const recordOf = (metadata: Record<string, string>) => Object.fromEntries(Object.entries(metadata).filter(([k]) => RECORD.includes(k)));
  const expected = (p: ReportCardSetup) => ({
    ...(p.assessmentId ? { assessment_id: p.assessmentId } : {}), ...(p.reportId ? { report_id: p.reportId } : {}), ...(p.v2AttemptId ? { v2_attempt_id: p.v2AttemptId } : {}),
  });

  it.each([
    ["v2 A, then v2 B", v2("A"), v2("B")],
    ["v1 A, then v1 B", v1("A"), v1("B")],
    ["v1 A, then v2 B (an unsaved v1 customer reused for v2)", v1("A"), v2("B")],
    ["v2 A, then v1 B (a v2 customer reused for v1)", v2("A"), v1("B")],
  ] as const)("%s, A finished first: names A only", async (_case, a, b) => {
    const { client, customers, sessions } = fakeStripe();
    const customer = await reportCardCustomer(client, { ...a, customerId: null });
    await reportCardCheckout(client, customer, a);
    expect(recordOf(customers.get(customer)!)).toEqual(expected(a));
    await reportCardCustomer(client, { ...b, customerId: customer });
    await reportCardCheckout(client, customer, b);
    expect(recordOf(customers.get(customer)!)).toEqual(expected(b));

    await keepSavedPlan(client, customer, sessions[0]);
    expect(recordOf(customers.get(customer)!)).toEqual(expected(a));
    expect(customers.get(customer)).toMatchObject({ price: String(a.price), plan: a.plan });
    // The session itself names only its own record, never an empty key.
    expect(Object.values(sessions[0])).not.toContain("");
    expect(recordOf(sessions[0])).toEqual(expected(a));
  });

  it("leaves the record alone for a setup that names none", async () => {
    const { client, customers } = fakeStripe();
    const customer = await reportCardCustomer(client, { ...v2("A"), customerId: null });
    await keepSavedPlan(client, customer, { plan: "one", price: "79.99", subject: "Math", grade: "3" });
    expect(recordOf(customers.get(customer)!)).toEqual({ v2_attempt_id: "attempt-A" });
  });
});
