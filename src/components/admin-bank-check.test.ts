// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckChoice } from "@/lib/admin-bank-check";
import { AdminBankCheck } from "./admin-bank-check";

// Workbooks > Bank check (UNI-270): the check report belongs to the working copy it read, and the page never shows it
// beside the token of another copy.

const CHOICES: CheckChoice[] = [{ value: "level", label: "The whole level", steps: [{ kind: "level" }] }];
const SHEET: CheckChoice = { value: "sheet:s1", label: "Sheet s1 (topic 3-1)", steps: [{ kind: "sheets", topic: "t1", sheets: ["s1"] }] };

describe("AdminBankCheck", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ ok: true, problems: [], capacity: [], drawnSheets: 0 }))));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("drops the report of a check when the page loads another working copy", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(AdminBankCheck, { levelId: "lv-3", copyVersion: "copy-a", choices: CHOICES })));
      await act(async () => host.querySelector("button")!.click());
      expect(host.querySelector('[aria-label="Check result"]')?.textContent).toContain("No problems.");
      await act(async () => root.render(createElement(AdminBankCheck, { levelId: "lv-3", copyVersion: "copy-b", choices: CHOICES })));
      expect(host.querySelector('[aria-label="Check result"]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("sends no more steps after the form closes, and keeps running across a rerender", async () => {
    const TWO: CheckChoice = { value: "level", label: "The whole level", steps: [{ kind: "level" }, { kind: "sheets", topic: "t1", sheets: ["s1"] }, { kind: "sheets", topic: "t2", sheets: ["s2"] }] };
    let answer: (r: Response) => void = () => {};
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      answer = resolve;
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    vi.stubGlobal("fetch", fetchMock);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(AdminBankCheck, { levelId: "lv-3", copyVersion: "copy-a", choices: [TWO] })));
      await act(async () => host.querySelector("button")!.click());
      await act(async () => root.render(createElement(AdminBankCheck, { levelId: "lv-3", copyVersion: "copy-a", choices: [TWO] })));
      await act(async () => answer(Response.json({ ok: true, problems: [], capacity: [], drawnSheets: 0 })));
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await act(async () => root.render(createElement("p", null, "another level")));
      await act(async () => answer(Response.json({ ok: true, problems: [], capacity: [], drawnSheets: 1 })));
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("says what a clean check did: every seed planned the sheets, and sample questions were drawn", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ ok: true, problems: [], capacity: [], drawnSheets: 1 }))));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(AdminBankCheck, { levelId: "lv-3", copyVersion: "copy-a", choices: [SHEET] })));
      await act(async () => host.querySelector("button")!.click());
      expect(host.querySelector('[aria-label="Check result"] [role="status"]')?.textContent).toBe("No problems. 1 sheet was planned with every seed, and sample questions were drawn.");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("falls back to the whole level when a refresh removes the picked sheet, and the button still runs the check", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(AdminBankCheck, { levelId: "lv-3", copyVersion: "copy-a", choices: [...CHOICES, SHEET] })));
      const select = host.querySelector("select")!;
      await act(async () => {
        select.value = SHEET.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(async () => root.render(createElement(AdminBankCheck, { levelId: "lv-3", copyVersion: "copy-b", choices: CHOICES })));
      expect(host.querySelector("select")!.value).toBe("level");
      await act(async () => host.querySelector("button")!.click());
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toMatchObject({ copyVersion: "copy-b", sheets: null });
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
