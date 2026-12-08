import { describe, expect, it, vi } from "vitest";
import { childInk } from "@/lib/board";
import { createBoardReceiver, createBoardSender, restoreScene } from "@/lib/board-protocol";
import { createMemoryTransport } from "@/lib/board-protocol-memory";
import type { SpeechScope } from "@/lib/board-speech";
import { clearStroke, createVoicePen, sinceClear } from "@/lib/voice-pen";
import type { Stroke } from "@/lib/whiteboard";

// The child's pen on a voice call's board (UNI-392) through the real receiver: per stroke, never while Maya has staged
// work, undo and clear of the child's own ink only, and every stroke in the log the call saves and restores.

const SCOPE: SpeechScope = { utteranceId: "u1", generation: 1 };
const line = (x: number): Stroke => ({ erase: false, w: 5, pts: [[x, 0.9], [x + 0.02, 0.95]] });
const WIDTH = 500;

function board(live = true) {
  const receiver = createBoardReceiver({ sessionId: "s1" });
  const changed = vi.fn();
  const pen = createVoicePen();
  const told = pen.attach(receiver, changed, () => live);
  return { receiver, changed, pen, told };
}

describe("createVoicePen", () => {
  it("a stroke takes the pen and gives it back at once; its ink is in the log", () => {
    const { receiver, changed, pen } = board();
    const listener = vi.fn();
    pen.subscribe(listener);
    expect(pen.start()).toBe(true);
    expect(pen.finish(line(0.5), WIDTH)).toBe(true);
    expect(receiver.snapshot().events).toMatchObject([{ kind: "ink", page: 1, stroke: line(0.5), boardWidth: WIDTH }]);
    expect(changed).toHaveBeenCalled();
    expect(listener).toHaveBeenCalled();
    expect(pen.view()).toMatchObject({ page: 1, quiet: true, own: true });
    expect(pen.view().ink).toHaveLength(1);
    // The pen is Maya's again: her next batch is not refused for the pen.
    expect(receiver.handle({ type: "status", sessionId: "s1", since: 0 })).toMatchObject({ pen: "maya" });
  });

  it("no stroke while the call is not live", () => {
    const { pen, receiver } = board(false);
    expect(pen.start()).toBe(false);
    expect(pen.finish(line(0.5), WIDTH)).toBe(false);
    expect(receiver.snapshot().events).toEqual([]);
  });

  it("no stroke while Maya has staged work, and none of hers is cancelled", async () => {
    const { receiver, pen } = board();
    const sender = createBoardSender({ sessionId: "s1", senderId: "w1", transport: createMemoryTransport(receiver) });
    await sender.connect();
    const batch = { transactionId: "b1", commands: [{ op: "write", id: "w", text: "hi", place: { region: "main" } }] };
    expect(await sender.send(batch, { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
    expect(pen.start()).toBe(false);
    expect(receiver.staged()).toHaveLength(1);
    receiver.release("b1", SCOPE);
    expect(pen.start()).toBe(true);
    expect(pen.finish(line(0.5), WIDTH)).toBe(true);
  });

  it("a dropped stroke gives the pen back with no ink", () => {
    const { receiver, pen } = board();
    expect(pen.start()).toBe(true);
    expect(pen.start()).toBe(false);
    pen.drop();
    expect(receiver.snapshot().events).toEqual([]);
    expect(receiver.handle({ type: "status", sessionId: "s1", since: 0 })).toMatchObject({ pen: "maya" });
  });

  it("undo takes back the newest stroke; clear takes back the rest; both are ink in the log and replay", () => {
    const { receiver, pen } = board();
    for (const x of [0.2, 0.4, 0.6]) {
      pen.start();
      pen.finish(line(x), WIDTH);
    }
    expect(pen.undo()).toBe(true);
    expect(sinceClear(pen.view().ink).map((s) => s.stroke)).toEqual([line(0.2), line(0.4)]);
    expect(pen.clear()).toBe(true);
    expect(sinceClear(pen.view().ink)).toEqual([]);
    expect(pen.view().own).toBe(false);
    expect(pen.undo()).toBe(false);
    expect(pen.clear()).toBe(false);
    const events = receiver.snapshot().events;
    expect(events.map((e) => (e.kind === "ink" ? (e.stroke.erase ? "clear" : "line") : e.kind))).toEqual(["line", "line", "line", "clear", "line", "line", "clear"]);
    // Every stroke goes on as the board core's ink: it replays on an empty board (a reload, a reconnect, the saved call).
    expect(childInk(restoreScene(receiver.snapshot())!)).toHaveLength(7);
    expect(clearStroke(WIDTH)).toMatchObject({ erase: true, w: 4 * WIDTH });
  });

  it("a restored receiver shows its ink at once", () => {
    const first = board();
    first.pen.start();
    first.pen.finish(line(0.3), WIDTH);
    const receiver = createBoardReceiver({ sessionId: "s1", snapshot: first.receiver.snapshot() });
    const pen = createVoicePen();
    pen.attach(receiver, () => {}, () => true);
    expect(pen.view().ink.map((s) => s.stroke)).toEqual([line(0.3)]);
  });

  it("the returned changed tells the board's owner and the pen's screen", () => {
    const { pen, told, changed } = board();
    const listener = vi.fn();
    pen.subscribe(listener);
    told(true);
    expect(changed).toHaveBeenCalledWith(true);
  });
});
