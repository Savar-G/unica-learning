// @vitest-environment happy-dom
import { act, createElement, useImperativeHandle, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AssessmentStart } from "@/components/assessment-start";
import type { ReferralEntryHandle } from "@/components/referral-card";
import { reportStartCopy } from "@/lib/assessment-summary";
import { CARD_CHECK_ROUTE, CARD_ROUTE } from "@/lib/next-step";
import { sampleReportView } from "@/lib/sample-children";

const mocks = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }, confirm: vi.fn(async () => true) }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));
vi.mock("@/lib/track", () => ({ track: vi.fn() }));
vi.mock("@/components/referral-card", () => ({
  ReferralCard: ({ ref }: { ref?: Ref<ReferralEntryHandle> }) => { useImperativeHandle(ref, () => ({ confirm: mocks.confirm })); return null; },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
let checked: () => Response;
let started: () => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetched = vi.fn(async (url: string) => (url === CARD_CHECK_ROUTE ? checked() : started()));
const copy = reportStartCopy({ ...sampleReportView(), planOffer: { monthly: 79.99, window: "none" } });
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const click = (text: string) => act(async () => button(text)!.click());
const panel = (name: string) => host.querySelector<HTMLElement>(`[id$="-${name}"].pas-panel`)!;
const render = () => act(async () => root.render(createElement(AssessmentStart, {
  kind: "card", reportId: "r1", province: "BC", src: "account" as const, asked: false, start: { saved: null, joined: false, cancelled: false },
  plan: { plan: "one", subject: "Math", label: "Start", price: 79.99 }, copy, callHref: null,
})));

beforeEach(() => {
  checked = () => json({ state: "absent" });
  started = () => json({ ok: true, state: "later" });
  fetched.mockClear();
  mocks.confirm.mockReset().mockResolvedValue(true);
  vi.stubGlobal("fetch", fetched);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("turns the button on after the card check and keeps the price details closed until asked", async () => {
  await render();
  expect(button("Start plan")!.disabled).toBe(false);
  expect(panel("price").hidden).toBe(true);
  await click("Price details");
  expect(panel("price").hidden).toBe(false);
  expect(button("Price details")!.getAttribute("aria-expanded")).toBe("true");
  await click("Have a referral code?");
  expect(panel("price").hidden).toBe(true);
  expect(panel("referral").hidden).toBe(false);
});

it("opens the referral panel, and no payment page, when the code cannot be confirmed", async () => {
  mocks.confirm.mockResolvedValue(false);
  await render();
  await click("Start plan");
  expect(panel("referral").hidden).toBe(false);
  expect(fetched.mock.calls.map(([url]) => url)).not.toContain(CARD_ROUTE);
});

it("says what went wrong and lets the parent try again when the payment page is refused", async () => {
  started = () => json({ ok: false, error: "invalid" }, 409);
  await render();
  await click("Start plan");
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("We could not open the payment page.");
  expect(button("Start plan")!.disabled).toBe(false);
});

it("offers a second card check, with the button off, when the first one fails", async () => {
  checked = () => json({}, 500);
  await render();
  expect(button("Start plan")!.disabled).toBe(true);
  checked = () => json({ state: "absent" });
  await click("Try again");
  expect(button("Start plan")!.disabled).toBe(false);
});
