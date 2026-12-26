// @vitest-environment happy-dom
import { getStroke } from "perfect-freehand";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { historyFromRecording, replayFrame, replayOf, type InkStroke } from "@/lib/board-history";
import { LEASE_SETTLE_MS } from "@/lib/board-tab";
import { eraserLine, inkOutline } from "@/lib/child-ink-svg";
import { MayaBoard } from "./maya-board";
import { OurBoard } from "./our-board";

vi.mock("perfect-freehand", { spy: true });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const history = () => historyFromRecording({ v: 1, width: 800, height: 600, events: [
  { kind: "stroke", erase: false, w: 4, pts: [[0.1, 0.2, 10], [0.3, 0.4, 20]] },
  { kind: "stroke", erase: false, w: 5, pts: [[0.5, 0.6, 30], [0.7, 0.8, 40]] },
  { kind: "undo", t: 50 },
  { kind: "clear", t: 60 },
] });

async function show(child: InkStroke[], viewBox = "0 0 1000 750") {
  await act(async () => root.render(createElement(MayaBoard, {
    steps: [], label: "Replay", viewBox, frame: { maya: [], page: 1, pen: "child", child },
  })));
  return [...host.querySelectorAll("svg path")].map((p) => p.getAttribute("d"));
}

it("reuses finished outlines as replay advances, undoes, clears and seeks back", async () => {
  const replay = replayOf(history());
  const at = (t: number) => replayFrame(replay, t).child;
  const [first, second] = at(40);
  const line = inkOutline(first.pts, 4 / 800, true);
  const dot = inkOutline(second.pts.slice(0, 1), 5 / 800, true);
  const full = inkOutline(second.pts, 5 / 800, true);
  vi.mocked(getStroke).mockClear();
  expect(await show(at(20))).toEqual([line]);
  expect(await show(at(30))).toEqual([line, dot]);
  expect(await show(at(40))).toEqual([line, full]);
  expect(await show(at(50))).toEqual([line]);
  expect(await show(at(60))).toEqual([]);
  expect(await show(at(40), "0 0 500 375")).toEqual([line, full]);
  expect(getStroke).toHaveBeenCalledTimes(3);
  await act(async () => root.render(null));
  expect(await show(at(20))).toEqual([line]);
  expect(getStroke).toHaveBeenCalledTimes(4);
});

it("updates geometry when the same points change width, tool or coordinates", async () => {
  const [stroke] = replayFrame(replayOf(history()), 20).child;
  const { pts } = stroke;
  const wide = { ...stroke, w: 8 };
  expect(await show([stroke])).toEqual([inkOutline(pts, 4 / 800, true)]);
  expect(await show([wide])).toEqual([inkOutline(pts, 8 / 800, true)]);
  expect(await show([stroke])).toEqual([inkOutline(pts, 4 / 800, true)]);
  expect(await show([{ ...stroke, boardWidth: 400 }])).toEqual([inkOutline(pts, 4 / 400, true)]);
  expect(await show([{ ...wide, erase: true }])).toEqual([eraserLine(pts)]);
  expect(host.querySelector("mask path")?.getAttribute("stroke-width")).toBe("10");
  expect(await show([wide])).toEqual([inkOutline(pts, 8 / 800, true)]);
  pts[0][0] += 0.2;
  expect(await show([wide])).toEqual([inkOutline(pts, 8 / 800, true)]);
  pts.push([0.9, 0.5, 25]);
  expect(await show([wide])).toEqual([inkOutline(pts, 8 / 800, true)]);
});

it("draws a live preview and finishes only the new line on the student board", async () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
  const saved = history();
  await act(async () => root.render(createElement(OurBoard, {
    question: null, at: { book: "test", page: 1, question: 1 }, chat: { id: "ink", batches: [] },
    restore: { ...saved, events: saved.events.slice(0, 2) }, still: true, label: "Board", caption: "",
  })));
  await act(async () => vi.advanceTimersByTimeAsync(LEASE_SETTLE_MS));
  const board = host.querySelector("svg.child-ink")!;
  const paths = () => [...board.querySelectorAll("path")].map((p) => p.getAttribute("d"));
  const original = paths();
  expect(original).toHaveLength(1);
  vi.mocked(getStroke).mockClear();
  for (const [type, clientX] of [["pointerdown", 40], ["pointermove", 80], ["pointerup", 80]] as const) {
    await act(async () => {
      board.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "pen", clientX, clientY: 80 }));
    });
  }
  expect(vi.mocked(getStroke).mock.calls.map(([, options]) => options?.last)).toEqual([false, false, true]);
  expect(paths()).toEqual([...original, inkOutline([[0.05, 0.1], [0.1, 0.1]], 5 / 800, true)]);
});
