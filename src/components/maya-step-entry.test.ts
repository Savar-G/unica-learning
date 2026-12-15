// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StepEntryResult, StepEntryTarget } from "@/lib/maya/step-entry";
import { VoiceBoard } from "./desk-voice";
import { StepEntry } from "./maya-step-entry";
import { createVoicePen } from "@/lib/voice-pen";

// The child's step entry cell (UNI-392) on its own and on the voice board: what the field takes, how Enter and Escape
// work, and that the words shown never hold the cell's value.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const target: StepEntryTarget = {
  lessonId: "call-1:entry", turnId: "call-1:entry:1", boardRevision: 2, objectId: "question",
  cell: { kind: "quotient", place: "tens" }, batchId: "call-1-b2",
};

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => { set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
const key = (input: HTMLInputElement, name: string) => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });

it("is a labelled numeric field sized to its cell", () => {
  act(() => root.render(createElement(StepEntry, { target, submit: vi.fn() })));
  const input = host.querySelector("input")!;
  expect(input.inputMode).toBe("numeric");
  expect(input.maxLength).toBe(1);
  expect(host.querySelector("form")!.getAttribute("aria-label")).toBe("Quotient digit over the tens place");
  expect(host.textContent).toContain("Quotient digit over the tens place");
  type(input, "a7");
  expect(input.value).toBe("7");
});

it("sends the entry on Enter and shows only the verdict", async () => {
  const submit = vi.fn(async (): Promise<StepEntryResult | null> => "different");
  act(() => root.render(createElement(StepEntry, { target, submit })));
  const input = host.querySelector("input")!;
  type(input, "5");
  await act(async () => { host.querySelector("form")!.requestSubmit(); });
  expect(submit).toHaveBeenCalledWith(target, "5");
  expect(host.querySelector("[role=status]")!.textContent).toBe("Not that one. Check the step and try again.");
  expect(host.querySelector("[role=status]")!.textContent).not.toMatch(/\d/);
  submit.mockResolvedValueOnce(null);
  await act(async () => { host.querySelector("form")!.requestSubmit(); });
  expect(host.querySelector("[role=status]")!.textContent).toBe("Maya could not take that entry. Try again.");
});

it("clears the entry on Escape and sends nothing empty", async () => {
  const submit = vi.fn(async (): Promise<StepEntryResult | null> => "correct");
  act(() => root.render(createElement(StepEntry, { target, submit })));
  const input = host.querySelector("input")!;
  type(input, "6");
  key(input, "Escape");
  expect(input.value).toBe("");
  await act(async () => { host.querySelector("form")!.requestSubmit(); });
  expect(submit).not.toHaveBeenCalled();
});

it("shows on the voice board only for the batch the cell names", () => {
  const state = (boardBatch: string, entry?: StepEntryTarget) => ({
    board: { steps: [], viewBox: "0 0 10 10" }, shown: 0, boardBatch, screen: "live", exchange: vi.fn(), entry: vi.fn(), pen: createVoicePen(),
    call: { ...(entry ? { entry } : {}) },
  }) as never;
  act(() => root.render(createElement(VoiceBoard, { state: state(target.batchId), still: true })));
  expect(host.querySelector("input")).toBeNull();
  act(() => root.render(createElement(VoiceBoard, { state: state("call-1-b1", target), still: true })));
  expect(host.querySelector("input")).toBeNull();
  act(() => root.render(createElement(VoiceBoard, { state: state(target.batchId, target), still: true })));
  expect(host.querySelector("input")?.getAttribute("inputmode")).toBe("numeric");
});
