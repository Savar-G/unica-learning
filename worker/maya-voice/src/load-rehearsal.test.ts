import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { initializeLogger } from "@livekit/agents";
import { describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { liveReader } from "@/lib/maya-live-ai";
import { childVoice, gates, LOAD_LINES, LOAD_TIMES, loadPlan, planText, playLoad, runLevels, type Stage } from "./load-rehearsal";
import { wordsOf, type LoadCall } from "./load-report";
import { watched } from "./load-watch";
import { openaiPractice } from "./openai-practice";
import { RATE, readSpeech, speechCommand } from "./rehearsal-speech";

const FAST = { ...LOAD_TIMES, openMs: 60, gateMs: 200, lastMs: 200, replyMs: 40, quietMs: 1, quietLimitMs: 50, callMs: 400 };
const LINES = ["one", "two"];
const audio = LINES.map(() => new Int16Array(960).fill(1000));
const lag = () => ({ stop: () => 0 });

function stage(call: LoadCall, more: Partial<Stage> = {}) {
  const done: string[] = [];
  let over = false;
  const fake: Stage = {
    ear: { speaking: false, lastLoud: -Infinity, nextSound: async () => Date.now() + 5 },
    send: () => {}, over: () => over,
    join: async () => { call.open.push({ from: Date.now(), to: null }); },
    hangUp: async () => { done.push("hang up"); over = true; },
    finish: async () => { done.push("finish"); over = true; for (const x of call.open) x.to ??= Date.now(); },
    ...more,
  };
  return { fake, done };
}

describe("the plan", () => {
  it("runs 1, 2 and 4 calls once unless told otherwise, and says what it costs", () => {
    expect(loadPlan(undefined, undefined)).toMatchObject({ levels: [1, 2, 4], rounds: 1, calls: 7 });
    expect(loadPlan("8, 1,8", "3")).toMatchObject({ levels: [1, 8], rounds: 3, calls: 27 });
    expect(planText(loadPlan(undefined, undefined))).toMatch(/7 calls, about 14 call minutes, about US\$0\.98/);
  });

  it.each([["0", undefined], ["17", undefined], ["2.5", undefined], ["", undefined], ["2", "0"], ["2", "11"], ["16", "10"]])("refuses levels %s with rounds %s", (levels, rounds) => {
    expect(() => loadPlan(levels, rounds)).toThrow();
  });

  it("ends every call on words that are not said earlier in the script", () => {
    const [ending, ...before] = [...LOAD_LINES].reverse().map(wordsOf);
    expect(before.flat()).not.toContain(ending.at(-1));
  });
});

describe("one call", () => {
  it("says every line, hangs up right after the last words, and times the lines by the sound that was sent", async () => {
    const [call] = (await runLevels({ levels: [1], rounds: 1 }, {
      planned: 2, lag, times: FAST,
      call: async (call, start, last) => { const { fake, done } = stage(call); await playLoad({ call, lines: LINES, audio, stage: fake, start, last, times: FAST }); expect(done).toEqual(["hang up", "finish"]); },
    })).batches[0].calls;
    expect(call.said.map((x) => x.text)).toEqual(LINES);
    expect(call.said[0].to).toBeGreaterThanOrEqual(call.said[0].from);
    expect(call.said[0].replyMs).toBeGreaterThan(0);
    expect(call.said[1]).toMatchObject({ replyMs: null, noReply: false });
  });

  it("records no reply time when Maya made no sound", async () => {
    const call = { ...(await runLevels({ levels: [1], rounds: 1 }, { planned: 2, lag, times: FAST, call: async (call, start, last) => {
      const { fake } = stage(call, { ear: { speaking: false, lastLoud: -Infinity, nextSound: () => new Promise(() => {}) } });
      await playLoad({ call, lines: LINES, audio, stage: fake, start, last, times: FAST });
    } })).batches[0].calls[0] };
    expect(call.said[0]).toMatchObject({ replyMs: null, noReply: true });
  });

  it("sends the child's sound in 20 ms pieces, with silence around it", async () => {
    const sent: Int16Array[] = [];
    const child = childVoice((frame) => sent.push(frame));
    child.say(audio[0]);
    while (child.talking || sent.length < 5) await new Promise((done) => setTimeout(done, 5));
    child.stop();
    expect(sent.every((x) => x.length === 480)).toBe(true);
    expect(sent.filter((x) => x[0] === 1000)).toHaveLength(2);
  });
});

describe("the levels", () => {
  it("runs the calls of one level together and the levels one after another", async () => {
    let now = 0;
    const most: number[] = [];
    const { batches, skipped } = await runLevels({ levels: [1, 3], rounds: 2 }, { planned: 2, lag, times: FAST, call: async (call, start) => {
      call.open.push({ from: 0, to: 1 });
      most.push(++now);
      expect(await start.meet()).toBe(true);
      now--;
    } });
    expect(batches.map((b) => [b.round, b.level, b.calls.length])).toEqual([[1, 1, 1], [1, 3, 3], [2, 1, 1], [2, 3, 3]]);
    expect(Math.max(...most)).toBe(3);
    expect(skipped).toEqual([]);
  });

  it("stops the others before they speak and leaves out the rest when a call does not open", async () => {
    let n = 0;
    const { batches, skipped } = await runLevels({ levels: [2, 4], rounds: 2 }, { planned: 2, lag, times: FAST, call: async (call, start, last) => {
      const { fake } = stage(call, n++ ? {} : { join: async () => {} });
      await playLoad({ call, lines: LINES, audio, stage: fake, start, last, times: FAST });
    } });
    expect(batches).toHaveLength(1);
    expect(batches[0].calls.map((x) => [x.error, x.cancelled, x.said.length])).toEqual([["the voice line did not open", false, 0], [null, true, 0]]);
    expect(skipped).toEqual([{ level: 4, round: 1 }, { level: 2, round: 2 }, { level: 4, round: 2 }]);
  });

  it("keeps what a call measured when it fails half way, and gives up on a call that hangs", async () => {
    const run = (call: (call: LoadCall) => Promise<void>) => runLevels({ levels: [1], rounds: 1 }, { planned: 2, lag, times: FAST, call });
    const broken = await run(async (call) => { call.pieces.push({ at: 1, text: "one", apart: true }); throw new Error("dropped"); });
    expect(broken.batches[0].calls[0]).toMatchObject({ error: "dropped", pieces: [{ text: "one" }] });
    expect((await run(() => new Promise(() => {}))).batches[0].calls[0].error).toContain("did not finish");
  });

  it("does not wait at the last words for a call that is gone", async () => {
    const at = gates(3, 10_000);
    const [a, b, c] = [at(), at(), at()];
    c.leave();
    expect(await Promise.all([a.meet(), b.meet()])).toEqual([false, false]);
  });

  it("gives every call the same answer once one has waited too long, also a call that comes late", async () => {
    const at = gates(2, 20);
    const [a, b] = [at(), at()];
    expect(await a.meet()).toBe(false);
    expect(await b.meet()).toBe(false);
  });
});

describe("what the rehearsal sees of a call", () => {
  it("does not count the time between a closed line and the next one as open", async () => {
    initializeLogger({ pretty: false, level: "silent" });
    const server = new WebSocketServer({ port: 0 });
    await once(server, "listening");
    let lines = 0;
    server.on("connection", (ws) => ws.on("message", (raw) => {
      const { type } = JSON.parse(String(raw));
      if (type === "session.close") ws.send(JSON.stringify({ type: "session.closed" }));
      if (type !== "session.start") return;
      const first = !lines++;
      setTimeout(() => {
        ws.send(JSON.stringify({ type: "session.started", session: { id: "s" } }));
        if (first) ws.send(JSON.stringify({ type: "session.closed" }));
      }, first ? 0 : 150);
    }));
    const { service, seen } = watched(openaiPractice("sk-test", { baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }));
    const duplex = (service.voice("marin") as unknown as { session(): { close(): Promise<void>; _configured: { set(): void } } }).session();
    duplex._configured.set();
    await expect.poll(() => seen.open.length).toBe(2);
    expect(seen.open[1].from - seen.open[0].to!).toBeGreaterThan(100);
    expect(seen.open[1].to).toBeNull();
    await duplex.close();
    server.close();
  });

  it("notes when the line is open, when words come and which checks finished, without changing them", async () => {
    initializeLogger({ pretty: false, level: "silent" });
    const server = new WebSocketServer({ port: 0 });
    await once(server, "listening");
    server.on("connection", (ws) => ws.on("message", (raw) => {
      const event = JSON.parse(String(raw));
      if (event.type === "session.close") ws.send(JSON.stringify({ type: "session.closed" }));
      if (event.type !== "session.start") return;
      ws.send(JSON.stringify({ type: "session.started", session: { id: "s1" } }));
      for (const [delta, start_ms, end_ms] of [["I got", 0, 400], [" fif", 400, 600], ["ty", 600, 700], ["then", 1900, 2100]]) ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta, start_ms, end_ms }));
    }));
    const replies = [{ safety: "none", unsafe_request: false, leaving: false, helped: false }, { safety: "maybe" }];
    const send = (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(replies.shift()) } }] }))) as typeof fetch;
    const { service, seen } = watched(openaiPractice("sk-test", { baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, send }));
    const duplex = (service.voice("marin") as unknown as { session(): { close(): Promise<void>; _configured: { set(): void } } }).session();
    duplex._configured.set();
    await expect.poll(() => seen.pieces.length).toBe(4);
    expect(seen.open).toEqual([{ from: expect.any(Number), to: null }]);
    expect(seen.pieces.map((x) => [x.text, x.apart])).toEqual([["I got", true], [" fif", false], ["ty", false], ["then", true]]);
    await duplex.close();
    expect(seen.open[0].to).toBeGreaterThanOrEqual(seen.open[0].from);
    server.close();

    const reader = liveReader(service.checks);
    const read = () => reader.read({ child: "I got 56", before: null, earlier: [] }, AbortSignal.timeout(1000));
    expect(await read()).toMatchObject({ safety: null });
    await expect(read()).rejects.toThrow("not valid JSON");
    expect(seen.checks).toMatchObject([{ child: "I got 56", ok: true, done: expect.any(Number) }, { ok: false, done: null }]);
  });
});

