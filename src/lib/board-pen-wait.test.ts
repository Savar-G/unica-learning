import { describe, expect, it, vi } from "vitest";
import type { Batch } from "@/lib/board";
import { createBoardReceiver, createBoardSender, type BoardSender, type PenHolder, type SendResult } from "@/lib/board-protocol";
import { createMemoryTransport } from "@/lib/board-protocol-memory";
import { childInkReader, PEN_WAIT_MS, penPatientSender } from "@/lib/board-pen-wait";
import type { SpeechScope } from "@/lib/board-speech";

// The worker's sender patient with the child's pen (UNI-392): a fake sender for each answer, then the real receiver and
// sender over the in-memory transport for strokes between two of Maya's batches.

const SCOPE: SpeechScope = { utteranceId: "u1", generation: 1 };
const BATCH: Batch = { transactionId: "b1", commands: [] };
const OK: SendResult = { ok: true, batchId: "b1", state: "accepted" };
const fail = (code: "pen_with_child" | "stale_revision" | "refused" | "unreachable"): SendResult => ({ ok: false, code, reason: code });

/** A sender that answers `send` from a list, and whose pen follows `pens` on each sync. */
function fakeSender(answers: SendResult[], pens: PenHolder[] = [], synced = true) {
  let pen: PenHolder = answers[0]?.ok === false && answers[0].code === "pen_with_child" ? "child" : "maya";
  const sender = {
    send: vi.fn(async () => answers.shift() ?? fail("stale_revision")),
    sync: vi.fn(async () => {
      pen = pens.shift() ?? pen;
      return synced;
    }),
    pen: () => pen,
    snapshot: () => ({ events: [] }),
    interrupt: vi.fn(async () => ({ ok: true as const })),
    cancel: vi.fn(async () => ({ ok: true as const, cancelled: [] })),
    connect: vi.fn(async () => ({ ok: true as const })),
  };
  return sender as unknown as BoardSender & { send: typeof sender.send; sync: typeof sender.sync; interrupt: typeof sender.interrupt };
}
/** A clock that moves only when the wrapper sleeps. */
function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: vi.fn(async (ms: number) => { t += ms; }) };
}

