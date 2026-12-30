// @vitest-environment happy-dom
import { act, createElement, Profiler } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
const context = vi.hoisted(() => ({ auth: null as null | ((_event: string, session: { user: { id: string } } | null) => void), prepare: null as null | (() => Promise<Blob>), code: null as null | "read" | "unread", encodings: [] as number[], shrunk: [] as Blob[], small: true }));
vi.mock("@/lib/supabase-browser", () => ({
  browserClient: () => ({ auth: { onAuthStateChange: (callback: typeof context.auth) => {
    context.auth = callback;
    return { data: { subscription: { unsubscribe() {} } } };
  } } }),
}));
vi.mock("next/image", () => ({ default: ({ unoptimized, ...props }: Record<string, unknown>) => { void unoptimized; return createElement("img", props); } }));
vi.mock("@/lib/scan-photo-browser", () => ({
  prepareScanPhoto: async (file: File, encoding?: { maxSide: number }) => { context.encodings.push(encoding?.maxSide ?? 0); return context.prepare ? context.prepare() : new Blob([file.name]); },
  phoneCodeCheck: async () => context.code ?? null, scanThumbnail: async (photo: Blob) => { context.shrunk.push(photo); return null; },
  PHOTO_ENCODING: { maxSide: 2800, qualities: [0.9] }, SMALLER_ENCODING: { maxSide: 2000, qualities: [0.75] },
}));
import { CAPTURE_CLASS, CAPTURE_ENTRY, PICK_RETURN_MS, ScanPages } from "./scan-pages";
import type { RetakeCause } from "@/lib/scan-retake-cause";
import { PHOTO_PROBLEM_TEXT } from "@/lib/scan-photo-check-text";
import { refusalCopy } from "@/lib/scan-stack";

type Photo = { id: string; pageId: string; workbookId: string; book: number; pageNumber: number; state: "pending" | "saved"; check: string; reason: string | null; retakeCause?: RetakeCause; sentAt: string | null; createdAt: string; marks?: unknown; manualSend?: boolean; teamReview?: boolean };
const PAGES = [10, 11, 12, 13].map((n, i) => ({ id: `p${n}`, workbookId: "book", book: 1, pageNumber: n, day: "Day 4", pageOfDay: i + 1, pagesInDay: 4, required: true }));
let earlierPages: typeof PAGES = [];
const allBookPages = () => [...earlierPages, ...PAGES];
let root: Root, host: HTMLDivElement;
let checks: boolean, acknowledged: boolean;
let photos: Map<string, Photo & { two: boolean }>;
let uploading: number, mostAtOnce: number;
let full: boolean;
let admitted: string[], loseAdmissions: number, saveFailures: number, expired: Set<string>;
let losePuts: number, loseStatus: boolean, listDown: boolean, kids: { id: string; first_name: string }[], released: string[];
const calls: string[] = [];
let marking: number | null;
let putGate: Promise<void> | null;
const UPLOAD_MS = 1;
let undoMs: number;
let filedTo: { child_id: string; child: string; page_id?: string } | null, markingOn: boolean;
let allPages: string[];
let scanned: string[] | null | undefined, reviewOffers: unknown[] | undefined;
let holds: { ids: string[]; seconds?: number; undo?: boolean }[];
let duplicateMs: number, holdFailures: number, captureRenewMs: number;

const buttons = () => [...document.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
// External (Windows): an idle timer wakes every 15.6 ms, so setTimeout(0) takes 15 ms there and 1 ms elsewhere; a busy event loop keeps it at 1 ms.
const tick = async () => { const end = performance.now() + 1; do await new Promise((r) => setImmediate(r)); while (performance.now() < end); };
const settle = async () => { for (let i = 0; i < 30; i++) await act(tick); };
const render = async (emailsMarks?: boolean) => { await act(async () => root.render(createElement(ScanPages, { childrenList: kids, parent: "parent", noticeAcknowledged: acknowledged, undoMs, allPages, duplicateMs, captureRenewMs, emailsMarks }))); await settle(); };
const dispatchFiles = async (input: "camera" | "library", ...names: string[]) => {
  const el = host.querySelector<HTMLInputElement>(input === "camera" ? "input[capture]" : "input[multiple]")!;
  Object.defineProperty(el, "files", { configurable: true, value: names.map((n) => new File(["x"], n, { type: "image/jpeg" })) });
  await act(async () => { el.dispatchEvent(new Event("change", { bubbles: true })); });
};
const choose = async (input: "camera" | "library", ...names: string[]) => {
  await dispatchFiles(input, ...names);
  await settle();
};
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  marking = null; putGate = null; undoMs = 60_000; filedTo = null; markingOn = false; earlierPages = []; allPages = ["child"]; scanned = undefined; reviewOffers = undefined; holds = []; context.encodings = []; context.shrunk = []; context.small = true; duplicateMs = 60_000; holdFailures = 0; captureRenewMs = 270_000;
  try { localStorage.setItem("unica.scan-tips.v1:parent", "seen"); for (const kept of ["undone", "helped", "retaken"]) localStorage.removeItem(`unica.scan-${kept}.v1:parent`); } catch {}
  context.auth = null; context.prepare = null; context.code = null; checks = true; acknowledged = true; photos = new Map(); uploading = 0; mostAtOnce = 0; full = false; calls.length = 0;
  admitted = []; loseAdmissions = 0; saveFailures = 0; expired = new Set();
  losePuts = 0; loseStatus = false; listDown = false; kids = [{ id: "child", first_name: "Leah" }]; released = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"; calls.push(`${method} ${path}`);
    const id = /\/api\/account\/scans\/([^/?]+)/.exec(path)?.[1];
    if (path === "/api/account/scans/notice") { acknowledged = true; return Response.json({ acknowledged: true }); }
    if (path.startsWith("/api/account/scans?child=")) {
      if (listDown) return Response.json({ error: "unavailable" }, { status: 503 });
      if (path.includes("child=other")) return Response.json({ checks, pages: PAGES, photos: [] });
      return Response.json({ checks, marking: markingOn, scanned, reviewOffers, pages: allBookPages(), photos: [...photos.values()].map(({ two, ...p }) => { void two; return p; }) });
    }
    if (path === "/api/account/scans" && method === "POST") {
      const asked: string = JSON.parse(String(init!.body)).id;
      admitted.push(asked);
      if (full) return Response.json({ error: "busy" }, { status: 429 });
      if (loseAdmissions > 0) { loseAdmissions--; throw new TypeError("the answer was lost"); }
      return Response.json({ state: photos.get(asked)?.state ?? "reserved", id: asked });
    }
    if (path === "/api/account/scans/hold") {
      const body = JSON.parse(String(init!.body));
      if (holdFailures > 0) { holdFailures--; return Response.json({ error: "unavailable" }, { status: 503 }); }
      holds.push(body);
      const unsent = (body.ids as string[]).filter((pid) => !photos.get(pid)?.sentAt);
      return Response.json(body.undo || body.release ? { released: unsent } : { held: unsent });
    }
    if (path === "/api/account/scans/send") {
      const ids: string[] = JSON.parse(String(init!.body)).ids;
      for (const pid of ids) { const p = photos.get(pid); if (p && p.check === "ready" && p.state === "saved") p.sentAt = "2026-11-05T12:00:00Z"; }
      const sent = [...photos.values()].filter((p) => p.sentAt && ids.includes(p.id)).map((p) => p.id);
      return Response.json(marking === null ? { sent } : { sent, marking: Math.min(marking, sent.length) });
    }
    if (path.endsWith("/release") && id) {
      if (photos.has(id)) return Response.json({ error: photos.get(id)!.state }, { status: 409 });
      released.push(id); return Response.json({ state: "released" });
    }
    if (path.endsWith("/image?size=thumb") && context.small) return new Response(new Blob(["small photo"]), { headers: { "X-Scan-Size": "thumb" } });
    if (path.endsWith("/image") || path.endsWith("/image?size=thumb")) return new Response(new Blob(["private photo"]));
    if (path.endsWith("/preview") && id) {
      const p = photos.get(id)!;
      p.check = p.two ? "refused" : "ready"; p.reason = p.two ? "ambiguous-page" : null;
      return Response.json({ preview: p.two ? { status: "refused", reason: "ambiguous-page" } : { status: "ready", straight: { part: "straight", width: 1, height: 1 }, crops: [], notSupported: [] } });
    }
    if (method === "PUT" && id) {
      if (expired.has(id)) return Response.json({ error: "expired" }, { status: 409 });
      uploading++; mostAtOnce = Math.max(mostAtOnce, uploading);
      if (putGate) await putGate;
      await new Promise((r) => setTimeout(r, UPLOAD_MS));
      uploading--;
      const name = await (init!.body as Blob).text();
      const page = PAGES.find((p) => name.includes(p.id));
      if (!page) return Response.json({ error: "qr" }, { status: 422 });
      let retake_of: string | null = null;
      for (const [old, p] of photos) if (p.pageId === page.id && p.state === "saved" && p.check === "refused" && !p.sentAt) { photos.delete(old); retake_of = old; }
      const first = [...photos.values()].find((p) => p.pageId === page.id);
      const replace = new URL(path, "https://x").searchParams.get("replace");
      if (first && replace === first.id && first.check === "ready" && !first.sentAt) { photos.delete(first.id); retake_of = first.id; }
      else if (first) return Response.json({ error: "duplicate", page: page.pageNumber, ...(first.check === "ready" && !first.sentAt ? { replaceable: first.id } : {}) }, { status: 422 });
      photos.set(id, { id, pageId: page.id, workbookId: "book", book: 1, pageNumber: page.pageNumber, state: "pending", check: checks ? "checking" : "none", reason: null, sentAt: null, createdAt: `2026-11-05T10:00:0${photos.size}Z`, two: name.startsWith("two") });
      if (losePuts > 0) { losePuts--; throw new TypeError("the answer was lost"); }
      if (filedTo) { photos.delete(id); return Response.json({ photo: { id, state: "pending", ...filedTo, page: page.pageNumber } }); }
      return Response.json({ photo: { id, state: "pending", retake_of } });
    }
    if (method === "GET" && id && loseStatus) throw new TypeError("the answer was lost");
    if (method === "POST" && id && saveFailures > 0) { saveFailures--; return Response.json({ error: "refused" }, { status: 409 }); }
    if (method === "POST" && id) { photos.get(id)!.state = "saved"; return Response.json({ photo: { id, state: "saved" } }); }
    if (method === "DELETE" && id) { photos.delete(id); return Response.json({ state: "deleted" }); }
    return Response.json({ photo: id ? { id, state: photos.get(id)?.state } : null });
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo"); vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); try { history.replaceState(null, ""); } catch {} });
// External (Older Safari): file inputs lack a cancel event, so window focus return is the only cancel signal.
const withoutCancel = () => {
  let owner: object | null = document.createElement("input");
  while (owner && !Object.prototype.hasOwnProperty.call(owner, "oncancel")) owner = Object.getPrototypeOf(owner);
  if (!owner) return () => {};
  const descriptor = Object.getOwnPropertyDescriptor(owner, "oncancel")!;
  delete (owner as Record<string, unknown>).oncancel;
  return () => Object.defineProperty(owner, "oncancel", descriptor);
};

it("serializes list reads and refreshes again when another upload finishes during a read", async () => {
  checks = false;
  const server = global.fetch;
  let releaseOld!: () => void, releaseSecond!: () => void, captured = false;
  const oldReply = new Promise<void>((resolve) => { releaseOld = resolve; });
  const secondUpload = new Promise<void>((resolve) => { releaseSecond = resolve; });
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "PUT" && await (init.body as Blob).text() === "p11.jpg") await secondUpload;
    const response = await server(path, init);
    if (path.startsWith("/api/account/scans?child=")) {
      const data = await response.clone().json();
      if (!captured && data.photos.length === 1) { captured = true; releaseSecond(); await oldReply; }
    }
    return response;
  });
  await render();
  await choose("library", "p10.jpg", "p11.jpg");
  expect(captured).toBe(true);
  expect(photos.size).toBe(2);
  await act(async () => releaseOld()); await settle();
  expect(photos.size).toBe(2);
  expect(text()).toContain("2 of 4 pages scanned");
  expect(text()).not.toContain("1 of 4 pages scanned");
});

