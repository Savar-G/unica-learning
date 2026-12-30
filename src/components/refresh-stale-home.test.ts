// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
import { RefreshStaleHome } from "@/components/refresh-stale-home";

let root: Root | null = null;
const show = async (stamp: number, watch = false) => {
  root ??= createRoot(document.createElement("div"));
  await act(async () => root!.render(createElement(RefreshStaleHome, { stamp, watch })));
};
const leave = async () => { await act(async () => root?.unmount()); root = null; };

beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; router.refresh.mockReset(); });
afterEach(async () => { await leave(); vi.restoreAllMocks(); });

it("reloads Home when Back restores one the parent already saw, and not a new one", async () => {
  await show(1);
  await leave();
  await show(2);
  expect(router.refresh).not.toHaveBeenCalled();
  await leave();
  await show(1);
  expect(router.refresh).toHaveBeenCalledTimes(1);
  await show(3);
  expect(router.refresh).toHaveBeenCalledTimes(1);
  await show(2);
  expect(router.refresh).toHaveBeenCalledTimes(2);
});

it("reloads a shown reminder when the parent comes back to the tab, and any Home the browser itself restores", async () => {
  let visibility: DocumentVisibilityState = "hidden";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  const change = () => document.dispatchEvent(new Event("visibilitychange"));
  await show(10, true);
  change();
  expect(router.refresh).not.toHaveBeenCalled();
  visibility = "visible";
  change();
  expect(router.refresh).toHaveBeenCalledTimes(1);
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  expect(router.refresh).toHaveBeenCalledTimes(2);
  await show(11, false);
  change();
  expect(router.refresh).toHaveBeenCalledTimes(2);
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  expect(router.refresh).toHaveBeenCalledTimes(3);
});
