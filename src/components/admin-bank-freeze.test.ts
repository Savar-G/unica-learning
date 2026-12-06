// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminBankFreeze } from "./admin-bank-freeze";

// Workbooks > Bank check (UNI-270): the freeze result names the level and version that the confirmation showed, even when
// the refresh after the freeze loads another level name.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

describe("AdminBankFreeze", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("confirm", vi.fn(() => true));
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ ok: true, version: 1, capacity: [] }))));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the confirmed level name with the result when a refresh loads a new name", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(AdminBankFreeze, { levelId: "lv-3", levelName: "3", nextVersion: 1, copyVersion: "copy-a" })));
      await act(async () => host.querySelector("button")!.click());
      await act(async () => root.render(createElement(AdminBankFreeze, { levelId: "lv-3", levelName: "4", nextVersion: 2, copyVersion: "copy-b" })));
      expect(host.querySelector('[role="status"]')?.textContent).toBe("Saved Level 3 version 1.");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