it("shows the tips on the first visit only, then Take photos opens the camera after the photo notice (#915)", async () => {
  acknowledged = false; localStorage.clear();
  await render();
  expect(text()).toContain("Fill the photo with the page");
  expect(text()).toContain("Snap all your pages, then tap Done");
  expect(text()).not.toMatch(/two pages/i);
  expect(button("Upload existing photos")).toBeDefined();
  const camera = host.querySelector<HTMLInputElement>("input[capture]")!;
  const opened = vi.spyOn(camera, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  expect(opened).not.toHaveBeenCalled();
  expect(text()).toContain("Before you take a photo");
  await act(async () => button("Got it")!.click()); await settle();
  expect(opened).toHaveBeenCalledOnce();
  expect(acknowledged).toBe(true);
  expect(text()).toContain("Take a photo of the first page.");
  expect(button("Take a photo")).toBeDefined();
  await choose("camera", "p10.jpg");
  expect(text()).toContain("1 photo taken");
  expect(host.querySelector('[aria-label="Photo 1, added"]')).not.toBeNull();
  await act(async () => button("Done")!.click()); await settle();
  await act(async () => root.unmount()); root = createRoot(host); await render();
  expect(text()).not.toContain("Fill the photo with the page");
  expect(text()).toContain("Day 4");
});

it("opens the phone's photos for several at once from the capture screen", async () => {
  await render();
  await act(async () => button("Take photos")!.click());
  const library = host.querySelector<HTMLInputElement>("input[multiple]")!;
  expect(library.accept).toContain("image/jpeg");
  const opened = vi.spyOn(library, "click").mockImplementation(() => {});
  await act(async () => button("Upload existing photos")!.click());
  expect(opened).toHaveBeenCalledOnce();
});

it.each([
  ["a new parent", true, false], ["a returning parent", false, true],
])("opens the phone's photos straight from the first screen for %s, never the camera, and adds every photo chosen", async (_who, first, noticeSeen) => {
  acknowledged = noticeSeen;
  if (first) localStorage.clear();
  await render();
  const upload = button("Upload existing photos")!;
  expect(upload.className).toBe(button("Take photos")!.className);
  expect(document.getElementById(upload.getAttribute("aria-describedby")!)?.textContent).toBe("You can upload several photos at once.");
  const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  await act(async () => upload.click());
  if (!noticeSeen) {
    expect(opened).not.toHaveBeenCalled();
    expect(text()).toContain("Before you take a photo");
    await act(async () => button("Got it")!.click()); await settle();
  }
  expect(opened.mock.contexts).toEqual([host.querySelector("input[multiple]")]);
  await choose("library", "p10.jpg", "p11.jpg", "p12.jpg");
  expect([...photos.values()].map((p) => p.pageId).sort()).toEqual(["p10", "p11", "p12"]);
  await act(async () => button("Done")!.click()); await settle();
  expect(document.activeElement?.textContent).toBe("Upload existing photos");
});

it("keeps both ways to add photos the same when a retake, a send and Undo are also in the dock", async () => {
  seed("bad", "p11", { check: "refused", reason: "corner-covered" }); seed("mine", "p10", { manualSend: true }); seed("held", "p12");
  await render();
  const dock = [...host.querySelectorAll<HTMLButtonElement>(".scan-dock button")];
  expect(dock.map((b) => b.textContent)).toEqual(["Undo", "Retake page 11", "Send this page for marking", "Take photos", "Upload existing photos"]);
  expect(dock.slice(3).map((b) => [b.className, b.disabled])).toEqual([["btn ghost", false], ["btn ghost", false]]);
});

it("takes several chosen photos two at a time, saves each with no confirm, and groups them by day with the gaps", async () => {
  const logged = vi.spyOn(console, "error");
  await render();
  await choose("library", "p10.jpg", "p12.jpg", "p13.jpg");
  expect(mostAtOnce).toBeLessThanOrEqual(2);
  expect(calls.filter((c) => c.startsWith("PUT"))).toHaveLength(3);
  expect([...photos.values()].every((p) => p.state === "saved")).toBe(true);
  expect(button("Save this page")).toBeUndefined();
  expect(text()).toContain("Day 4");
  expect(button("Page 11, still to scan")).toBeDefined();
  expect(button("Page 10, ready, not sent yet")).toBeDefined();
  expect(text()).toContain("3 pages send for marking in a moment");
  expect(button("Undo")).toBeDefined();
  expect(calls).not.toContain("POST /api/account/scans/send");
  expect(logged.mock.calls.filter(([m]) => String(m).includes('unique "key"'))).toEqual([]);
});

it("does not ask for another photo of a page that already has one, and focus never lands on Delete", async () => {
  await render();
  await choose("library", "p10.jpg", "p11.jpg");
  await choose("library", "copy-p10.jpg");
  expect(text()).toContain("Page 10 is already scanned.");
  expect(text()).not.toContain("need another photo");
  expect(button("Take the photo again")).toBeUndefined();
  await act(async () => button("Page 10, ready, not sent yet")!.click()); await settle();
  expect(document.activeElement?.textContent).toBe("Close");
});

it("closes an open photo with the corner Close button", async () => {
  await render();
  await choose("library", "p10.jpg", "p11.jpg");
  await act(async () => button("Page 10, ready, not sent yet")!.click()); await settle();
  const x = document.querySelector<HTMLButtonElement>(".scan-sheet-x");
  expect(x?.getAttribute("aria-label")).toBe("Close");
  expect(document.querySelector(".scan-sheet")).not.toBeNull();
  await act(async () => x!.click()); await settle();
  expect(document.querySelector(".scan-sheet")).toBeNull();
});

it("steps through the pages that need another photo while a page that passed is sent on its own after Undo's wait", async () => {
  undoMs = 1;
  await render();
  await choose("library", "junk.jpg", "p10.jpg", "two-p11.jpg");
  expect(text()).toContain("2 pages need another photo");
  expect(text()).toContain("Your photo");
  expect(text()).toContain("Like this");
  const unread = "We couldn't tell which page this is.";
  const first = text().includes(unread) ? unread : "More than one page";
  const second = first === unread ? "More than one page" : unread;
  expect(text()).not.toContain(second);
  await act(async () => button("Next (1 of 2)")!.click());
  expect(text()).toContain(second);
  await settle();
  expect(calls).toContain("POST /api/account/scans/send");
  expect([...photos.values()].filter((p) => p.sentAt).map((p) => p.pageId)).toEqual(["p10"]);
  expect(text()).toContain("1 page sent for marking. Marking is not ready yet. The pages wait here.");
  expect(text()).toContain("2 pages need another photo");
});

it("Undo keeps the pages here, unsent, and each can still be sent from its page", async () => {
  undoMs = 1_500;
  await render();
  await choose("library", "p10.jpg", "p11.jpg");
  expect(text()).toContain("2 pages send for marking in a moment");
  await act(async () => button("Undo")!.click());
  await act(async () => { await new Promise((r) => setTimeout(r, undoMs + 100)); }); await settle();
  expect(calls).not.toContain("POST /api/account/scans/send");
  expect(text()).toContain("Not sent. The pages wait here.");
  expect(button("Send 2 pages for marking")).toBeDefined();
  await act(async () => button("Page 10, ready, not sent yet")!.click()); await settle();
  await act(async () => button("Send for marking")!.click()); await settle();
  expect([...photos.values()].filter((p) => p.sentAt).map((p) => p.pageId)).toEqual(["p10"]);
});

it("an Undo sticks on a later visit: the kept-back page is not held and sent again", async () => {
  undoMs = 5_000;
  await render();
  await choose("library", "p10.jpg");
  await act(async () => button("Undo")!.click()); await settle();
  await act(async () => root.unmount()); root = createRoot(host); await render();
  await act(async () => { await new Promise((r) => setTimeout(r, 150)); }); await settle();
  expect(button("Undo")).toBeUndefined();
  expect(calls).not.toContain("POST /api/account/scans/send");
  expect(button("Send this page for marking")).toBeDefined();
});

it("keeps the Undo wait while the page is only hidden (the phone's camera is open), and keeps the page unsent when the page closes", async () => {
  await render();
  await choose("library", "p10.jpg");
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await settle();
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  expect(calls).not.toContain("POST /api/account/scans/send");
  expect(button("Undo")).toBeDefined();
  await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await settle();
  expect(calls).not.toContain("POST /api/account/scans/send");
});

it.each([
  [3, "3 pages sent for marking. Marks show here when they are ready."],
  [2, "3 pages sent for marking. Marks show here when they are ready."],
  [0, "3 pages sent for marking. Marking is not ready yet. The pages wait here."],
])("the Send result says whether marking started (%s of 3 started)", async (started, words) => {
  marking = started;
  await render();
  await choose("library", "p10.jpg", "p11.jpg", "p12.jpg");
  await act(async () => button("Undo")!.click());
  await act(async () => button("Send 3 pages for marking")!.click()); await settle();
  expect(text()).toContain(words);
});

it.each([
  [1, "1 page sent for marking. Marks show here when they are ready."],
  [0, "1 page sent for marking. Marking is not ready yet. The pages wait here."],
])("the Send result for one page (%s started)", async (started, words) => {
  marking = started; undoMs = 1;
  await render();
  await choose("library", "p10.jpg");
  await settle();
  expect(text()).toContain(words);
});

it.each([0, 2])("no Send result says \"started\" or \"later\" (%s of 3 started)", async (started) => {
  marking = started;
  await render();
  await choose("library", "p10.jpg", "p11.jpg", "p12.jpg");
  await act(async () => button("Undo")!.click());
  await act(async () => button("Send 3 pages for marking")!.click()); await settle();
  expect(text()).toContain("3 pages sent for marking.");
  expect(text()).not.toMatch(/started|later/i);
});

it("retakes a refused page, keeping the old photo until the server accepts its replacement", async () => {
  await render();
  await choose("library", "two-p11.jpg");
  const old = [...photos.keys()][0];
  const camera = host.querySelector<HTMLInputElement>("input[capture]")!;
  const opened = vi.spyOn(camera, "click").mockImplementation(() => {});
  await act(async () => button("Retake page 11")!.click());
  expect(opened).toHaveBeenCalledOnce();
  expect(photos.has(old)).toBe(true);
  await choose("camera", "p11.jpg");
  expect(calls).not.toContain(`DELETE /api/account/scans/${old}`);
  expect(photos.has(old)).toBe(false);
  expect([...photos.values()].map((p) => [p.pageId, p.check])).toEqual([["p11", "ready"]]);
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
});

it("shows a receipt after a parent chooses to send a twice-refused scan to the team", async () => {
  const backend = global.fetch;
  localStorage.clear();
  twoChildren();
  let requested = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path === "/api/account/scans/candidate/team-review") {
      expect(init?.method).toBe("POST");
      requested = true;
      return Response.json({ status: "received" });
    }
    const response = await backend(path, init);
    if (path.startsWith("/api/account/scans?child=child")) return Response.json({ ...await response.json(), reviewOffers: [] });
    if (!path.startsWith("/api/account/scans?child=other")) return response;
    return Response.json({ ...await response.json(), reviewOffers: [{ photo_id: "candidate", page_number: 11, requested, placed: false }] });
  });
  await render();
  expect(button("Send it to our team")).toBeUndefined();
  await changeChild();
  expect(requested).toBe(false);
  await act(async () => button("Send it to our team")!.click());
  await settle();
  expect(requested).toBe(true);
  expect(text()).toContain("We received your photo of page 11.");
  expect(button("Send it to our team")).toBeUndefined();
});

it("keeps the earlier saved photo when the retake upload is refused", async () => {
  await render();
  await choose("library", "two-p11.jpg");
  const old = [...photos.keys()][0];
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "unreadable.jpg");
  expect([...photos.keys()]).toEqual([old]);
  expect(calls).not.toContain(`DELETE /api/account/scans/${old}`);
});

it("asks for no check and offers no Send unless the server says this family has checks", async () => {
  checks = false;
  await render();
  await choose("library", "p10.jpg", "p11.jpg");
  expect(calls.filter((c) => c.includes("/preview"))).toEqual([]);
  expect(text()).toContain("2 of 4 pages scanned");
  expect(button("Page 10, saved")).toBeDefined();
  expect(text()).not.toContain("sent for marking");
  expect(buttons().some((b) => /for marking/.test(b.textContent ?? ""))).toBe(false);
});

const seed = (id: string, pageId: string, fields: Partial<Photo> = {}) => {
  const page = allBookPages().find((p) => p.id === pageId)!;
  photos.set(id, { id, pageId, workbookId: "book", book: 1, pageNumber: page.pageNumber, state: "saved", check: "ready", reason: null, sentAt: null, createdAt: `2026-11-05T09:00:0${photos.size}Z`, two: false, ...fields });
};
const saves = (id: string) => calls.filter((c) => c === `POST /api/account/scans/${id}`).length;

it("lets a parent send recovered and previously stopped pages together without retaking or automatically sending them", async () => {
  seed("recovered", "p10", { manualSend: true, teamReview: true });
  seed("stopped", "p11", { manualSend: true });
  await render();
  expect(holds).toEqual([]);
  expect(text()).not.toContain("Retake");
  expect(text()).toContain("Our team can check the original photo");
  await act(async () => button("Send 2 pages for marking")!.click());
  await settle();
  expect(photos.get("recovered")?.sentAt).toBeTruthy();
  expect(photos.get("stopped")?.sentAt).toBeTruthy();
  expect(admitted).toEqual([]);
});

it("reuses the reservation when Try again follows a lost admission answer, so no second upload slot is taken", async () => {
  loseAdmissions = 2;
  await render();
  await choose("library", "p10.jpg", "p11.jpg");
  expect(admitted).toHaveLength(2);
  for (let tile = 0; tile < 2; tile++) {
    await act(async () => button("Try again")!.click());
    await settle();
  }
  expect(admitted).toHaveLength(4);
  expect(new Set(admitted).size).toBe(2);
  expect(context.encodings).toEqual([2800, 2800]);
  expect([...photos.keys()].sort()).toEqual([...new Set(admitted)].sort());
  expect(text()).toContain("2 of 4 pages scanned");
});

it("retries concurrent photos with their own JPEGs across repeated reconnects", async () => {
  const first = new Blob(["p10.jpg"]), second = new Blob(["p11.jpg"]);
  context.prepare = vi.fn().mockResolvedValueOnce(first).mockResolvedValue(second);
  const server = global.fetch;
  const sent = new Map<string, RequestInit["body"]>();
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "PUT") sent.set(path, init.body);
    return server(path, init);
  });
  loseAdmissions = 3;
  await render();
  await choose("library", "page.jpg", "page.jpg");
  for (let i = 0; i < 2; i++) {
    await act(async () => { window.dispatchEvent(new Event("online")); window.dispatchEvent(new Event("online")); });
    await settle();
  }
  expect(context.encodings).toEqual([2800, 2800]);
  expect(admitted).toEqual([admitted[0], admitted[1], admitted[0], admitted[1], admitted[0]]);
  expect(sent.get(`/api/account/scans/${admitted[0]}`)).toBe(first);
  expect(sent.get(`/api/account/scans/${admitted[1]}`)).toBe(second);
  expect(photos.size).toBe(2);
});

it("takes a new reservation when the kept one has ended, so the photo is not stuck on Try again", async () => {
  loseAdmissions = 1;
  await render();
  await choose("library", "p10.jpg");
  const lost = admitted[0];
  expired.add(lost);
  await act(async () => button("Try again")!.click());
  await settle();
  expect(admitted.slice(0, 2)).toEqual([lost, lost]);
  expect(new Set(admitted).size).toBe(2);
  expect(photos.has(lost)).toBe(false);
  expect([...photos.values()].map((p) => p.pageId)).toEqual(["p10"]);
  expect(text()).not.toContain("Not sent");
});

it("gives the slot back when a photo with a lost admission answer is deleted", async () => {
  loseAdmissions = 1;
  await render();
  await choose("library", "p10.jpg");
  await act(async () => button("Open your photo of Unknown page")!.click());
  await act(async () => button("Delete this photo")!.click());
  await settle();
  expect(calls).toContain(`DELETE /api/account/scans/${admitted[0]}`);
  expect(calls).not.toContain(`POST /api/account/scans/${admitted[0]}/release`);
});

it.each(["pagehide", "sign out"])("drops a queued JPEG on %s before a late reconnect", async (stop) => {
  loseAdmissions = 1;
  await render();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await dispatchFiles("library", "p10.jpg");
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => {
      if (stop === "pagehide") window.dispatchEvent(new Event("pagehide"));
      else context.auth?.("SIGNED_OUT", null);
      window.dispatchEvent(new Event("online"));
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(admitted).toHaveLength(1);
    expect(photos.size).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("asks to save again when a save fails after the upload, so the page reaches its check and Send", async () => {
  saveFailures = 1;
  await render();
  await choose("library", "p10.jpg");
  const id = [...photos.keys()][0];
  expect(saves(id)).toBe(2);
  expect(photos.get(id)?.state).toBe("saved");
  expect(photos.get(id)?.check).toBe("ready");
  expect(button("Page 10, ready, not sent yet")).toBeDefined();
});

it("retries a failed save of a photo left pending on the next refresh, and not in a tight loop", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  try {
    seed("left", "p10", { state: "pending", check: "checking" });
    saveFailures = 2;
    await render();
    expect(saves("left")).toBe(1);
    await act(async () => { vi.advanceTimersByTime(4000); }); await settle();
    expect(saves("left")).toBe(2);
    expect(photos.get("left")?.state).toBe("pending");
    await act(async () => { vi.advanceTimersByTime(4000); }); await settle();
    expect(saves("left")).toBe(3);
    expect(photos.get("left")?.state).toBe("saved");
    expect(photos.get("left")?.check).toBe("ready");
  } finally { vi.useRealTimers(); }
});

it("lists photos with small pictures and loads the full photo only for the open page", async () => {
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => `blob:${(blob as Blob).size === "small photo".length ? "small" : "full"}`);
  seed("sent", "p10", { sentAt: "2026-11-05T08:00:00Z" }); seed("ready", "p11");
  const server = global.fetch; let showFull!: () => void; const held = new Promise<void>((resolve) => { showFull = resolve; });
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => { const response = await server(path, init); if (path.endsWith("/image")) await held; return response; });
  await render();
  const pictures = () => calls.filter((c) => c.includes("/image")).sort();
  expect(pictures()).toEqual(["GET /api/account/scans/ready/image?size=thumb", "GET /api/account/scans/sent/image?size=thumb"]);
  expect(context.shrunk).toEqual([]);
  await act(async () => button("Page 10, sent for marking")!.click());
  const shown = () => document.querySelector<HTMLImageElement>(".scan-sheet-ph img")?.getAttribute("src");
  expect(shown()).toBe("blob:small");
  showFull(); await settle();
  expect(shown()).toBe("blob:full");
  expect(pictures().filter((c) => !c.endsWith("size=thumb"))).toEqual(["GET /api/account/scans/sent/image"]);
});

it("shrinks the photo on the phone when the server sends the full one", async () => {
  context.small = false; seed("ready", "p11");
  await render();
  expect(await Promise.all(context.shrunk.map((b) => b.text()))).toEqual(["private photo"]);
});

describe("prefetching photos that have already been sent", () => {
  const sentAt = "2026-11-05T04:59:59Z";
  const mount = async () => {
    let clock = Date.parse(sentAt);
    const reply = Promise.withResolvers<void>();
    const commit = vi.fn();
    const server = global.fetch;
    seed("sent", "p10", { sentAt });
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path.endsWith("/image")) throw new TypeError("offline");
      const response = await server(path, init);
      if (path.endsWith("/image?size=thumb")) await reply.promise;
      return response;
    });
    await act(async () => root.render(createElement(Profiler, { id: "scan", onRender: commit },
      createElement(ScanPages, { childrenList: kids, parent: "parent", noticeAcknowledged: true, now: () => clock, timeZone: "America/Toronto" }))));
    expect(host.querySelectorAll(".scan-results li")).toHaveLength(1);
    expect(calls.filter((c) => c.endsWith("/image?size=thumb"))).toHaveLength(1);
    commit.mockClear();
    return {
      commit,
      deliver: async (ms = 0) => { clock += ms; await act(async () => reply.resolve()); },
      open: async () => act(async () => button("Page 10, sent for marking")!.click()),
      image: () => host.querySelector(".scan-sheet-ph img")?.getAttribute("src"),
    };
  };

  it("caches a hidden thumbnail without re-rendering and opens it offline in one update", async () => {
    const scan = await mount();
    await scan.deliver();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(scan.commit).not.toHaveBeenCalled();
    await scan.open();
    expect(scan.image()).toBe("blob:photo");
    expect(scan.commit).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.endsWith("/image?size=thumb"))).toHaveLength(1);
  });

  it("shows a late thumbnail in an already open offline preview", async () => {
    const scan = await mount();
    await scan.open();
    expect(scan.image()).toBeUndefined();
    await scan.deliver();
    expect(scan.image()).toBe("blob:photo");
  });

  it("refreshes Today when the last thumbnail arrives across the family's midnight", async () => {
    const scan = await mount();
    await scan.deliver(1000);
    expect(host.querySelector(".scan-today")).toBeNull();
  });

  it("revokes a cached thumbnail when the account changes", async () => {
    const scan = await mount();
    await scan.deliver();
    await act(async () => context.auth?.("SIGNED_OUT", null));
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:photo");
    expect(host.querySelector(".scan-today")).toBeNull();
    expect(text()).toContain("Your account changed");
  });

  it.each(["before", "after"])("shows the photo if a retake is requested %s the thumbnail arrives", async (when) => {
    const scan = await mount();
    if (when === "after") await scan.deliver();
    seed("sent", "p10", { check: "refused", reason: "marks-missing" });
    await act(async () => window.dispatchEvent(new Event("online")));
    if (when === "before") await scan.deliver();
    expect(host.querySelector(".scan-pair-ph img")?.getAttribute("src")).toBe("blob:photo");
    expect(calls.filter((c) => c.endsWith("/image?size=thumb"))).toHaveLength(1);
  });

  it.each(["before", "after"])("clears the photo if the child changes %s the thumbnail arrives", async (when) => {
    twoChildren();
    const scan = await mount();
    if (when === "after") await scan.deliver();
    await changeChild();
    if (when === "before") await scan.deliver();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
    expect(host.querySelector(".scan-today")).toBeNull();
    expect(host.querySelector("img")).toBeNull();
  });
});

