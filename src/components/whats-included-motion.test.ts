// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ScanPhone } from "./whats-included-scan";
import { SourceWires } from "./whats-included-wires";

const observers = new Set<DemoObserver>();
class DemoObserver {
  target?: Element;
  constructor(readonly notify: (entries: { isIntersecting: boolean }[]) => void) {}
  observe(target: Element) {
    this.target = target;
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
}

let root: Root;
let host: HTMLDivElement;
const step = () => host.querySelector(".wi-ui .sc.on")?.className;
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const intersect = (selector: string, ...states: boolean[]) => act(() => {
  const observer = [...observers].find(o => o.target?.matches(selector));
  if (!observer) throw new Error(`No observer for ${selector}`);
  observer.notify(states.map(isIntersecting => ({ isIntersecting })));
});
const mount = () => act(() => {
  root.render(createElement(StrictMode, null, createElement(ScanPhone), createElement(SourceWires)));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", DemoObserver);
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  const timers = vi.getTimerCount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(observers.size).toBe(0);
  expect(timers).toBe(0);
});

it("resumes the unfinished phone step and keeps the original loop under StrictMode", () => {
  mount();
  expect(observers.size).toBe(2);
  tick(900);
  intersect(".wi-ui", true, false);
  tick(10_000);
  expect(step()).toBe("sc c3 on");
  intersect(".wi-ui", false, true);
  tick(1399);
  expect(step()).toBe("sc c3 on");
  tick(1);
  expect(step()).toBe("sc m2 on");
  tick(1300);
  expect(step()).toBe("sc r2 on");
  tick(3800);
  expect(step()).toBe("sc c3 on");
});

it("pauses the SVG timeline and path animations independently of the phone", () => {
  const pause = vi.spyOn(SVGSVGElement.prototype, "pauseAnimations");
  const resume = vi.spyOn(SVGSVGElement.prototype, "unpauseAnimations");
  mount();
  resume.mockClear();
  const svg = host.querySelector(".wi-wires");
  intersect(".wi-wires", false);
  expect(pause).toHaveBeenCalledOnce();
  expect(svg?.hasAttribute("data-paused")).toBe(true);
  tick(2300);
  expect(step()).toBe("sc m2 on");
  intersect(".wi-wires", true);
  expect(resume).toHaveBeenCalledOnce();
  expect(svg?.hasAttribute("data-paused")).toBe(false);
});

it("shows the result even when reduced motion is requested far away", () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  vi.spyOn(window, "matchMedia").mockReturnValue(media);
  const matches = vi.spyOn(media, "matches", "get").mockReturnValue(false);
  mount();
  intersect(".wi-ui", false);
  matches.mockReturnValue(true);
  act(() => { media.dispatchEvent(new Event("change")); });
  tick(0);
  expect(step()).toBe("sc r2 on");
  intersect(".wi-ui", true);
  tick(8000);
  expect(step()).toBe("sc r2 on");
  expect(host.querySelector(".wi-wires")?.hasAttribute("data-paused")).toBe(true);
  matches.mockReturnValue(false);
  act(() => { media.dispatchEvent(new Event("change")); });
  tick(3800);
  expect(step()).toBe("sc c3 on");
});

it("keeps playing without IntersectionObserver", () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  mount();
  tick(2300);
  expect(step()).toBe("sc m2 on");
  expect(host.querySelector(".wi-wires")?.hasAttribute("data-paused")).toBe(false);
});

it("respects reduced motion when media queries only expose matches", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  mount();
  tick(0);
  expect(step()).toBe("sc r2 on");
  expect(host.querySelector(".wi-wires")?.hasAttribute("data-paused")).toBe(true);
});

it("does not freeze SVG pulses if the browser cannot resume them", () => {
  mount();
  const svg = host.querySelector<SVGSVGElement>(".wi-wires")!;
  const pause = vi.spyOn(svg, "pauseAnimations");
  Object.defineProperty(svg, "unpauseAnimations", { value: undefined });
  intersect(".wi-wires", false);
  expect(pause).not.toHaveBeenCalled();
  expect(svg.hasAttribute("data-paused")).toBe(true);
  intersect(".wi-wires", true);
  expect(svg.hasAttribute("data-paused")).toBe(false);
});
