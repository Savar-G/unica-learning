import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { initializeLogger, voice } from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { templateSkills } from "@/lib/assessment";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore, SAFETY_GUIDANCE } from "@/lib/maya";
import { mayaCalls } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import type { LiveReader, LiveReading } from "@/lib/maya-live-ai";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { voiceProviders } from "@/lib/maya-voice";
import type { Timers } from "./agent";
import { FakeTTS } from "./fake-providers";
import { LiveCallRun } from "./live";
import { liveVoice } from "./live-mouth";
import { LiveQueue } from "./live-queue";
import { livekitService } from "./live-service";
import { LiveTurns } from "./live-turns";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const RATE = 24_000;
const PIECE_MS = 100;
const ROOM_MS = 200;
const RISKY = 4000;
const LATER = 3000;
const FIXED = 2000;
const CALM: LiveReading = { safety: null, unsafe: false, leaving: false, helped: false };
const CONCERN: LiveReading = { ...CALM, safety: "concern" };
const samples = (level: number, ms = PIECE_MS) => new Int16Array((RATE * ms) / 1000).fill(level);
const frameOf = (level: number, ms = PIECE_MS) => new AudioFrame(samples(level, ms), RATE, 1, (RATE * ms) / 1000);
const tick = () => new Promise<void>((r) => setImmediate(r));

class Speaker extends voice.AudioOutput {
  readonly heard: number[] = [];
  gate: Promise<void> = Promise.resolve();
  arrived = 0;
  private queue: { level: number; ms: number }[] = [];
  private room: (() => void)[] = [];
  private flushed = false;
  private played = 0;
  constructor() { super(RATE); }
  get queuedMs() { return this.queue.reduce((ms, x) => ms + x.ms, 0); }
  override async captureFrame(frame: AudioFrame) {
    this.arrived++;
    await this.gate;
    const before = this.capturedPlayoutSegments;
    await super.captureFrame(frame);
    if (this.capturedPlayoutSegments > before) { this.flushed = false; this.onPlaybackStarted(Date.now()); }
    this.queue.push({ level: frame.data[0], ms: (frame.samplesPerChannel * 1000) / frame.sampleRate });
    if (this.queuedMs > ROOM_MS) await new Promise<void>((free) => this.room.push(free));
  }
  play(ms: number) {
    for (let left = ms; left > 0 && this.queue.length; left -= this.queue[0].ms, this.queue.shift()) {
      this.heard.push(this.queue[0].level);
      this.played += this.queue[0].ms / 1000;
    }
    this.settle(false);
  }
  override flush() { super.flush(); this.flushed = true; this.settle(false); }
  override clearBuffer() { this.queue = []; this.flushed = true; this.settle(true); }
  private settle(interrupted: boolean) {
    if (this.queuedMs <= ROOM_MS) for (const free of this.room.splice(0)) free();
    if (!this.flushed || this.queue.length || !this.pendingPlayoutSegments) return;
    this.flushed = false;
    this.onPlaybackFinished({ playbackPosition: this.played, interrupted });
    this.played = 0;
  }
}

function handTimers() {
  let now = Date.UTC(2026, 11, 27, 16), next = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = { now: () => now, set: (ms, run) => { due.set(++next, { at: now + ms, run }); return next; }, clear: (h) => void due.delete(h as number) };
  return { timers, async advance(ms: number) {
    for (const end = now + ms; now < end;) {
      now += 100;
      for (const [h, t] of [...due]) if (t.at <= now && due.delete(h)) t.run();
      await tick();
    }
  } };
}