it("shows and deletes a sent photo when the only open page is one ready photo", async () => {
  seed("sent", "p10", { sentAt: "2026-11-05T08:00:00Z" });
  seed("ready", "p11");
  await render();
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
  expect(text()).not.toContain("Sent earlier");
  const tile = button("Page 10, sent for marking");
  expect(tile).toBeDefined();
  await act(async () => tile!.click());
  const inSheet = [...document.querySelectorAll("dialog button")].find((b) => b.textContent === "Delete this photo") as HTMLButtonElement;
  await act(async () => inSheet.click());
  await settle();
  expect(photos.has("sent")).toBe(false);
  expect(photos.has("ready")).toBe(true);
});

const shortWaits = () => { const real = setTimeout; vi.stubGlobal("setTimeout", (run: () => void, ms?: number) => real(run, Math.min(ms ?? 0, 1))); };
const changeChild = async (to = "other") => {
  const select = host.querySelector<HTMLSelectElement>(".scan-child select")!;
  select.value = to;
  await act(async () => { select.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const twoChildren = () => { kids = [{ id: "child", first_name: "Leah" }, { id: "other", first_name: "Sam" }]; };

it("keeps the selected child's listing when another child's team-review request finishes late", async () => {
  twoChildren();
  const backend = global.fetch;
  const lateReview = Promise.withResolvers<Response>();
  const listings: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path === "/api/account/scans/candidate/team-review") return lateReview.promise;
    const response = await backend(path, init);
    if (!path.startsWith("/api/account/scans?child=")) return response;
    const child = new URL(path, "https://example.test").searchParams.get("child");
    if (child) listings.push(child);
    if (child !== "child") return response;
    return Response.json({ ...await response.json(), reviewOffers: [{ photo_id: "candidate", page_number: 11, requested: false, placed: false }] });
  });
  await render();
  await act(async () => button("Send it to our team")!.click());
  await changeChild();
  expect(listings.at(-1)).toBe("other");
  const oldReads = listings.filter((child) => child === "child").length;

  await act(async () => lateReview.resolve(Response.json({ status: "received" })));
  await settle();

  expect(listings.filter((child) => child === "child")).toHaveLength(oldReads);
  expect(button("Send it to our team")).toBeUndefined();
  expect(text()).not.toContain("We received your photo of page 11.");
});

it("keeps a saved photo when the child changes after the upload landed and every answer about it was lost", async () => {
  shortWaits(); twoChildren(); losePuts = 1; loseStatus = true;
  await render();
  await choose("library", "p10.jpg");
  const id = admitted[0];
  expect(photos.get(id)?.state).toBe("saved");
  await changeChild();
  expect(calls).not.toContain(`DELETE /api/account/scans/${id}`);
  expect(photos.get(id)?.state).toBe("saved");
});

it("shows a photo the list found once, with no refused entry left beside it", async () => {
  shortWaits(); losePuts = 1; loseStatus = true;
  await render();
  await choose("library", "p10.jpg");
  expect(photos.size).toBe(1);
  expect(text()).not.toContain("Not sent");
  expect(text()).toContain("1 of 4 pages scanned");
});

it("asks the server to release when the list is down too, and the server keeps the photo", async () => {
  shortWaits(); twoChildren();
  await render();
  listDown = true; losePuts = 1; loseStatus = true;
  await choose("library", "p10.jpg");
  const id = admitted[0];
  expect(text()).toContain("Not sent");
  await changeChild();
  expect(calls).toContain(`POST /api/account/scans/${id}/release`);
  expect(calls).not.toContain(`DELETE /api/account/scans/${id}`);
  expect(released).toEqual([]);
  expect(photos.get(id)?.state).toBe("pending");
});

it("releases only a reservation with no photo when the child changes, by the release path", async () => {
  twoChildren(); loseAdmissions = 1;
  await render();
  await choose("library", "p10.jpg");
  const id = admitted[0];
  await changeChild();
  expect(released).toEqual([id]);
  expect(calls).not.toContain(`DELETE /api/account/scans/${id}`);
});

it("account replacement during normalization sends no later admission, save or thumbnail", async () => {
  let resume!: (value: Blob) => void;
  context.prepare = () => new Promise<Blob>((resolve) => { resume = resolve; });
  await render(); await choose("library", "p11.jpg");
  expect(calls.filter((c) => c === "POST /api/account/scans")).toEqual([]);
  await act(async () => context.auth?.("SIGNED_IN", { user: { id: "new-parent" } }));
  await act(async () => resume(new Blob(["p11.jpg"]))); await settle();
  expect(calls.filter((c) => c === "POST /api/account/scans" || c.startsWith("PUT "))).toEqual([]);
  expect(host.textContent).toContain("Your account changed"); expect(host.querySelectorAll("img")).toHaveLength(0);
});
it("a held old-account upload response cannot save, refill the stack or start a second request", async () => {
  const original = globalThis.fetch; let resume!: (response: Response) => void;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "PUT") { calls.push(`PUT ${path}`); return new Promise<Response>((resolve) => { resume = resolve; }); }
    return original(path, init);
  });
  await render(); await choose("library", "p11.jpg"); expect(admitted).toHaveLength(1);
  await act(async () => context.auth?.("SIGNED_IN", { user: { id: "new-parent" } }));
  await act(async () => resume(Response.json({ photo: { id: admitted[0], state: "pending" } }))); await settle();
  expect(calls).not.toContain(`POST /api/account/scans/${admitted[0]}`);
  expect(host.textContent).toContain("Your account changed"); expect(host.querySelectorAll("img")).toHaveLength(0);
});

it("brings the tips back from How to scan, and says pages can go in any order", async () => {
  await render();
  await choose("library", "p10.jpg");
  expect(text()).not.toContain("Fill the photo with the page");
  await act(async () => button("How to scan")!.click());
  expect(text()).toContain("Fill the photo with the page");
  expect(text()).toContain("Any order is fine");
  expect(text()).toContain("We'll tell you if a page needs a retake.");
  expect(text()).not.toContain("Pages can be scanned in any order.");
});

it("promises no retake notice to a family without the photo checks: the fifth tip says the photos are kept for marking", async () => {
  checks = false;
  await render();
  await choose("library", "p10.jpg");
  await act(async () => button("How to scan")!.click());
  expect(text()).toContain("Any order is fine");
  expect(text()).toContain("We keep the photos to mark Leah's work later.");
  expect(text()).not.toContain("needs a retake");
});

it("shows Ready, never Got it, for a checked page that is not sent yet (#915)", async () => {
  let open!: () => void;
  putGate = new Promise<void>((resolve) => { open = resolve; });
  await render();
  await choose("library", "p10.jpg");
  await act(async () => { open(); }); await settle();
  expect(text()).toContain("Ready");
  expect(text()).not.toContain("Got it");
});

it("keeps photos the server has no room for in their place, says so, and sends them when there is room", async () => {
  shortWaits();
  await render();
  await choose("library", "p10.jpg");
  full = true;
  await choose("library", "p11.jpg", "p12.jpg", "p13.jpg");
  expect(text()).toContain("There is no room for more photos yet");
  expect(text()).not.toContain("Waiting for room");
  expect(button("New photo: Loading…")).toBeDefined();
  expect(text()).not.toContain("Not sent");
  expect(photos.size).toBe(1);
  full = false;
  await settle(); await settle();
  expect(text()).not.toContain("There is no room for more photos yet");
  expect([...photos.values()].map((p) => p.pageId).sort()).toEqual(["p10", "p11", "p12", "p13"]);
});

it("without checks, a photo waiting for room says it goes on its own", async () => {
  shortWaits(); checks = false; full = true;
  await render();
  await choose("library", "p10.jpg");
  expect(text()).not.toContain("Waiting for room");
  expect(text()).toContain("There is no room for more photos yet. The waiting photo keeps its place and goes when there is room.");
  expect(text()).not.toContain("Not sent");
  full = false; await settle(); await settle();
  expect(photos.size).toBe(1);
});

it("a new photo in progress says only Loading…, never a code warning, and the server's refusal names the code (2026-11-14)", async () => {
  context.code = "unread";
  let open!: () => void;
  putGate = new Promise<void>((resolve) => { open = resolve; });
  await render();
  await choose("camera", "junk.jpg");
  expect(calls.some((c) => c.startsWith("PUT /api/account/scans/"))).toBe(true);
  expect(button("New photo: Loading…")).toBeDefined();
  expect(text()).not.toContain("Code may not read");
  expect([...document.querySelectorAll(".scan-tile-s")].map((e) => e.textContent)).toEqual(["Loading…"]);
  await act(async () => { open(); }); await settle();
  expect(text()).not.toContain("Code not read");
  await act(async () => button("Open your photo of Unknown page")!.click()); await settle();
  expect(text()).toContain("We couldn't tell which page this is. Take the photo again with the whole page in view, including the small code in the bottom-left corner.");
  expect(text()).not.toMatch(/Code (may )?not read/);
});

it("says where a page went when its code filed it with a sibling's book (#915)", async () => {
  filedTo = { child_id: "sibling", child: "Aisha" };
  await render();
  await choose("library", "p12.jpg");
  expect(text()).toContain("Page 12 went to Aisha's pages.");
  expect(text()).not.toMatch(/another photo|not this child/i);
});

it("ends on today's marks: a score per page linking to its results, and the day's score (#915)", async () => {
  markingOn = true;
  const today = new Date().toISOString();
  seed("a", "p10", { sentAt: today, marks: { right: 7, scored: 8, total: 8, toPractise: 1, waiting: 0, complete: true } });
  seed("b", "p11", { sentAt: today, marks: { right: 10, scored: 11, total: 11, toPractise: 1, waiting: 0, complete: true } });
  seed("c", "p12", { sentAt: today, marks: null });
  await render();
  expect(text()).toContain("Leah got 17 of 19 right on today's pages, 1 page still marking");
  expect(text()).toContain("7 of 8, 1 to practise");
  expect(text()).toContain("Marking…");
  expect(host.querySelector('a[href="/account/scan/results/a"]')).not.toBeNull();
  expect(button("Page 10, marked")).toBeDefined();
  expect(button("Page 12, marking")).toBeDefined();
  expect(text()).toContain("3 of 4 pages scanned, 2 marked");
  expect(text()).toContain("You can close this page. The marks will be here when you come back.");
  await render(true);
  expect(text()).toContain("You can close this page. If you do, we email you when the marks are ready.");
});

describe("says what to do next, and says the page can close only when nothing is left", () => {
  const sentAt = "2026-11-05T12:00:00Z";
  const CLOSE = "You can close this page.";
  const guide = () => [...host.querySelectorAll(".scan-still")].map((e) => e.textContent);
  const day1 = () => { earlierPages = [1, 2].map((n, i) => ({ ...PAGES[0], id: `p${n}`, pageNumber: n, day: "Day 1", pageOfDay: i + 1, pagesInDay: 2 })); };
  beforeEach(() => { markingOn = true; });

  it("closes when every page is sent, counting other days", async () => {
    day1();
    seed("a", "p1", { sentAt }); seed("b", "p10", { sentAt });
    await render();
    expect(guide()).toEqual([`2 pages are sent for marking. ${CLOSE} The marks will be here when you come back.`]);
  });

  it("closes with sent, team and saved pages counted apart, and says nothing once all are marked", async () => {
    const marks = { right: 5, scored: 6, total: 8, toPractise: 1, waiting: 2, complete: false, automaticPending: 0 };
    seed("a", "p10", { sentAt }); seed("b", "p11", { sentAt, marks }); seed("c", "p12", { check: "unavailable" });
    await render();
    expect(guide()).toEqual([`1 page is sent for marking. Our team is checking 1 page. 1 page is saved, not sent. ${CLOSE} The marks will be here when you come back.`]);
    photos.delete("b"); photos.delete("c");
    photos.get("a")!.marks = { ...marks, waiting: 0, complete: true };
    await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(guide()).toEqual([]);
  });

  it.each([
    ["a retake", { check: "refused", reason: "marks-missing" }, [], "1 page needs another photo"],
    ["a page the parent must send", { manualSend: true }, ["Page 1, Day 1 is not sent for marking. Tap the Send button."], "Send this page for marking"],
    ["an unfinished page", { sentAt, marks: { right: 0, scored: 0, total: 8, toPractise: 0, waiting: 8, complete: false, unfinished: true } }, ["Page 1, Day 1 looks unfinished. Scan it again when it is done."], "Take photos"],
    ["the Undo wait", {}, ["Keep this page open. 1 page is not sent for marking yet."], "1 page sends for marking in a moment"],
  ])("never closes while today's page is marking but an earlier day has %s", async (_what, fields, lines, shown) => {
    day1();
    seed("earlier", "p1", fields as Partial<Photo>); seed("today", "p10", { sentAt });
    await render();
    expect(button("Page 10, marking")).toBeDefined();
    expect(guide()).toEqual(lines);
    expect(text()).toContain(shown);
    expect(text()).not.toContain(CLOSE);
  });

  it("keeps the page open while one page uploads and another is checked, beside a page that is marking", async () => {
    seed("today", "p10", { sentAt }); seed("slow", "p11", { check: "checking" });
    const server = global.fetch;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    onTestFinished(() => release());
    putGate = gate;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => { if (path === "/api/account/scans/slow/preview") await gate; return server(path, init); });
    await render();
    await choose("library", "p12.jpg");
    await act(async () => button("Done")?.click());
    expect(guide()).toEqual(["Keep this page open. 1 photo has not uploaded yet. 1 page is still being checked."]);
    await act(async () => release()); await settle();
    expect(guide()).toEqual(["Keep this page open. 2 pages are not sent for marking yet."]);
  });

  it("does not close after a failed upload, and does not call it a bad photo", async () => {
    seed("today", "p10", { sentAt });
    context.prepare = async () => { throw new Error("unavailable"); };
    await render();
    await choose("library", "p11.jpg");
    expect(host.querySelector(".scan-need h2")?.textContent).toBe("1 photo did not upload");
    expect(text()).not.toContain(CLOSE);
  });

  it("names the page a partial send left behind, even when the next refresh fails", async () => {
    seed("a", "p10", { manualSend: true }); seed("b", "p11", { manualSend: true });
    const server = global.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path !== "/api/account/scans/send") return server(path, init);
      listDown = true;
      return Response.json({ sent: ["a"], marking: 1 });
    });
    await render();
    await act(async () => button("Send 2 pages for marking")!.click()); await settle();
    expect(text()).toContain("1 page sent for marking. 1 page was not sent. Try again.");
    expect(guide()).toEqual(["Page 11, Day 4 is not sent for marking. Tap the Send button."]);
    expect(text()).not.toContain(CLOSE);
  });

  it.each([["sent", "ready"], ["refused", "refused"], ["undone", "ready"]])("follows a sibling's page until it is %s", async (end, status) => {
    undoMs = end === "undone" ? 60_000 : 30;
    twoChildren();
    seed("today", "p10", { sentAt });
    const server = global.fetch;
    let sibling = "";
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (sibling && path === `/api/account/scans/${sibling}/preview`) return Response.json({ preview: { status }, photoCheck: null });
      if (path === "/api/account/scans/send") return Response.json({ sent: JSON.parse(String(init!.body)).ids, marking: 1 });
      if (init?.method === "PUT") sibling = path.split("/").at(-1)!;
      return server(path, init);
    });
    await render();
    filedTo = { child_id: "other", child: "Sam" };
    await choose("library", "p12.jpg");
    if (end === "undone") {
      expect(guide()).toEqual(["Keep this page open. 1 page is not sent for marking yet."]);
      await act(async () => button("Undo")!.click());
    }
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); }); await settle();
    if (end === "sent") {
      expect(text()).toContain("Page 12 went to Sam's pages and is sent for marking.");
      expect(guide()).toEqual([`Leah: 1 page is sent for marking. ${CLOSE} The marks will be here when you come back.`]);
    } else {
      expect(guide()).toEqual([`Page 12 went to Sam's pages. Open them to ${end === "undone" ? "send" : "check"} it.`]);
      expect(text()).not.toContain(CLOSE);
    }
  });

  it("follows both pages of a two-page photo filed to a sibling", async () => {
    undoMs = 30; twoChildren();
    const server = global.fetch, sent: string[] = [];
    const page = (id: string) => ({ id, state: "saved", child_id: "other", child: "Sam", page: id === "second" ? 13 : 12, page_id: id === "second" ? "p13" : "p12" });
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const id = path.split("/")[4];
      if (init?.method === "PUT") return Response.json({ photo: page(id), spread: { id: "second", state: "saved" } });
      if (path === "/api/account/scans/second") return Response.json({ photo: page("second") });
      if (path.endsWith("/preview")) return Response.json({ preview: { status: id === "second" ? "refused" : "ready" }, photoCheck: null });
      if (path === "/api/account/scans/send") { sent.push(...JSON.parse(String(init!.body)).ids); return Response.json({ sent, marking: 1 }); }
      return init?.method === "POST" && id && id !== "hold" ? Response.json({ photo: page(id) }) : server(path, init);
    });
    await render();
    await choose("library", "p12.jpg");
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); }); await settle();
    expect(sent).toHaveLength(1);
    expect(guide()).toEqual(["Page 13 went to Sam's pages. Open them to check it."]);
  });

  it("drops a sibling's refused photo once the same page is scanned again and sent", async () => {
    undoMs = 30; twoChildren();
    const server = global.fetch;
    let status = "refused";
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path.endsWith("/preview")) return Response.json({ preview: { status }, photoCheck: null });
      if (path === "/api/account/scans/send") return Response.json({ sent: JSON.parse(String(init!.body)).ids, marking: 1 });
      return server(path, init);
    });
    filedTo = { child_id: "other", child: "Sam", page_id: "p12" };
    await render();
    await choose("library", "p12.jpg");
    expect(guide()).toEqual(["Page 12 went to Sam's pages. Open them to check it."]);
    status = "ready";
    await choose("library", "p12.jpg");
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); }); await settle();
    expect(guide()).toEqual([`Leah: ${CLOSE} The marks will be here when you come back.`]);
  });

  it("closes when Undo comes too late for a sibling's page", async () => {
    twoChildren();
    const server = global.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path.endsWith("/preview")) return Response.json({ preview: { status: "ready" }, photoCheck: null });
      if (path === "/api/account/scans/hold" && String(init?.body).includes("undo")) return Response.json({ released: [] });
      return server(path, init);
    });
    filedTo = { child_id: "other", child: "Sam", page_id: "p12" };
    await render();
    await choose("library", "p12.jpg");
    await act(async () => button("Undo")!.click()); await settle();
    expect(text()).toContain("1 page was already sent for marking.");
    expect(guide()).toEqual([`Leah: ${CLOSE} The marks will be here when you come back.`]);
  });

  it("counts a photo our team has, and says nothing once a page they placed is marked", async () => {
    const server = global.fetch;
    let reviewOffers = [{ photo_id: "gone", page_number: 11, requested: true, placed: false }];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const response = await server(path, init);
      return path.startsWith("/api/account/scans?child=") ? Response.json({ ...await response.json(), reviewOffers }) : response;
    });
    await render();
    expect(guide()).toEqual([`Our team is checking 1 page. ${CLOSE}`]);
    reviewOffers = [{ photo_id: "a", page_number: 11, requested: true, placed: true }];
    seed("a", "p11", { sentAt, marks: { right: 8, scored: 8, total: 8, toPractise: 0, waiting: 0, complete: true } });
    await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(guide()).toEqual([]);
  });

  it("remembers the first child's open pages after switching to a sibling, even past a failed load", async () => {
    twoChildren();
    seed("bad", "p10", { check: "refused", reason: "marks-missing" });
    const server = global.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => path.startsWith("/api/account/scans?child=other")
      ? Response.json({ checks, marking: true, pages: PAGES, photos: [{ id: "sam", pageId: "p11", workbookId: "book", book: 1, pageNumber: 11, state: "saved", check: "ready", reason: null, sentAt, createdAt: sentAt }] })
      : server(path, init));
    await render();
    await changeChild();
    expect(button("Page 11, marking")).toBeDefined();
    expect(guide()).toEqual(["Leah still has pages to finish. Open Leah's pages."]);
    listDown = true;
    await changeChild("child");
    expect(text()).toContain("We cannot load photos.");
    await changeChild();
    expect(guide()).toEqual(["Leah still has pages to finish. Open Leah's pages."]);
  });
});

