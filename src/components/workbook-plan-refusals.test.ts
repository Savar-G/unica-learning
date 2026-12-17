// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrepareWorkbook } from "@/components/prepare-workbook";
import { PlacedLowerNote } from "@/components/admin-placed-lower";
import { PlanControl } from "@/components/account-plan";
import { ApproveDraft, ApproveV2Book, MarkWorkbook } from "@/components/workbook-ship-actions";

const f = vi.hoisted(() => ({ fetch: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: f.push, refresh: f.refresh }) }));
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.resetAllMocks(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", f.fetch);
  vi.stubGlobal("confirm", vi.fn(() => true));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const states = [
  "This family's plan is cancelled",
  "A pause, cancellation or restart for this family is still in progress",
  "This family's pause requires the previous workbook to be shipped first",
  "This family's plan is paused",
];
const actions = [
  { name: "prepare", suffix: ", so no new workbook can be prepared.", view: () => createElement(PrepareWorkbook, { childId: "child", child: "Leah" }), response: (message: string) => ({ ok: false, error: message }) },
  { name: "approve", suffix: ". Approval must wait.", view: () => createElement(ApproveDraft, { runId: "run", revision: 1, workbookPath: "/admin/workbooks/book", child: "Leah", pending: 0 }), response: (message: string) => ({ ok: false, reasons: [message] }) },
  { name: "mark printed", suffix: ". This workbook cannot be marked printed.", view: () => createElement(MarkWorkbook, { workbookId: "book", to: "printed", number: 2 }), response: (message: string) => ({ ok: false, reason: message }) },
  { name: "ship", suffix: ". This workbook cannot be marked shipped.", view: () => createElement(MarkWorkbook, { workbookId: "book", to: "shipped", number: 2 }), response: (message: string) => ({ ok: false, reason: message }) },
];
for (const action of actions) {
  it.each(states)(`${action.name} shows the complete action-specific refusal: %s`, async (state) => {
    const message = state + action.suffix;
    f.fetch.mockResolvedValue(Response.json(action.response(message), { status: 409 }));
    await act(async () => root.render(action.view()));
    await act(async () => container.querySelector("button")!.click());
    const alert = container.querySelector('[role="alert"]')!;
    if (action.name === "approve") expect(alert.querySelector("li")?.textContent).toBe(message);
    else expect(alert.textContent).toBe(message);
    expect(alert.textContent).not.toContain("being deleted");
    expect(f.push).not.toHaveBeenCalled(); expect(f.refresh).not.toHaveBeenCalled();
  });
}

// UNI-383: what staff see for a child placed in Level 2.
it("shows why no workbook was prepared", async () => {
  const message = "This child was placed in Level 2. Level 2 workbooks aren't ready yet.";
  f.fetch.mockResolvedValue(Response.json({ ok: false, reason: "placed-lower", error: message }, { status: 409 }));
  await act(async () => root.render(createElement(PrepareWorkbook, { childId: "child", child: "Leah" })));
  await act(async () => container.querySelector("button")!.click());
  expect(container.querySelector('[role="alert"]')!.textContent).toBe(message);
});

const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!;
async function type(value: string) {
  const input = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const confirms = [
  { name: "approve a draft", press: "Approve version 1 for print", go: "Approve anyway", sent: { revision: 1 }, view: () => createElement(ApproveDraft, { runId: "run", revision: 1, workbookPath: "/admin/workbooks/book", child: "Leah", pending: 0 }) },
  { name: "approve a v2 book", press: "Approve for print", go: "Approve anyway", sent: {}, view: () => createElement(ApproveV2Book, { workbookId: "book", number: 2, child: "Leah" }) },
  { name: "ship a book", press: "Mark shipped", go: "Ship anyway", sent: { to: "shipped" }, view: () => createElement(MarkWorkbook, { workbookId: "book", to: "shipped", number: 2 }) },
];
it.each(confirms)("to $name drafted before the child was placed lower, staff must type the level", async ({ press, go, sent, view }) => {
  f.fetch.mockImplementation(async (_url: string, init: RequestInit) => JSON.parse(String(init.body)).placedLevel === "Level 2"
    ? Response.json({ ok: true, workbookId: "book" }) : Response.json({ ok: false, confirmLevel: "Level 2" }, { status: 409 }));
  await act(async () => root.render(view()));
  await act(async () => button(press).click());
  expect(container.textContent).toContain("This child's newest test placed them in Level 2.");
  expect(button(go).disabled).toBe(true);
  await type("Level 3");
  expect(button(go).disabled).toBe(true);
  expect(f.fetch).toHaveBeenCalledTimes(1);
  await type("level 2");
  expect(button(go).disabled).toBe(false);
  await type("Level 2");
  await act(async () => button(go).click());
  expect(JSON.parse(String(f.fetch.mock.calls[1][1].body))).toEqual({ ...sent, placedLevel: "Level 2" });
  expect(f.push.mock.calls.length + f.refresh.mock.calls.length).toBe(1);
});
it.each(confirms)("cancelling does not $name", async ({ press, view }) => {
  f.fetch.mockResolvedValue(Response.json({ ok: false, confirmLevel: "Level 2" }, { status: 409 }));
  await act(async () => root.render(view()));
  await act(async () => button(press).click());
  await act(async () => button("Cancel").click());
  expect(container.querySelector("input")).toBeNull();
  expect(f.fetch).toHaveBeenCalledTimes(1);
  expect(f.push).not.toHaveBeenCalled(); expect(f.refresh).not.toHaveBeenCalled();
});

it("says it on the child's page, says when it cannot be read, and says nothing for any other child", async () => {
  const note = async (lower: Parameters<typeof PlacedLowerNote>[0]["lower"]) => { await act(async () => root.render(createElement(PlacedLowerNote, { lower }))); return container.textContent; };
  expect(await note({ levelId: "level-2", levelName: "2", live: false })).toBe("This child was placed in Level 2. Level 2 workbooks aren't ready yet, so no workbook is made or sold. Check any earlier draft, saved card or plan.");
  expect(await note({ levelId: "level-2", levelName: "2", live: true })).toContain("Check that their saved start is in Level 2");
  expect(await note("unread")).toContain("could not be read");
  expect(await note(null)).toBe("");
});

// The parent's own sentence waits for approval, so a refused restart shows the line every unknown answer shows today.
it("shows a parent the existing line when a restart is refused", async () => {
  f.fetch.mockResolvedValue(Response.json({ ok: false, error: "placed_lower" }, { status: 409 }));
  await act(async () => root.render(createElement(PlanControl, { cardId: "card", name: "Leah", mode: "restart" })));
  await act(async () => container.querySelector("button")!.click());
  await act(async () => button("Review price").click());
  expect(container.querySelector('[role="alert"]')!.textContent).toContain("We could not complete this change. Try again, or email us.");
  expect(container.textContent).not.toContain("Level 2");
  expect(container.textContent).not.toContain("placed_lower");
});
