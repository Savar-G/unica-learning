// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Region } from "@/lib/assessment-v2-attempt/regions";
import { ChildRegionForm } from "./account-child-region";

// Where one child lives (UNI-346), on the Account tab and the v2 report. The selects follow the stored region until the
// parent edits them; while a save is on its way they are locked; "Saved." names only the region the page shows.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: () => undefined }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
let answer: (ok: boolean) => void;
const fetched = vi.fn<typeof fetch>(() => new Promise((resolve) => {
  answer = (ok) => resolve(new Response(JSON.stringify(ok ? { ok: true } : { ok: false, error: "store_failed" }), { status: ok ? 200 : 502 }));
}));

const form = (region: Region | null) => createElement(ChildRegionForm, { childId: "c1", region });
async function show(element: ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(element));
}
const rerender = (element: ReactElement) => act(async () => root.render(element));
const select = (id: string) => host.querySelector<HTMLSelectElement>(`#child-region-c1-${id}`)!;
const shown = () => ({ country: select("country").value, subdivision: select("subdivision")?.value });
async function choose(id: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select(id), value);
    select(id).dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const submit = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const status = () => host.querySelector('[role="status"]')!.textContent;

beforeEach(() => {
  fetched.mockClear();
  refresh.mockClear();
  vi.stubGlobal("fetch", fetched);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the region form", () => {
  it("shows the newest stored region after a refresh until the parent edits it, then keeps the edit", async () => {
    await show(form({ country: "CA", subdivision: "BC" }));
    expect(shown()).toEqual({ country: "CA", subdivision: "BC" });
    await rerender(form({ country: "US", subdivision: "WA" }));
    expect(shown()).toEqual({ country: "US", subdivision: "WA" });
    await choose("subdivision", "OR");
    await rerender(form({ country: "CA", subdivision: "ON" }));
    expect(shown()).toEqual({ country: "US", subdivision: "OR" });
  });

  it("locks the selects while a save is on its way, and says Saved only for the region it saved", async () => {
    await show(form({ country: "CA", subdivision: "BC" }));
    await choose("subdivision", "ON");
    await submit();
    expect(fetched).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetched.mock.calls[0][1]?.body))).toEqual({ country: "CA", subdivision: "ON" });
    expect(select("country").disabled).toBe(true);
    expect(select("subdivision").disabled).toBe(true);
    await act(async () => answer(true));
    expect(select("subdivision").disabled).toBe(false);
    expect(shown()).toEqual({ country: "CA", subdivision: "ON" });
    expect(status()).toBe("Saved.");
    expect(refresh).toHaveBeenCalledOnce();
    // The refresh brings the saved region; the confirmation stays with it.
    await rerender(form({ country: "CA", subdivision: "ON" }));
    expect(status()).toBe("Saved.");
    // Another choice is not saved: no confirmation for it.
    await choose("subdivision", "QC");
    expect(status()).toBe("");
  });

  it("says nothing is saved when the save fails", async () => {
    await show(form(null));
    await choose("country", "CA");
    await choose("subdivision", "NS");
    await submit();
    await act(async () => answer(false));
    expect(status()).toBe("");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("We could not save where your child lives.");
    expect(select("country").disabled).toBe(false);
  });
});