it("checks two photos at once, never three and never the same one twice, and a failed check does not stop the other", async () => {
  for (const [id, page] of [["a", "p10"], ["b", "p11"], ["c", "p12"], ["d", "p13"]] as const) seed(id, page, { check: "checking" });
  const server = global.fetch, asks: string[] = [], open = new Map<string, () => void>();
  let most = 0;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const id = /scans\/([^/]+)\/preview$/.exec(path)?.[1];
    if (!id || init?.method !== "POST") return server(path, init);
    asks.push(id);
    await new Promise<void>((resolve) => { open.set(id, resolve); most = Math.max(most, open.size); });
    open.delete(id);
    return id === "a" ? Response.json({ error: "unavailable" }, { status: 503 }) : server(path, init);
  });
  await render();
  expect(asks).toEqual(["a", "b"]);
  const release = async (id: string) => { await act(async () => open.get(id)!()); await settle(); };
  await release("a");
  expect(asks).toEqual(["a", "b", "c"]);
  await release("b");
  expect(asks).toEqual(["a", "b", "c", "d"]);
  await release("c"); await release("d");
  expect(asks).toEqual(["a", "b", "c", "d"]);
  expect(most).toBe(2);
});

it("offers to scan an unfinished page again, and names a page our team is checking", async () => {
  markingOn = true;
  const sentAt = new Date().toISOString();
  seed("a", "p10", { sentAt, marks: { right: 0, scored: 0, total: 8, toPractise: 0, waiting: 8, complete: false, unfinished: true, automaticPending: 8 } });
  seed("b", "p11", { sentAt, marks: { right: 5, scored: 6, total: 8, toPractise: 1, waiting: 2, complete: false, automaticPending: 0 } });
  await render();
  expect(text()).not.toContain("You can close this page.");
  await act(async () => button("Page 11, our team is checking some answers")!.click()); await settle();
  expect(document.querySelector(".scan-sheet h2")?.textContent).toBe("Our team is checking some answers.");
  expect(button("Scan it again")).toBeUndefined();
  await act(async () => button("Close")!.click());
  await act(async () => button("Page 10, looks unfinished, scan it again when it's done")!.click()); await settle();
  const taken = vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Scan it again")!.click());
  expect(taken).toHaveBeenCalledTimes(1);
});

it("puts the team offer inside the retake card for the same page, and drops the retake once it is sent", async () => {
  seed("candidate", "p11", { check: "refused", reason: "corner-covered" });
  const backend = global.fetch;
  let requested = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path === "/api/account/scans/candidate/team-review") { requested = true; return Response.json({ status: "received" }); }
    const response = await backend(path, init);
    if (!path.startsWith("/api/account/scans?child=")) return response;
    return Response.json({ ...await response.json(), reviewOffers: [{ photo_id: "candidate", page_number: 11, requested, placed: false }] });
  });
  await render();
  expect(host.querySelectorAll(".scan-need")).toHaveLength(1);
  expect(host.querySelector(".scan-need")?.textContent).toContain("Send it to our team");
  await act(async () => button("Send it to our team")!.click()); await settle();
  expect(host.querySelectorAll(".scan-need")).toHaveLength(1);
  expect(text()).toContain("We received your photo of page 11.");
  expect(text()).not.toContain("needs another photo");
  expect(button("Retake page 11")).toBeUndefined();
});

it("offers Send by hand when the automatic send fails, so a page is never stuck unsent (#915)", async () => {
  undoMs = 1;
  const server = global.fetch;
  let failSend = true;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path === "/api/account/scans/send" && failSend) { calls.push("POST /api/account/scans/send"); return Response.json({ error: "unavailable" }, { status: 503 }); }
    return server(path, init);
  });
  await render();
  await choose("library", "p10.jpg");
  await settle();
  expect(text()).toContain("We could not send the pages. Try again.");
  failSend = false;
  await act(async () => button("Send this page for marking")!.click()); await settle();
  expect([...photos.values()].filter((p) => p.sentAt).map((p) => p.pageId)).toEqual(["p10"]);
});

it("tells a family with two children that any page goes to the right child, and says nothing for one child", async () => {
  try { localStorage.removeItem("unica.scan-tips.v1:parent"); } catch {}
  await render();
  expect(text()).toContain("Open the book flat");
  expect(text()).not.toContain("Scanning for");
  await act(async () => root.unmount()); root = createRoot(host);
  kids = [{ id: "child", first_name: "Leah" }, { id: "omar", first_name: "Omar" }];
  await render();
  expect(text()).toContain("Scanning for Leah and Omar?");
  expect(text()).toContain("Each one goes to the right child.");
});


it("does not start the send hold until Done, even when photos are already checked", async () => {
  undoMs = 10;
  await render();
  await act(async () => button("Take photos")!.click());
  await choose("library", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); }); await settle();
  expect(calls).not.toContain("POST /api/account/scans/send");
  expect(button("Undo")).toBeUndefined();
  await act(async () => button("Done")!.click());
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); }); await settle();
  expect(calls).toContain("POST /api/account/scans/send");
});

it("never automatically sends a photo whose photo check remains pending beyond two waits", async () => {
  undoMs = 5;
  const server = global.fetch;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const response = await server(path, init);
    if (path.endsWith("/preview")) return Response.json({ ...(await response.json()), photoCheck: { state: "pending" } });
    return response;
  });
  await render();
  await choose("library", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 120)); }); await settle();
  expect(calls).not.toContain("POST /api/account/scans/send");
  expect(button("Send this page for marking")).toBeDefined();
});

it("adds the glare tip to the first-visit tips and to How to scan", async () => {
  try { localStorage.removeItem("unica.scan-tips.v1:parent"); } catch {}
  await render();
  expect(text()).toContain("Keep your hand's shadow off the page. If you see a shiny patch, tilt the book or step to the side.");
  await act(async () => button("Upload existing photos")!.click());
  await choose("library", "p10.jpg");
  await act(async () => button("Done")!.click()); await settle();
  await act(async () => button("How to scan")!.click());
  expect(text()).toContain("If you see a shiny patch, tilt the book or step to the side.");
});

it("says the photo is checked as soon as it is taken, in the photo notice", async () => {
  acknowledged = false;
  await render();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  expect(text()).toContain("We check each photo as soon as you take it. To do that, we send the whole page photo to an AI service. Your child's first name and the printed page code can be in the photo.");
  expect(text()).not.toContain("When you ask us to check it");
  expect(text()).toContain("We keep one private page photo for up to 90 days.");
});