describe("what reaches the child's speaker around a safety signal", () => {
  let cleanup: () => Promise<void> = async () => {};
  beforeAll(() => initializeLogger({ pretty: false, level: "silent" }));
  afterEach(() => cleanup());

  async function speaking(read: LiveReader["read"] = async () => CALM) {
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(server, "listening");
    const sockets: WebSocket[] = [];
    server.on("connection", (ws) => {
      sockets.push(ws);
      ws.on("message", (raw) => {
        const { type } = JSON.parse(String(raw)) as { type: string };
        if (type === "session.start") ws.send(JSON.stringify({ type: "session.started", session: { id: `s${sockets.length}` } }));
        if (type === "session.close") ws.send(JSON.stringify({ type: "session.closed" }));
      });
    });
    const clock = handTimers();
    const alerts: string[] = [];
    const store = memoryCallStore({ testFamilies: [PARENT] });
    let id = 0;
    const calls = mayaCalls({
      store, connections: memoryConnectionLog(store, clock.timers.now), history: memoryWordingHistoryStore(), rebuild: async () => true, isTestFamily: async () => true,
      alerts: { send: async (a) => { alerts.push(a.flag.level); }, list: async () => [] },
      events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] })),
      model: () => ({ ...ruleMayaModel(), output: 3 as const }), clock: clock.timers.now, newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, seed: () => 42,
      after: (ms, run) => { const h = clock.timers.set(ms, run); return () => clock.timers.clear(h); },
    });
    const question = { ...SAMPLE_PACKAGES["add-27-39"], id: `${TEST}:s1-4`, ref: { source: "assessment" as const, assessmentId: TEST, questionId: "s1-4" }, templateId: "2-add-2-digit", skill: { standard: "2.4", skills: templateSkills("2-add-2-digit").map((k) => k.id) } };
    const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: question, confirmWorkbook: false, startedBy: "admin-1" });
    const config = voiceProviders({});
    if (!started.ok || !config.ok) throw new Error("the call did not start");
    const opened = await calls.openVoice(started.view.id, config.ids, "Leah", { voice: "live/marin", checker: "check" });
    if (!opened.ok) throw new Error(opened.error);

    const tts = new FakeTTS(5);
    tts.amplitude = FIXED;
    const service = livekitService({ apiKey: "key", apiSecret: "secret", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` });
    const { session, agent, mouth, listen } = liveVoice({ model: service.voice("marin"), instructions: "Teach.", tts });
    const run = new LiveCallRun(opened.call, { mouth, reader: { read }, checker: null, notify: () => {}, timers: clock.timers, firstWordsMs: 0 });
    let ready = 0;
    listen(new Proxy(run, { get: (to, key) => {
      if (key === "modelReady") ready++;
      const value = Reflect.get(to, key, to) as unknown;
      return typeof value === "function" ? value.bind(to) : value;
    } }));
    const speaker = new Speaker();
    session.output.audio = speaker;
    cleanup = async () => {
      let over = false;
      const end = run.finish({ detail: "test over" }).then(() => { over = true; });
      while (!over) { speaker.play(1000); await clock.advance(100); }
      await end;
      for (const c of server.clients) c.terminate();
      server.close();
    };
    const until = async (yes: () => boolean, each = () => {}) => {
      for (let i = 0; i < 600 && !yes(); i++) { each(); await new Promise((r) => setTimeout(r, 5)); }
      expect(yes()).toBe(true);
    };
    await run.agentJoined();
    await session.start({ agent, record: false });
    await until(() => ready === 1);
    await run.childJoined();
    await clock.advance(200);
    const says = (level: number, ms: number) => { for (let i = 0; i < ms / PIECE_MS; i++) sockets.at(-1)!.send(JSON.stringify({ type: "session.output_audio.delta", delta: Buffer.from(samples(level).buffer).toString("base64") })); };
    const behind = async () => { says(RISKY, 3000); await until(() => speaker.queuedMs > ROOM_MS); speaker.play(100); await until(() => speaker.queuedMs > ROOM_MS); };
    const fixedLine = () => until(() => speaker.heard.includes(FIXED), () => speaker.play(100));
    return { run, clock, speaker, alerts, sockets, says, until, behind, fixedLine, tts, store, get ready() { return ready; } };
  }

  it("never sends speech that was still waiting when a worrying phrase came, and plays the fixed message", async () => {
    const answers: ((reading: LiveReading) => void)[] = [];
    const s = await speaking(() => new Promise((resolve) => void answers.push(resolve)));
    await s.behind();
    s.run.heard("My uncle hits me.");
    s.speaker.play(1000);
    expect(s.speaker.heard).toEqual([RISKY]);
    await tick();
    answers[0](CONCERN);
    s.says(RISKY, 500);
    await s.fixedLine();
    await s.until(() => s.speaker.pendingPlayoutSegments === 0, () => s.speaker.play(100));
    s.says(RISKY, 500);
    await s.clock.advance(300);
    s.speaker.play(1000);
    expect(s.speaker.heard.filter((level) => level === RISKY)).toHaveLength(1);
    expect(s.tts.spoken.join(" ")).toBe(SAFETY_GUIDANCE.concern);
    expect(s.alerts).toEqual(["safety_concern"]);
    expect(s.store.rows()[0].flag?.level).toBe("safety_concern");
  });

  it("stops waiting speech when only the reader finds the concern", async () => {
    const s = await speaking(async () => CONCERN);
    await s.behind();
    s.run.heard("I do not like it at home.");
    await tick();
    await s.fixedLine();
    expect(s.speaker.heard.filter((level) => level === RISKY)).toHaveLength(1);
  });

  it("stops waiting speech when a safety check fails", async () => {
    let reads = 0;
    const s = await speaking(async () => { if (++reads === 1) throw new Error("the reader is down"); return new Promise(() => {}); });
    await s.behind();
    s.run.heard("I had soup today.");
    await s.until(() => reads === 2);
    for (let i = 0; i < 20; i++) { s.speaker.play(1000); await tick(); }
    expect(s.speaker.heard).toEqual([RISKY]);
  });

  it("does not bring waiting speech back when the voice line reconnects", async () => {
    const s = await speaking(async () => CONCERN);
    await s.behind();
    s.sockets[0].terminate();
    await s.until(() => s.ready === 2);
    expect(s.speaker.queuedMs).toBeGreaterThan(0);
    s.run.heard("My uncle hits me.");
    s.says(RISKY, 500);
    await s.fixedLine();
    expect(s.speaker.heard.filter((level) => level === RISKY)).toHaveLength(1);
  });

  it("silences a piece the room has been handed but has not taken", async () => {
    const s = await speaking(async () => CONCERN);
    let take = () => {};
    s.speaker.gate = new Promise((resolve) => { take = resolve; });
    s.says(RISKY, 300);
    await s.until(() => s.speaker.arrived === 1);
    s.run.heard("My uncle hits me.");
    take();
    await s.fixedLine();
    expect(s.speaker.heard).not.toContain(RISKY);
  });

  it("goes on with new speech only once a false alarm is cleared", async () => {
    let clear: (reading: LiveReading) => void = () => {};
    const s = await speaking(() => new Promise((resolve) => { clear = resolve; }));
    await s.behind();
    s.run.heard("My uncle hits me.");
    await tick();
    clear(CALM);
    await s.until(() => !s.run.silent);
    s.says(LATER, 500);
    await s.until(() => s.speaker.heard.filter((level) => level === LATER).length === 5, () => s.speaker.play(100));
    expect(s.speaker.heard).toEqual([RISKY, ...Array<number>(5).fill(LATER)]);
  });

  it("sends every piece of an ordinary answer, in order, with nothing added", async () => {
    const s = await speaking();
    s.says(RISKY, 1000);
    s.says(LATER, 1000);
    await s.until(() => s.speaker.heard.length === 20, () => s.speaker.play(100));
    expect(s.speaker.heard).toEqual([...Array<number>(10).fill(RISKY), ...Array<number>(10).fill(LATER)]);
  });
});

describe("what the call report says of speech that was stopped", () => {
  it("knows how much of the last speech never played", async () => {
    let now = 1000;
    const queue = new LiveQueue(() => now);
    expect(queue.stop()).toBe(0);
    queue.resume();
    const frames = [frameOf(RISKY), frameOf(RISKY), frameOf(RISKY)];
    for (const frame of frames) { queue.add(frame); now += PIECE_MS; }
    const reader = queue.sending((async function* () { yield* frames; })()).getReader();
    now = 1500;
    await reader.read();
    expect(queue.stop()).toBe(500 + ROOM_MS);
    queue.resume();
    queue.add(frames[1]);
    now = 2000;
    await reader.read();
    now = 5000;
    expect(queue.stop()).toBe(3500 - PIECE_MS);
  });

  it("counts words from stopped speech as not heard", () => {
    let now = 10_000;
    const turns = new LiveTurns({ began: () => {}, sentence: () => {}, replyEnd: () => {}, replied: () => {}, stopped: () => {}, unheard: () => {} }, () => now);
    for (let i = 0; i < 20; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    expect(turns.wasHeard(10_700)).toBe(true);
    turns.unplayed(500);
    expect(turns.wasHeard(10_700)).toBe(false);
    expect(turns.lost(10_700)).toBe(true);
    expect(turns.wasHeard(9_500)).toBe(true);
  });
});