describe("penPatientSender", () => {
  it("passes every other answer through untouched, with no read: a lesson with no child ink is as before", async () => {
    for (const answer of [OK, fail("refused"), fail("unreachable")]) {
      const sender = fakeSender([answer]);
      expect(await penPatientSender(sender, fakeClock()).send(BATCH, { scope: SCOPE })).toEqual(answer);
      expect(sender.send).toHaveBeenCalledTimes(1);
      expect(sender.sync).not.toHaveBeenCalled();
    }
  });

  it("stale_revision again and again (the child drew several strokes): reads and sends until the batch goes on", async () => {
    const sender = fakeSender([fail("stale_revision"), fail("stale_revision"), fail("stale_revision"), OK]);
    expect(await penPatientSender(sender, fakeClock()).send(BATCH, { scope: SCOPE })).toEqual(OK);
    expect(sender.sync).toHaveBeenCalledTimes(3);
    expect(sender.send).toHaveBeenCalledTimes(4);
  });

  it("stale_revision with a read that fails: the refusal comes back, with no second send", async () => {
    const sender = fakeSender([fail("stale_revision"), OK], [], false);
    expect(await penPatientSender(sender, fakeClock()).send(BATCH, { scope: SCOPE })).toMatchObject({ code: "stale_revision" });
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it("stale_revision that never ends: the loop stops", async () => {
    const sender = fakeSender([]);
    expect(await penPatientSender(sender, fakeClock()).send(BATCH, { scope: SCOPE })).toMatchObject({ code: "stale_revision" });
    expect(sender.send.mock.calls.length).toBeLessThanOrEqual(40);
  });

  it("pen_with_child, then a stroke, then another: waits in steps with no send while the child holds the pen", async () => {
    const clock = fakeClock();
    const sender = fakeSender([fail("pen_with_child"), fail("pen_with_child"), fail("stale_revision"), OK], ["child", "maya", "child", "maya"]);
    expect(await penPatientSender(sender, { ...clock, stepMs: 150 }).send(BATCH, { scope: SCOPE })).toEqual(OK);
    expect(clock.sleep).toHaveBeenCalledWith(150);
    expect(sender.send).toHaveBeenCalledTimes(4);
  });

  it("pen_with_child past PEN_WAIT_MS (4 s, above the 2 s stroke): the refusal comes back", async () => {
    const clock = fakeClock();
    const sender = fakeSender([fail("pen_with_child"), OK]);
    expect(PEN_WAIT_MS).toBe(4000);
    expect(await penPatientSender(sender, { ...clock, stepMs: 150 }).send(BATCH, { scope: SCOPE })).toMatchObject({ code: "pen_with_child" });
    expect(clock.now()).toBeGreaterThanOrEqual(4000);
    expect(clock.now()).toBeLessThan(4300);
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it.each(["interrupt", "cancel", "connect"] as const)("%s during the wait ends it with the first refusal and sends nothing more", async (call) => {
    let wrapped: BoardSender | null = null;
    const sleep = vi.fn(async () => {
      if (sleep.mock.calls.length === 2) {
        if (call === "interrupt") await wrapped!.interrupt(SCOPE);
        else if (call === "cancel") await wrapped!.cancel(SCOPE);
        else await wrapped!.connect();
      }
    });
    const sender = fakeSender([fail("pen_with_child"), OK], ["child", "child", "maya"]);
    wrapped = penPatientSender(sender, { sleep, now: () => 0 });
    expect(await wrapped.send(BATCH, { scope: SCOPE })).toMatchObject({ code: "pen_with_child" });
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(sender[call]).toHaveBeenCalledTimes(1);
  });

  it("keeps the rest of the sender as it is", () => {
    const sender = fakeSender([]);
    const patient = penPatientSender(sender);
    expect(patient.sync).toBe(sender.sync);
    expect(patient.pen).toBe(sender.pen);
  });
});

describe("with the real receiver", () => {
  const ink = { page: 1, stroke: { erase: false, w: 5, pts: [[0.9, 0.9], [0.95, 0.95]] as [number, number][] }, boardWidth: 500 };
  const put = (id: string): Batch => ({ transactionId: id, commands: [{ op: "write", id: `n-${id}`, text: id, place: { region: "main" } }] });
  const stroke = (receiver: ReturnType<typeof createBoardReceiver>) => {
    receiver.takePen(receiver.scope());
    expect(receiver.addInk(ink)).toMatchObject({ ok: true });
    receiver.givePen();
  };

  async function call() {
    const receiver = createBoardReceiver({ sessionId: "s1" });
    const transport = createMemoryTransport(receiver);
    const raw = createBoardSender({ sessionId: "s1", senderId: "w1", transport });
    expect(await raw.connect()).toEqual({ ok: true });
    return { receiver, raw, transport, sender: penPatientSender(raw, fakeClock()) };
  }

  it("a stroke between two batches: the plain sender is refused, the patient one gets the batch on", async () => {
    const { receiver, raw, sender } = await call();
    expect(await sender.send(put("a"), { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
    receiver.release("a", SCOPE);
    stroke(receiver);
    expect(await raw.send(put("b"), { scope: SCOPE })).toMatchObject({ ok: false, code: "stale_revision" });
    expect(await sender.send(put("b"), { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
    expect(raw.snapshot().events.filter((e) => e.kind === "ink")).toHaveLength(1);
  });

  it("childInkReader reads the board on speech only when the child's screen kept more strokes than Maya read", async () => {
    const { receiver, sender, transport } = await call();
    const observe = vi.fn(async () => {});
    const reader = childInkReader(sender, observe);
    const before = transport.delivered.length;
    // A call with no ink: no extra board request, ever.
    await reader.speaking();
    await reader.speaking();
    expect(transport.delivered.length).toBe(before);
    stroke(receiver);
    reader.reported(1);
    await reader.speaking();
    expect(observe).toHaveBeenCalledTimes(1);
    const after = transport.delivered.length;
    await reader.speaking();
    expect(transport.delivered.length).toBe(after);
    expect(observe).toHaveBeenCalledTimes(1);
  });
});
