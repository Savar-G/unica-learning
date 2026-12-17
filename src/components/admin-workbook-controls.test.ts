// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MakeLevelLive, SetStartSheet, VoidWorkbook } from "./admin-workbook-controls";

// UNI-407: the three admin controls in the browser. "Make this level live" sends back the level's read time and the
// frozen version the page showed; "Set start sheet" keeps a level picked that is in its list as the list changes (a
// refresh can bring the first live level to a form that had none); Void and Cancel are full-size tap targets on a phone.
// Every id is invented.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: () => undefined }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
const fetched = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true, already: false, line: "Done." }), { status: 200, headers: { "content-type": "application/json" } }));

beforeEach(() => {
  fetched.mockClear(); refresh.mockClear();
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("confirm", () => true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
const sent = (call = 0) => ({ url: String(fetched.mock.calls[call][0]), body: JSON.parse(String(fetched.mock.calls[call][1]?.body)) });
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const submit = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

describe("Set start sheet", () => {
  const CHILD = "00000000-0000-4000-8000-0000000000c1";
  const form = (levels: { id: string; name: string }[]) => createElement(SetStartSheet, { childId: CHILD, child: "Ava", levels });
  const select = () => host.querySelector<HTMLSelectElement>(`#start-level-${CHILD}`)!;
  const topic = () => host.querySelector<HTMLInputElement>(`#start-topic-${CHILD}`)!;

  it("picks the first live level when a refresh brings it to a form that had none, and sends it", async () => {
    await show(form([]));
    expect(host.textContent).toContain("No bank level is live yet");
    await show(form([{ id: "level-3", name: "Level 3" }]));
    expect(select().value).toBe("level-3");
    await type(topic(), "3-7");
    expect(button("Set start sheet")!.disabled).toBe(false);
    await submit();
    expect(sent()).toEqual({ url: `/api/admin/children/${CHILD}/start-sheet`, body: { levelId: "level-3", topicId: "3-7" } });
  });

  it("keeps the level picked while it stays live, and moves to the first one when it leaves the list", async () => {
    await show(form([{ id: "level-3", name: "Level 3" }, { id: "level-4", name: "Level 4" }]));
    await choose(select(), "level-4");
    await show(form([{ id: "level-2", name: "Level 2" }, { id: "level-3", name: "Level 3" }, { id: "level-4", name: "Level 4" }]));
    expect(select().value).toBe("level-4");
    await show(form([{ id: "level-3", name: "Level 3" }]));
    expect(select().value).toBe("level-3");
    await type(topic(), "3-1");
    await submit();
    expect(sent().body).toEqual({ levelId: "level-3", topicId: "3-1" });
  });
});

describe("Make this level live", () => {
  it("sends the level's read time and the frozen version the page showed", async () => {
    const SNAP = "00000000-0000-4000-8000-00000000005a";
    await show(createElement(MakeLevelLive, { levelId: "level-9", levelName: "Level 9", expected: "2026-12-13T19:00:00.000Z", snapshotId: SNAP, snapshotVersion: 3 }));
    await act(async () => button("Make this level live")!.click());
    expect(sent()).toEqual({ url: "/api/admin/bank-levels/level-9/live", body: { expected: "2026-12-13T19:00:00.000Z", snapshotId: SNAP, snapshotVersion: 3 } });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("Void this workbook", () => {
  it("warns about copies outside the app and lets staff cancel before voiding", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await show(createElement(VoidWorkbook, { workbookId: "00000000-0000-4000-8000-0000000000b1", number: 1, child: "Ava" }));
    await act(async () => button("Void this workbook")!.click());
    await type(host.querySelector("textarea")!, "Replacing this book");
    await submit();
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/fulfillment.*downloaded PDFs.*print jobs/i));
    expect(fetched).not.toHaveBeenCalled();
  });

  it("puts Void and Cancel in the controls row that is 44px tall on a phone", async () => {
    await show(createElement(VoidWorkbook, { workbookId: "00000000-0000-4000-8000-0000000000b1", number: 1, child: "Ava" }));
    expect(button("Void this workbook")!.closest(".adm-ctl-row")).not.toBeNull();
    await act(async () => button("Void this workbook")!.click());
    for (const text of ["Void workbook 1", "Cancel"]) expect(button(text)!.closest(".adm-ctl-row")).not.toBeNull();
    // DESIGN.md: every mobile control is at least 44px tall. The row's rule outranks the 40px of the workbook page's cards.
    const css = readFileSync("src/components/admin.css", "utf8");
    const phone = /@media \(max-width: 859\.98px\) \{([^}]*\}[^@]*?)\n\}/g;
    const rules = [...css.matchAll(phone)].map((m) => m[1]).join("\n");
    expect(rules).toMatch(/\[data-look="warm"\] \.adm-row\.adm-ctl-row \.adm-btn \{[^}]*min-height: 44px/);
  });
});