it("asks to hold the phone closer, never says cut off, when a page with a read code could not be lined up", async () => {
  seed("cut", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  expect(text()).toContain("Hold the phone closer so the page fills the photo, and tilt it away from the light.");
  expect(text()).not.toMatch(/cut off/i);
});

it.each([
  { cause: "angle", text: "We could not line up this page closely enough to check it. Lay the page flat and hold your phone directly above it." },
  { cause: "clipped", text: "Take another photo with all four corners in view." },
  { cause: "shadow", text: PHOTO_PROBLEM_TEXT.shadow },
  { cause: "dark", text: "Take another photo of the whole page, flat and in good light." },
  { cause: "blur", text: PHOTO_PROBLEM_TEXT.blurry },
  { cause: "unknown", text: refusalCopy("retake").action },
] as const)("shows the parent's own photo beside the good one, with the tip for what is wrong (%j)", async ({ cause, text: instruction }) => {
  seed("bad", "p11", { check: "refused", reason: "retake", retakeCause: cause });
  await render();
  const card = host.querySelector(".scan-need")!;
  expect(card.textContent).toContain("1 page needs another photo");
  expect(card.textContent).toContain("Your photo");
  expect(card.textContent).toContain("Like this");
  expect(card.querySelector('[aria-label="Open your photo of Page 11, Day 4"]')).not.toBeNull();
  expect(card.textContent).toContain(instruction);
  expect(card.textContent).not.toContain("To check it");
  expect(card.textContent).toContain("Retake page 11");
});

it("returns focus to the photo details opener on Escape", async () => {
  seed("bad", "p11", { check: "refused", reason: "retake" });
  await render();
  const opener = button("Open your photo of Page 11, Day 4")!;
  opener.focus();
  await act(async () => opener.click());
  const dialog = host.querySelector<HTMLDialogElement>("dialog.scan-sheet")!;
  const close = dialog.querySelector<HTMLButtonElement>(".scan-sheet-x")!;
  close.focus();
  expect(document.activeElement).toBe(close);

  await act(async () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
  expect(host.querySelector("dialog.scan-sheet")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it("puts the page that needs another photo above the day, and the dock's main button retakes it (F5)", async () => {
  seed("bad", "p11", { check: "refused", reason: "corner-covered" });
  await render();
  const need = host.querySelector(".scan-need")!, strip = host.querySelector(".scan-strip")!;
  expect(need.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const dock = [...host.querySelectorAll<HTMLButtonElement>(".scan-dock button")];
  expect(dock[0].textContent).toBe("Retake page 11");
  expect(dock.map((b) => b.textContent)).toContain("Take photos");
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => dock[0].click());
  await choose("camera", "p11.jpg");
  expect(calls).not.toContain("DELETE /api/account/scans/bad");
  expect([...photos.values()].map((p) => [p.pageId, p.check])).toEqual([["p11", "ready"]]);
  expect(host.querySelector(".scan-need")).toBeNull();
  expect([...host.querySelectorAll(".scan-dock button")].map((b) => b.textContent)).not.toContain("Retake page 11");
});

it("a plain scan of a page that needs another photo replaces its photo, not refused as already scanned (F5)", async () => {
  seed("bad", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  await choose("camera", "p11.jpg");
  expect(host.querySelector('[aria-label="Photo 1, added"]')).not.toBeNull();
  await act(async () => button("Done")!.click()); await settle();
  expect(photos.has("bad")).toBe(false);
  expect(text()).not.toContain("Already has a photo");
  expect(host.querySelector(".scan-need")).toBeNull();
});

it("shows a photo that failed while offline as waiting for the connection, not as a bad photo, and sends it when back online (F3)", async () => {
  const server = global.fetch;
  let offline = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (offline && path !== "/api/account/scans?child=child") { calls.push(`offline ${path}`); throw new TypeError("offline"); }
    return server(path, init);
  });
  await render();
  offline = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  await act(async () => { window.dispatchEvent(new Event("offline")); }); await settle();
  expect(text()).toContain("You are offline. Keep this page open: your photos send when you are back online.");
  await choose("library", "p10.jpg");
  expect(host.querySelector(".scan-need")).toBeNull();
  expect(text()).not.toContain("needs another photo");
  expect(text()).not.toContain("Not sent");
  expect(text()).toContain("New photos");
  expect(text()).toContain("Waiting for connection");
  await act(async () => button("New photo: Waiting for connection")!.click()); await settle();
  expect(text()).toContain("This photo is waiting for a connection.");
  await act(async () => button("Close")!.click()); await settle();
  offline = false;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  await act(async () => { window.dispatchEvent(new Event("online")); }); await settle();
  expect(text()).not.toContain("Waiting for connection");
  expect([...photos.values()].map((p) => p.pageId)).toEqual(["p10"]);
});

it("has no child picker on the tips or camera screens, and a small Showing switch on home (F4)", async () => {
  try { localStorage.removeItem("unica.scan-tips.v1:parent"); } catch {}
  kids = [{ id: "child", first_name: "Leah" }, { id: "other", first_name: "Sam" }];
  await render();
  expect(text()).toContain("Scanning for Leah and Sam?");
  expect(host.querySelector("select")).toBeNull();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  expect(host.querySelector("select")).toBeNull();
  await act(async () => button("Done")!.click()); await settle();
  const pick = host.querySelector<HTMLSelectElement>(".scan-child select")!;
  expect(pick.closest("label")!.textContent).toContain("Showing:");
  expect(pick.selectedOptions[0].textContent).toBe("Leah");
});

it("gives a page held for Undo a clock, never the sent arrow, and keeps the arrow for a sent page (F9)", async () => {
  seed("sent", "p10", { sentAt: "2026-11-05T08:00:00Z" });
  seed("held", "p11");
  await render();
  const tile = (label: string) => button(label)!.querySelector(".scan-strip-glyph")!;
  expect(tile("Page 10, sent for marking").textContent).toBe("↑");
  expect(tile("Page 11, ready, not sent yet").textContent).not.toBe("↑");
  expect(tile("Page 11, ready, not sent yet").querySelector("svg circle")).not.toBeNull();
});

it("has no Page history on the scan screen: one See all pages link opens the child's Workbooks page history (#915)", async () => {
  markingOn = true;
  seed("a", "p10", { sentAt: new Date().toISOString(), marks: { right: 7, scored: 8, total: 8, toPractise: 1, waiting: 0, complete: true } });
  await render();
  expect(text()).not.toContain("Page history");
  expect(calls.some((c) => c.includes("/api/account/scans/history"))).toBe(false);
  const all = [...host.querySelectorAll("a")].filter((a) => a.textContent === "See all pages");
  expect(all).toHaveLength(1);
  expect(all[0].getAttribute("href")).toBe("/account/workbooks/child#page-history");
  expect([...host.querySelectorAll("a")].find((a) => a.textContent === "See all progress")?.getAttribute("href")).toBe("/account/workbooks/child#page-history");
  expect(host.querySelector('a[href="/account/scan/results/a"]')).not.toBeNull();
});

it("shows no page history and no link for a child whose Workbooks page would not show it (2026-11-14)", async () => {
  markingOn = true; allPages = [];
  seed("a", "p10", { sentAt: new Date().toISOString(), marks: { right: 7, scored: 8, total: 8, toPractise: 1, waiting: 0, complete: true } });
  await render();
  expect(text()).not.toMatch(/See all pages|See all progress|Page history|Show:|Saved results stay/);
  expect(host.querySelector("#scan-history")).toBeNull();
  expect(host.querySelector("select")).toBeNull();
  expect(calls.some((c) => c.includes("/api/account/scans/history"))).toBe(false);
});

describe("the strip's ‹ and › step through the book's days (2026-11-14)", () => {
  const day = (n: number, numbers: number[]) => numbers.map((p, i) => ({ id: `p${p}`, workbookId: "book", book: 1, pageNumber: p, day: `Day ${n}`, pageOfDay: i + 1, pagesInDay: numbers.length, required: true }));
  const heading = () => host.querySelector(".scan-strip h2")!.textContent;
  const step = async (label: "Previous day" | "Next day") => { await act(async () => button(label)!.click()); await settle(); };
  const marks = { right: 3, scored: 4, total: 4, toPractise: 1, waiting: 0, complete: true };
  beforeEach(() => {
    markingOn = true;
    earlierPages = [...day(1, [1, 2]), ...day(2, [3, 4, 5]), ...day(3, [6, 7, 8, 9])];
    seed("d1", "p1", { sentAt: "2026-11-01T09:00:00Z", marks }); seed("d1b", "p2", { sentAt: "2026-11-01T09:00:00Z", marks });
    seed("d3", "p7", { sentAt: "2026-11-03T09:00:00Z", marks });
    seed("now", "p11", { sentAt: new Date().toISOString(), marks });
  });

  it("opens on the current day, steps back to Day 1 and stops there, and steps forward to the current day and stops", async () => {
    await render();
    expect(heading()).toBe("Day 4");
    expect((button("Next day") as HTMLButtonElement).disabled).toBe(true);
    expect((button("Previous day") as HTMLButtonElement).disabled).toBe(false);
    await step("Previous day");
    expect(heading()).toBe("Day 3");
    expect(host.querySelector(".scan-strip-count")!.textContent).toBe("1 of 4 pages marked");
    expect(button("Page 7, marked")).toBeDefined(); expect(button("Page 6, still to scan")).toBeDefined();
    expect(text()).not.toContain("Next: ");
    await step("Previous day"); await step("Previous day");
    expect(heading()).toContain("Day 1");
    expect(host.querySelector(".scan-strip-count")!.textContent).toBe("2 of 2 pages marked");
    expect((button("Previous day") as HTMLButtonElement).disabled).toBe(true);
    await step("Previous day");
    expect(heading()).toContain("Day 1");
    await step("Next day"); expect(heading()).toBe("Day 2");
    await step("Next day"); await step("Next day"); expect(heading()).toBe("Day 4");
    expect((button("Next day") as HTMLButtonElement).disabled).toBe(true);
  });

  const gaps = () => [...host.querySelectorAll<HTMLButtonElement>(".scan-gaps li button")];
  const gapTexts = () => gaps().map((b) => b.textContent);

  it("lists the earlier pages with no photo by day, opens that day, and drops a page once it is scanned", async () => {
    scanned = ["p6"];
    await render();
    expect(host.querySelector(".scan-gaps h2")!.textContent).toBe("Earlier pages still to scan");
    expect(host.querySelector(".scan-gaps .scan-count")!.textContent).toBe("6 pages");
    expect(gapTexts()).toEqual(["Day 2Pages 3, 4 and 5›", "Day 3Pages 8 and 9›", "Day 4Page 10›"]);
    await act(async () => gaps()[0].click());
    expect(heading()).toBe("Day 2");
    expect(document.activeElement).toBe(host.querySelector(".scan-strip h2"));
    await act(async () => gaps()[1].click());
    expect(heading()).toBe("Day 3");
    expect((button("Page 6, already scanned") as HTMLButtonElement).disabled).toBe(true);
    const opened = vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
    await act(async () => button("Page 8, still to scan")!.click());
    expect(opened).toHaveBeenCalledOnce();
    await act(async () => button("Done")!.click()); await settle();
    expect(heading()).toBe("Day 3");
    await act(async () => gaps()[2].click());
    expect(heading()).toBe("Day 4");
    await choose("library", "p10.jpg");
    expect(gapTexts()).toEqual(["Day 2Pages 3, 4 and 5›", "Day 3Pages 8 and 9›"]);
  });

  it("shows the list on a new phone when every earlier photo is gone, instead of the first-time screen", async () => {
    localStorage.removeItem("unica.scan-tips.v1:parent"); photos.clear(); scanned = ["p1", "p2", "p7"];
    await render();
    expect(gapTexts()).toEqual(["Day 2Pages 3, 4 and 5›", "Day 3Page 6›"]);
  });

  it("does not guess at earlier pages when older scans could not be read, and keeps siblings apart", async () => {
    scanned = null;
    await render();
    expect(host.querySelector(".scan-gaps")).toBeNull();
    await act(async () => root.unmount()); root = createRoot(host);
    scanned = []; kids = [{ id: "child", first_name: "Leah" }, { id: "other", first_name: "Sam" }];
    await render();
    expect(gaps()).toHaveLength(3);
    const pick = host.querySelector<HTMLSelectElement>(".scan-child select")!;
    await act(async () => { pick.value = "other"; pick.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    expect(host.querySelector(".scan-gaps")).toBeNull();
  });

  it("says a listed page may be in a photo that has no page yet, while it uploads or our team checks it", async () => {
    const note = "Some photos are not matched to a page yet. They may be on this list.";
    scanned = []; reviewOffers = [{ photo_id: "unknown", page_number: null, requested: false, placed: false }];
    const gate = Promise.withResolvers<void>(); putGate = gate.promise;
    await render();
    expect(text()).not.toContain(note);
    await choose("library", "p10.jpg");
    expect(text()).toContain(note);
    await act(async () => gate.resolve()); await settle();
    expect(text()).not.toContain(note);
    reviewOffers = [{ photo_id: "unknown", page_number: null, requested: true, placed: false }];
    await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(text()).toContain(note);
  });

  it("opens an earlier day's page results from its tile", async () => {
    await render();
    await step("Previous day");
    await act(async () => button("Page 7, marked")!.click()); await settle();
    expect(document.querySelector('.scan-sheet a[href="/account/scan/results/d3"]')?.textContent).toBe("View page results");
  });

  it("updates a visible thumbnail when checks are off and opens the right photo", async () => {
    checks = false;
    markingOn = false;
    const delayed = Promise.withResolvers<void>();
    const server = global.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path.endsWith("/d1b/image?size=thumb")) await delayed.promise;
      return server(path, init);
    });
    await render();
    const opener = button("Page 2: Saved")!;
    expect(button("Page 1: Saved")!.querySelector("img")).not.toBeNull();
    expect(opener.querySelector("img")).toBeNull();
    await act(async () => delayed.resolve());
    expect(opener.querySelector("img")?.getAttribute("src")).toBe("blob:photo");
    await act(async () => opener.click());
    expect(calls.filter((c) => c.endsWith("/image"))).toEqual(["GET /api/account/scans/d1b/image"]);
    await act(async () => host.querySelector<HTMLButtonElement>(".scan-sheet-x")!.click());
    expect(document.activeElement).toBe(opener);
  });

  it("gives the arrows their accessible labels", async () => {
    await render();
    await step("Previous day"); expect(heading()).toBe("Day 3");
    expect(button("Previous day")!.getAttribute("aria-label")).toBe("Previous day");
    expect(button("Next day")!.getAttribute("aria-label")).toBe("Next day");
  });
});

it("shows no See all pages link while marking is closed, as the Workbooks page has no history then", async () => {
  await render();
  expect(text()).not.toContain("See all pages");
});

it("makes the capture screen full screen only while it is open (#915)", async () => {
  await render();
  const html = document.documentElement;
  expect(html.classList.contains(CAPTURE_CLASS)).toBe(false);
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  expect(html.classList.contains(CAPTURE_CLASS)).toBe(true);
  await act(async () => button("Done")!.click()); await settle();
  expect(html.classList.contains(CAPTURE_CLASS)).toBe(false);
});

const onHome = () => !text().includes("Take a photo of the first page.") && button("Take photos") !== undefined && !document.documentElement.classList.contains(CAPTURE_CLASS);

it("goes straight home when the camera is cancelled before the first photo: the cancel event (#915)", async () => {
  await render();
  const camera = host.querySelector<HTMLInputElement>("input[capture]")!;
  vi.spyOn(camera, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  expect(text()).toContain("Take a photo of the first page.");
  await act(async () => { camera.dispatchEvent(new Event("cancel")); }); await settle();
  expect(onHome()).toBe(true);
});

it("goes straight home when the phone's photos close with no file and the browser sends no cancel: the focus return (#915)", async () => {
  const restore = withoutCancel();
  onTestFinished(restore);
  await render();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  vi.spyOn(host.querySelector<HTMLInputElement>("input[multiple]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  await act(async () => button("Upload existing photos")!.click());
  await act(async () => { window.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, PICK_RETURN_MS + 100)); }); await settle();
  expect(text()).toContain("Take a photo of the first page.");
  await act(async () => { window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, PICK_RETURN_MS + 100)); }); await settle();
  expect(onHome()).toBe(true);
});

it("keeps the capture screen when a photo arrives after the focus return, and when a later pick is cancelled (#915)", async () => {
  await render();
  const camera = host.querySelector<HTMLInputElement>("input[capture]")!;
  vi.spyOn(camera, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  await act(async () => { window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); });
  await choose("camera", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, PICK_RETURN_MS + 100)); }); await settle();
  expect(text()).toContain("1 photo taken");
  await act(async () => button("Take next page")!.click());
  await act(async () => { camera.dispatchEvent(new Event("cancel")); }); await settle();
  expect(text()).toContain("1 photo taken");
  expect(document.documentElement.classList.contains(CAPTURE_CLASS)).toBe(true);
});

it("shows the photos taken as a calm tray: a count, a thumbnail each, sending then added, and no large card (#915, 2026-11-14)", async () => {
  let open!: () => void;
  await render();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  expect(text()).toContain("Take a photo of the first page.");
  await choose("camera", "p10.jpg");
  expect(text()).toContain("Day 4, 1 of 4");
  expect(text()).toContain("1 photo taken");
  expect(text()).toContain("Take the next page, or tap Done when you've finished.");
  putGate = new Promise<void>((resolve) => { open = resolve; });
  await choose("camera", "p11.jpg");
  expect(host.querySelector('[aria-label="Photo 2, sending"] .scan-spin')).not.toBeNull();
  await act(async () => { open(); }); await settle();
  putGate = null;
  await choose("camera", "p12.jpg");
  expect(text()).toContain("3 photos taken");
  expect(text()).toContain("Day 4, 3 of 4");
  const shots = [...host.querySelectorAll(".scan-shots li")];
  expect(shots.map((li) => li.querySelector("[role=img]")?.getAttribute("aria-label"))).toEqual(["Photo 1, added", "Photo 2, added", "Photo 3, added"]);
  expect(shots.every((li) => li.querySelector("button") === null)).toBe(true);
  expect(host.querySelector(".scan-tray-card, .scan-tray-ph")).toBeNull();
  expect(button("Take next page")?.textContent).toContain("Take next page");
  expect(button("Upload existing photos")?.hasAttribute("aria-label")).toBe(false);
});

it("marks a photo a check has already refused while capturing, with Retake on it, and leaves the good ones alone", async () => {
  await render();
  const taken = vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  await choose("camera", "two-p12.jpg");
  await choose("camera", "junk.jpg");
  await choose("camera", "p10.jpg");
  await settle();
  expect([...photos.values()].find((p) => p.pageId === "p12")?.check).toBe("refused");
  const tray = host.querySelector(".scan-tray")!.textContent ?? "";
  expect(tray).toContain("3 photos taken");
  expect(tray).toContain("Retake the marked photo now. Or tap Done to retake it later or get help.");
  expect(tray).not.toContain(refusalCopy("ambiguous-page").action);
  expect(host.querySelector(".scan-need")).toBeNull();
  const labels = [...host.querySelectorAll(".scan-shots [role=img]")].map((e) => e.getAttribute("aria-label"));
  expect(labels[0]).toMatch(/^Photo 1, needs another photo/); expect(labels[1]).toMatch(/^Photo 2, needs another photo/); expect(labels[2]).toBe("Photo 3, added");
  expect(host.querySelector(".sr-only[aria-live]")?.textContent).toBe("Photo 3 added");
  const before = taken.mock.calls.length;
  await act(async () => host.querySelector<HTMLButtonElement>(".scan-shots li.is-retake .scan-shot-fix")!.click());
  expect(taken).toHaveBeenCalledTimes(before + 1);
  expect(button("Done")).toBeDefined();
});

it("after Done, puts the refused page in the retake card at the top and starts the Undo for the page that passed (#915, 2026-11-14)", async () => {
  await render();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  await choose("camera", "p10.jpg");
  await choose("camera", "two-p12.jpg");
  await settle();
  expect(host.querySelector(".scan-need")).toBeNull();
  await act(async () => button("Done")!.click()); await settle();
  const need = host.querySelector(".scan-need")!, strip = host.querySelector(".scan-strip")!;
  expect(need.textContent).toContain("1 page needs another photo");
  expect(need.textContent).toContain("Page 12");
  expect(need.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.querySelector(".scan-dock-row button")?.textContent).toBe("Retake page 12");
  expect(text()).toContain("1 page sends for marking in a moment");
  expect(button("Undo")).toBeDefined();
});

it("a check that ends after Done moves its page into the retake card, with no reload (#915, 2026-11-14)", async () => {
  const server = global.fetch;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.endsWith("/preview") && init?.method === "POST" && [...photos.values()].find((p) => path.includes(p.id))?.two) await gate;
    return server(path, init);
  });
  await render();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  await choose("camera", "p10.jpg");
  await choose("camera", "two-p12.jpg");
  await act(async () => button("Done")!.click()); await settle();
  expect(button("Page 12, checking")).toBeDefined();
  expect(host.querySelector(".scan-need")).toBeNull();
  await act(async () => { finish(); }); await settle();
  expect(host.querySelector(".scan-need")?.textContent).toContain("Page 12");
  expect(button("Page 12, needs another photo")).toBeDefined();
  expect(host.querySelector(".scan-dock-row button")?.textContent).toBe("Retake page 12");
});

it("files photos taken in any order on their own pages (#915, 2026-11-14)", async () => {
  await render();
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
  await choose("camera", "p13.jpg");
  await choose("camera", "p10.jpg");
  await choose("camera", "p12.jpg");
  await act(async () => button("Done")!.click()); await settle();
  expect(button("Page 10, ready, not sent yet")).toBeDefined();
  expect(button("Page 11, still to scan")).toBeDefined();
  expect(button("Page 12, ready, not sent yet")).toBeDefined();
  expect(button("Page 13, ready, not sent yet")).toBeDefined();
  expect(Object.fromEntries([...photos.values()].map((p) => [p.pageId, p.pageNumber]))).toEqual({ p10: 10, p12: 12, p13: 13 });
});

const openCapture = async () => {
  vi.spyOn(host.querySelector<HTMLInputElement>("input[capture]")!, "click").mockImplementation(() => {});
  vi.spyOn(host.querySelector<HTMLInputElement>("input[multiple]")!, "click").mockImplementation(() => {});
  await act(async () => button("Take photos")!.click());
};
const pickerAway = async (ms: number) => { await act(async () => { window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, ms)); }); await settle(); };

it("a slow first photo never closes capture where the input has a cancel event: no timer (#915)", async () => {
  await render();
  await openCapture();
  await pickerAway(PICK_RETURN_MS + 300);
  expect(text()).toContain("Take a photo of the first page.");
  await choose("camera", "p10.jpg");
  expect(text()).toContain("1 photo taken");
  expect(document.documentElement.classList.contains(CAPTURE_CLASS)).toBe(true);
});

it("a first photo that arrives after 1.2 s opens the capture screen again, with nothing sent meanwhile (#915)", async () => {
  onTestFinished(withoutCancel());
  undoMs = 5;
  await render();
  await openCapture();
  await pickerAway(PICK_RETURN_MS + 300);
  expect(onHome()).toBe(true);
  await choose("camera", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); }); await settle();
  expect(text()).toContain("1 photo taken");
  expect(document.documentElement.classList.contains(CAPTURE_CLASS)).toBe(true);
  expect(calls.some((c) => c === "POST /api/account/scans/send")).toBe(false);
  await act(async () => button("Done")!.click()); await settle();
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); }); await settle();
  expect(calls.some((c) => c === "POST /api/account/scans/send")).toBe(true);
});

it("Back while capturing closes the capture screen and stays on Scan pages; Done takes back only its own entry (#915)", async () => {
  await render();
  const back = vi.spyOn(history, "back").mockImplementation(() => {});
  await openCapture();
  expect((history.state as Record<string, unknown> | null)?.[CAPTURE_ENTRY]).toBe(true);
  await act(async () => { history.replaceState(null, ""); window.dispatchEvent(new PopStateEvent("popstate", { state: null })); }); await settle();
  expect(onHome()).toBe(true);
  expect(back).not.toHaveBeenCalled();
  await openCapture();
  await act(async () => button("Done")!.click()); await settle();
  expect(back).toHaveBeenCalledOnce();
  await openCapture();
  history.replaceState(null, "");
  await act(async () => button("Close the camera")!.click()); await settle();
  expect(back).toHaveBeenCalledOnce();
});

it("moves focus to the capture screen's close button, and back to the button that opened it when it closes (#915)", async () => {
  await render();
  vi.spyOn(history, "back").mockImplementation(() => {});
  await openCapture(); await settle();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Close the camera");
  await act(async () => button("Done")!.click()); await settle();
  expect(document.activeElement?.textContent).toBe("Take photos");
});

