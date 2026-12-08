// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StartTestVisit, VisitTags } from "@/components/visit-tags";

// /start opening (the referral code and the ad test's first step) on /start, the referral page and /start/test, UNI-333.
const state = vi.hoisted(() => ({ path: "/start", order: [] as string[], capture: vi.fn(), step: vi.fn(), keepVisit: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => state.path }));
vi.mock("@/lib/ad-tags", () => ({ getAdTags: () => null }));
vi.mock("@/lib/site-hits", () => ({ trackHit: () => undefined }));
vi.mock("@/lib/visit-source", () => ({ keepVisit: (...args: unknown[]) => { state.order.push("keep"); state.keepVisit(...args); } }));
vi.mock("@/lib/ad-visit-steps", () => ({ markAdStep: (step: string) => { state.order.push(step); state.step(step); } }));
vi.mock("@/lib/referral-draft", () => ({ browserReferralStorage: () => ({}), captureReferral: (search: string) => { state.order.push("referral"); state.capture(search); } }));

const mount = async (...children: Parameters<typeof createElement>[0][]) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement("div", null, ...children.map((c, i) => createElement(c, { key: i })))));
  await act(async () => root.unmount());
};

beforeEach(() => { state.order = []; });
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("counts /start opening on /start", async () => {
  state.path = "/start";
  await mount(VisitTags);
  expect(state.order).toEqual(["keep", "referral", "start_open"]);
});

it("keeps only the referral code on the referral page", async () => {
  const { REFERRAL_PATH } = await import("@/lib/referral-contract");
  state.path = REFERRAL_PATH;
  await mount(VisitTags);
  expect(state.capture).toHaveBeenCalledOnce();
  expect(state.step).not.toHaveBeenCalled();
});

it("counts nothing on /start/test from the root layout alone: a closed switch answers it with a 404", async () => {
  state.path = "/start/test";
  await mount(VisitTags);
  expect(state.capture).not.toHaveBeenCalled();
  expect(state.step).not.toHaveBeenCalled();
});

it("counts /start/test once its page renders, beside the root layout's VisitTags (rendered before the page)", async () => {
  state.path = "/start/test";
  await mount(VisitTags, StartTestVisit);
  expect(state.step).toHaveBeenCalledExactlyOnceWith("start_open");
  expect(state.capture).toHaveBeenCalledOnce();
  expect(state.order).toEqual(["keep", "keep", "referral", "start_open"]);
});

it("keeps the visit before the ad step even when the page's effect runs first", async () => {
  state.path = "/start/test";
  await mount(StartTestVisit);
  expect(state.order).toEqual(["keep", "referral", "start_open"]);
});
