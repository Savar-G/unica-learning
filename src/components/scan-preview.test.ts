// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("next/image", () => ({ default: ({ unoptimized, ...props }: Record<string, unknown>) => { void unoptimized; return createElement("img", props); } }));
vi.mock("@/lib/supabase-browser", () => ({ browserClient: () => ({ auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }) }));
vi.mock("@/lib/scan-photo-browser", () => ({ prepareScanPhoto: async () => new Blob(["normalized"]), phoneCodeCheck: async () => null }));
import { ScanPages } from "./scan-pages";
import { ScanPreview } from "./scan-preview";

let root: Root, host: HTMLDivElement, answers: unknown[], calls: string[], failImage: boolean;
const READY = {
  status: "ready", straight: { part: "straight", width: 1275, height: 1650 },
  crops: [{ part: "crop-1", number: 1, width: 300, height: 200 }, { part: "crop-3", number: 3, width: 300, height: 200 }], notSupported: [2, 4, 5],
};
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const show = async () => { await act(async () => root.render(createElement(ScanPreview, { photo: "photo-1", child: "Alex" }))); await flush(); await flush(); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  answers = []; calls = []; failImage = false;
  let n = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++n}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (init?.method === "POST") return Response.json({ preview: answers.shift() ?? READY });
    return failImage ? new Response("no", { status: 404 }) : new Response(new Blob(["private"]));
  });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shows the straightened page and numbered crops, says which answers it cannot show, and claims no marks", async () => {
  await show();
  const images = [...host.querySelectorAll("img")];
  expect(images.map((i) => i.getAttribute("alt"))).toEqual(["Straightened page for Alex", "Answer space for question 1", "Answer space for question 3"]);
  expect(images.every((i) => i.getAttribute("src")?.startsWith("blob:"))).toBe(true);
  expect(host.textContent).toContain("Question 1");
  expect(host.textContent).toContain("Question 3");
  expect(host.textContent).toContain("We cannot show the answers to questions 2, 4 and 5 yet.");
  expect(host.textContent).toContain("No marks yet");
  expect(host.textContent).not.toMatch(/right|wrong|score/i);
});

it("revokes every image when the view goes away", async () => {
  await show();
  const made = vi.mocked(URL.createObjectURL).mock.results.map((r) => r.value);
  expect(made).toHaveLength(3);
  await act(async () => root.render(createElement("div")));
  expect(vi.mocked(URL.revokeObjectURL).mock.calls.map((c) => c[0]).sort()).toEqual([...made].sort());
  vi.mocked(URL.revokeObjectURL).mockClear();
});

it.each([
  [{ ...READY, notSupported: [13] }, "We cannot show the answer to question 13 yet."],
  [{ status: "refused", reason: "marks-missing" }, "four corner marks"],
  [{ status: "refused", reason: "page-mismatch" }, "does not match the printed page"],
  [{ status: "refused", reason: "ambiguous-page" }, "only one page shows"],
  [{ status: "refused", reason: "qr-mismatch" }, "small code in the bottom-left corner"],
  [{ status: "refused", reason: "another-page" }, "looks like a different page"],
  [{ status: "refused", reason: "faint" }, "too bright, faint or covered to read"],
  [{ status: "refused", reason: "check-timeout" }, "Try again in a minute"],
  [{ status: "unavailable", reason: "no-contract" }, "checking is not available for this workbook"],
  [{ status: "unavailable", reason: "other-revision" }, "earlier printing"],
])("says so plainly: %j", async (answer, text) => {
  answers = [answer];
  await show();
  expect(host.textContent).toContain(text);
  if (answer.status !== "ready") {
    expect(host.querySelectorAll("img")).toHaveLength(0);
    expect(calls.filter((c) => c.startsWith("GET"))).toEqual([]);
  }
});

it("keeps the photo's message when an image route refuses, and can try again", async () => {
  failImage = true;
  await show();
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Your photo is still here");
  failImage = false;
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Try again")!.click());
  await flush(); await flush();
  expect(host.querySelectorAll("img")).toHaveLength(3);
});

