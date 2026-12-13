// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Region } from "@/lib/assessment-v2-attempt/regions";
import { AddChild } from "./account-add-child";
import { ParentAccountSettings } from "./parent-account-settings";

// Add child (UNI-346) starts with the family's current region (familyRegion), until the parent chooses one: a sibling's
// region saved since, and a refresh, moves the start with it, so a new child is not saved with the old one.
const nav = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), track: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh, push: nav.push }) }));
vi.mock("@/lib/track", () => ({ track: nav.track, collectSource: () => ({}) }));
// The Account tab's other parts, which this test does not use.
vi.mock("@/components/referral-card", () => ({ ReferralCard: () => null }));
vi.mock("@/components/family-delete", () => ({ FamilyDelete: () => null }));
vi.mock("@/components/support-page", () => ({ SupportPage: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
const fetched = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

const form = (region: Region | null, accountTab = false) => createElement(AddChild, { region, accountTab, snapshot: crypto.randomUUID() });
const render = (region: Region | null) => act(async () => root.render(form(region)));
const select = (id: string) => host.querySelector<HTMLSelectElement>(`#k-${id}`);
const shown = () => ({ country: select("country")!.value, subdivision: select("subdivision")?.value });
const click = (text: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!.click());
const submit = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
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
  fetched.mockReset();
  fetched.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  for (const spy of Object.values(nav)) spy.mockReset();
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
    // The hint claims nothing the region does not do (the v2 test starts at the grade; the workbooks follow BC).
    expect(host.querySelector("#h-k-country")?.textContent).toBe("Choose where your child lives.");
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

  it("clears field validation when the parent cancels and opens the form again", async () => {
    await render(null);
    await click("Add another child");
    await submit();
    const invalid = () => [...host.querySelectorAll('[aria-invalid="true"]')].map((field) => field.id);
    expect(invalid()).toEqual(["k-first", "k-country"]);
    await click("Cancel");
    await click("Add another child");
    expect(invalid()).toEqual([]);
  });
});

// Form state follows useFormSave (form-save.tsx): while the create is on its way the whole form is locked, so the child
// stored is the child the form shows, and a refresh does not move it.
describe("while the create is on its way", () => {
  const BC: Region = { country: "CA", subdivision: "BC" };
  let answer: (body: object) => void = () => undefined;
  const pending = () => fetched.mockImplementationOnce(() => new Promise((resolve) => { answer = (body) => resolve(new Response(JSON.stringify(body), { status: 200 })); }));
  const reply = (body: object) => act(async () => answer(body));
  async function startSave() {
    await render(BC);
    await click("Add another child");
    await type("first", "Mia");
    pending();
    await submit();
  }
  /** Every field and button of the form sits in its one lock; whether the lock is on. */
  function locked() {
    const controls = [...host.querySelectorAll("form input, form select, form button")];
    const lock = host.querySelector<HTMLFieldSetElement>("form fieldset")!;
    expect(controls.length).toBeGreaterThan(3);
    expect(controls.every((c) => c.closest("fieldset") === lock)).toBe(true);
    return lock.disabled;
  }

  it("ignores a region change made while the create is on its way, and stores the region it shows", async () => {
    await startSave();
    expect(locked()).toBe(true);
    await choose("subdivision", "ON");
    await type("first", "Leo");
    expect(shown()).toEqual(BC);
    expect(host.querySelector<HTMLInputElement>("#k-first")!.value).toBe("Mia");
    await reply({ ok: true });
    expect(fetched).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetched.mock.calls[0][1]?.body))).toMatchObject({ firstName: "Mia", province: "BC", region: BC });
    expect(nav.push).toHaveBeenCalledWith("/account/goals?next=%2Faccount");
    expect(nav.track).toHaveBeenCalledWith("child_added", { curriculum: "BC" });
  });

  it("sends one create for a double press, and Cancel does nothing meanwhile", async () => {
    await startSave();
    await submit();
    await click("Cancel");
    expect(fetched).toHaveBeenCalledOnce();
    expect(host.querySelector("form")).not.toBeNull();
    await reply({ ok: true });
    expect(nav.push).toHaveBeenCalledOnce();
  });

  it("keeps the region on show when a refresh comes during the create, and opens on the new region after it", async () => {
    await startSave();
    await render({ country: "US", subdivision: "WA" });
    expect(shown()).toEqual(BC);
    await reply({ ok: true });
    expect(host.querySelector("form")).toBeNull();
    await click("Add another child");
    expect(shown()).toEqual({ country: "US", subdivision: "WA" });
    expect(host.querySelector<HTMLInputElement>("#k-first")!.value).toBe("");
  });

  it("keeps the parent's form after a failed create, though a refresh came; Cancel then opens on the page's region", async () => {
    await startSave();
    await render({ country: "US", subdivision: "WA" });
    await reply({ ok: false, error: "store_failed" });
    expect(locked()).toBe(false);
    expect(host.querySelector("[role=alert]")?.textContent).toBeTruthy();
    expect(shown()).toEqual(BC);
    expect(host.querySelector<HTMLInputElement>("#k-first")!.value).toBe("Mia");
    await render({ country: "CA", subdivision: "QC" });
    expect(shown()).toEqual(BC);
    await click("Cancel");
    await click("Add another child");
    expect(shown()).toEqual({ country: "CA", subdivision: "QC" });
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it.each([
    { ok: "true" },
    { ok: true, existing: "true" },
    { ok: true, existing: null },
  ])("keeps the form open after a malformed 200 create reply: %j", async (body) => {
    await startSave();
    await reply(body);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("We could not save your details");
    expect(host.querySelector<HTMLInputElement>("#k-first")?.value).toBe("Mia");
    expect(shown()).toEqual(BC);
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

// A create whose answer was lost: the retry keeps the creation id, so it never makes a second child. When the parent
// changed the form in between and the route says the child already existed, the form must not say the change was saved.
describe("a retry after a lost answer", () => {
  const BC: Region = { country: "CA", subdivision: "BC" };
  // Parent home mounts the form alone, with or without the Account tab open to the family; the Account tab mounts it
  // inside its settings page. The note links to the Account tab only when the family can use it.
  const SUPPORT = "mailto:contact@unicalearning.com";
  const mounts = {
    "Parent home, Account tab closed": { mount: () => act(async () => root.render(form(BC))), link: SUPPORT },
    "Parent home, Account tab open": { mount: () => act(async () => root.render(form(BC, true))), link: "/account/settings" },
    "the Account tab": { mount: () => act(async () => root.render(createElement(ParentAccountSettings, { card: null, billing: null, details: null, hasCard: false, region: BC, snapshot: "settings", mobile: null }))), link: "/account/settings" },
  };
  const sent = (call: number) => JSON.parse(String(fetched.mock.calls[call][1]?.body));
  const answer = (body: object) => fetched.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status: 200 }));
  async function lostThenRetry(edit: () => Promise<void>, reply: object) {
    fetched.mockImplementationOnce(async () => { throw new TypeError("network"); });
    await click("Add another child");
    await type("first", "Mia");
    await submit();
    expect(host.querySelector("[role=alert]")?.textContent).toBeTruthy();
    await edit();
    answer(reply);
    await submit();
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(sent(1).creationId).toBe(sent(0).creationId);
  }

  for (const [where, { mount, link }] of Object.entries(mounts)) {
    describe(`on ${where}`, () => {
      it("says the changes may not be saved when the parent edited the form and the child already existed", async () => {
        await mount();
        await lostThenRetry(() => choose("subdivision", "ON"), { ok: true, existing: true });
        expect(sent(0).region).toEqual(BC);
        expect(sent(1)).toMatchObject({ region: { country: "CA", subdivision: "ON" }, province: "ON" });
        expect(host.querySelector("form")).toBeNull();
        expect(host.querySelector("[role=status]")?.textContent).toMatch(/already added before your changes reached us, so your changes may not be saved/);
        expect(host.querySelector<HTMLAnchorElement>("[role=status] a")?.getAttribute("href")).toBe(link);
        expect(nav.refresh).toHaveBeenCalledOnce();
        expect(nav.push).not.toHaveBeenCalled();
        // Analytics does not name a region the child may not have.
        expect(nav.track).toHaveBeenCalledWith("child_added", {});
        // A new child starts fresh: the note goes, and the next send has a new creation id.
        await click("Add another child");
        expect(host.querySelector("[role=status]")).toBeNull();
        await type("first", "Leo");
        await submit();
        expect(sent(2).creationId).not.toBe(sent(0).creationId);
      });

      it("finishes as usual when the retry sent the same fields", async () => {
        await mount();
        await lostThenRetry(async () => undefined, { ok: true, existing: true });
        expect(sent(1)).toEqual(sent(0));
        expect(host.querySelector("[role=status]")).toBeNull();
        expect(nav.push).toHaveBeenCalledWith("/account/goals?next=%2Faccount");
        expect(nav.track).toHaveBeenCalledWith("child_added", { curriculum: "BC" });
      });

      it("finishes as usual when the edited retry made the child (the first send never arrived)", async () => {
        await mount();
        await lostThenRetry(() => type("first", "Maya"), { ok: true });
        expect(sent(1).firstName).toBe("Maya");
        expect(host.querySelector("[role=status]")).toBeNull();
        expect(nav.push).toHaveBeenCalledOnce();
      });
    });
  }
});
