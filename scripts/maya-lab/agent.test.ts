import { spawnSync } from "node:child_process";
import { ReadableStream } from "node:stream/web";
import { expect, it, vi } from "vitest";
import { AudioFrame } from "@livekit/rtc-node";
import { listenIn, readSetup } from "./agent";
import { LessonRoom } from "./lesson-room";

it("keeps Maya silent through LiveKit until the learner speaks", async () => {
  const room = new LessonRoom("subtract-52-28", () => {});
  room.listenFirst();
  let speak: (value: { frame: AudioFrame }) => void = () => {};
  const pushAudio = vi.fn();
  const session = {
    pushAudio,
    audioStream: new ReadableStream<{ frame: AudioFrame }>({
      start: (out) => {
        speak = (value) => out.enqueue(value);
      },
    }),
  };
  listenIn(session as unknown as Parameters<typeof listenIn>[0], room);
  const reader = session.audioStream.getReader();
  const loud = () => new AudioFrame(new Int16Array(480).fill(5000), 24000, 1, 480);
  const heard = async () => {
    speak({ frame: loud() });
    return (await reader.read()).value?.frame.data[0];
  };
  expect(await heard()).toBe(0);
  const mic = new AudioFrame(new Int16Array(960).fill(5000), 48000, 1, 960);
  session.pushAudio(mic);
  expect(pushAudio).toHaveBeenCalledExactlyOnceWith(mic);
  expect(await heard()).toBe(5000);
});

it("starts simulations on a known problem", () => {
  expect(readSetup({})).toEqual({ problem: "subtract-52-28", trade: false });
  expect(readSetup({ problem: "add-27-39", trade: true })).toEqual({ problem: "add-27-39", trade: true });
  expect(() => readSetup({ problem: "divide-9-3" })).toThrow("Unknown problem");
});

it("refuses to start billed simulation turns without approval", () => {
  const run = spawnSync(process.execPath, ["scripts/maya-lab/run-agent.mjs", "simulate"], {
    encoding: "utf8",
    env: { NODE_ENV: "test", PATH: "" },
  });
  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain("--paid-turns-approved");
});
