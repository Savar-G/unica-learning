import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { cardTerms } from "@/lib/family-plan-words";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { planAgreementMarkdown } from "@/lib/plan-agreement";
import { keepSavedPlan, reportCardCustomer, reportCardCheckout, type ReportCardSetup } from "@/lib/stripe";

vi.mock("server-only", () => ({}));

const setup: ReportCardSetup = {
  ref: "card-ref", name: "Test Parent", email: "parent@example.com", plan: "one", subject: "Math",
  grade: 3, price: 79.99, currency: "CAD", curriculum: "bc", postal: null, origin: "https://unica.test",
  parentId: "parent", childId: "child", assessmentId: "assessment", reportId: "report", v2AttemptId: null,
  customerId: "cus_shipping", cancelPath: "/account/reports/report", offer: { monthly: 79.99, window: "none" },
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
    expect(checkout?.get("custom_text[submit][message]")).toBe(`${cardTerms(setup.offer)}\n\n${planAgreementMarkdown("start", setup.origin, MAYA_NOTICE_VERSION)}`);
    expect(requests.some((r) => /\/(subscriptions|payment_intents)$/.test(r.url))).toBe(false);
  });
});

describe("a family in the United States", () => {
  it("opens the card page in US dollars, for a US address, with the US price", async () => {
    let checkout = new URLSearchParams();
    const client = new Stripe("sk_test_us", {
      httpClient: Stripe.createFetchHttpClient(async (url, init) => {
        if (String(url).endsWith("/checkout/sessions")) checkout = new URLSearchParams(String(init?.body));
        return Response.json({ id: "cs_test_us", url: "https://checkout.stripe.com/test-us" });
      }),
    });
    const offer = { monthly: 55.99, currency: "USD", window: "none" } as const;
    await reportCardCheckout(client, "cus_shipping", { ...setup, currency: "USD", price: 55.99, offer });

    expect(checkout.get("currency")).toBe("usd");
    expect(checkout.get("shipping_address_collection[allowed_countries][0]")).toBe("US");
    expect(checkout.has("shipping_address_collection[allowed_countries][1]")).toBe(false);
    expect(checkout.get("custom_text[shipping_address][message]")).toContain("within the United States");
    expect(checkout.get("custom_text[submit][message]")).toContain("at most USD 55.99");
    expect([...checkout.values()].join(" ")).not.toContain("CAD");
    expect(checkout.get("metadata[currency]")).toBe("USD");
    expect(checkout.get("setup_intent_data[description]")).toContain("USD 55.99/month");
  });
});

describe("a second child's card", () => {
  it("notes the price the parent was offered, and keeps the standard price for the plan checks", async () => {
    const notes: URLSearchParams[] = [];
    const client = new Stripe("sk_test_sibling", {
      httpClient: Stripe.createFetchHttpClient(async (_url, init) => {
        notes.push(new URLSearchParams(String(init?.body)));
        return Response.json({ id: "cus_shipping", url: "https://checkout.stripe.com/x" });
      }),
    });
    const sibling = { ...setup, currency: "USD", price: 55.99, offer: { monthly: 39.99, currency: "USD", window: "ended" } } as const;
    await reportCardCustomer(client, sibling);
    await reportCardCheckout(client, "cus_shipping", sibling);
    const note = "Math, Grade 3, up to USD 39.99/month, cancel anytime from the first workbook";
    expect(notes[0].get("description")?.toLowerCase()).toBe(note.toLowerCase());
    expect(notes[1].get("setup_intent_data[description]")?.toLowerCase()).toBe(note.toLowerCase());
    expect(notes[1].get("metadata[price]")).toBe("55.99");
    await keepSavedPlan(client, "cus_shipping", { plan: "one", price: "55.99", monthly_price: "39.99", currency: "USD", subject: "Math", grade: "3" });
    expect(notes[2].get("description")?.toLowerCase()).toBe(note.toLowerCase());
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