function delayImages() {
  const backend = fetch;
  const requests: (PromiseWithResolvers<Response> & { signal: RequestInit["signal"] })[] = [];
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    if (path.endsWith("/preview")) return backend(path, init);
    const request = Promise.withResolvers<Response>();
    requests.push({ ...request, signal: init?.signal });
    return request.promise;
  });
  return requests;
}

it("drops partial images on the first failure and ignores late responses and bodies through retry", async () => {
  answers = [{ ...READY, crops: [...READY.crops, { ...READY.crops[0], part: "crop-6", number: 6 }] }];
  const requests = delayImages();
  await show();
  const [page, failed, slowResponse, slowBody] = requests;
  const body = Promise.withResolvers<Blob>();
  const streaming = new Response();
  const reading = vi.spyOn(streaming, "blob").mockReturnValue(body.promise);
  await act(async () => { page.resolve(new Response("page")); slowBody.resolve(streaming); });
  expect(reading).toHaveBeenCalledOnce();
  expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:1");
  await act(async () => failed.reject(new TypeError("disconnected")));
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Your photo is still here");
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:1");
  expect(slowResponse.signal?.aborted).toBe(true);
  expect(slowBody.signal?.aborted).toBe(true);
  await act(async () => body.resolve(new Blob(["old"])));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

  await act(async () => host.querySelector("button")!.click());
  const retry = requests.slice(4);
  expect(retry).toHaveLength(3);
  expect(retry.every((r) => r.signal?.aborted === false)).toBe(true);
  await act(async () => retry.forEach((r) => r.resolve(new Response("new"))));
  const stale = new Response("old");
  const read = vi.spyOn(stale, "blob");
  await act(async () => slowResponse.resolve(stale));
  expect(read).not.toHaveBeenCalled();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(4);
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:1");
  expect(host.querySelectorAll("img")).toHaveLength(3);
});

it.each(["close", "pagehide", "replace"])("cancels pending images on %s and ignores a late failure", async (action) => {
  const requests = delayImages();
  await show();
  const first = requests.slice();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(first.every((r) => r.signal?.aborted === false)).toBe(true);
  await act(async () => first[0].resolve(new Response("page")));
  await act(async () => {
    if (action === "close") root.render(null);
    if (action === "replace") root.render(createElement(ScanPreview, { photo: "photo-2" }));
    if (action === "pagehide") window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
  });
  expect(first.every((r) => r.signal?.aborted)).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:1");
  await act(async () => requests.slice(first.length).forEach((r) => r.resolve(new Response("new"))));
  await act(async () => {
    if (action === "pagehide") window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    first[1].reject(new TypeError("late failure"));
    first[2].resolve(new Response("late image"));
  });
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(host.querySelectorAll("img")).toHaveLength(action === "replace" ? 3 : 0);
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:1");
  expect(URL.createObjectURL).toHaveBeenCalledTimes(action === "replace" ? 4 : 1);
});

it("after running out of time, offers Try again only when the job's lease has run out", async () => {
  answers = [{ status: "refused", reason: "check-timeout", retryInMs: 60 }];
  await show();
  const button = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Try again");
  expect(host.textContent).toContain("Try again in a minute");
  expect(button()?.disabled).toBe(true);
  await act(async () => button()!.click());
  expect(calls.filter((c) => c.startsWith("POST"))).toHaveLength(1);
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  expect(button()?.disabled).toBe(false);
  await act(async () => button()!.click());
  await flush(); await flush();
  expect(calls.filter((c) => c.startsWith("POST"))).toHaveLength(2);
  expect(host.querySelectorAll("img")).toHaveLength(3);
});

it("a refusal that another call cannot change offers no Try again", async () => {
  answers = [{ status: "refused", reason: "faint" }];
  await show();
  expect([...host.querySelectorAll("button")]).toEqual([]);
});