it("keeps one live line across the first photo, and says each photo is added (#915)", async () => {
  await render();
  await openCapture();
  const live = host.querySelector(".scan-tray .sr-only[aria-live]")!;
  expect(live.getAttribute("aria-live")).toBe("polite");
  await choose("camera", "two-p12.jpg");
  expect(live.isConnected).toBe(true);
  expect(live.textContent).toBe("Photo 1 added");
  await choose("camera", "p11.jpg");
  expect(host.querySelector(".scan-tray .sr-only[aria-live]")).toBe(live);
  expect(live.textContent).toBe("Photo 2 added");
});

it("says on its thumbnail at once when a photo cannot be sent, and offers Choose another photo for a chosen photo (#915)", async () => {
  await render();
  await openCapture();
  const library = host.querySelector<HTMLInputElement>("input[multiple]")!;
  const opened = vi.mocked(library.click);
  context.prepare = async () => { throw new Error("size"); };
  await choose("library", "p10.jpg");
  const shot = host.querySelector(".scan-shots li")!;
  expect(shot.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("Photo 1, too large");
  expect(shot.textContent).toContain("Too large");
  expect(host.querySelector(".sr-only[aria-live]")?.textContent).toBe(`Photo 1: ${refusalCopy("size").title}`);
  opened.mockClear();
  await act(async () => button("Choose another photo")!.click());
  expect(opened).toHaveBeenCalledOnce();
  context.prepare = null;
  await choose("library", "p10.jpg");
  expect([...host.querySelectorAll(".scan-shots [role=img]")].map((e) => e.getAttribute("aria-label"))).toEqual(["Photo 1, added"]);
});

it.each(["automatic", "review on first check", "review at send"])("checks a sibling's page separately before sending it with this child's pages (%s)", async (review) => {
  undoMs = 30;
  const server = global.fetch;
  const sends: string[][] = [], sibling = new Set<string>();
  let previews = 0;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const id = /\/api\/account\/scans\/([^/?]+)/.exec(path)?.[1];
    if (id && sibling.has(id) && path.endsWith("/preview")) {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      previews++;
      const original = review === "review on first check" || (review === "review at send" && previews > 1);
      return Response.json({ preview: { status: "ready", original }, photoCheck: null });
    }
    if (path === "/api/account/scans/send") { const ids = JSON.parse(String(init!.body)).ids; sends.push(ids); calls.push("POST /api/account/scans/send"); return Response.json({ sent: ids, marking: 0 }); }
    const response = await server(path, init);
    if (init?.method === "PUT" && filedTo) sibling.add(id!);
    return response;
  });
  await render();
  filedTo = { child_id: "sibling", child: "Aisha" };
  await choose("library", "p12.jpg");
  filedTo = null;
  await choose("library", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 120)); }); await settle();
  const [aisha] = [...sibling];
  expect(calls).toContain(`POST /api/account/scans/${aisha}/preview`);
  const own = [...photos.values()].find((p) => p.pageId === "p10")!.id;
  expect(sends.flat()).toContain(own);
  if (review === "automatic") {
    expect(sends.flat()).toContain(aisha);
  } else {
    expect(sends.flat()).not.toContain(aisha);
    expect(text()).toContain("Open Aisha's pages to send page 12 for team review.");
    if (review === "review on first check") expect(holds.some((h) => h.ids.includes(aisha))).toBe(false);
    else expect(holds).toContainEqual({ ids: [aisha], release: true });
  }
});

it("keeps the Undo's hold on the server, lets it go on Undo, and asks for due pages on the first load (#3)", async () => {
  undoMs = 5_000;
  await render();
  expect(calls.filter((c) => c.startsWith("GET /api/account/scans?child=child"))[0]).toBe("GET /api/account/scans?child=child&due=1");
  expect(calls.filter((c) => c.includes("due=1"))).toHaveLength(1);
  await choose("library", "p10.jpg");
  const id = [...photos.keys()][0];
  expect(holds).toEqual([{ ids: [id], seconds: 5 }]);
  await act(async () => button("Undo")!.click()); await settle();
  expect(holds[1]).toEqual({ ids: [id], undo: true });
  expect(text()).toContain("Not sent. The page waits here.");
});

it("gives each page its own Undo wait: a newer page does not hold back an older one (#3)", async () => {
  const sent = () => [...photos.values()].filter((p) => p.sentAt).map((p) => p.pageId).sort();
  const untilSent = (count: number) => vi.waitFor(async () => { await act(async () => {}); expect(sent()).toHaveLength(count); }, { timeout: 8_000, interval: 20 });
  undoMs = 2_000;
  await render();
  await choose("library", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 1_000)); });
  await choose("library", "p11.jpg");
  await untilSent(1);
  expect(sent()).toEqual(["p10"]);
  expect(text()).toContain("1 page sends for marking in a moment");
  await untilSent(2);
  expect(sent()).toEqual(["p10", "p11"]);
}, 15_000);

it("asks before the page closes while a photo is still queued on the phone, and not after (#3)", async () => {
  let open!: () => void;
  putGate = new Promise((r) => { open = r; });
  await render();
  await choose("camera", "p10.jpg");
  const asked = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(asked);
  expect(asked.defaultPrevented).toBe(true);
  putGate = null; open(); await settle();
  const later = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(later);
  expect(later.defaultPrevented).toBe(false);
});

it("shows a duplicate as information that clears itself, outside the pages that need another photo (#4)", async () => {
  duplicateMs = 80;
  await render();
  await choose("library", "p10.jpg");
  photos.get([...photos.keys()][0])!.sentAt = "2026-11-05T12:00:00Z";
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await dispatchFiles("library", "again-p10.jpg");
    await act(async () => { await vi.advanceTimersByTimeAsync(UPLOAD_MS); });
    expect(text()).toContain("Page 10 is already scanned.");
    expect(text()).not.toMatch(/need(s)? another photo/);
    expect(button("Use this new photo instead")).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(duplicateMs - 1); });
    expect(text()).toContain("Page 10 is already scanned.");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(text()).not.toContain("already scanned");
  } finally {
    vi.useRealTimers();
  }
});

it("offers Use this new photo instead for a ready photo not sent, and the new photo replaces it (#4)", async () => {
  await render();
  await choose("library", "p10.jpg");
  const first = [...photos.keys()][0];
  await choose("library", "better-p10.jpg");
  expect(text()).toContain("Page 10 is already scanned.");
  await act(async () => button("Use this new photo instead")!.click()); await settle();
  expect(calls.some((c) => c.startsWith("PUT ") && c.endsWith(`?replace=${first}`))).toBe(true);
  expect(context.encodings).toEqual([2800, 2800]);
  expect(photos.has(first)).toBe(false);
  expect([...photos.values()].map((p) => p.pageId)).toEqual(["p10"]);
  expect(text()).not.toContain("already scanned");
});

it("sends an upload again when the server says it never arrived, never saying it cannot open the photo (#5)", async () => {
  const server = global.fetch;
  let lost = true;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const id = /\/api\/account\/scans\/([^/?]+)/.exec(path)?.[1];
    if (init?.method === "PUT" && lost) { lost = false; calls.push(`PUT ${path}`); throw new TypeError("the connection dropped"); }
    if ((init?.method ?? "GET") === "GET" && id && !photos.has(id) && !path.endsWith("/image") && !path.endsWith("/preview")) return Response.json({ photo: { id, state: "reserved" } });
    return server(path, init);
  });
  await render();
  await choose("library", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 3500)); }); await settle();
  expect(calls.filter((c) => c.startsWith("PUT "))).toHaveLength(2);
  expect(text()).not.toContain(refusalCopy("image").title);
  expect([...photos.values()].map((p) => p.pageId)).toEqual(["p10"]);
});

it("after one timeout, sends the photo again encoded smaller (#5)", async () => {
  const server = global.fetch;
  const controllers: AbortController[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { const c = new AbortController(); controllers.push(c); return c.signal; });
  let timedOut = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const id = /\/api\/account\/scans\/([^/?]+)/.exec(path)?.[1];
    if (init?.method === "PUT" && !timedOut) { timedOut = true; calls.push(`PUT ${path}`); controllers.find((c) => c.signal === init.signal)!.abort(); throw new DOMException("timed out", "TimeoutError"); }
    if ((init?.method ?? "GET") === "GET" && id && !photos.has(id) && !path.endsWith("/image") && !path.endsWith("/preview")) return Response.json({ photo: { id, state: "reserved" } });
    return server(path, init);
  });
  await render();
  await choose("library", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 3500)); }); await settle();
  expect(context.encodings).toEqual([2800, 2000]);
  expect([...photos.values()].map((p) => p.pageId)).toEqual(["p10"]);
});

it("reuses the smaller JPEG when a timeout and lost status replies force a fresh retry", async () => {
  const server = global.fetch;
  const original = new Blob(["original"]), smaller = new Blob(["p10.jpg"]);
  context.prepare = async () => context.encodings.length === 1 ? original : smaller;
  const puts: RequestInit["body"][] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      puts.push(init.body);
      if (puts.length === 1) return Response.json({ error: "timeout" }, { status: 408 });
    }
    return server(path, init);
  });
  loseStatus = true;
  await render();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await dispatchFiles("library", "p10.jpg");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    loseStatus = false;
    await act(async () => button("Try again")!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(UPLOAD_MS); });
    expect(context.encodings).toEqual([2800, 2000]);
    expect(puts).toHaveLength(2);
    expect(puts[0]).toBe(original);
    expect(puts[1]).toBe(smaller);
    expect(photos.size).toBe(1);
  } finally { vi.useRealTimers(); }
});

it("keeps the photo with Try again when a limit refused it, as the refusal is not about the photo (#5)", async () => {
  const server = global.fetch;
  let limited = true;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path === "/api/account/scans" && init?.method === "POST" && limited) { calls.push("POST /api/account/scans"); return Response.json({ error: "quota" }, { status: 429 }); }
    return server(path, init);
  });
  await render();
  await choose("library", "p10.jpg");
  expect(text()).toContain(refusalCopy("quota").short);
  limited = false;
  await act(async () => button("Try again")!.click()); await settle();
  expect(context.encodings).toEqual([2800]);
  expect([...photos.values()].map((p) => p.pageId)).toEqual(["p10"]);
});

it("retakes a camera shot with the camera, never the phone's photos (#6)", async () => {
  await render();
  await openCapture();
  const camera = host.querySelector<HTMLInputElement>("input[capture]")!, library = host.querySelector<HTMLInputElement>("input[multiple]")!;
  context.prepare = async () => { throw new Error("size"); };
  await choose("camera", "p10.jpg");
  vi.mocked(camera.click).mockClear(); vi.mocked(library.click).mockClear();
  expect(button("Choose another photo")).toBeUndefined();
  await act(async () => button("Retake")!.click());
  expect(camera.click).toHaveBeenCalledOnce();
  expect(library.click).not.toHaveBeenCalled();
});

it("says a photo the phone could not encode is not sent, with Try again, never too large (#9)", async () => {
  context.prepare = async () => { throw new Error("unavailable"); };
  await render();
  await choose("library", "p10.jpg");
  expect(text()).not.toContain(refusalCopy("size").short);
  expect(text()).toContain(refusalCopy("unavailable").short);
  context.prepare = null;
  await act(async () => button("Try again")!.click()); await settle();
  expect([...photos.values()].map((p) => p.pageId)).toEqual(["p10"]);
});

it("tries Undo on the server again when it fails, so the page is never sent on its own (review of #981)", async () => {
  undoMs = 5_000;
  await render();
  await choose("library", "p10.jpg");
  const id = [...photos.keys()][0];
  holdFailures = 1;
  await act(async () => button("Undo")!.click());
  await act(async () => { await new Promise((r) => setTimeout(r, 1100)); }); await settle();
  expect(holds.filter((h) => h.undo)).toEqual([{ ids: [id], undo: true }]);
  expect(text()).toContain("Not sent. The page waits here.");
});

it("says a page was already sent when Undo comes too late for it on the server (review of #981)", async () => {
  undoMs = 5_000;
  await render();
  await choose("library", "p10.jpg");
  photos.get([...photos.keys()][0])!.sentAt = "2026-11-14T10:00:00Z";
  await act(async () => button("Undo")!.click()); await settle();
  expect(text()).toContain("Page 10 was already sent for marking.");
  expect(text()).not.toContain("Not sent.");
});

it("renews the server's capture hold while the capture screen stays open (review of #981)", async () => {
  undoMs = 5_000; captureRenewMs = 40;
  await render();
  await choose("library", "p10.jpg");
  const id = [...photos.keys()][0];
  await openCapture();
  await act(async () => { await new Promise((r) => setTimeout(r, 150)); }); await settle();
  expect(holds.filter((h) => h.seconds === 600 && h.ids.includes(id)).length).toBeGreaterThanOrEqual(2);
});

it("lets go of the old photo's server hold when the parent uses the new photo instead (review of #981)", async () => {
  await render();
  await choose("library", "p10.jpg");
  const first = [...photos.keys()][0];
  await choose("library", "better-p10.jpg");
  await act(async () => button("Use this new photo instead")!.click()); await settle();
  expect(holds).toContainEqual({ ids: [first], release: true });
});

it("lets go of the server hold of a page the phone drops because its check could not be read (review of #981)", async () => {
  undoMs = 5;
  const server = global.fetch;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.endsWith("/preview") && (init?.method ?? "GET") === "GET") return Response.json({ error: "unavailable" }, { status: 503 });
    return server(path, init);
  });
  await render();
  await choose("library", "p10.jpg");
  await act(async () => { await new Promise((r) => setTimeout(r, 60)); }); await settle();
  const id = [...photos.keys()][0];
  expect(holds).toContainEqual({ ids: [id], release: true });
  expect(calls).not.toContain("POST /api/account/scans/send");
});

it("shows a retake checking on its tile and card without a gap from upload through listing to verdict", async () => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  let releasePut!: () => void, releaseList!: () => void, releaseCheck!: () => void;
  putGate = new Promise<void>((r) => { releasePut = r; });
  const listGate = new Promise<void>((r) => { releaseList = r; });
  const checkGate = new Promise<void>((r) => { releaseCheck = r; });
  onTestFinished(() => { releasePut(); releaseList(); releaseCheck(); });
  const server = global.fetch;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/account/scans?child=") && !photos.has("old")) await listGate;
    if (path.endsWith("/preview")) await checkGate;
    return server(path, init);
  });
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  const checking = () => {
    expect(host.querySelector(".scan-need")?.textContent).toContain("Checking page 11…");
    const tile = button("Checking page 11…");
    expect(tile).toBeDefined();
    expect(tile!.querySelector(".scan-spin")).not.toBeNull();
    expect(host.querySelector(".scan-need .scan-spin")).not.toBeNull();
    expect(text()).not.toContain("Hold closer");
    expect(host.querySelector(".scan-need h2")?.textContent).toBe("Checking your new photo of page 11…");
    expect(host.querySelector('.scan-need[aria-label*="another photo"]')).toBeNull();
    expect(text()).not.toContain("1 page needs another photo");
  };
  checking();
  await act(async () => releasePut()); await settle();
  checking();
  await act(async () => releaseList()); await settle();
  checking();
  await act(async () => releaseCheck()); await settle();
  expect(host.querySelector(".scan-need")).toBeNull();
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
});

it("names the real page when a retake turns out to be a different page", async () => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p12.jpg");
  expect(text()).toContain("This photo is page 12, Day 4. It did not replace page 11, Day 4. Take another photo of page 11.");
  expect(button("Page 12, ready, not sent yet")).toBeDefined();
  expect(photos.get("old")?.pageId).toBe("p11");
});

it("keeps a failed retake upload on its page with Retry", async () => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  context.prepare = async () => { throw new Error("unavailable"); };
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  expect(host.querySelector(".scan-need")?.textContent).toContain("Page 11, Day 4");
  expect(text()).toContain("We could not send this photo.");
  expect(button("Retry")).toBeDefined();
  context.prepare = null;
  await act(async () => button("Retry")!.click()); await settle();
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
  expect(host.querySelector(".scan-need")).toBeNull();
});

it("shows a failed retake check with Retry and recovers the same photo", async () => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  const server = global.fetch;
  let fail = true;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => path.endsWith("/preview") && fail ? Response.json({ error: "unavailable" }, { status: 503 }) : server(path, init));
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  expect(host.querySelector(".scan-need")?.textContent).toContain("We couldn't check this page right now.");
  expect(button("Retry")).toBeDefined();
  const admissions = admitted.length;
  fail = false;
  await act(async () => button("Retry")!.click()); await settle();
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
  expect(admitted).toHaveLength(admissions);
});

it.each(["done", "team"])("polls automatic marks quickly, then stops or slows for %s", async (end) => {
  markingOn = true;
  seed("sent", "p11", { sentAt: new Date().toISOString(), marks: null });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  await render();
  const reads = () => calls.filter((c) => c.startsWith("GET /api/account/scans?child=")).length;
  try {
    const initial = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(reads()).toBe(initial + 1);
    photos.get("sent")!.marks = { right: 4, scored: 4, total: 5, waiting: end === "done" ? 0 : 1, toPractise: 0, complete: end === "done", automaticPending: 0 };
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    const finished = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(reads()).toBe(finished);
    if (end === "team") {
      photos.get("sent")!.marks = { right: 5, scored: 5, total: 5, waiting: 0, toPractise: 0, complete: true, automaticPending: 0 };
      await act(async () => { await vi.advanceTimersByTimeAsync(24_000); });
      expect(reads()).toBe(finished + 1);
      expect(text()).toContain("Day 4");
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(reads()).toBe(finished + 1);
    }
    const beforeVisibility = reads();
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(reads()).toBe(beforeVisibility + 1);
  } finally { vi.useRealTimers(); }
});

