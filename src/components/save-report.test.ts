// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({ signOut: vi.fn(async () => ({ error: null })), mayAct: vi.fn(async () => true) }));
vi.mock("@/lib/supabase-browser", () => ({ browserClient: () => ({ auth: { signOut: auth.signOut } }) }));
vi.mock("@/components/desk-guard", () => ({ mayActAsParent: auth.mayAct }));

const { SaveReport, SAVE_READ_FAILED } = await import("@/components/save-report");

const TOKEN = "Ab-_".repeat(10) + "xyz";
const ATTEMPT = "11111111-2222-4333-8444-555555555555";
interface Call { url: string; body: Record<string, unknown> | null; headers: Record<string, string> }
let calls: Call[];
let answers: Record<string, ((call: Call) => Response | Promise<Response>)[]>;
let root: Root;
let host: HTMLElement;
let assign: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function server() {
  calls = [];
  answers = { read: [], use: [] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call: Call = { url, body: init.body ? JSON.parse(String(init.body)) : null, headers: (init.headers ?? {}) as Record<string, string> };
    calls.push(call);
    const kind = url.endsWith("/read") ? "read" : "use";
    const next = answers[kind].shift();
    if (!next) throw new Error(`no answer for ${url}`);
    return next(call);
  }));
}

const open = (hash: string) => act(async () => {
  window.history.replaceState(null, "", `/start/save${hash}`);
  root.render(createElement(SaveReport));
});
const text = () => host.textContent ?? "";
const button = (label: string) => {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent?.replace("→", "").trim() === label);
  if (!found) throw new Error(`no button ${label}: ${[...host.querySelectorAll("button")].map((b) => b.textContent).join(" | ")}`);
  return found;
};
const click = (label: string) => act(async () => button(label).click());
const type = (value: string) => act(async () => {
  const input = host.querySelector<HTMLInputElement>("#save-name")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const OPEN_NEW = { page: { kind: "open", firstName: "Asha", needsName: true, otherSignedIn: false } };

beforeEach(() => {
  server();
  assign = vi.fn();
  vi.spyOn(window, "location", "get").mockImplementation(() => {
    const { hash, pathname, search } = new URL(document.URL);
    return { hash, pathname, search, assign } as unknown as Location;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  auth.signOut.mockClear();
  auth.mayAct.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("the save page in the browser", () => {
  // Review finding 2: the token is read from the fragment and only ever travels in a POST body.
  it("reads the token from the fragment and posts it only in the body, to addresses that hold no token", async () => {
    answers.read.push(() => json(OPEN_NEW), () => json(OPEN_NEW));
    answers.use.push(() => json({ status: "refused", error: "busy" }), () => json({ status: "opened", path: `/account/report/${ATTEMPT}?ready=1` }));
    await open(`#t=${TOKEN}`);
    expect(window.location.hash).toBe("");
    expect(host.querySelector("h1")?.textContent).toBe("Save Asha's report");
    await type("Priya");
    await submit();
    expect(text()).toContain("We are busy. Try again in a few minutes.");
    await submit();
    expect(assign).toHaveBeenCalledWith(`/account/report/${ATTEMPT}?ready=1`);
    expect(calls.map((c) => c.url)).toEqual(["/api/assessment-v2/claim-link/read", "/api/assessment-v2/claim-link/use", "/api/assessment-v2/claim-link/read", "/api/assessment-v2/claim-link/use"]);
    expect(calls.map((c) => c.body)).toEqual([{ t: TOKEN }, { t: TOKEN, name: "Priya" }, { t: TOKEN }, { t: TOKEN, name: "Priya" }]);
    expect(calls.every((c) => !c.url.includes(TOKEN))).toBe(true);
  });

  it("uses the displayed link even if the fragment changes before the button is pressed", async () => {
    answers.read.push(() => json({ page: { ...OPEN_NEW.page, needsName: false } }));
    answers.use.push(() => json({ status: "opened", path: `/account/report/${ATTEMPT}?ready=1` }));
    await open(`#t=${TOKEN}`);
    await act(async () => {
      window.history.replaceState(null, "", `/start/save#t=${"B".repeat(43)}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(host.querySelector("h1")?.textContent).toBe("Save Asha's report");
    await submit();
    expect(calls.map((call) => call.body)).toEqual([{ t: TOKEN }, { t: TOKEN }]);
  });

  it("refuses a name too short in characters (as Postgres counts them) before any request", async () => {
    answers.read.push(() => json(OPEN_NEW));
    await open(`#t=${TOKEN}`);
    for (const name of ["", "P", "\u{1D49C}"]) {
      await type(name);
      await submit();
      expect(host.querySelector('[role="alert"]')?.textContent).toBe("Enter your first name. It needs at least 2 letters.");
    }
    expect(calls).toHaveLength(1);
  });

  it("sends no name for a known account, and shows a used link's state after the press", async () => {
    answers.read.push(() => json({ page: { kind: "open", firstName: "Asha", needsName: false, otherSignedIn: true } }), () => json({ page: { kind: "used", attemptId: ATTEMPT, signedIn: "none" } }));
    answers.use.push(() => json({ status: "refused", error: "used" }));
    await open(`#t=${TOKEN}`);
    expect(text()).toContain("Another account is signed in on this device. This link signs it out.");
    expect(host.querySelector("#save-name")).toBeNull();
    await click("Save the report");
    expect(calls[1].body).toEqual({ t: TOKEN });
    expect(host.querySelector("h1")?.textContent).toBe("Already saved.");
    expect(host.querySelector("a.btn")?.getAttribute("href")).toBe(`/sign-in?next=${encodeURIComponent(`/account/report/${ATTEMPT}`)}`);
  });

  // Review finding 9: another account signed in here gets a sign-out step, not a sign-in that opens that account again.
  it("signs another account out before sign-in when the report is saved to a different account", async () => {
    answers.read.push(() => json({ page: { kind: "used", attemptId: ATTEMPT, signedIn: "other" } }));
    await open(`#t=${TOKEN}`);
    await click("Sign out and sign in");
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(assign).toHaveBeenCalledWith(`/sign-in?next=${encodeURIComponent(`/account/report/${ATTEMPT}`)}`);
  });

  it("says the link does not work without a token, and asks nothing of the server", async () => {
    await open("");
    expect(host.querySelector("h1")?.textContent).toBe("This link does not work.");
    expect(calls).toEqual([]);
  });

  it("offers a retry when the page could not be read, and reads once per press", async () => {
    answers.read.push(() => Promise.reject(new TypeError("offline")), () => json({ page: { kind: "link_expired" } }));
    await open(`#t=${TOKEN}`);
    expect(text()).toContain(SAVE_READ_FAILED);
    expect(calls).toHaveLength(1);
    await click("Try again");
    expect(host.querySelector("h1")?.textContent).toBe("This link has expired.");
    expect(host.querySelector("a.btn")?.getAttribute("href")).toBe("/start/test");
  });

  it("shows the deletion notice with a way to write to us, and no save form", async () => {
    answers.read.push(() => json(OPEN_NEW), () => json(OPEN_NEW));
    answers.use.push(() => json({ status: "refused", error: "unavailable" }));
    await open(`#t=${TOKEN}`);
    await type("Priya");
    await submit();
    expect(text()).toContain("This account is being deleted");
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelector("a.btn")?.getAttribute("href")).toMatch(/^mailto:/);
  });
});
