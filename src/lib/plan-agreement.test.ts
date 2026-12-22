import Stripe from "stripe";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlanAgreement } from "@/components/plan-agreement";
import { recordCheckoutCard } from "@/lib/card-checkout";
import { cardTerms, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { MAYA_NOTICE_VERSION, mayaNotice } from "@/lib/maya-notice";
import { memoryNoticeStore } from "@/lib/maya-notice-memory";
import { planAgreementMarkdown } from "@/lib/plan-agreement";
import { saveCheckoutAgreement, saveRestartAgreement } from "@/lib/plan-agreement-server";
import { recordConfirmedCard, recoverSavedCard, type CardEvidence, type SavedCards } from "@/lib/saved-card";
import { reportCardCheckout, type ReportCardSetup } from "@/lib/stripe";

vi.mock("server-only", () => ({}));

const PARENT = "11111111-1111-4111-8111-111111111111";
const REF = "22222222-2222-4222-8222-222222222222";
const OPENED = "2026-12-22T10:00:00.000Z", SAVED = "2026-12-22T10:04:00.000Z";
const setup: ReportCardSetup = {
  ref: REF, name: "Test Parent", email: "parent@example.com", plan: "one", subject: "Math", grade: 3, price: 79.99, curriculum: "bc", postal: null,
  origin: "https://unica.test", parentId: PARENT, childId: "child", assessmentId: "a", reportId: "r", v2AttemptId: null, customerId: "cus_1",
  cancelPath: "/account/report/r", offer: { monthly: 79.99, window: "none" },
};

async function checkoutBody(offer: FamilyPlanOffer = setup.offer) {
  let body = new URLSearchParams();
  const client = new Stripe("sk_test_agreement", { httpClient: Stripe.createFetchHttpClient(async (_url, init) => {
    body = new URLSearchParams(String(init?.body));
    return Response.json({ id: "cs_test_agreement", url: "https://checkout.stripe.com/test" });
  }) });
  await reportCardCheckout(client, "cus_1", { ...setup, offer });
  return body;
}

const evidence = (metadata: Record<string, string> = {}): CardEvidence => ({
  ref: REF, customer: "cus_1", savedFor: { plan: "one", price: 79.99 }, savedAt: SAVED, openedAt: OPENED,
  metadata: { source: "report", parent_id: PARENT, maya_notice: MAYA_NOTICE_VERSION, ...metadata }, session: "cs_1", setupIntent: "seti_1", paymentMethod: "pm_1",
});

function cards(store: ReturnType<typeof memoryNoticeStore>, state: "saved" | "refused" = "saved") {
  const record = vi.fn(async () => state === "saved" ? { state: "saved" as const, plan: "one" as const, recorded: true }
    : { state: "refused" as const, alerted: false, savedBefore: false });
  const seams: SavedCards = {
    store: { load: async () => null, choose: async () => { throw new Error("unused"); }, record, methodsInUse: async () => [] },
    provider: { find: async () => [evidence()], keepPlan: async () => {}, release: async () => "removed" },
    agree: (e) => saveCheckoutAgreement(e, store),
  };
  return { seams, record };
}

describe("the sentence next to a plan button", () => {
  it("is the same on our page and on the payment page, with links to the terms and the notice", async () => {
    const html = renderToStaticMarkup(createElement(PlanAgreement, { action: "start" }));
    const words = "By starting the plan, you agree to our terms and to how Maya, our AI Teaching Assistant, works.";
    expect(html.replace(/<[^>]+>/g, "")).toBe(words);
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/account/maya-notice"');
    const markdown = planAgreementMarkdown("start", "https://unica.test");
    expect(markdown.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")).toBe(words);
    expect(markdown).toContain("(https://unica.test/terms)");
    expect(markdown).toContain("(https://unica.test/account/maya-notice)");
  });

  it.each([{ monthly: 79.99, window: "none" }, { monthly: 79.99, window: "new" },
    { monthly: 59.99, window: "open", endsAt: "2027-01-30T00:00:00Z", endsOn: "January 30, 2027" }, { monthly: 59.99, window: "ended" }] as FamilyPlanOffer[],
  )("fits Stripe's limit after the $window offer and carries the notice version shown", async (offer) => {
    const body = await checkoutBody(offer);
    const submit = body.get("custom_text[submit][message]")!;
    expect(submit).toBe(`${cardTerms(offer)}\n\n${planAgreementMarkdown("start", setup.origin)}`);
    expect(submit.length).toBeLessThanOrEqual(1200);
    expect(body.get("metadata[maya_notice]")).toBe(MAYA_NOTICE_VERSION);
  });
});

describe("a parent who starts a plan", () => {
  it("agrees to the version the payment page showed, once, whichever path saves the card", async () => {
    const store = memoryNoticeStore();
    const { seams } = cards(store);
    await recordConfirmedCard(evidence(), seams);
    await recordConfirmedCard(evidence(), seams);
    await recoverSavedCard({ id: REF, stripe_customer_id: "cus_1" }, seams);
    expect(store.rows()).toEqual([{ parentId: PARENT, version: MAYA_NOTICE_VERSION, acceptedBy: PARENT, acceptedAt: SAVED, basis: "plan_start" }]);
  });

  it("is recorded for the older version shown, and still meets the notice page for the newer one", async () => {
    const store = memoryNoticeStore();
    await recordConfirmedCard(evidence({ maya_notice: "2026-01-01" }), cards(store).seams);
    expect(store.rows().map((r) => r.version)).toEqual(["2026-01-01"]);
    expect(await mayaNotice(store).accepted(PARENT)).toBe(false);
  });

  it("records nothing when the page showed no version, or the card was refused", async () => {
    const store = memoryNoticeStore();
    await recordConfirmedCard(evidence({ maya_notice: "" }), cards(store).seams);
    await recordConfirmedCard(evidence(), cards(store, "refused").seams);
    expect(store.rows()).toEqual([]);
  });

  it("keeps Maya off when Stripe repeats a checkout from before a withdrawal", async () => {
    const store = memoryNoticeStore(() => Date.parse("2026-12-22T11:00:00Z"));
    const { seams } = cards(store);
    await recordConfirmedCard(evidence(), seams);
    store.withdraw(PARENT);
    expect(await recordConfirmedCard(evidence(), seams)).toEqual({ state: "saved", plan: "one" });
    expect(await mayaNotice(store).accepted(PARENT)).toBe(false);
    await recordConfirmedCard({ ...evidence(), openedAt: "2026-12-22T12:00:00Z" }, seams);
    expect(await mayaNotice(store).accepted(PARENT)).toBe(true);
  });

  it("keeps the saved card when the agreement cannot be saved, and asks Stripe to send the event again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = memoryNoticeStore();
    const { seams, record } = cards(store);
    const session = { id: "cs_1", mode: "setup", status: "complete", created: Date.parse(OPENED) / 1000, client_reference_id: REF, customer: "cus_1",
      metadata: { ...evidence().metadata, ref: REF, plan: "one", price: "79.99" }, setup_intent: { id: "seti_1", status: "succeeded", customer: "cus_1", payment_method: "pm_1" } };
    const run = () => recordCheckoutCard("cs_1", new Date(SAVED), { retrieve: async () => session as never, record: (e) => recordConfirmedCard(e, seams) });
    store.fail(true);
    expect(await run()).toBe("agreement_pending");
    expect(record).toHaveBeenCalledTimes(1);
    store.fail(false);
    expect(await run()).toBe("saved");
    expect(store.rows()).toHaveLength(1);
    log.mockRestore();
  });
});

describe("a parent who restarts a plan", () => {
  it("agrees to the version shown next to Confirm restart", async () => {
    const store = memoryNoticeStore();
    expect(await saveRestartAgreement(PARENT, "v2", "v2", store, new Date(SAVED))).toBe("done");
    expect(store.rows()).toMatchObject([{ version: "v2", basis: "plan_start", acceptedAt: SAVED }]);
  });

  it.each([undefined, "v1", 2])("records nothing when the screen showed %j", async (seen) => {
    const store = memoryNoticeStore();
    expect(await saveRestartAgreement(PARENT, seen, "v2", store)).toBe("done");
    expect(store.rows()).toEqual([]);
  });

  it("tries twice and then leaves the restart alone", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const save = vi.fn(async () => { throw new Error("down"); });
    expect(await saveRestartAgreement(PARENT, "v2", "v2", { read: async () => null, save })).toBe("pending");
    expect(save).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});