it("keeps only one polling read in flight when a listing takes longer than 2 s", async () => {
  markingOn = true;
  seed("sent", "p11", { sentAt: new Date().toISOString(), marks: null });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  await render();
  const server = global.fetch;
  let release!: () => void, reads = 0;
  const gate = new Promise<void>((r) => { release = r; });
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/account/scans?child=")) { reads++; await gate; }
    return server(path, init);
  });
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    expect(reads).toBe(1);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(reads).toBe(1);
    await act(async () => release());
    expect(reads).toBe(2);
  } finally { release(); vi.useRealTimers(); }
});

it.each([null, "blurry"] as const)("keeps a retake checking through null, pending and the %s blur verdict", async (problem) => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  const server = global.fetch;
  let phase: "unclaimed" | "pending" | "done" = "unclaimed";
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const response = await server(path, init);
    if (!path.startsWith("/api/account/scans?child=")) return response;
    const data = await response.json();
    data.photos = data.photos.map((p: Photo) => ({ ...p, photoCheckRequired: true, photoCheck: phase === "unclaimed" ? null : phase === "pending" ? { state: "pending" } : { state: "done", problem } }));
    return Response.json(data);
  });
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  expect(host.querySelector(".scan-need")?.textContent).toContain("Checking page 11…");
  expect(button("Checking page 11…")).toBeDefined();
  expect(button("Undo")).toBeUndefined();
  phase = "pending";
  await act(async () => document.dispatchEvent(new Event("visibilitychange"))); await settle();
  expect(host.querySelector(".scan-need h2")?.textContent).toBe("Checking your new photo of page 11…");
  expect(button("Undo")).toBeUndefined();
  phase = "done";
  await act(async () => document.dispatchEvent(new Event("visibilitychange"))); await settle();
  if (problem) {
    expect(text()).toContain("The photo is blurry.");
    expect(button("Send anyway")).toBeDefined();
    expect(calls).not.toContain("POST /api/account/scans/send");
    return;
  }
  expect(host.querySelector(".scan-need")).toBeNull();
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
  expect(button("Undo")).toBeDefined();
});

it("keeps the replacement visible when its listing fails, with a refresh Retry", async () => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  listDown = true;
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  expect(host.querySelector(".scan-need")?.textContent).toContain("Checking page 11…");
  expect(text()).toContain("We could not refresh the photos.");
  listDown = false;
  await act(async () => button("Retry")!.click()); await settle();
  expect(host.querySelector(".scan-need")).toBeNull();
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
});

it("keeps the card on the retake just picked when other refused pages still wait", async () => {
  seed("first", "p11", { check: "refused", reason: "marks-missing" });
  seed("second", "p12", { check: "refused", reason: "corner-covered" });
  let release!: () => void;
  putGate = new Promise<void>((r) => { release = r; });
  onTestFinished(() => release());
  await render();
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  expect(host.querySelector(".scan-need")?.textContent).toContain("Checking page 11…");
  expect(button("Checking page 11…")).toBeDefined();
  expect(text()).not.toContain("2 pages need another photo");
  await act(async () => button("Next (1 of 2)")!.click());
  expect(host.querySelector(".scan-need h2")?.textContent).toBe("1 page needs another photo");
  await act(async () => release()); await settle();
});

it("bounds a stranded blur check, then retries the same photo with POST after its stale lease", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  const server = global.fetch;
  let done = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const response = await server(path, init);
    if (!path.startsWith("/api/account/scans?child=")) return response;
    const data = await response.json();
    data.photos = data.photos.map((p: Photo) => ({ ...p, photoCheckRequired: true, photoCheck: done ? { state: "done", problem: null } : { state: "pending" } }));
    return Response.json(data);
  });
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  const posts = () => calls.filter((c) => c.startsWith("POST ") && c.endsWith("/preview")).length;
  const before = posts();
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(host.querySelector(".scan-need")?.textContent).toContain("We couldn't check this page right now.");
    expect(button("Retry")).toBeDefined();
    expect(posts()).toBe(before);
    expect(button("Undo")).toBeUndefined();
    const savedIds = [...photos.keys()];
    done = true;
    await act(async () => button("Retry")!.click()); await settle();
    expect(posts()).toBe(before + 1);
    expect([...photos.keys()]).toEqual(savedIds);
    expect(button("Page 11, ready, not sent yet")).toBeDefined();
  } finally { vi.useRealTimers(); }
});

it("retires a timed-out replacement when its saved photo is retaken instead of retried", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  const server = global.fetch;
  let firstReplacement: string | undefined;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const response = await server(path, init);
    if (!path.startsWith("/api/account/scans?child=")) return response;
    const data = await response.json();
    firstReplacement ??= data.photos.find((photo: Photo) => photo.id !== "old")?.id;
    data.photos = data.photos.map((photo: Photo) => photo.id === firstReplacement
      ? { ...photo, photoCheckRequired: true, photoCheck: { state: "pending" } }
      : photo);
    return Response.json(data);
  });
  try {
    await act(async () => button("Retake page 11")!.click());
    await choose("camera", "p11.jpg");
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(button("Retry")).toBeDefined();
    expect(host.querySelector(".scan-need")?.textContent).toContain("We couldn't check this page right now.");
    await act(async () => button("Retake page 11")!.click());
    await choose("camera", "p11.jpg");
    expect(photos.has(firstReplacement!)).toBe(false);
    expect(admitted).toHaveLength(2);
    expect(button("Page 11, ready, not sent yet")).toBeDefined();
    expect(host.querySelector(".scan-need")).toBeNull();
    const reads = () => calls.filter((call) => call.startsWith("GET /api/account/scans?child=")).length;
    const finished = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
    expect(host.querySelector(".scan-need")).toBeNull();
    expect(reads()).toBe(finished);
  } finally { vi.useRealTimers(); }
});

it("retires a timed-out replacement when a duplicate is used instead, preserving other pages", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  const server = global.fetch;
  let firstReplacement: string | undefined;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const response = await server(path, init);
    if (!path.startsWith("/api/account/scans?child=")) return response;
    const data = await response.json();
    firstReplacement ??= data.photos.find((photo: Photo) => photo.id !== "old")?.id;
    data.photos = data.photos.map((photo: Photo) => photo.id === firstReplacement
      ? { ...photo, photoCheckRequired: true, photoCheck: { state: "pending" } }
      : photo);
    return Response.json(data);
  });
  try {
    await act(async () => button("Retake page 11")!.click());
    await choose("camera", "p11.jpg");
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(button("Retry")).toBeDefined();
    await choose("library", "p10.jpg");
    const otherPhoto = [...photos.values()].find((photo) => photo.pageId === "p10")!.id;
    await act(async () => button("Take photos")!.click());
    await choose("camera", "p11.jpg");
    await act(async () => button("Done")!.click()); await settle();
    expect(button("Use this new photo instead")).toBeDefined();
    await act(async () => button("Use this new photo instead")!.click()); await settle();
    expect(photos.has(firstReplacement!)).toBe(false);
    expect(photos.has(otherPhoto)).toBe(true);
    expect(button("Page 11, ready, not sent yet")).toBeDefined();
    expect(button("Page 10, ready, not sent yet")).toBeDefined();
    expect(host.querySelector(".scan-need")).toBeNull();
    expect(text()).not.toContain("already scanned");
    const reads = () => calls.filter((call) => call.startsWith("GET /api/account/scans?child=")).length;
    const finished = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
    expect(host.querySelector(".scan-need")).toBeNull();
    expect(reads()).toBe(finished);
  } finally { vi.useRealTimers(); }
});

it("backs off unchanged marks, pauses hidden and offline reads, and resets on progress and return", async () => {
  markingOn = true;
  seed("sent", "p11", { sentAt: new Date().toISOString(), marks: null });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  await render();
  const reads = () => calls.filter((c) => c.startsWith("GET /api/account/scans?child=")).length;
  try {
    const initial = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(3600_000); });
    expect(reads() - initial).toBeLessThan(140);
    expect(reads() - initial).toBeGreaterThan(110);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    const hidden = reads();
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(60_000); });
    expect(reads()).toBe(hidden);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(reads()).toBe(hidden + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(reads()).toBe(hidden + 2);
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    const offline = reads();
    await act(async () => { window.dispatchEvent(new Event("offline")); await vi.advanceTimersByTimeAsync(60_000); });
    expect(reads()).toBe(offline);
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    await act(async () => window.dispatchEvent(new Event("online")));
    expect(reads()).toBe(offline + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    photos.get("sent")!.marks = { right: 1, scored: 1, total: 5, waiting: 4, toPractise: 0, complete: false, automaticPending: 4 };
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    const progressed = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(reads()).toBe(progressed + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    let release!: () => void;
    putGate = new Promise<void>((resolve) => { release = resolve; });
    onTestFinished(() => release());
    await choose("library", "p12.jpg");
    const uploading = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(reads()).toBe(uploading + 1);
    await act(async () => release()); await settle();
  } finally {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    vi.useRealTimers();
  }
});

it("shows a check timeout as a failure with Retry instead of checking forever", async () => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  await render();
  const server = global.fetch;
  let timeout = true;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => path.endsWith("/preview") && timeout ? Response.json({ preview: { status: "refused", reason: "check-timeout", retryInMs: 0 } }) : server(path, init));
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p11.jpg");
  expect(host.querySelector(".scan-need")?.textContent).toContain("We couldn't check this page right now.");
  expect(button("Retry")).toBeDefined();
  timeout = false;
  await act(async () => button("Retry")!.click()); await settle();
  expect(button("Page 11, ready, not sent yet")).toBeDefined();
});

it("plainly names a different page even when that retake is a duplicate", async () => {
  seed("old", "p11", { check: "refused", reason: "marks-missing" });
  seed("kept", "p12");
  await render();
  await act(async () => button("Retake page 11")!.click());
  await choose("camera", "p12.jpg");
  expect(text()).toContain("This photo is page 12, which is already scanned. Take another photo of page 11.");
  expect(host.querySelector(".scan-need")).not.toBeNull();
  expect(photos.get("old")?.pageId).toBe("p11");
});

