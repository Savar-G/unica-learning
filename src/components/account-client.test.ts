// @vitest-environment happy-dom
import { act, createElement, StrictMode, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { DESK_HIDDEN, DESK_HOME } from "@/lib/desk-guard";
import { PinForm, ResendLink, SendLink } from "./account";
import { SignIn } from "./account-password";
import { SignOut } from "./sign-out";
import { StartTest } from "./start-test";
import { TrackOnce } from "./track-once";

const { track, replace, refresh, signInWithPassword, signInWithOAuth, signOut } = vi.hoisted(() => ({
  track: vi.fn(), replace: vi.fn(), refresh: vi.fn(), signInWithPassword: vi.fn(), signInWithOAuth: vi.fn(), signOut: vi.fn(),
}));
vi.mock("@/lib/track", () => ({ track }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }) }));
vi.mock("@/lib/supabase-browser", () => ({ browserClient: () => ({ auth: { signInWithPassword, signInWithOAuth, signOut } }) }));

const request = vi.fn<typeof fetch>();
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.removeAttribute(DESK_HIDDEN);
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const render = (element: ReactElement) => act(async () => root.render(element));
const click = () => act(async () => host.querySelector("button")!.click());
const submit = () => act(async () => host.querySelector("form")!.requestSubmit());
const post = (body: object) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const type = (id: string, value: string) => act(async () => {
  const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("tracks the initial props once per mount, even with repeated effects and new props", async () => {
  const page = (status: string, key: string) => createElement(StrictMode, null,
    createElement(TrackOnce, { key, event: "unsubscribe_page", props: { status } }));
  await render(page("subscribed", "first"));
  await render(page("unsubscribed", "first"));
  expect(track).toHaveBeenCalledExactlyOnceWith("unsubscribe_page", { status: "subscribed" });
  await render(page("unsubscribed", "second"));
  expect(track).toHaveBeenCalledTimes(2);
  expect(track).toHaveBeenLastCalledWith("unsubscribe_page", { status: "unsubscribed" });
});

it("links to the child's saved test and only tracks a start on click", async () => {
  await render(createElement(StartTest, {
    childId: "c1", name: "Sam", when: "tomorrow", state: { kind: "resume", attemptId: "a1", resumeUntil: 1000 },
  }));
  const link = host.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("/account/test/c1");
  expect(document.getElementById(link.getAttribute("aria-describedby")!)?.textContent).toContain("Sam can continue until tomorrow");
  expect(track).not.toHaveBeenCalled();
  link.addEventListener("click", event => event.preventDefault());
  await act(async () => link.click());
  expect(track).toHaveBeenCalledExactlyOnceWith("test_start_click", { status: "in_progress" });
});

it("lets a parent retry an old link after a failed request without tracking the token", async () => {
  const token = "synthetic-token";
  request.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({ ok: true }));
  await render(createElement(ResendLink, { token }));
  await click();
  expect(host.querySelector(`[role=alert] a[href="${SUPPORT_HREF}"]`)?.textContent).toBe(SUPPORT_EMAIL);
  await click();
  expect(request.mock.calls).toEqual(Array(2).fill(["/api/account/sign-in-link", post({ token })]));
  expect(track.mock.calls).toEqual([
    ["sign_in_link_failed", { code: "store_failed" }],
    ["sign_in_link_sent", { src: "old_link" }],
  ]);
  expect(host.querySelector("[role=status]")?.textContent).toContain("We sent a new link");
  expect(host.querySelector("button")).toBeNull();
});

it("resends a phone link by child ID and offers sign-in when the session ends", async () => {
  request.mockResolvedValueOnce(Response.json({ ok: false, error: "signed_out" })).mockResolvedValueOnce(Response.json({ ok: true }));
  await render(createElement(SendLink, { childId: "c1", name: "Sam", sent: true }));
  expect(host.querySelector("button")?.textContent).toContain("Send the link again");
  await click();
  expect(host.querySelector("[role=status] a")?.getAttribute("href")).toBe("/sign-in");
  await click();
  expect(request).toHaveBeenLastCalledWith("/api/account/sign-in-link", post({ childId: "c1" }));
  expect(track).toHaveBeenLastCalledWith("sign_in_link_sent", { src: "phone" });
  expect(host.querySelector("[role=status]")?.textContent).toContain("Sent.");
});

it("shows the PIN retry time and only returns to the requested page after a successful change", async () => {
  const next = "/account?sheetHelp=example";
  request.mockResolvedValueOnce(Response.json({ ok: false, error: "locked", retryAt: 1000, retryWhen: "9:15 a.m." }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  await render(createElement(PinForm, { isSet: true, next }));
  await type("p-current", "1234");
  await type("p-new", "5678");
  await submit();
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/account/pin", post({ pin: "5678", current: "1234" }));
  expect(host.querySelector("time")?.textContent).toBe("9:15 a.m.");
  expect(replace).not.toHaveBeenCalled();
  await submit();
  expect(track).toHaveBeenCalledExactlyOnceWith("pin_changed");
  expect(replace).toHaveBeenCalledExactlyOnceWith(next);
  expect(refresh).toHaveBeenCalledOnce();
});

it("validates a new PIN locally and retries without a current PIN after an outage", async () => {
  request.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({ ok: true }));
  await render(createElement(PinForm, { isSet: false }));
  await type("p-new", "1a23");
  await submit();
  expect(host.querySelector("[role=alert]")?.textContent).toBe("Use exactly 4 digits.");
  expect(request).not.toHaveBeenCalled();
  await type("p-new", "1234");
  await submit();
  expect(host.querySelector(`[role=alert] a[href="${SUPPORT_HREF}"]`)?.textContent).toBe(SUPPORT_EMAIL);
  await submit();
  expect(request).toHaveBeenLastCalledWith("/api/account/pin", post({ pin: "1234" }));
  expect(track).toHaveBeenCalledExactlyOnceWith("pin_set");
  expect(replace).toHaveBeenCalledExactlyOnceWith("/account?pin=1");
});

it.each(["link", "PIN"])("returns to the desk on a locked %s request", async kind => {
  const leave = vi.spyOn(window.location, "replace").mockImplementation(() => {});
  request.mockResolvedValueOnce(Response.json({ ok: false }, { status: 423 }));
  if (kind === "link") {
    await render(createElement(ResendLink, { token: "synthetic-token" }));
    await click();
  } else {
    await render(createElement(PinForm, { isSet: false }));
    await type("p-new", "1234");
    await submit();
  }
  expect(leave).toHaveBeenCalledExactlyOnceWith(DESK_HOME);
  expect(replace).not.toHaveBeenCalled();
});

it("keeps password sign-in and its destination after a service failure", async () => {
  signInWithPassword.mockResolvedValueOnce({ error: { status: 503 } }).mockResolvedValueOnce({ error: null });
  await render(createElement(SignIn, { googleFailed: false, next: "/account/settings" }));
  await type("s-email", "Parent@example.invalid");
  await type("s-password", "synthetic-password");
  await submit();
  expect(host.querySelector(`[role=alert] a[href="${SUPPORT_HREF}"]`)?.textContent).toBe(SUPPORT_EMAIL);
  expect(replace).not.toHaveBeenCalled();
  await submit();
  expect(signInWithPassword).toHaveBeenLastCalledWith({ email: "parent@example.invalid", password: "synthetic-password" });
  expect(track).toHaveBeenLastCalledWith("sign_in");
  expect(replace).toHaveBeenCalledExactlyOnceWith("/account/settings");
});

it("keeps the return path for Google and offers email after a failed handoff", async () => {
  signInWithOAuth.mockResolvedValueOnce({ error: { code: "offline" } });
  await render(createElement(SignIn, { googleFailed: false, next: "/account/settings" }));
  await click();
  expect(signInWithOAuth).toHaveBeenCalledExactlyOnceWith({
    provider: "google", options: { redirectTo: `${window.location.origin}/auth/callback?next=%2Faccount%2Fsettings` },
  });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Try again, or use your email.");
  expect(track).toHaveBeenLastCalledWith("google_failed", { code: "offline" });
});

it("checks the desk before signing out", async () => {
  const leave = vi.spyOn(window.location, "replace").mockImplementation(() => {});
  request.mockResolvedValueOnce(Response.json({ open: true })).mockResolvedValueOnce(Response.json({ open: false }));
  await render(createElement(SignOut));
  await click();
  expect(leave).toHaveBeenCalledExactlyOnceWith(DESK_HOME);
  expect(signOut).not.toHaveBeenCalled();
  await click();
  expect(signOut).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledExactlyOnceWith("/sign-in");
});
