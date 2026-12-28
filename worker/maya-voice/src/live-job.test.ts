import { EventEmitter } from "node:events";
import { initializeLogger } from "@livekit/agents";
import { expect, it, vi } from "vitest";

const order = vi.hoisted(() => [] as string[]);
vi.mock("./providers", () => ({ makeProviders: async () => ({ tts: { prewarm: () => {} } }) }));
vi.mock("@/lib/maya-live", async (original) => ({ ...(await original<object>()), liveInstructions: () => "Listen." }));
vi.mock("./child-wait", () => ({ presenceOf: () => "here", waitForChild: async () => ({ child: null, why: "no_join" }) }));
vi.mock("./live-mouth", () => ({ liveVoice: () => ({ session: { start: async () => { order.push("listening"); }, on: () => {} }, agent: {}, mouth: {}, listen: () => {} }) }));
vi.mock("./live", () => ({ LiveCallRun: class { segment = 1; done = null; async reserve() { order.push("money"); return true; } async standDown() {} } }));
import { endLiveCall, runLiveCall } from "./live-job";

initializeLogger({ pretty: false, level: "silent" });

it("tells the app the call is live only once the worker can hear", async () => {
  const localParticipant = { setAttributes: async () => { order.push("live in the app"); }, registerRpcMethod: () => {}, publishData: async () => {} };
  const room = Object.assign(new EventEmitter(), { localParticipant, remoteParticipants: new Map() });
  await runLiveCall({
    ctx: { room, shutdown: () => {}, addShutdownCallback: () => {} }, call: { id: "c", live: { session: {} }, boardSnapshot: undefined }, facts: {}, identity: "child",
    providers: { ok: true, voice: { provider: "inference", apiKey: "k", apiSecret: "s" } }, monitoring: { flush: async () => {} }, cancelled: async () => false,
  } as unknown as Parameters<typeof runLiveCall>[0]);
  expect(order).toEqual(["money", "listening", "live in the app"]);
});

it("still flushes the reports when a live call it cannot run fails to end", async () => {
  const flush = vi.fn(async () => {});
  const call = { id: "c", end: async () => { throw new Error("down"); } } as unknown as Parameters<typeof endLiveCall>[0];
  await expect(endLiveCall(call, { flush })).rejects.toThrow("down");
  expect(flush).toHaveBeenCalledOnce();
});
