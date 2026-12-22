// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { START_LOST, START_REFUSED, StartPlan, StartedPlan } from "@/components/start-plan";
import { StartPlan as MainStartPlan } from "@/components/__fixtures__/start-plan-main-724f38b4";
import type { FamilyPlanOffer } from "@/lib/family-plan-words";
import type { StartPlanError } from "@/lib/plan-start-errors";

const fetcher = vi.fn();
const f = { fetch: fetcher };
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("confirm", vi.fn(() => true));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function clickStart() { const b = container.querySelector("button"); if (!b) throw Error("Start button missing"); await act(async () => b.click()); }
const messages = {
  family_plan_upgrade_required: "This child is a sibling. Their price (CAD 59.99) can start once the sibling update ships.",
  already: "This child already has a plan in Stripe. Open it in Stripe to check.",
  report_acceptance_required: "Saved from a v2 report before final acceptance. The parent must confirm again.",
  no_card: "No saved card was found for this child.",
  not_delivered: "Confirm that the first workbook has arrived at the family's home before starting the plan.",
  delivery_receipt_required: "Open this child's workbook 1 and confirm its delivery. Then return here to start the plan.",
  delivery_confirmation_required: "The delivery confirmation was not sent correctly. Reload this page and confirm delivery again.",
  invalid: "The start request could not be read. Reload this page and try again.",
  unconfirmed: "We could not confirm that Stripe started this plan. Do not start another one. Reload this page in 15 minutes, or check the family in Stripe.",
  needs_team: "This start needs the team: Stripe did not answer it, and after 24 hours we still find no plan. Do not start another one. Reload this page to see what to do.",
  unavailable: "The plan service is unavailable. Try again later.",
  failed: "We could not confirm the plan start. Check this child's plan in Stripe before trying again.",
  restart_required: "This child's plan has ended. The parent can restart it from the Account tab, or the team can use Restart.",
  wrong_mode: "A restart for this child is in progress. Wait for it to finish before trying again.",
  family_unavailable: "This family is being deleted. A plan cannot be started.",
  payment_refused: "Stripe refused the saved card. Ask the parent to update it in the Account tab before trying again.",
  not_ended: "This child's plan is still running. It cannot be restarted yet.",
  offer_changed: "This family's price or free month changed after this page loaded. This press started no plan. Reload this page and read the new terms before you start a plan.",
  signup_discount: "This family signed up with the St. Matthew's discount: 50% off the first month. We can't add it to this plan yet, so this press started no plan and charged nothing. Ask the team to set up the discount in Stripe.",
  not_agreed: "This parent has not agreed to the current notice about how Maya works. This press started no plan and charged nothing. Ask the parent to open Plan and billing in their account and agree. Then try again.",
  not_saved: "We could not record this start, so this press started no plan and charged nothing. Try again in a few minutes.",
  placed_lower: "This child was placed below Level 3, and those workbooks aren't ready yet. This press started no plan. If an earlier press wasn't confirmed, check this child's plan in Stripe.",
} satisfies Record<StartPlanError, string>;
it("gives every route error its own message", () => {
  expect(new Set(Object.values(messages)).size).toBe(Object.keys(messages).length);
});
it.each(Object.entries(messages))("shows a specific sentence for the route's %s outcome", async (error, message) => {
  fetcher.mockResolvedValue(Response.json({ ok: false, error }, { status: 409 }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah" })));
  await act(async () => container.querySelector("button")!.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(message);
});
it("does not display an unknown provider message", async () => {
  fetcher.mockResolvedValue(Response.json({ ok: false, error: "Raw provider failure sk_test_secret" }, { status: 502 }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah" })));
  await act(async () => container.querySelector("button")!.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(messages.failed);
});
it("main shows the generic failure for the old route's sibling refusal", async () => {
  f.fetch.mockResolvedValue(Response.json({ ok: false, error: "failed" }, { status: 502 }));
  await act(async () => root.render(createElement(MainStartPlan, { cardId: "card", child: "Sibling" })));
  await clickStart();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Stripe could not start the plan. Check Stripe before trying again.");
});
it("PR B shows plain words for a sibling upgrade stop", async () => {
  f.fetch.mockResolvedValue(Response.json({ ok: false, error: "family_plan_upgrade_required" }, { status: 409 }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Sibling" })));
  await clickStart();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("This child is a sibling. Their price (CAD 59.99) can start once the sibling update ships.");
  expect(container.textContent).not.toContain("family_plan_upgrade_required");
});

const render = (access: "open" | "pending", confirmation = "sent") => renderToStaticMarkup(createElement(StartedPlan, { firstChargeAt: "2026-12-08T20:00:00.000Z", access, confirmation }));

it("a start with access open shows the first charge and no warning", () => {
  const html = render("open");
  expect(html).toContain("Started. First charge");
  expect(html).not.toContain("role=\"alert\"");
});

it("a start whose plan state write did not answer says access could not be confirmed, and promises no recovery", () => {
  const html = render("pending");
  expect(html).toContain("Started. First charge");
  expect(html).toContain("The plan started in Stripe, but we could not confirm that this child can use Unica.");
  expect(html).toContain("Automatic checks will try again.");
  expect(html).toContain("Check this child&#x27;s plan state later today.");
  expect(html).toContain("Do not start another plan.");
  expect(html).not.toMatch(/cannot use Unica yet|opens it|every 15 minutes|before that/);
  expect(html).not.toContain("plan start email");
});

it("both warnings show together when both are true", () => {
  const html = render("pending", "not_sent");
  expect(html.match(/role="alert"/g)).toHaveLength(2);
  expect(html).toContain("plan start email");
});


it("shows the admitted sibling price with both pending warnings after a successful start", async () => {
  f.fetch.mockResolvedValue(Response.json({ ok: true, firstChargeAt: "2026-12-08T20:00:00.000Z", monthlyPrice: 59.99, access: "pending", confirmation: "not_sent" }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Sibling" })));
  await clickStart();
  expect(container.textContent).toContain("CAD 59.99 a month.");
  expect(container.textContent).toContain("First charge");
  expect(container.textContent).toContain("we could not confirm that this child can use Unica");
  expect(container.textContent).toContain("We could not confirm the plan start email.");
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(2);
});

it("a refused request (403) says nothing reached Stripe and the admin can press again", async () => {
  fetcher.mockResolvedValue(new Response("Forbidden", { status: 403 }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah" })));
  await clickStart();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(START_REFUSED);
  expect(START_REFUSED).toContain("Nothing started.");
  expect(container.textContent).not.toContain("The response was lost.");
  expect(container.querySelector("button")?.disabled).toBe(false);
});
it("a 409 for a missing delivery receipt gives the receipt message", async () => {
  fetcher.mockResolvedValue(Response.json({ ok: false, error: "delivery_receipt_required" }, { status: 409 }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah" })));
  await clickStart();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(messages.delivery_receipt_required);
});
it.each([
  ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["an unreadable 409", () => Promise.resolve(new Response("{\"ok\":false,", { status: 409 }))],
  ["an unreadable 504", () => Promise.resolve(new Response("<html>timeout</html>", { status: 504 }))],
])("a real lost answer (%s) gives the lost message", async (_, answer) => {
  fetcher.mockImplementation(answer);
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah" })));
  await clickStart();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(START_LOST);
  expect(START_LOST).toBe("The response was lost. Open the family in Stripe to check before trying again.");
});

const confirmText = async (familyOffer?: FamilyPlanOffer | null) => {
  const ask = vi.fn(() => false);
  vi.stubGlobal("confirm", ask);
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah", familyOffer })));
  await clickStart();
  expect(fetcher).not.toHaveBeenCalled();
  return String((ask.mock.calls[0] as unknown[])[0]);
};
const ASK = "Has Leah's first workbook arrived at their home? Confirm only after delivery.";
it.each([
  [{ monthly: 79.99, window: "none" }, "This family has no free month to use. Stripe charges up to CAD 79.99 to the saved card now."],
  [{ monthly: 59.99, window: "ended" }, "This family has no free month to use. Stripe charges up to CAD 59.99 to the saved card now."],
  [{ monthly: 79.99, window: "new" }, "This starts the family's free month. Stripe charges up to CAD 79.99 in 30 days."],
  [{ monthly: 59.99, window: "own" }, "This child was promised 30 free days. This starts them. Stripe charges up to CAD 59.99 in 30 days."],
  [{ monthly: 59.99, window: "open", endsAt: "2026-12-10T18:00:00Z", endsOn: "December 10, 2026" }, "The family's free month is running. If it still is, Stripe charges up to CAD 59.99 on December 10, 2026. If it has ended, Stripe charges it now."],
  [null, "If the family's free month is running, nothing is charged now. If not, Stripe charges the monthly price to the saved card now."],
] as [FamilyPlanOffer | null, string][])("the confirm says what Stripe will charge: %j", async (offer, charge) => {
  expect(await confirmText(offer)).toBe(`${ASK} ${charge}`);
});

it("a 429 with no JSON says nothing reached Stripe", async () => {
  fetcher.mockResolvedValue(new Response("Too Many Requests", { status: 429 }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah" })));
  await clickStart();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(START_REFUSED);
});

it("after one start on the page, a sibling needs the new terms before a start", async () => {
  fetcher.mockResolvedValue(Response.json({ ok: true, firstChargeAt: "2026-12-10T00:00:00Z", access: "open", confirmation: "sent", monthlyPrice: 59.99 }));
  await act(async () => root.render(createElement("div", null,
    createElement(StartPlan, { parentId: "family", cardId: "card-a", child: "Asha", familyOffer: { monthly: 79.99, window: "new" } }),
    createElement(StartPlan, { parentId: "family", cardId: "card-b", child: "Ben", familyOffer: { monthly: 79.99, window: "new" } }))));
  const confirm = vi.fn<(message?: string) => boolean>(() => true); vi.stubGlobal("confirm", confirm);
  await act(async () => container.querySelectorAll("button")[0].click());
  const ben = [...container.querySelectorAll("button")].find((b) => b.textContent === "Workbook delivered: start plan")!;
  await act(async () => ben.click());
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0][0]).toContain("This starts the family's free month.");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(messages.offer_changed);
});

it.each([{ monthly: 79.99, window: "new" }, null] as (FamilyPlanOffer | null)[])("sends the offer the admin read: %j", async (familyOffer) => {
  fetcher.mockResolvedValue(Response.json({ ok: false, error: "offer_changed" }, { status: 409 }));
  await act(async () => root.render(createElement(StartPlan, { parentId: "family", cardId: "card", child: "Leah", familyOffer })));
  await clickStart();
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ deliveryConfirmed: true, offer: familyOffer });
});

it("keeps an unrelated family's new free window after another family starts", async () => {
  fetcher.mockResolvedValue(Response.json({ ok: true, firstChargeAt: "2026-12-10T00:00:00Z", access: "open", confirmation: "sent" }));
  await act(async () => root.render(createElement("div", null,
    createElement(StartPlan, { parentId: "family-a", cardId: "card-a", child: "Asha", familyOffer: { monthly: 79.99, window: "new" } }),
    createElement(StartPlan, { parentId: "family-b", cardId: "card-b", child: "Ben", familyOffer: { monthly: 79.99, window: "new" } }))));
  const confirm = vi.fn<(message?: string) => boolean>(() => true); vi.stubGlobal("confirm", confirm);
  await act(async () => container.querySelectorAll("button")[0].click());
  confirm.mockReturnValue(false);
  await act(async () => container.querySelector("button")!.click());
  expect(confirm.mock.calls[1][0]).toContain("This starts the family's free month.");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
