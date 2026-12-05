// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Region } from "@/lib/assessment-v2-attempt/regions";
import { AddChild } from "./account-add-child";

// Add child (UNI-346) starts with the family's current region (familyRegion), until the parent chooses one: a sibling's
// region saved since, and a refresh, moves the start with it, so a new child is not saved with the old one.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("@/lib/track", () => ({ track: () => undefined, collectSource: () => ({}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
const fetched = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

const form = (region: Region | null) => createElement(AddChild, { region });
const render = (region: Region | null) => act(async () => root.render(form(region)));
const select = (id: string) => host.querySelector<HTMLSelectElement>(`#k-${id}`);
const shown = () => ({ country: select("country")!.value, subdivision: select("subdivision")?.value });
const click = (text: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!.click());
async function choose(id: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select(id), value);
    select(id)!.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function type(id: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`#k-${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  fetched.mockClear();
  vi.stubGlobal("fetch", fetched);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Add child's region", () => {
  it("follows the family's region as it changes, until the parent chooses, then keeps the choice", async () => {
    await render({ country: "CA", subdivision: "BC" });
    await click("Add another child");
    expect(shown()).toEqual({ country: "CA", subdivision: "BC" });
    // A sibling moved to the United States, and the page refreshed: the start moves with it.
    await render({ country: "US", subdivision: "WA" });
    expect(shown()).toEqual({ country: "US", subdivision: "WA" });
    await choose("country", "CA");
    await choose("subdivision", "QC");
    await render({ country: "CA", subdivision: "ON" });
    expect(shown()).toEqual({ country: "CA", subdivision: "QC" });
    // Cancel drops the choice: the form opens again on the family's region.
    await click("Cancel");
    await click("Add another child");
    expect(shown()).toEqual({ country: "CA", subdivision: "ON" });
  });

  it("sends the region it shows: a family with no region before has one after a refresh", async () => {
    await render(null);
    await click("Add another child");
    expect(select("country")!.value).toBe("");
    await render({ country: "US", subdivision: "TX" });
    await type("first", "Mia");
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(fetched).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetched.mock.calls[0][1]?.body))).toMatchObject({ firstName: "Mia", province: "other", region: { country: "US", subdivision: "TX" } });
  });
});
