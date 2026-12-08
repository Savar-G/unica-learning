import { describe, expect, it, vi } from "vitest";
import type { Batch } from "@/lib/board";
import { createBoardReceiver, createBoardSender, type BoardSender, type PenHolder, type SendResult } from "@/lib/board-protocol";
import { createMemoryTransport } from "@/lib/board-protocol-memory";
import { penPatientSender, readChildInk } from "@/lib/board-pen-wait";
import type { SpeechScope } from "@/lib/board-speech";

// The worker's sender patient with the child's pen (UNI-392): a fake sender for each answer, then the real receiver and
// sender over the in-memory transport for a stroke between two of Maya's batches.

const SCOPE: SpeechScope = { utteranceId: "u1", generation: 1 };
const BATCH: Batch = { transactionId: "b1", commands: [] };
const OK: SendResult = { ok: true, batchId: "b1", state: "accepted" };
const fail = (code: "pen_with_child" | "stale_revision" | "refused" | "unreachable"): SendResult => ({ ok: false, code, reason: code });

/** A sender that answers `send` from a list, and whose pen follows `pens` on each sync. */
function fakeSender(answers: SendResult[], pens: PenHolder[] = [], synced = true) {
  let pen: PenHolder = answers[0]?.ok === false && answers[0].code === "pen_with_child" ? "child" : "maya";
  const sender = {
    send: vi.fn(async () => answers.shift()!),
    sync: vi.fn(async () => {
      pen = pens.shift() ?? pen;
      return synced;
    }),
    pen: () => pen,
    snapshot: () => ({ events: [] }),
  };
  return sender as unknown as BoardSender & { send: typeof sender.send; sync: typeof sender.sync };
}
const noSleep = vi.fn(async () => {});

describe("penPatientSender", () => {
  it("passes every other answer through untouched, with no read: a lesson with no child ink is as before", async () => {
    for (const answer of [OK, fail("refused"), fail("unreachable")]) {
      const sender = fakeSender([answer]);
      expect(await penPatientSender(sender, { sleep: noSleep }).send(BATCH, { scope: SCOPE })).toEqual(answer);
      expect(sender.send).toHaveBeenCalledTimes(1);
      expect(sender.sync).not.toHaveBeenCalled();
    }
  });

  it("stale_revision: reads the board, then sends once more", async () => {
    const sender = fakeSender([fail("stale_revision"), OK]);
    expect(await penPatientSender(sender, { sleep: noSleep }).send(BATCH, { scope: SCOPE })).toEqual(OK);
    expect(sender.sync).toHaveBeenCalledTimes(1);
    expect(sender.send).toHaveBeenCalledTimes(2);
  });

  it("stale_revision twice: the second answer comes back as it is", async () => {
    const sender = fakeSender([fail("stale_revision"), fail("stale_revision")]);
    expect(await penPatientSender(sender, { sleep: noSleep }).send(BATCH, { scope: SCOPE })).toMatchObject({ ok: false, code: "stale_revision" });
    expect(sender.send).toHaveBeenCalledTimes(2);
  });

  it("stale_revision with a read that fails: the refusal comes back, with no second send", async () => {
    const sender = fakeSender([fail("stale_revision"), OK], [], false);
    expect(await penPatientSender(sender, { sleep: noSleep }).send(BATCH, { scope: SCOPE })).toMatchObject({ code: "stale_revision" });
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it("pen_with_child: waits in steps, reading the board, until the pen is Maya's, then sends again", async () => {
    const sleep = vi.fn(async () => {});
    const sender = fakeSender([fail("pen_with_child"), fail("stale_revision"), OK], ["child", "child", "maya"]);
    expect(await penPatientSender(sender, { sleep, stepMs: 150, limitMs: 3000 }).send(BATCH, { scope: SCOPE })).toEqual(OK);
    expect(sleep).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(150);
    // Three reads while it waited, one after the stale revision of the stroke it waited for.
    expect(sender.sync).toHaveBeenCalledTimes(4);
    expect(sender.send).toHaveBeenCalledTimes(3);
  });

  it("pen_with_child past the limit: the refusal comes back", async () => {
    const sleep = vi.fn(async () => {});
    const sender = fakeSender([fail("pen_with_child"), OK]);
    expect(await penPatientSender(sender, { sleep, stepMs: 150, limitMs: 3000 }).send(BATCH, { scope: SCOPE })).toMatchObject({ code: "pen_with_child" });
    expect(sleep).toHaveBeenCalledTimes(20);
    expect(sender.send).toHaveBeenCalledTimes(1);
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

  async function call() {
    const receiver = createBoardReceiver({ sessionId: "s1" });
    const raw = createBoardSender({ sessionId: "s1", senderId: "w1", transport: createMemoryTransport(receiver) });
    expect(await raw.connect()).toEqual({ ok: true });
    return { receiver, raw, sender: penPatientSender(raw, { sleep: async () => {} }) };
  }

  it("a stroke between two batches: the plain sender is refused, the patient one gets the batch on", async () => {
    const { receiver, raw, sender } = await call();
    expect(await sender.send(put("a"), { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
    receiver.release("a", SCOPE);
    receiver.takePen(receiver.scope());
    expect(receiver.addInk(ink)).toMatchObject({ ok: true });
    receiver.givePen();
    expect(await raw.send(put("b"), { scope: SCOPE })).toMatchObject({ ok: false, code: "stale_revision" });
    expect(await sender.send(put("b"), { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
    expect(raw.snapshot().events.filter((e) => e.kind === "ink")).toHaveLength(1);
  });

  it("readChildInk observes only when the read brought new ink", async () => {
    const { receiver, sender } = await call();
    const observe = vi.fn(async () => {});
    await readChildInk(sender, observe);
    expect(observe).not.toHaveBeenCalled();
    receiver.takePen(receiver.scope());
    receiver.addInk(ink);
    receiver.givePen();
    await readChildInk(sender, observe);
    expect(observe).toHaveBeenCalledTimes(1);
    await readChildInk(sender, observe);
    expect(observe).toHaveBeenCalledTimes(1);
  });
});