describe("help for a photo that does not work", () => {
  const ASK = "Ask our team for help", SEND = "Send it to our team", INSTEAD = "Use this new photo instead";
  type Offer = { photo_id: string; page_number: number | null; requested: boolean; placed: boolean; retake_of: string | null };
  let messages: { requestId: string; childId: string | null; text: string }[], messageStatus: number, reviewStatus: number, asks: string[];
  let refuse: ((name: string, id: string) => Record<string, unknown> | null) | null, down: boolean, hold: Promise<void> | null;
  beforeEach(() => {
    messages = []; messageStatus = 200; reviewStatus = 200; asks = []; refuse = null; down = false; hold = null;
    const backend = global.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path === "/api/account/feedback") {
        if (messageStatus === 200) messages.push(JSON.parse(String(init!.body)));
        return Response.json({ ok: messageStatus === 200 }, { status: messageStatus });
      }
      const review = /scans\/([^/]+)\/team-review$/.exec(path)?.[1];
      if (review) {
        asks.push(review);
        if (reviewStatus === 200) reviewOffers = (reviewOffers as Offer[]).map((o) => o.photo_id === review ? { ...o, requested: true } : o);
        return Response.json({}, { status: reviewStatus });
      }
      const upload = init?.method === "PUT" && /scans\/([^/?]+)/.exec(path)?.[1];
      const refusal = upload && refuse?.(await (init!.body as Blob).text(), upload);
      if (refusal) return Response.json(refusal, { status: 422 });
      const response = await backend(path, init);
      if (!path.startsWith("/api/account/scans?child=")) return response;
      if (down) return Response.json({ error: "unavailable" }, { status: 503 });
      await hold;
      return response;
    });
  });
  const kept = (photoId: string, pageNumber = 11, owner = "child") => ({ error: "flat", kept: { photoId, child: owner, pageId: owner === "child" ? `p${pageNumber}` : `${owner}-p${pageNumber}`, workbookId: owner === "child" ? "book" : "other-book", book: 1, pageNumber } });
  const flat = (name: string) => name.startsWith("flat") ? kept("old") : null;
  const offer = (photo_id: string, page_number: number | null, retake_of: string | null = null): Offer => ({ photo_id, page_number, requested: false, placed: false, retake_of });
  const cards = () => [...host.querySelectorAll(".scan-need")].map((c) => c.textContent ?? "");
  const count = (label: string) => buttons().filter((b) => b.textContent === label).length;
  const press = async (label: string) => { await act(async () => button(label)!.click()); await settle(); };
  const next = async () => press(buttons().find((b) => b.textContent?.startsWith("Next ("))!.textContent!);
  const showCard = async (title: string) => { for (let i = 0; i < 3 && !cards().some((c) => c.includes("another photo") && c.includes(title)); i++) await next(); };
  const poll = async () => { await act(async () => document.dispatchEvent(new Event("visibilitychange"))); await settle(); };
  const reload = async () => { await act(async () => root.unmount()); root = createRoot(host); await render(); };
  const retake = async (label: string, name: string) => {
    for (const input of host.querySelectorAll("input")) vi.spyOn(input, "click").mockImplementation(() => {});
    await act(async () => button(label)!.click());
    await choose("camera", name);
  };
  const refused = (id = "old", page = "p11") => seed(id, page, { check: "refused", reason: "corner-covered" });
  const blurry = () => seed("old", "p11", { check: "ready", photoCheckRequired: true, photoCheck: { state: "done", problem: "blurry" } } as Partial<Photo>);

  it("offers help on the first failed scan of a page, sends one message without a photo, and remembers it", async () => {
    await render();
    await choose("camera", "two-p11.jpg");
    expect(messages).toEqual([]);
    expect(cards()).toHaveLength(1);
    await press(ASK);
    expect(messages).toEqual([{ requestId: admitted[0], childId: "child", product: "marking", source: "/account/scan", text: "Page scanning help: Workbook 1, page 11. A photo of this page did not work. No photo was sent with this message." }]);
    expect(text()).toContain("We received your message about page 11. Our team will look into it. The message does not send your photo for marking. You can try another photo at any time.");
    expect(text()).not.toMatch(/don't need to|saved photo/);
    expect(button("Retake page 11")).toBeDefined();
    expect(text()).not.toContain("You can close this page.");
    await reload();
    expect(text()).toContain("We received your message about page 11.");
    expect(button(ASK)).toBeUndefined();
    expect(asks).toEqual([]);
  });

  it("offers help for the first photo it cannot identify, without naming a page or child or claiming the photo is kept", async () => {
    twoChildren();
    await render();
    await choose("library", "blur.jpg");
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: admitted[0], childId: null, text: "Page scanning help: a photo did not work, and we could not identify the page or the child. No photo was sent with this message." })]);
    expect(text()).toContain("We received your message about the photo we couldn't identify. Our team will look into it. The message does not send your photo for marking. You can try another photo at any time.");
    expect(text()).not.toMatch(/don't need to|saved photo/);
  });

  it("does not use the page the parent tapped when the retake cannot be read", async () => {
    twoChildren(); refused();
    await render();
    await retake("Retake page 11", "blur.jpg");
    expect(cards()).toHaveLength(1);
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: admitted[0], childId: null })]);
    expect(messages[0].text).not.toMatch(/page \d/);
    expect(photos.has("old")).toBe(true);
  });

  it.each(["unavailable", "daily", "quota"])("does not offer the team when the photo was not the problem (%s)", async (error) => {
    shortWaits();
    refuse = () => ({ error });
    await render();
    await choose("library", "p11.jpg");
    expect(cards()).toHaveLength(1);
    expect(button(ASK)).toBeUndefined();
  });

  it.each(["Retake page 11", "library", INSTEAD])("shows one card with help for the page when a new photo of a blurry page fails through %s", async (way) => {
    blurry();
    await render();
    expect(count(ASK)).toBe(1);
    if (way === INSTEAD) { await choose("library", "copy-p11.jpg"); refuse = () => kept("old"); await press(INSTEAD); }
    else { refuse = () => kept("old"); await (way === "library" ? choose("library", "p11.jpg") : retake(way, "p11.jpg")); }
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toContain("1 page needs another photo");
    expect(cards()[0]).toContain("Page 11, Day 4: Couldn't line up photo");
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: "old", childId: "child", text: expect.stringContaining("page 11.") })]);
    expect(photos.has("old")).toBe(true);
  });

  it("keeps a good saved photo ready to send when its replacement fails", async () => {
    seed("old", "p11");
    await render();
    await choose("library", "copy-p11.jpg");
    refuse = () => kept("old");
    await press(INSTEAD);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toContain("Page 11: Couldn't line up photo");
    expect(button("Page 11, ready, not sent yet")).toBeDefined();
    expect(count(ASK)).toBe(1);
    refuse = null;
    await retake("Choose another photo", "p11.jpg");
    expect(calls.filter((c) => c.startsWith("PUT")).at(-1)).toContain("?replace=old");
    expect(cards()).toEqual([]);
    expect(photos.has("old")).toBe(false);
  });

  it("does not carry the tapped page over to another page through Use this new photo instead", async () => {
    refused(); seed("twelve", "p12");
    await render();
    await retake("Retake page 11", "two-p12.jpg");
    await press(INSTEAD);
    await showCard("Page 12");
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ text: expect.stringContaining("page 12.") })]);
    await showCard("Page 11");
    expect(button("Retake page 11")).toBeDefined();
    expect(photos.has("old")).toBe(true);
  });

  it("asks about the page the server identified, not the page the parent tapped", async () => {
    refused(); refused("twelve", "p12");
    refuse = () => kept("twelve", 12);
    await render();
    await showCard("Page 11");
    await retake("Retake page 11", "p12.jpg");
    expect(text()).toContain("This photo is page 12. Take another photo of page 11.");
    expect(cards()[0]).toContain("2 pages need another photo");
    await showCard("Page 12");
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: "twelve", text: expect.stringContaining("page 12.") })]);
    await showCard("Page 11");
    expect(button(ASK)).toBeDefined();
  });

  it.each([false, true])("asks for the right child when the photo is a brother or sister's page (list failing: %s)", async (failing) => {
    twoChildren(); refused();
    refuse = (name) => name.startsWith("sams") ? kept("sams", 11, "other") : null;
    await render();
    down = failing;
    await retake("Retake page 11", "sams.jpg");
    expect(text()).toContain("This photo is page 11 in Sam's pages. Take another photo of page 11.");
    await showCard("Page 11, Sam");
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: "sams", childId: "other" })]);
    await retake("Retake", "blur.jpg");
    await showCard("Unknown page");
    await press(ASK);
    expect(messages[1]).toMatchObject({ requestId: admitted[1], childId: null });
    expect(messages[1].text).not.toMatch(/page \d/);
    await showCard("Page 11, Day 4");
    expect(button("Retake page 11")).toBeDefined();
  });

  it("keeps the brother or sister's failed photo when this child's own retake then fails too", async () => {
    twoChildren(); refused();
    refuse = (name) => name.startsWith("sams") ? kept("sams", 11, "other") : flat(name);
    await render();
    await retake("Retake page 11", "sams.jpg");
    await showCard("Page 11, Day 4");
    await retake("Retake page 11", "flat-1.jpg");
    expect(cards()[0]).toContain("2 pages need another photo");
    await showCard("Page 11, Sam");
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: "sams", childId: "other" })]);
  });

  it("does not reuse the receipt for an unidentified photo once a retake shows which page it is", async () => {
    seed("old", "p11", { check: "refused", reason: "qr-mismatch" }); refuse = flat;
    await render();
    await press(ASK);
    expect(messages[0]).toMatchObject({ childId: null, text: expect.not.stringMatching(/page \d/) });
    expect(text()).toContain("We received your message about the photo we couldn't identify.");
    await reload();
    expect(button(ASK)).toBeUndefined();
    await choose("library", "flat-1.jpg");
    expect(cards()[0]).toContain("Page 11");
    expect(text()).not.toContain("We received your message");
    await press(ASK);
    expect(messages[1]).toMatchObject({ requestId: "old", childId: "child", text: expect.stringContaining("page 11.") });
    expect(messages[0].requestId).not.toBe("old");
  });

  it("clears the failed replacement once the parent sends the photo we kept", async () => {
    seed("old", "p11");
    await render();
    await press("Undo");
    await choose("library", "copy-p11.jpg");
    refuse = () => kept("old");
    await press(INSTEAD);
    expect(cards()).toHaveLength(1);
    await press("Send this page for marking");
    expect(photos.get("old")!.sentAt).not.toBeNull();
    expect(cards()).toEqual([]);
  });

  it("does not say this child still has pages to finish when the only failed photo is a brother or sister's", async () => {
    twoChildren();
    refuse = () => kept("sams", 11, "other");
    await render();
    await choose("library", "sams.jpg");
    expect(cards()).toHaveLength(1);
    const select = host.querySelector<HTMLSelectElement>(".scan-child select")!;
    await act(async () => { select.value = "other"; select.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    expect(select.value).toBe("other");
    expect(text()).not.toContain("Leah still has pages to finish");
    expect(cards()).toEqual([]);
  });

  it.each(["stale", "down"])("keeps one card for several failed photos of a page while the list is %s, and clears it when one works", async (list) => {
    await render();
    refused(); refuse = flat;
    const gate = Promise.withResolvers<void>();
    if (list === "down") down = true; else hold = gate.promise;
    await choose("library", "flat-1.jpg", "flat-2.jpg");
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toContain("1 page needs another photo");
    expect(cards()[0]).toContain("Page 11, Day 4");
    expect(count(ASK)).toBe(1);
    await choose("library", "p11.jpg");
    expect(cards()).toEqual([]);
    expect(button(ASK)).toBeUndefined();
    down = false; hold = null; gate.resolve(); await settle(); await poll();
    expect(cards()).toEqual([]);
    expect(button("Page 11, ready, not sent yet")).toBeDefined();
  });

  it.each(["fails", "is late"])("keeps one message button for the newest photo when it is retaken while the refresh %s", async (refresh) => {
    refused(); refuse = flat;
    await render();
    await choose("library", "flat-1.jpg");
    const gate = Promise.withResolvers<void>();
    if (refresh === "fails") down = true; else hold = gate.promise;
    await choose("library", "flat-2.jpg");
    await retake("Choose another photo", "blur.jpg");
    for (let i = 0; i < 2; i++) {
      expect([cards().length, count(SEND), count(ASK)]).toEqual([1, 0, 1]);
      expect(cards()[0]).toContain("We couldn't tell which page this is.");
      down = false; hold = null; gate.resolve(); await settle(); await poll();
    }
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: admitted[2], childId: null })]);
  });

  it("offers help for a plain rescan that fails while the list still says the first photo is being checked", async () => {
    seed("old", "p11", { check: "checking" });
    const backend = global.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => path.endsWith("/old/preview") ? Response.json({ preview: { status: "busy" } }) : backend(path, init));
    await render();
    expect(button(ASK)).toBeUndefined();
    Object.assign(photos.get("old")!, { check: "refused", reason: "corner-covered" });
    await choose("library", "two-p11.jpg");
    expect(cards()).toHaveLength(1);
    await press(ASK);
    expect(messages).toEqual([expect.objectContaining({ requestId: admitted[0], text: expect.stringContaining("page 11.") })]);
  });

  it("clears the page's controls at once when a new photo is saved but the refresh fails", async () => {
    refused(); reviewOffers = [offer("copy", 11, "old")];
    await render();
    expect([count(SEND), count(ASK)]).toEqual([1, 0]);
    down = true;
    await choose("library", "p11.jpg");
    expect(cards()).toEqual([]);
    expect([button("Retake page 11"), button(ASK), button(SEND)]).toEqual([undefined, undefined, undefined]);
  });

  it.each(["daily", "unavailable"])("clears a retake that never uploaded (%s) once the page is scanned another way", async (error) => {
    shortWaits(); refused();
    await render();
    refuse = () => ({ error });
    await retake("Retake page 11", "p11.jpg");
    expect(cards()).toHaveLength(1);
    refuse = null;
    await choose("library", "p11.jpg");
    expect(cards()).toEqual([]);
  });

  it("does not leave a waiting photo behind when it is replaced before the list ever showed it", async () => {
    twoChildren();
    await render();
    down = true;
    await choose("library", "two-p11.jpg");
    for (const p of photos.values()) p.check = "refused";
    await choose("library", "p11.jpg");
    down = false; await poll();
    expect(text()).not.toContain("photo waiting");
    await press("Undo");
    expect(host.querySelector<HTMLSelectElement>(".scan-child select")!.disabled).toBe(false);
  });

  it("clears the card when the page is saved as the second half of a two-page photo", async () => {
    refused(); refuse = flat;
    await render();
    await choose("library", "flat-1.jpg");
    expect(cards()).toHaveLength(1);
    const backend = global.fetch;
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path.endsWith("/scans/half")) return Response.json({ photo: { id: "half", state: "saved", child_id: "child", page: 11, page_id: "p11", retake_of: "old" } });
      const response = await backend(path, init);
      return init?.method === "PUT" && response.ok ? Response.json({ ...await response.json(), spread: { id: "half", state: "saved" } }) : response;
    });
    down = true;
    await choose("library", "p12.jpg");
    expect(cards()).toEqual([]);
  });

  it("says so when the message fails, gives an email address, and can try again", async () => {
    refused();
    await render();
    messageStatus = 503;
    await press(ASK);
    expect(text()).not.toContain("We received");
    expect(host.querySelector('.scan-need-team [role="alert"] a')?.getAttribute("href")).toMatch(/^mailto:/);
    messageStatus = 200;
    await press(ASK);
    expect(messages).toHaveLength(1);
    expect(text()).toContain("We received your message about page 11.");
  });

  it("still shows that a later photo failed after the parent asked for help, without asking twice", async () => {
    refused(); refuse = flat;
    await render();
    await press(ASK);
    await retake("Retake page 11", "flat-1.jpg");
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toContain("We couldn't line up the new photo.");
    expect(cards()[0]).toContain("We received your message about page 11.");
    expect(button(ASK)).toBeUndefined();
  });

  describe("with team photo review on", () => {
    beforeEach(() => { reviewOffers = []; });
    const retained = (name: string, id: string) => {
      const lost = name.startsWith("lost");
      if (!lost && !name.startsWith("flat")) return null;
      reviewOffers = [...(reviewOffers as Offer[]).filter((o) => lost || o.page_number !== 11), offer(id, lost ? null : 11, lost ? null : "old")];
      return lost ? { error: "qr" } : kept("old");
    };

    it("offers to send the photo in its card, never sends it by itself, and stops asking for the page once sent", async () => {
      refused(); refuse = retained;
      await render();
      await retake("Retake page 11", "flat-1.jpg");
      expect(cards()).toHaveLength(1);
      expect([count(SEND), count(ASK)]).toEqual([1, 0]);
      expect(host.querySelector(".scan-need-team img")?.getAttribute("src")).toBe(`/api/account/scans/${admitted[0]}/team-review`);
      expect(asks).toEqual([]);
      await reload();
      expect(cards()).toHaveLength(1);
      expect([count(SEND), count(ASK)]).toEqual([1, 0]);
      await press(SEND);
      expect(asks).toEqual([admitted[0]]);
      expect(messages).toEqual([]);
      expect(cards()).toEqual(["We received your photo of page 11. Our team will check it.Delete this photo"]);
      expect(text()).toContain("Our team is checking 1 page. You can close this page.");
      expect(photos.has("old")).toBe(true);
    });

    it("keeps the receipt, and offers nothing twice, when the refresh after sending fails", async () => {
      refused("twelve", "p12"); refused(); refuse = retained;
      await render();
      await showCard("Page 11");
      await retake("Retake page 11", "flat-1.jpg");
      await showCard("Page 11");
      down = true;
      await press(SEND);
      for (let i = 0; i < 2; i++) {
        expect(text()).toContain("We received your photo of page 11. Our team will check it.");
        expect(count(SEND)).toBe(0);
        expect(cards().at(-1)).toContain("1 page needs another photo");
        down = false; await poll();
      }
    });

    it.each(["never", "for the retake", "from the first photo"])("keeps one Send button when an unidentified photo is retaken and matched (list failing %s)", async (failing) => {
      refused(); refuse = retained;
      await render();
      down = failing === "from the first photo";
      await choose("library", "lost.jpg");
      await showCard("Unknown page");
      expect(count(SEND) + count(ASK)).toBe(1);
      down = failing !== "never";
      await retake("Choose another photo", "flat-1.jpg");
      down = false; await poll();
      expect(cards()).toHaveLength(1);
      expect([count(SEND), count(ASK)]).toEqual([1, 0]);
    });

    it("sends the photo the parent is looking at, never an earlier one, while the list is failing", async () => {
      refused(); refuse = retained;
      await render();
      await choose("library", "flat-1.jpg");
      down = true;
      await choose("library", "flat-2.jpg");
      expect(cards()).toHaveLength(1);
      expect([count(SEND), count(ASK)]).toEqual([0, 1]);
      down = false; await poll();
      expect([cards().length, count(SEND), count(ASK)]).toEqual([1, 1, 0]);
      await press(SEND);
      expect(asks).toEqual([admitted[1]]);
    });

    it.each([["fails", "lost.jpg"], ["fails", "flat-3.jpg"], ["is late", "lost.jpg"], ["is late", "flat-3.jpg"]])("does not bring back an earlier photo when the newer one is retaken while the refresh %s (%s)", async (refresh, third) => {
      refused(); refuse = retained;
      await render();
      await choose("library", "flat-1.jpg");
      const gate = Promise.withResolvers<void>();
      if (refresh === "fails") down = true; else hold = gate.promise;
      await choose("library", "flat-2.jpg");
      expect([cards().length, count(SEND), count(ASK)]).toEqual([1, 0, 1]);
      await retake("Choose another photo", third);
      expect([cards().length, count(SEND), count(ASK)]).toEqual([1, 0, 1]);
      down = false; hold = null; gate.resolve(); await settle(); await poll();
      expect([cards().length, count(SEND), count(ASK)]).toEqual([1, 1, 0]);
      await press(SEND);
      expect(asks).toEqual([admitted[2]]);
      expect(photos.has("old")).toBe(true);
    });

    it("shows the photo it will send when the parent deletes the newer of two failed photos", async () => {
      refused(); refuse = retained;
      await render();
      await choose("library", "flat-1.jpg");
      down = true;
      await choose("library", "flat-2.jpg");
      await act(async () => host.querySelector<HTMLButtonElement>("button.scan-pair-ph")!.click());
      await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".scan-sheet-actions button")].find((b) => b.textContent === "Delete this photo")!.click()); await settle();
      expect([cards().length, count(SEND), count(ASK)]).toEqual([1, 1, 0]);
      expect(host.querySelector(".scan-need-team img")?.getAttribute("src")).toBe(`/api/account/scans/${admitted[0]}/team-review`);
      await press(SEND);
      expect(asks).toEqual([admitted[0]]);
    });

    it.each(["saved but not readable", "not lined up"])("still offers help when a photo taken after the team's one is %s", async (failure) => {
      refused(); refuse = retained;
      await render();
      await retake("Retake page 11", "flat-1.jpg");
      await press(SEND);
      refuse = failure === "not lined up" ? flat : null;
      await choose("library", failure === "not lined up" ? "flat-2.jpg" : "two-p11.jpg");
      for (let i = 0; i < 2; i++) {
        expect(text()).toContain("We received your photo of page 11. Our team will check it.");
        expect(cards().at(-1)).toContain("1 page needs another photo");
        expect([count(SEND), count(ASK)]).toEqual([0, 1]);
        expect(text()).not.toContain("You can close this page.");
        if (failure === "not lined up") break;
        await reload();
      }
    });

    it("keeps the receipt when a refresh that started before sending comes back late and the next one fails", async () => {
      refused(); refuse = retained;
      await render();
      await retake("Retake page 11", "flat-1.jpg");
      const gate = Promise.withResolvers<void>();
      hold = gate.promise;
      await poll();
      await press(SEND);
      down = true; gate.resolve(); await settle();
      expect(text()).toContain("We received your photo of page 11. Our team will check it.");
      expect(count(SEND)).toBe(0);
    });

    it("keeps each page's Send button in its own card", async () => {
      refused(); refused("twelve", "p12"); reviewOffers = [offer("copy", 11, "old"), offer("copy12", 12, "twelve")];
      await render();
      for (let i = 0; i < 2; i++) { expect([cards().length, count(SEND), count(ASK)]).toEqual([1, 1, 0]); await next(); }
    });

    it("does not offer a deleted photo again when the refresh after deleting it fails", async () => {
      refused(); refuse = retained;
      await render();
      await retake("Retake page 11", "flat-1.jpg");
      await act(async () => host.querySelector<HTMLButtonElement>("button.scan-pair-ph")!.click());
      down = true;
      await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".scan-sheet-actions button")].find((b) => b.textContent === "Delete this photo")!.click()); await settle();
      expect(calls).toContain(`DELETE /api/account/scans/${admitted[0]}`);
      expect(cards()).toHaveLength(1);
      expect([count(SEND), count(ASK)]).toEqual([0, 1]);
    });

    it("goes back to a message when sending fails and the parent deletes the kept photo", async () => {
      refused(); refuse = retained;
      await render();
      await retake("Retake page 11", "flat-1.jpg");
      reviewStatus = 503;
      await press(SEND);
      expect(host.querySelector('.scan-need-team [role="alert"] a')?.getAttribute("href")).toMatch(/^mailto:/);
      expect(text()).not.toContain("We received");
      down = true;
      await press("Delete this photo");
      expect(calls).toContain(`DELETE /api/account/scans/${admitted[0]}`);
      expect(cards()).toHaveLength(1);
      expect(button("Retake page 11")).toBeDefined();
      expect([count(SEND), count(ASK)]).toEqual([0, 1]);
      expect(photos.has("old")).toBe(true);
    });
  });
});
