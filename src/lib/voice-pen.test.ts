import { describe, expect, it, vi } from "vitest";
import { childInk } from "@/lib/board";
import { createBoardReceiver, createBoardSender, restoreScene } from "@/lib/board-protocol";
import type { SpeechScope } from "@/lib/board-speech";
import { createVoicePen, MAYA_BUSY_MS, type PenSeams } from "@/lib/voice-pen";
import type { Stroke } from "@/lib/whiteboard";

// The child's pen on a voice call's board (UNI-392) through the real receiver: only with a worker that takes it, per
// stroke, never while Maya has staged work or has just used the board, and every stroke in the log the call saves.

const SCOPE: SpeechScope = { utteranceId: "u1", generation: 1 };
const line = (x: number): Stroke => ({ erase: false, w: 5, pts: [[x, 0.9], [x + 0.02, 0.95]] });
const WIDTH = 500;

function board(over: Partial<PenSeams> = {}) {
  const receiver = createBoardReceiver({ sessionId: "s1" });
  const changed = vi.fn();
  const pen = createVoicePen();
  let clock = 10_000;
  const kept = vi.fn();
  const told = pen.attach(receiver, changed, { live: () => true, offered: () => true, kept, now: () => clock, ...over });
  return { receiver, changed, pen, told, kept, tick: (ms: number) => (clock += ms) };
}
const penHolder = (receiver: ReturnType<typeof createBoardReceiver>) => (receiver.handle({ type: "status", sessionId: "s1", since: 0 }) as { pen: string }).pen;

describe("createVoicePen", () => {
  it("a stroke takes the pen and gives it back at once; its ink is in the log, and the worker is told the count", () => {
    const { receiver, changed, pen, kept } = board();
    const listener = vi.fn();
    pen.subscribe(listener);
    expect(pen.start()).toBe(true);
    expect(pen.finish(line(0.5), WIDTH)).toBe(true);
    expect(receiver.snapshot().events).toMatchObject([{ kind: "ink", page: 1, stroke: line(0.5), boardWidth: WIDTH }]);
    expect(changed).toHaveBeenCalled();
    expect(listener).toHaveBeenCalled();
    expect(kept).toHaveBeenLastCalledWith(1);
    expect(pen.view()).toMatchObject({ offered: true, page: 1 });
    expect(pen.view().ink).toHaveLength(1);
    expect(penHolder(receiver)).toBe("maya");
  });

  it("no pen with a worker that does not take it (an older worker): nothing changes", () => {
    const { pen, receiver } = board({ offered: () => false });
    expect(pen.view().offered).toBe(false);
    expect(pen.start()).toBe(false);
    expect(receiver.snapshot().events).toEqual([]);
    expect(penHolder(receiver)).toBe("maya");
  });

  it("no stroke while the call is not live", () => {
    const { pen, receiver } = board({ live: () => false });
    expect(pen.start()).toBe(false);
    expect(pen.finish(line(0.5), WIDTH)).toBe(false);
    expect(receiver.snapshot().events).toEqual([]);
  });

  it("Maya first: no stroke while she has staged work, or for MAYA_BUSY_MS after her worker used the board", async () => {
    const { receiver, pen, told, tick } = board();
    const sender = createBoardSender({ sessionId: "s1", senderId: "w1", transport: { call: async (request) => { const r = receiver.handle(request); told(); return r; } } });
    await sender.connect();
    expect(pen.start()).toBe(false);
    tick(MAYA_BUSY_MS);
    const batch = { transactionId: "b1", commands: [{ op: "write", id: "w", text: "hi", place: { region: "main" } }] };
    expect(await sender.send(batch, { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
    tick(MAYA_BUSY_MS);
    // Staged: the child waits, and none of Maya's work is cancelled.
    expect(pen.start()).toBe(false);
    expect(receiver.staged()).toHaveLength(1);
    receiver.release("b1", SCOPE);
    expect(pen.start()).toBe(true);
    expect(pen.finish(line(0.5), WIDTH)).toBe(true);
    // A status read is Maya using the board too.
    expect(await sender.sync()).toBe(true);
    tick(MAYA_BUSY_MS - 1);
    expect(pen.start()).toBe(false);
    tick(1);
    expect(pen.start()).toBe(true);
  });

  it("a dropped stroke gives the pen back with no ink; the pen is held once", () => {
    const { receiver, pen, kept } = board();
    expect(pen.start()).toBe(true);
    expect(pen.start()).toBe(false);
    pen.drop();
    pen.drop();
    expect(receiver.snapshot().events).toEqual([]);
    expect(kept).not.toHaveBeenCalled();
    expect(penHolder(receiver)).toBe("maya");
    expect(pen.finish(line(0.5), WIDTH)).toBe(false);
  });

  it("a restored receiver shows its ink at once, and the ink replays on an empty board", () => {
    const first = board();
    first.pen.start();
    first.pen.finish(line(0.3), WIDTH);
    expect(childInk(restoreScene(first.receiver.snapshot())!)).toHaveLength(1);
    const receiver = createBoardReceiver({ sessionId: "s1", snapshot: first.receiver.snapshot() });
    const pen = createVoicePen();
    pen.attach(receiver, () => {}, { live: () => true, offered: () => true });
    expect(pen.view().ink.map((s) => s.stroke)).toEqual([line(0.3)]);
  });

  it("the returned changed tells the board's owner", () => {
    const { told, changed } = board();
    told(true);
    expect(changed).toHaveBeenCalledWith(true);
  });

});
