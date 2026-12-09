// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TakeTest } from "@/components/test";

// A legacy start screen can still be open after the cut-over or after signup is paused.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace: () => undefined, push: () => undefined }) }));
vi.mock("@/lib/track", () => ({ track: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => { vi.unstubAllGlobals(); refresh.mockReset(); });

it.each([
  ["use_v2", null, 1],
  ["signup_paused", "New math tests are paused for now.", 0],
  ["not_ready", "The test for this grade is not ready yet.", 0],
] as const)("handles the legacy start response %s", async (error, message, refreshes) => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: false, error }), { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(TakeTest, { childId: "child-1", name: "Asha", breakAfter: 20, ready: true, done: false, mode: "new" })));
    const start = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => /Start/.test(b.textContent ?? ""));
    expect(start).toBeTruthy();
    await act(async () => start!.click());
    expect(fetch).toHaveBeenCalledWith("/api/account/assessments", expect.objectContaining({ method: "POST" }));
    expect(refresh).toHaveBeenCalledTimes(refreshes);
    expect(host.querySelector('[role="alert"]')?.textContent ?? null).toBe(message);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