it("Scan pages asks for no preview unless the server says this family has checks", async () => {
  let checks = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path.includes("?child=")) return Response.json({ checks, pages: [], photos: [{ id: "photo-1", pageId: "p1", workbookId: "b", book: 1, pageNumber: 3, state: "saved", check: checks ? "checking" : "none", reason: null, sentAt: null, createdAt: "2026-11-05T10:00:00Z" }] });
    if (path.endsWith("/preview")) return Response.json({ preview: { status: "busy" } });
    return new Response(new Blob(["private"]));
  });
  const open = async (key: string) => {
    await act(async () => root.render(createElement(ScanPages, { key, childrenList: [{ id: "child", first_name: "Alex" }], parent: "parent", noticeAcknowledged: true })));
    await flush(); await flush();
  };
  await open("off");
  expect(calls.filter((c) => c.includes("/preview"))).toEqual([]);
  checks = true;
  await open("on");
  expect(calls.some((c) => c === "POST /api/account/scans/photo-1/preview")).toBe(true);
});

const photoCheckFetch = (answerAt: number | null, view: unknown) => {
  const gets: number[] = [];
  let held: ((r: Response) => void) | null = null;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ preview: READY, photoCheck: { state: "pending" } });
    if (path.endsWith("/preview")) {
      gets.push(Date.now());
      if (answerAt === null) return Response.json({ preview: READY, photoCheck: view });
      return new Promise<Response>((resolve) => { held = resolve; setTimeout(() => held?.(Response.json({ preview: READY, photoCheck: view })), answerAt - Date.now()); });
    }
    return new Response(new Blob(["private"]));
  });
  return gets;
};
const at = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("still reports the photo check when an image fails", async () => {
  vi.useFakeTimers({ now: 0, toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const gets = photoCheckFetch(null, { state: "done", problem: "blurry" });
    const requests = delayImages();
    const onProblem = vi.fn();
    await act(async () => root.render(createElement(ScanPreview, { photo: "photo-1", onProblem })));
    await act(async () => requests[0].resolve(new Response(null, { status: 404 })));
    expect(requests[1].signal?.aborted).toBe(true);
    await at(1000);
    expect(gets).toEqual([1000]);
    expect(onProblem).toHaveBeenLastCalledWith("photo-1", "blurry");
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Your photo is still here");
  } finally { vi.useRealTimers(); }
});

it("a photo check answer that comes after the 6 s deadline is not shown, and the wait ends at the deadline", async () => {
  vi.useFakeTimers({ now: 0, toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const gets = photoCheckFetch(8000, { state: "done", problem: "blurry" });
    await act(async () => root.render(createElement(ScanPreview, { photo: "photo-1", child: "Alex", onSendAnyway: () => {} })));
    await at(0);
    expect(host.textContent).toContain("Checking the photo");
    await at(1000);
    expect(gets).toEqual([1000]);
    await at(5000);
    expect(host.textContent).not.toContain("Checking the photo");
    expect(host.querySelector(".scan-check-problem")).toBeNull();
    await at(3000);
    expect(host.textContent).not.toContain("The photo is blurry");
    expect(host.querySelector(".scan-check-problem")).toBeNull();
    expect(gets).toEqual([1000]);
  } finally { vi.useRealTimers(); }
});

it("a photo check answer that comes before the deadline shows the problem with Send anyway", async () => {
  vi.useFakeTimers({ now: 0, toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    photoCheckFetch(null, { state: "done", problem: "blurry" });
    await act(async () => root.render(createElement(ScanPreview, { photo: "photo-1", child: "Alex", onSendAnyway: () => {} })));
    await at(1000);
    expect(host.querySelector(".scan-check-problem")?.textContent).toContain("The photo is blurry. Hold the phone still and take it again.");
    expect(host.textContent).toContain("Send anyway");
    expect(host.textContent).not.toContain("Checking the photo");
  } finally { vi.useRealTimers(); }
});