describe("the computer voice", () => {
  const wav = (samples: number[], { rate = RATE, channels = 1, junk = false } = {}) => {
    const chunk = (name: string, body: Buffer) => { const head = Buffer.alloc(8); head.write(name, "latin1"); head.writeUInt32LE(body.length, 4); return Buffer.concat([head, body]); };
    const format = Buffer.alloc(18);
    format.writeUInt16LE(1, 0); format.writeUInt16LE(channels, 2); format.writeUInt32LE(rate, 4); format.writeUInt16LE(16, 14);
    return Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVE", "latin1"), chunk("fmt ", format), ...(junk ? [chunk("LIST", Buffer.from("data"))] : []), chunk("data", Buffer.from(new Int16Array(samples).buffer))]);
  };
  const speech = Array.from({ length: RATE / 2 }, () => 2000);

  it("reads the sound and cuts the silence after it", () => {
    expect(readSpeech(wav([...speech, 0, 10, 0], { junk: true }))).toHaveLength(speech.length);
  });

  it("refuses silence, another speed, two channels and other files", () => {
    expect(() => readSpeech(wav(speech.map(() => 0)))).toThrow("no sound");
    expect(() => readSpeech(wav(speech, { rate: 16_000 }))).toThrow("24000");
    expect(() => readSpeech(wav(speech, { channels: 2 }))).toThrow("mono");
    expect(() => readSpeech(Buffer.from("<html>"))).toThrow("WAV");
  });

  it("never puts the words into the Windows script, and says when a computer has no voice", () => {
    const { file, args, env } = speechCommand("win32", "'; calc #", "C:/line.wav");
    expect(file).toBe("powershell.exe");
    expect(Buffer.from(args.at(-1)!, "base64").toString("utf16le")).not.toContain("calc");
    expect(env).toEqual({ MAYA_LINE_FILE: "C:/line.wav", MAYA_LINE_TEXT: "'; calc #" });
    expect(speechCommand("darwin", "Hi", "/line.wav")).toMatchObject({ file: "say", args: ["-v", "Samantha", "-o", "/line.wav", "--data-format=LEI16@24000", "Hi"] });
    expect(() => speechCommand("linux", "Hi", "/line.wav")).toThrow("Windows or macOS");
  });
});
