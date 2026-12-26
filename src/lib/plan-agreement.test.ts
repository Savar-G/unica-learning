import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlanAgreement } from "@/components/plan-agreement";
import type { Database } from "@/lib/database";
import { cardTerms, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { planAgreementMarkdown } from "@/lib/plan-agreement";
import { cardsWaitingForNotice } from "@/lib/plan-agreement-server";
import { reportCardCheckout, type ReportCardSetup } from "@/lib/stripe";

vi.mock("server-only", () => ({}));

const PARENT = "11111111-1111-4111-8111-111111111111";
const REF = "22222222-2222-4222-8222-222222222222";
const setup: ReportCardSetup = {
  ref: REF, name: "Test Parent", email: "parent@example.com", plan: "one", subject: "Math", grade: 3, price: 79.99, currency: "CAD", curriculum: "bc", postal: null,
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

describe("the sentence next to a plan button", () => {
  it("is the same on our page and on the payment page, with links to the terms and the notice", async () => {
    const html = renderToStaticMarkup(createElement(PlanAgreement, { action: "start" }));
    const words = "By starting the plan, you agree to our terms and to how Maya, our AI Teaching Assistant, works.";
    expect(html.replace(/<[^>]+>/g, "")).toBe(words);
    expect(html).toContain('href="/terms"');
    expect(html).toContain(`href="/account/maya-notice?version=${MAYA_NOTICE_VERSION}"`);
    const markdown = planAgreementMarkdown("start", "https://unica.test", "2026-12-20");
    expect(markdown.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")).toBe(words);
    expect(markdown).toContain("(https://unica.test/terms)");
    expect(markdown).toContain("(https://unica.test/account/maya-notice?version=2026-12-20)");
  });

  it.each([{ monthly: 79.99, window: "none" }, { monthly: 79.99, window: "new" },
    { monthly: 59.99, window: "open", endsAt: "2027-01-30T00:00:00Z", endsOn: "January 30, 2027" }, { monthly: 59.99, window: "ended" }] as FamilyPlanOffer[],
  )("fits Stripe's limit after the $window offer and carries the notice version shown", async (offer) => {
    const body = await checkoutBody(offer);
    const submit = body.get("custom_text[submit][message]")!;
    expect(submit).toBe(`${cardTerms(offer)}\n\n${planAgreementMarkdown("start", setup.origin, MAYA_NOTICE_VERSION)}`);
    expect(submit.length).toBeLessThanOrEqual(1200);
    expect(body.get("metadata[maya_notice]")).toBe(MAYA_NOTICE_VERSION);
  });
});

it("reads which saved cards wait for the current notice, and never takes a failed read for none", async () => {
  const asked: unknown[] = [];
  const read = (answer: Response) => cardsWaitingForNotice(createClient<Database>("https://synthetic.invalid", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (_url, init) => {
    asked.push(JSON.parse(String(init?.body)));
    return answer;
  } } }), PARENT);
  expect([...await read(Response.json(["card"]))]).toEqual(["card"]);
  expect(asked).toEqual([{ p_parent: PARENT, p_version: MAYA_NOTICE_VERSION }]);
  await expect(read(Response.json({ message: "down" }, { status: 500 }))).rejects.toThrow("down");
  await expect(read(Response.json(null))).rejects.toThrow("unknown answer");
});
