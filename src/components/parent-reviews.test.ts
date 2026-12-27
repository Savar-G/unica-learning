// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PARENT_REVIEWS, ParentReviews } from "./parent-reviews";

describe("parent reviews", () => {
  it("names no competitor brand", () => {
    for (const { quote } of PARENT_REVIEWS) expect(quote).not.toMatch(/kumon|mathnasium|sylvan|oxford learning|ixl|prodigy/i);
  });
  it("labels each quote by role only", () => {
    for (const { who } of PARENT_REVIEWS) expect(who).toMatch(/^(Mom|Parent|Aunt)\b/);
  });
  it("keeps the same-age line last", () => {
    expect(PARENT_REVIEWS.at(-1)?.quote).toBe("Same age doesn't always mean same level.");
  });
});

describe("review transitions", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function expectReview(index: number) {
    const card = host.querySelectorAll(".prv-card")[index];
    expect([...host.querySelectorAll(".prv-card:not([aria-hidden])")]).toEqual([card]);
    expect(host.querySelector(".prv-card.is-on")).toBe(card);
    expect(host.querySelector('.prv-dots [aria-current="true"]')).toBe(host.querySelectorAll(".prv-dots button")[index]);
  }

  it("keeps the same autoplay deadline across exit and reentry and cleans up in StrictMode", async () => {
    const observers: Observer[] = [];
    class Observer {
      observe = vi.fn();
      disconnect = vi.fn();
      constructor(readonly notify: (entries: { isIntersecting: boolean }[]) => void, readonly options: IntersectionObserverInit) {
        observers.push(this);
      }
    }
    vi.stubGlobal("IntersectionObserver", Observer);
    await act(async () => root.render(createElement(StrictMode, null, createElement(ParentReviews))));
    const stage = host.querySelector(".prv-stage")!;
    const [first, current] = observers;
    expect(first.disconnect).toHaveBeenCalledOnce();
    expect(current.observe).toHaveBeenCalledWith(stage);
    expect(current.options.rootMargin).toBe("300px 0px");
    first.notify([{ isIntersecting: false }]);
    expect(stage.hasAttribute("data-offscreen")).toBe(false);

    await act(async () => { vi.advanceTimersByTime(2999); });
    current.notify([{ isIntersecting: false }]);
    expect(stage.hasAttribute("data-offscreen")).toBe(true);
    expectReview(0);
    await act(async () => { vi.advanceTimersByTime(1); });
    expectReview(1);
    await act(async () => { vi.advanceTimersByTime(2999); });
    current.notify([{ isIntersecting: false }, { isIntersecting: true }]);
    expect(stage.hasAttribute("data-offscreen")).toBe(false);
    expectReview(1);
    await act(async () => { vi.advanceTimersByTime(1); });
    expectReview(2);
    expect(observers).toHaveLength(2);

    current.notify([{ isIntersecting: false }]);
    await act(async () => root.render(null));
    expect(current.disconnect).toHaveBeenCalledOnce();
    expect(stage.hasAttribute("data-offscreen")).toBe(false);
  });

  it("keeps autoplay and normal transitions when IntersectionObserver is unavailable", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    await act(async () => root.render(createElement(ParentReviews)));
    await act(async () => { vi.advanceTimersByTime(3000); });
    expectReview(1);
    expect(host.querySelector("[data-offscreen]")).toBeNull();
  });
});
