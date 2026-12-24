// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
import { FreeMonth } from "@/components/admin-free-month";
import type { FreeMonthState } from "@/lib/admin-free-month";

const none: FreeMonthState = { given: false, source: null, givenAt: null, givenBy: null, promised: false, takenBackAt: null, takenBackBy: null, planStarted: false };
const given: FreeMonthState = { ...none, given: true, source: "founder", givenAt: "2026-12-22T18:00:00Z", givenBy: "founder@example.invalid" };
const fetcher = vi.fn();
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetcher);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
const show = (state: FreeMonthState | null) => act(async () => root.render(createElement(FreeMonth, { parentId: "family", state })));
const button = () => container.querySelector("button");

it.each([[none, "Give the free month", true], [given, "Take back the free month", false]] as const)("sends one choice for one family", async (state, label, on) => {
  fetcher.mockResolvedValue(Response.json({ ok: true, on }));
  await show(state);
  expect(button()?.textContent).toBe(label);
  await act(async () => button()!.click());
  expect(fetcher).toHaveBeenCalledExactlyOnceWith("/api/admin/parents/family/free-month", expect.objectContaining({ method: "POST", body: JSON.stringify({ on }) }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("says who gave it, and that Stripe charges a family without one at the start", async () => {
  await show(given);
  expect(container.textContent).toContain("founder@example.invalid gave it on");
  await show(none);
  expect(container.textContent).toContain("Stripe charges the first payment when the plan starts.");
});

it.each([
  [{ ...given, planStarted: true }, "This family's plan has started, so the free month can't change."],
  [{ ...none, planStarted: true }, "This family's plan has started, so the free month can't change."],
  [{ ...given, promised: true }, "so it can't be taken back."],
])("offers no change that the database would refuse", async (state, reason) => {
  await show(state);
  expect(button()).toBeNull();
  expect(container.textContent).toContain(reason);
});

it.each([["plan_started", "plan has started"], ["promised", "can't be taken back"], ["other", "The change did not save."]])("explains a refusal: %s", async (error, text) => {
  fetcher.mockResolvedValue(Response.json({ ok: false, error }, { status: 409 }));
  await show(given);
  await act(async () => button()!.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(text);
  expect(refresh).not.toHaveBeenCalled();
});

it("shows no button when the record cannot be read", async () => {
  await show(null);
  expect(button()).toBeNull();
  expect(container.textContent).toContain("Reload this page.");
});
