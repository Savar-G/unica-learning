// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReportReading } from "@/components/report-reading";

const sent = vi.hoisted(() => [] as Array<{ event: string; props: Record<string, unknown> }>);
vi.mock("@/lib/track", () => ({ track: (event: string, props: Record<string, unknown>) => { sent.push({ event, props }); } }));

const VIEWPORT = 800;
let host: HTMLDivElement;
let root: Root;
const boxes = new Map<Element, { top: number; bottom: number }>();

function section(name: string, top: number, bottom: number) {
  const el = document.createElement("section");
  el.dataset.reportSection = name;
  boxes.set(el, { top, bottom });
  host.append(el);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sent.length = 0;
  boxes.clear();
  vi.stubGlobal("innerHeight", VIEWPORT);
  // The browser's observer would report a section crossing a ratio; here it never does, as for a section taller than ten screens.
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { run(); return 1; });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const box = boxes.get(this) ?? { top: 0, bottom: 20 * VIEWPORT };
    return { ...box, height: box.bottom - box.top, left: 0, right: 0, width: 0, x: 0, y: box.top, toJSON: () => ({}) };
  });
  host = document.createElement("div");
  host.className = "report-v2-card";
  document.body.append(host);
  // React clears its container, so it renders beside the sections, not over them.
  const mount = document.createElement("div");
  host.append(mount);
  root = createRoot(mount);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const seen = () => sent.filter(({ event }) => event === "report_section_seen").map(({ props }) => props.section);

it("counts a section taller than ten screens once a screen of it is in view, on a scroll", async () => {
  section("found", 790, 790 + 12 * VIEWPORT);
  await act(async () => root.render(createElement(ReportReading, { status: "placed" })));
  expect(seen()).toEqual([]);

  boxes.set(host.querySelector("[data-report-section=found]")!, { top: -2000, bottom: -2000 + 12 * VIEWPORT });
  await act(async () => { window.dispatchEvent(new Event("scroll")); });
  expect(seen()).toEqual(["found"]);

  await act(async () => { window.dispatchEvent(new Event("scroll")); });
  expect(seen()).toEqual(["found"]);
});

it("marks nothing while the tab is hidden, and measures again when it shows, with no scroll", async () => {
  section("found", 100, 500);
  boxes.set(host, { top: 0, bottom: 1000 });
  let visibility: DocumentVisibilityState = "hidden";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  await act(async () => root.render(createElement(ReportReading, { status: "placed" })));
  await act(async () => { window.dispatchEvent(new Event("scroll")); });
  expect(seen()).toEqual([]);
  expect(sent.filter(({ event }) => event === "report_scroll_depth")).toEqual([]);

  visibility = "visible";
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(seen()).toEqual(["found"]);
  expect(sent.some(({ event }) => event === "report_scroll_depth")).toBe(true);
});
