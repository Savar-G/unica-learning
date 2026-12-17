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
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  request.mockReset();
  push.mockReset();
  track.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(joined = false, notReady: string | null = null) {
  await act(async () => root.render(createElement(ReportPlanWaitlist, {
    state: { reportId: "11111111-1111-4111-8111-111111111111", province: "BC", src: "email", joined },
    id: "rpt-next", title: "Next step", heading: "Ready to start Sam’s learning program?", notReady,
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

it("says the workbooks aren't ready above the button, and nothing extra for other children", async () => {
  await render(false, "Level 2 workbooks aren't ready yet.");
  expect(button().previousElementSibling?.textContent).toBe("Level 2 workbooks aren't ready yet.");
  await render();
  expect(host.querySelector(".report-v2-not-ready")).toBeNull();
});
