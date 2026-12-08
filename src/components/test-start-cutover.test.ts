// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TakeTest } from "@/components/test";

// UNI-333: a v1 start screen left open from before the cut-over. The start request refuses a new v1 test ("use_v2"),
// and the screen reloads the test page, which opens the child's v2 test instead of showing an error.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace: () => undefined, push: () => undefined }) }));
vi.mock("@/lib/track", () => ({ track: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => { vi.unstubAllGlobals(); refresh.mockReset(); });

it("reloads the test page when the start request says the child's test is the v2 test now", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "use_v2" }), { status: 409 }));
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
    expect(refresh).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
