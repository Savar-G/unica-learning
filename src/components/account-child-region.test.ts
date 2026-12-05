// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Region } from "@/lib/assessment-v2-attempt/regions";
import { ChildRegionForm } from "./account-child-region";

// Where one child lives (UNI-346), on the Account tab and the v2 report. Form state follows useFormSave (form-save.tsx):
// the stored region shows until the parent edits it; the whole form is locked while a save is on its way; after a save
// the form shows the region the route answers it saved; Save always sends; "Saved." only next to the saved region.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: () => undefined }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
// Each request waits for its answer: the route's saved region, or a failure.
const answers: Array<(region: Region | null) => void> = [];
const fetched = vi.fn<typeof fetch>(() => new Promise((resolve) => {
  answers.push((region) => resolve(new Response(JSON.stringify(region ? { ok: true, region } : { ok: false, error: "store_failed" }), { status: region ? 200 : 502 })));
}));
const answer = (region: Region | null) => act(async () => answers.shift()!(region));

const BC: Region = { country: "CA", subdivision: "BC" };
const ON: Region = { country: "CA", subdivision: "ON" };
const WA: Region = { country: "US", subdivision: "WA" };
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
const sent = (call: number) => JSON.parse(String(fetched.mock.calls[call][1]?.body));
/** Every select and button of the form sits in its one lock, and the lock is on or off. */
function locked() {
  const controls = [...host.querySelectorAll("select, button")];
  const lock = host.querySelector<HTMLFieldSetElement>("fieldset")!;
  expect(controls.length).toBeGreaterThan(1);
  expect(controls.every((c) => c.closest("fieldset") === lock)).toBe(true);
  return lock.disabled;
}

beforeEach(() => {
  fetched.mockClear();
  answers.length = 0;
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
    await show(form(BC));
    expect(shown()).toEqual(BC);
    await rerender(form(WA));
    expect(shown()).toEqual(WA);
    await choose("subdivision", "OR");
    await rerender(form(ON));
    expect(shown()).toEqual({ country: "US", subdivision: "OR" });
  });

  it("locks the whole form while a save is on its way: no edit, no second request, the sent region on show", async () => {
    await show(form(BC));
    await choose("subdivision", "ON");
    await submit();
    expect(locked()).toBe(true);
    // An edit and a second press while the save is on its way change nothing and send nothing.
    await choose("subdivision", "QC");
    await submit();
    expect(fetched).toHaveBeenCalledOnce();
    expect(sent(0)).toEqual(ON);
    expect(shown()).toEqual(ON);
    // A refresh during the save does not move the form either.
    await rerender(form(WA));
    expect(shown()).toEqual(ON);
    await answer(ON);
    expect(locked()).toBe(false);
    expect(shown()).toEqual(ON);
    expect(status()).toBe("Saved.");
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("saves the old region again when the parent goes back to it before the refresh returns", async () => {
    await show(form(BC));
    await choose("subdivision", "ON");
    await submit();
    await answer(ON);
    expect(status()).toBe("Saved.");
    // The page still holds BC: the form shows the saved region, and sends BC when the parent goes back to it.
    await choose("subdivision", "BC");
    expect(status()).toBe("");
    await submit();
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(sent(1)).toEqual(BC);
    // The first save's refresh comes back while the second is on its way: the second answer wins.
    await rerender(form(ON));
    await answer(BC);
    expect(shown()).toEqual(BC);
    expect(status()).toBe("Saved.");
    await rerender(form(BC));
    expect(shown()).toEqual(BC);
    expect(status()).toBe("Saved.");
  });

  it("sends Save even when the region equals the page's data", async () => {
    await show(form(BC));
    await submit();
    expect(fetched).toHaveBeenCalledOnce();
    expect(sent(0)).toEqual(BC);
  });

  it("shows a region saved in another tab after its save, and no longer says Saved", async () => {
    await show(form(BC));
    await choose("subdivision", "ON");
    await submit();
    await answer(ON);
    await rerender(form(ON));
    expect(status()).toBe("Saved.");
    await rerender(form(WA));
    expect(shown()).toEqual(WA);
    expect(status()).toBe("");
  });

  it("shows what the server saved, not what the form sent", async () => {
    await show(form(BC));
    await choose("subdivision", "ON");
    await submit();
    await answer(WA);
    expect(shown()).toEqual(WA);
    expect(status()).toBe("Saved.");
  });

  it("says nothing is saved when the save fails, and keeps the parent's edit", async () => {
    await show(form(null));
    await choose("country", "CA");
    await choose("subdivision", "NS");
    await submit();
    await rerender(form(WA));
    await answer(null);
    expect(status()).toBe("");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("We could not save where your child lives.");
    expect(locked()).toBe(false);
    expect(shown()).toEqual({ country: "CA", subdivision: "NS" });
  });

  it("takes in a refresh that came during a failed save of the stored region", async () => {
    await show(form(BC));
    await submit();
    await rerender(form(WA));
    expect(shown()).toEqual(BC);
    await answer(null);
    expect(shown()).toEqual(WA);
    expect(status()).toBe("");
  });
});
