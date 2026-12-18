// @vitest-environment happy-dom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReportPlanWaitlist } from "./report-plan-waitlist";

const push = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/track", () => ({ track }));

const request = vi.fn<typeof fetch>();
const scroll = vi.fn<Element["scrollIntoView"]>();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  request.mockReset();
  push.mockReset();
  track.mockReset();
  scroll.mockReset();
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element, options) { scroll.call(this, options); });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(joined = false) {
  await act(async () => root.render(createElement(ReportPlanWaitlist, {
    state: { reportId: "11111111-1111-4111-8111-111111111111", province: "BC", src: "email", joined },
    id: "rpt-next", title: "Next step", heading: "Ready to start Sam’s learning program?",
    label: "Start Sam’s Plan", joinedTitle: "You’re on the waitlist.",
    joinedMessage: "We’ll email you when workbooks are available for Sam.",
  })));
}

const button = () => host.querySelector("button")!;
const status = () => host.querySelector('[role="status"]')!;
const click = () => act(async () => { button().click(); });

it("joins once with the current report and displays confirmation outside the gradient", async () => {
  await render();
  expect(request).not.toHaveBeenCalled();
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await act(async () => { button().click(); button().click(); });
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/account/waitlist", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ report: "11111111-1111-4111-8111-111111111111" }),
  });
  expect(button().disabled).toBe(true);
  expect(status().textContent).toBe("");
  expect(status().querySelector("svg")).toBeNull();
  await act(async () => pending.resolve(Response.json({ ok: true, state: "joined" })));
  expect(status().querySelector('h3 svg[aria-hidden="true"]')).not.toBeNull();
  expect(host.querySelector("section")?.contains(status())).toBe(false);
  expect(status().querySelector("h3")?.textContent).toBe("You’re on the waitlist.");
  expect(status().querySelector("p")?.textContent).toBe("We’ll email you when workbooks are available for Sam.");
  expect(track).toHaveBeenCalledExactlyOnceWith("waitlist_join", { src: "email", curriculum: "BC", status: "joined" });
  await click();
  expect(document.activeElement).toBe(status());
  expect(request).toHaveBeenCalledTimes(1);
});

it("allows retry after a failed response and accepts confirmed existing membership", async () => {
  await render();
  request.mockResolvedValueOnce(Response.json({ ok: false, error: "store_failed" }, { status: 502 }));
  await click();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Select Start Plan to try again.");
  expect(button().disabled).toBe(false);
  expect(status().textContent).toBe("");
  expect(track).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ ok: true, state: "already" }));
  await click();
  expect(status().querySelector("h3")?.textContent).toBe("You’re on the waitlist.");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it("shows membership supplied by the saved report without another write", async () => {
  await render(true);
  expect(status().querySelector("h3")?.textContent).toBe("You’re on the waitlist.");
  await click();
  expect(document.activeElement).toBe(status());
  expect(request).not.toHaveBeenCalled();
});

it("returns an expired session to sign-in with the same report address", async () => {
  const url = "/account/report/11111111-1111-4111-8111-111111111111?step=waitlist#rpt-next";
  window.history.replaceState(null, "", url);
  await render();
  request.mockResolvedValueOnce(Response.json({ ok: false, error: "signed_out" }, { status: 401 }));
  await click();
  expect(push).toHaveBeenCalledExactlyOnceWith("/sign-in?next=" + encodeURIComponent(url));
  expect(status().textContent).toBe("");
});

it("brings the confirmation into view and focuses it after a join, without scrolling on load", async () => {
  await render();
  expect(scroll).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ ok: true, state: "joined" }));
  button().focus();
  await click();
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
  expect(scroll.mock.contexts[0]).toBe(status());
  expect(document.activeElement).toBe(status());
});

it("does not scroll or move focus when a saved report loads already joined", async () => {
  await render(true);
  expect(scroll).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(document.body);
  await click();
  expect(scroll.mock.contexts).toEqual([status()]);
});

it("brings each failed-join message into view and keeps focus on the button for a retry", async () => {
  await render();
  for (const times of [1, 2]) {
    request.mockResolvedValueOnce(Response.json({ ok: false, error: "store_failed" }, { status: 502 }));
    await click();
    expect(scroll).toHaveBeenCalledTimes(times);
    expect(scroll.mock.contexts[times - 1]).toBe(host.querySelector('[role="alert"]'));
    expect(document.activeElement).toBe(button());
  }
});

it("leaves focus where the parent moved it while the join was sending", async () => {
  await render();
  const elsewhere = host.appendChild(document.createElement("input"));
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await click();
  elsewhere.focus();
  await act(async () => pending.resolve(Response.json({ ok: true, state: "joined" })));
  expect(document.activeElement).toBe(elsewhere);
  expect(scroll.mock.contexts).toEqual([status()]);
});

it("leaves focus alone when the parent's choice is removed while the join was sending", async () => {
  await render();
  const choice = document.body.appendChild(document.createElement("button"));
  const pending = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(pending.promise);
  await click();
  choice.focus();
  choice.remove();
  expect(document.activeElement).toBe(document.body);
  await act(async () => pending.resolve(Response.json({ ok: true, state: "joined" })));
  expect(document.activeElement).toBe(document.body);
});

it("moves focus after a retry when the parent left it alone that time", async () => {
  await render();
  const choice = document.body.appendChild(document.createElement("button"));
  const first = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(first.promise);
  await click();
  choice.focus();
  choice.remove();
  await act(async () => first.resolve(Response.json({ ok: false, error: "store_failed" }, { status: 502 })));
  expect(document.activeElement).toBe(document.body);
  request.mockResolvedValueOnce(Response.json({ ok: true, state: "joined" }));
  await click();
  expect(document.activeElement).toBe(status());
});

it.each([
  ["the report's own header", "support-root", "nav", "sticky", "94px"],
  ["the dashboard's header on a phone", "pd-main", "pd-top", "sticky", "94px"],
  ["the dashboard's header on a computer, which scrolls away", "pd-main", "pd-top", "static", "0px"],
])("keeps the message clear of %s", async (_name, parent, name, position, margin) => {
  const frame = document.body.appendChild(document.createElement("div"));
  frame.className = parent;
  const header = frame.appendChild(document.createElement("header"));
  header.className = name;
  header.style.position = position;
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 93.5));
  await render(true);
  await click();
  expect((status() as HTMLElement).style.scrollMarginBlockStart).toBe(margin);
  frame.remove();
});
