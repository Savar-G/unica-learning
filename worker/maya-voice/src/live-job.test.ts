import { EventEmitter } from "node:events";
import { initializeLogger } from "@livekit/agents";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ order: [] as string[], allow: true, providersFail: false, startFail: false }));
vi.mock("./providers", () => ({ makeProviders: async () => { if (state.providersFail) throw new Error("provider failed"); return { tts: { prewarm: () => { state.order.push("prewarm"); } } }; } }));
vi.mock("@/lib/maya-live", async (original) => ({ ...(await original<object>()), liveInstructions: () => "Listen." }));
vi.mock("./child-wait", () => ({ presenceOf: () => "here", waitForChild: async () => ({ child: null, why: "no_join" }) }));
vi.mock("./live-mouth", () => ({ liveVoice: () => ({ session: { start: async () => { if (state.startFail) throw new Error("start failed"); state.order.push("listening"); }, on: () => {} }, agent: {}, mouth: {}, listen: () => {} }) }));
vi.mock("./live", () => ({ LiveCallRun: class { segment = 1; done = null; async reserve() { state.order.push("money"); return state.allow; } async standDown() { state.order.push("standDown"); } } }));
import { endLiveCall, runLiveCall } from "./live-job";

initializeLogger({ pretty: false, level: "silent" });
beforeEach(() => { state.order.length = 0; state.allow = true; state.providersFail = false; state.startFail = false; });

function jobInput(extra: Record<string, unknown> = {}) {
  const localParticipant = { setAttributes: async () => { state.order.push("live in the app"); }, registerRpcMethod: () => {}, publishData: async () => {} };
  const room = Object.assign(new EventEmitter(), { localParticipant, remoteParticipants: new Map() });
  return {
    ctx: { room, shutdown: () => {}, addShutdownCallback: () => {} }, call: { id: "c", live: { session: {} }, boardSnapshot: undefined, release: async () => { state.order.push("release"); } }, facts: {}, identity: "child",
    providers: { ok: true, voice: { provider: "inference", apiKey: "k", apiSecret: "s" } }, monitoring: { flush: async () => {} }, cancelled: async () => false,
    ...extra,
  } as unknown as Parameters<typeof runLiveCall>[0];
}

it("tells the app the call is live only once the worker can hear, and starts prewarm before attributes round-trip", async () => {
  await runLiveCall(jobInput());
  expect(state.order).toEqual(["money", "listening", "prewarm", "live in the app", "standDown"]);
});

it("never starts a billable voice session when spend reservation refuses the call", async () => {
  state.allow = false;
  await runLiveCall(jobInput());
  expect(state.order).toEqual(["money"]);
});

it("releases the held spend reservation when provider setup fails before the call starts", async () => {
  state.providersFail = true;
  await expect(runLiveCall(jobInput())).rejects.toThrow("provider failed");
  expect(state.order).toEqual(["release"]);
});

it("stands down and releases spend when starting the live voice session fails", async () => {
  state.startFail = true;
  await expect(runLiveCall(jobInput())).rejects.toThrow("start failed");
  expect(state.order).toEqual(["money", "standDown", "release"]);
});

it("still flushes the reports when a live call it cannot run fails to end", async () => {
  const flush = vi.fn(async () => {});
  const call = { id: "c", end: async () => { throw new Error("down"); } } as unknown as Parameters<typeof endLiveCall>[0];
  await expect(endLiveCall(call, { flush })).rejects.toThrow("down");
  expect(flush).toHaveBeenCalledOnce();
});
