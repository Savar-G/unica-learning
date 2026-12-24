import { expect, it, vi } from "vitest";
import { createBoardReceiver, createBoardSender, type BoardRequest } from "@/lib/board-protocol";
import { boardRpcHandler, boardRpcTransport } from "@/lib/board-rpc";

const SCOPE = { utteranceId: "one", generation: 1 };
const batch = (id: string, text = "1") => ({ transactionId: id, commands: [{ op: "write", id, text, place: { region: "main" } }] });

function setup(options: { oldPage?: boolean; allowed?: () => boolean } = {}) {
  const receiver = createBoardReceiver({ sessionId: "call" });
  const changed = vi.fn();
  const handle = boardRpcHandler(receiver, { allowed: () => options.allowed?.() ?? true, changed });
  const sent: { payload: string }[] = [];
  let failNext: Error | null = null;
  const performRpc = async ({ payload }: { payload: string }) => {
    sent.push({ payload });
    if (failNext) { const error = failNext; failNext = null; throw error; }
    try {
      const p = JSON.parse(payload);
      if (options.oldPage && p.commit === true && p.data !== undefined) throw new Error("Incomplete board request.");
      return handle("worker", payload);
    } catch (error) { throw Object.assign(new Error((error as Error).message), { code: 1500 }); }
  };
  let id = 0;
  const transport = boardRpcTransport({ performRpc }, "child", () => String(++id));
  return { receiver, changed, sent, transport, fail: (error: Error) => { failNext = error; }, sender: createBoardSender({ sessionId: "call", senderId: "worker", transport }) };
}
const status: BoardRequest = { type: "status", sessionId: "call", since: 0 };

it("asks the board with one message, not two", async () => {
  const c = setup();
  expect((await c.sender.connect()).ok).toBe(true);
  expect(c.sent).toHaveLength(3);
  c.sent.length = 0;
  expect(await c.sender.send(batch("a"), { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
  expect(await c.sender.release("a", SCOPE)).toMatchObject({ ok: true });
  expect(c.sent.map(({ payload }) => JSON.parse(JSON.parse(payload).data).type)).toEqual(["apply", "release", "status"]);
  expect(c.receiver.snapshot().events.filter((e) => e.kind === "batch")).toHaveLength(1);
  expect(c.changed).toHaveBeenCalledTimes(6);
});

it("still draws on a page opened before one-message requests, and stops trying them there", async () => {
  const c = setup({ oldPage: true });
  expect((await c.sender.connect()).ok).toBe(true);
  expect(c.sent).toHaveLength(7);
  c.sent.length = 0;
  expect(await c.sender.send(batch("a"), { scope: SCOPE })).toMatchObject({ ok: true, state: "accepted" });
  expect(c.sent).toHaveLength(2);
});

it("cuts a request that is too long for one message into parts, also when it is long only in bytes", async () => {
  const c = setup();
  await c.sender.connect();
  for (const [id, text, parts] of [["long", "x".repeat(8_100), 9], ["wide", "数".repeat(4_500), 5]] as const) {
    c.sent.length = 0;
    await c.transport.call({ type: "apply", sessionId: "call", epoch: 1, sequence: 1, baseRevision: 0, batchId: id, utteranceId: "one", scope: SCOPE, commands: batch(id, text).commands });
    expect(c.sent.length).toBeGreaterThanOrEqual(parts);
    for (const { payload } of c.sent) expect(new TextEncoder().encode(payload).length).toBeLessThan(15 * 1024);
  }
  c.sent.length = 0;
  await c.transport.call(status);
  expect(c.sent).toHaveLength(1);
});

it("does not ask twice when the line failed, and keeps using one message after a page that was not ready", async () => {
  let ready = false;
  const c = setup({ allowed: () => ready });
  c.fail(Object.assign(new Error("Connection timeout"), { code: 1501 }));
  await expect(c.transport.call(status)).rejects.toThrow("timeout");
  expect(c.sent).toHaveLength(1);
  await expect(c.transport.call(status)).rejects.toThrow("does not own");
  ready = true;
  c.sent.length = 0;
  expect((await c.transport.call(status)).ok).toBe(true);
  expect(c.sent).toHaveLength(1);
});
