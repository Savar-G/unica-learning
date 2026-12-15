// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExchangeControls } from "@/components/maya-exchange-controls";
import { PaperContext } from "@/components/lesson-paper";
import { EXCHANGE_OBJECT, type ExchangeTarget } from "@/lib/maya/checked-exchange";

// A role="status" region that mounts already holding its words is never announced. The checked move mounts on paper
// with its paper instruction, so its status region starts empty and takes the words after it is in the page.

const target: ExchangeTarget = { lessonId: "lesson", turnId: "prompt", boardRevision: 2, objectId: EXCHANGE_OBJECT, batchId: "show-tens" };
let root: Root, host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("the checked move's status", () => {
  it("mounts its status region empty on paper, then holds the paper instruction", async () => {
    // Falsifier: the region mounts with "Show the trade on your paper.", which a screen reader never reads out.
    let frame: FrameRequestCallback | null = null;
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frame = fn; return 1; });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const paper = { paper: true, setPaper: () => {} };
    await act(async () => root.render(createElement(PaperContext, { value: paper }, createElement(ExchangeControls, { target, submit: async () => true }))));
    const status = host.querySelector('[role="status"]')!;
    expect(status.textContent).toBe("");
    await act(async () => frame!(0));
    expect(host.querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toContain("Show the trade on your paper.");
  });
});
