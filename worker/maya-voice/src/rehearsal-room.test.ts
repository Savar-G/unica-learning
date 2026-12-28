import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { childIdentity } from "@/lib/maya-voice";
import type { Stage } from "./load-rehearsal";
import { rehearseInRoom } from "./rehearsal";

const lab = vi.hoisted(() => ({ rooms: [] as FakeRoom[], log: [] as string[], connect: (async () => {}) as (room: number) => Promise<void>, published: () => {}, jobOver: false }));

type Listener = (...args: unknown[]) => void;
interface FakeRoom { listeners: Map<string, Set<Listener>>; emit(event: string, ...args: unknown[]): void }

vi.mock("@livekit/rtc-node", async (original) => {
  const real = await original<typeof import("@livekit/rtc-node")>();
  class Room implements FakeRoom {
    listeners = new Map<string, Set<Listener>>();
    localParticipant: object | undefined;
    private readonly nth = lab.rooms.push(this) - 1;
    on(event: string, run: Listener) { this.listeners.set(event, (this.listeners.get(event) ?? new Set()).add(run)); }
    off(event: string, run: Listener) { this.listeners.get(event)?.delete(run); }
    emit(event: string, ...args: unknown[]) { for (const run of this.listeners.get(event) ?? []) run(...args); }
    async connect() {
      await lab.connect(this.nth);
      this.localParticipant = { registerRpcMethod: () => {}, performRpc: async () => { lab.log.push("hang up"); }, publishTrack: async () => { lab.log.push("publish"); lab.published(); } };
    }
    async disconnect() { lab.log.push(`leave ${this.nth}`); }
  }
  return { ...real, Room, AudioSource: class { async captureFrame() {} }, LocalAudioTrack: { createAudioTrack: () => ({}) } };
});
vi.mock("./live-job", () => ({ runLiveCall: async ({ cancelled }: { cancelled(): Promise<boolean> }) => {
  while (!await cancelled()) await new Promise((done) => setTimeout(done, 5000));
  lab.jobOver = true;
} }));

const { RoomEvent, TrackSource } = await import("@livekit/rtc-node");
const CHILD = childIdentity("22222222-2222-4222-8222-222222222222");
const subscribed = (identity: string, source = TrackSource.SOURCE_MICROPHONE) => lab.rooms[0].emit(RoomEvent.TrackSubscribed, {}, { source }, { identity });
const listening = () => lab.rooms[0].listeners.get(RoomEvent.TrackSubscribed)?.size ?? 0;
const enter = () => rehearseInRoom({ question: "add-27-39" }, "livekit", async (_ready, stage: Stage) => {
  try { await stage.join(); lab.log.push("joined"); } finally { await stage.finish(); }
});

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(lab, { rooms: [], log: [], connect: async () => {}, published: () => {}, jobOver: false });
  for (const [name, value] of Object.entries({ LIVEKIT_URL: "ws://127.0.0.1:1", LIVEKIT_API_KEY: "test", LIVEKIT_API_SECRET: "test", MAYA_VOICE_PRIVACY_CONFIRMED: "livekit-inference-zdr,child-use-approved" })) vi.stubEnv(name, value);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("joins only after the worker hears the child's own microphone", async () => {
  lab.published = () => { expect(listening()).toBe(1); subscribed("someone else"); subscribed(CHILD, TrackSource.SOURCE_CAMERA); };
  const done = enter();
  await vi.advanceTimersByTimeAsync(5000);
  expect(lab.log).toEqual(["publish"]);
  subscribed(CHILD);
  await vi.advanceTimersByTimeAsync(0);
  expect(lab.log).toContain("joined");
  expect(listening()).toBe(0);
  await vi.advanceTimersByTimeAsync(20_000);
  await done;
});

it("gives up and cleans up when the worker never hears the microphone", async () => {
  const failed = expect(enter()).rejects.toThrow("did not hear the child's microphone");
  await vi.advanceTimersByTimeAsync(60_000);
  await failed;
  expect(listening()).toBe(0);
  expect(lab.log).toEqual(expect.arrayContaining(["hang up", "leave 0", "leave 1"]));
  expect([lab.log.includes("joined"), lab.jobOver]).toEqual([false, true]);
});

it("keeps the real error and cleans up when the child cannot connect", async () => {
  lab.connect = async (room) => { if (room === 1) throw new Error("no way in"); };
  const failed = expect(enter()).rejects.toThrow("no way in");
  await vi.advanceTimersByTimeAsync(60_000);
  await failed;
  expect(lab.log).toEqual(expect.arrayContaining(["leave 0", "leave 1"]));
  expect([lab.log.includes("hang up"), lab.jobOver]).toEqual([false, true]);
});
