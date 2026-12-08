// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBoardReceiver } from "@/lib/board-protocol";
import { createVoicePen } from "@/lib/voice-pen";
import { VoiceInk } from "./voice-ink";

// The child's pen on a voice call's board (UNI-392) through the screen: the Pen toggle, a stroke with the pointer, and
// Undo and Clear as buttons. The board is 500 CSS pixels wide (the layout is stubbed: happy-dom lays nothing out).

let root: Root | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 500, height: 400, x: 0, y: 0, right: 500, bottom: 400, toJSON: () => ({}) });
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function mount(live: boolean) {
  const receiver = createBoardReceiver({ sessionId: "s1" });
  const pen = createVoicePen();
  const changed = vi.fn();
  pen.attach(receiver, changed, () => live);
  root = createRoot(host);
  await act(async () => root!.render(createElement(VoiceInk, { pen, live, viewKey: "0 0 1000 1000", caption: "Maya writes here while she talks.", children: null })));
  return { receiver, changed };
}
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const layer = () => host.querySelector<SVGSVGElement>("svg.child-ink")!;
const pointer = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y });

async function draw(points: [number, number][]) {
  await act(async () => { layer().dispatchEvent(pointer("pointerdown", ...points[0])); });
  for (const p of points.slice(1)) await act(async () => { layer().dispatchEvent(pointer("pointermove", ...p)); });
  await act(async () => { layer().dispatchEvent(pointer("pointerup", ...points.at(-1)!)); });
}

it("the pen is off until the child turns it on; a stroke then goes on the board, and undo and clear take back their own", async () => {
  const { receiver } = await mount(true);
  expect(button("Pen").getAttribute("aria-pressed")).toBe("false");
  expect(button("Undo my ink").disabled).toBe(true);
  await draw([[100, 100], [150, 120], [200, 160]]);
  expect(receiver.snapshot().events).toEqual([]);

  await act(async () => button("Pen").click());
  expect(button("Pen").getAttribute("aria-pressed")).toBe("true");
  await draw([[100, 100], [150, 120], [200, 160]]);
  const [first] = receiver.snapshot().events;
  expect(first).toMatchObject({ kind: "ink", page: 1, boardWidth: 500, stroke: { erase: false, w: 5 } });
  expect(first.kind === "ink" && first.stroke.pts.length).toBeGreaterThan(1);
  expect(host.querySelectorAll(".child-ink-strokes path")).toHaveLength(1);
  expect(layer().getAttribute("aria-label")).toBe("Your writing on the board: 1 lines");

  await draw([[300, 100], [320, 140]]);
  await act(async () => button("Undo my ink").click());
  await act(async () => button("Clear my ink").click());
  expect(receiver.snapshot().events.map((e) => (e.kind === "ink" && e.stroke.erase ? "clear" : "line"))).toEqual(["line", "line", "clear", "line", "clear"]);
  expect(button("Undo my ink").disabled).toBe(true);
  // The pen is Maya's after every stroke and every undo or clear.
  expect(receiver.handle({ type: "status", sessionId: "s1", since: 0 })).toMatchObject({ pen: "maya" });
});

it("with the call not live the tools are off and nothing draws", async () => {
  const { receiver } = await mount(false);
  expect(button("Pen").disabled).toBe(true);
  await draw([[100, 100], [150, 120]]);
  expect(receiver.snapshot().events).toEqual([]);
});
