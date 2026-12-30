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
  clears = 0;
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
  override clearBuffer() { this.clears++; this.queue = []; this.flushed = true; this.settle(true); }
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
  return { timers, async advance(ms: number, step = 100) {
    for (const end = now + ms; now < end;) {
      now = Math.min(end, now + step);
      for (const [h, t] of [...due]) if (t.at <= now && due.delete(h)) t.run();
      await tick();
    }
  } };
}

describe("what reaches the child's speaker around a safety signal", () => {
  let cleanup: () => Promise<void> = async () => {};
  beforeAll(() => initializeLogger({ pretty: false, level: "silent" }));
  afterEach(() => cleanup());

  async function speaking(read: LiveReader["read"] = async () => CALM, firstWordsMs = 0) {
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
    const run = new LiveCallRun(opened.call, { mouth, reader: { read }, checker: null, notify: () => {}, timers: clock.timers, firstWordsMs });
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
    const child = async (level: number, ms: number) => {
      for (let i = 0; i < ms; i += 20) { run.childAudio(samples(level, 20), RATE); await clock.advance(20, 20); }
    };
    const behind = async () => { says(RISKY, 3000); await until(() => speaker.queuedMs > ROOM_MS); speaker.play(100); await until(() => speaker.queuedMs > ROOM_MS); };
    const fixedLine = () => until(() => speaker.heard.includes(FIXED), () => speaker.play(100));
    return { run, clock, speaker, alerts, sockets, says, child, until, behind, fixedLine, tts, store, get ready() { return ready; } };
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

  it("flushes queued room audio on ordinary child barge-in and resumes cleanly once listening ends", async () => {
    const s = await speaking();
    await s.behind();
    const before = s.speaker.clears;
    await s.child(4000, 300);
    expect(s.speaker.clears - before).toBe(1);
    expect(s.speaker.queuedMs).toBe(0);
    s.speaker.play(1000);
    expect(s.speaker.heard).toEqual([RISKY]);
    await s.child(0, 300);
    s.says(LATER, 200);
    await s.clock.advance(100);
    s.speaker.play(1000);
    expect(s.speaker.heard).toEqual([RISKY]);
    await s.child(0, 300);
    s.says(LATER, 500);
    await s.until(() => s.speaker.heard.filter((level) => level === LATER).length === 5, () => s.speaker.play(100));
    expect(s.speaker.heard).toEqual([RISKY, ...Array<number>(5).fill(LATER)]);
  });

  it("does not flush queued room audio for a short click under 120 ms", async () => {
    const s = await speaking();
    await s.behind();
    const before = s.speaker.clears;
    await s.child(4000, 80);
    await s.child(0, 200);
    expect(s.speaker.clears - before).toBe(0);
    expect(s.speaker.queuedMs).toBeGreaterThan(0);
    await s.until(() => s.speaker.heard.filter((level) => level === RISKY).length >= 5, () => s.speaker.play(100));
  });

  it("resumes room audio after sustained wordless noise reaches NOISE_MS", async () => {
    const s = await speaking();
    await s.behind();
    const before = s.speaker.clears;
    await s.child(4000, 3200);
    expect(s.speaker.clears - before).toBe(1);
    s.speaker.play(1000);
    expect(s.speaker.heard).toEqual([RISKY]);
    s.says(LATER, 500);
    await s.until(() => s.speaker.heard.filter((level) => level === LATER).length === 5, () => s.speaker.play(100));
    expect(s.speaker.heard).toEqual([RISKY, ...Array<number>(5).fill(LATER)]);
  });

  it("never resumes the room queue early when listening ends during a safety worry", async () => {
    let clear: (reading: LiveReading) => void = () => {};
    const s = await speaking(() => new Promise((resolve) => { clear = resolve; }));
    await s.behind();
    await s.child(4000, 300);
    s.run.heard("My uncle hits me.");
    await s.child(0, 700);
    s.says(LATER, 400);
    await s.clock.advance(200);
    s.speaker.play(1000);
    expect(s.speaker.heard).toEqual([RISKY]);
    clear(CALM);
    await s.until(() => !s.run.silent);
    s.says(LATER, 500);
    await s.until(() => s.speaker.heard.filter((level) => level === LATER).length === 5, () => s.speaker.play(100));
    expect(s.speaker.heard).toEqual([RISKY, ...Array<number>(5).fill(LATER)]);
  });

  it("does not clear or interrupt the fixed safety message when the child speaks during guarding", async () => {
    const s = await speaking(async () => CONCERN);
    await s.behind();
    s.run.heard("My uncle hits me.");
    await tick();
    const clears = s.speaker.clears;
    await s.child(4000, 300);
    await s.child(0, 700);
    expect(s.speaker.clears).toBe(clears);
    s.says(LATER, 400);
    await s.fixedLine();
    await s.until(() => s.speaker.pendingPlayoutSegments === 0, () => s.speaker.play(100));
    expect(s.speaker.heard).not.toContain(LATER);
    expect(s.speaker.heard).toContain(FIXED);
  });

  it("never resumes the room queue early when a brief sound ends during opening quiet", async () => {
    const s = await speaking(async () => CALM, 4000);
    await s.child(4000, 140);
    await s.child(0, 300);
    expect(s.run.silent).toBe(true);
    s.says(RISKY, 500);
    await s.clock.advance(300);
    s.speaker.play(1000);
    expect(s.speaker.heard).toEqual([]);
  });
});

describe("what the call report says of speech that was stopped", () => {
  const room = () => {
    let now = 1000;
    const queue = new LiveQueue(() => now);
    const sent: AudioFrame[] = [];
    const reader = queue.sending((async function* () { while (sent.length) yield sent.shift()!; })()).getReader();
    const come = (count = 1) => { for (let i = 0; i < count; i++) { const frame = frameOf(RISKY); queue.add(frame); sent.push(frame); } };
    return { queue, come, take: () => reader.read(), pass: (ms: number) => { now += ms; }, now: () => now };
  };

  it.each([[50, 0], [0, 0], [-40, 40], [-100, 100]])("undoes only sound that has not played when each piece was played as it came, stopped %i ms after the last one", async (after, unplayed) => {
    const r = room();
    const turns = new LiveTurns({ began: () => {}, sentence: () => {}, replyEnd: () => {}, replied: () => {}, stopped: () => {}, unheard: () => {} }, r.now);
    for (let i = 0; i < 3; i++) { turns.maya(samples(RISKY)); r.come(); await r.take(); r.pass(i < 2 ? PIECE_MS : PIECE_MS + after); }
    turns.unplayed(r.queue.stop());
    expect(turns.mutedSince(0)).toBe(unplayed);
  });

  it("counts what the room still holds and what waits behind it, and nothing that already played", async () => {
    const r = room();
    for (let i = 0; i < 5; i++) { r.come(); r.pass(PIECE_MS); }
    for (let i = 0; i < 3; i++) await r.take();
    r.pass(130);
    expect(r.queue.stop()).toBe(630 - 130);
  });

  it("tells how long sound has waited without stopping it, and does not count silence", async () => {
    const r = room();
    r.come(3);
    r.pass(150);
    expect([r.queue.queued, r.queue.stopped]).toEqual([150, false]);
    for (let i = 0; i < 3; i++) await r.take();
    r.pass(300);
    r.queue.add(frameOf(0));
    r.pass(5000);
    expect(r.queue.queued).toBe(0);
    const unread = new LiveQueue(r.now);
    unread.add(frameOf(RISKY));
    expect(unread.queued).toBe(0);
    r.pass(5000);
    expect(unread.queued).toBeUndefined();
  });

  it("counts waiting sound when everything the room was given has played", async () => {
    const r = room();
    r.come();
    await r.take();
    r.pass(PIECE_MS);
    r.come();
    r.pass(PIECE_MS);
    r.come();
    r.pass(PIECE_MS);
    expect(r.queue.stop()).toBe(200);
  });

  it("does not undo played sound when many pieces came at once", async () => {
    const r = room();
    r.come(10);
    for (let i = 0; i < 3; i++) await r.take();
    r.pass(150);
    expect(r.queue.stop()).toBe(50);
  });

  it("counts a first answer the room was never given, also after an earlier stop", async () => {
    const r = room();
    expect(r.queue.stop()).toBe(0);
    for (let i = 0; i < 2; i++) {
      r.queue.resume();
      r.come();
      r.pass(PIECE_MS);
      r.come();
      r.pass(PIECE_MS);
      expect(r.queue.stop()).toBe(200);
    }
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

  const spoken = () => {
    let now = 10_000;
    const sentences: string[] = [];
    const turns = new LiveTurns({ began: () => {}, sentence: (text) => void sentences.push(text), replyEnd: () => {}, replied: () => {}, stopped: () => {}, unheard: () => {} }, () => now);
    const sound = (ms: number, muted = false) => { for (let i = 0; i < ms; i += PIECE_MS) { turns.maya(samples(RISKY), RATE, muted); now += PIECE_MS; turns.tick(); } };
    const quiet = (ms: number) => { for (let i = 0; i < ms; i += PIECE_MS) { now += PIECE_MS; turns.tick(); } };
    const words = (text: string, ahead = 0) => turns.delta(text, now - 900 + ahead);
    const sum = () => { for (const word of ["Seven", " plus", " nine", " is", " fifteen."]) { words(word); sound(300); } };
    return { turns, sentences, sound, quiet, words, sum };
  };

  it.each([
    [0, ["Seven plus nine is fifteen."]], [100, ["Seven plus nine is … fifteen."]], [300, ["Seven plus nine is …"]], [900, ["Seven plus …"]], [1500, []],
  ])("keeps only the words that played when the last %i ms were thrown away", (ms, kept) => {
    const s = spoken();
    s.sum();
    s.turns.unplayed(ms);
    s.turns.finish();
    s.quiet(2000);
    expect(s.sentences).toEqual(kept);
  });

  it.each([[undefined, 0], [0, 0], [400, 400], [Infinity, 8800]])("gives out a sentence once it has played, with %s ms of sound waiting, and never waits for good", (queued, late) => {
    let now = 10_000;
    const seen: [string, number][] = [];
    const add = (kind: string) => () => void seen.push([kind, now]);
    const turns = new LiveTurns({ began: add("began"), sentence: add("sentence"), replyEnd: add("end"), replied: () => {}, stopped: () => {}, unheard: () => {} }, () => now, () => queued === undefined ? undefined : Math.min(queued, now));
    for (const word of ["Good.", " Next"]) { turns.delta(word, now - 900); for (let i = 0; i < 3; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; turns.tick(); } }
    for (let i = 0; i < 150; i++) { now += PIECE_MS; turns.tick(); }
    expect(seen.filter(([kind]) => kind === "began")).toEqual([["began", 10_000], ["began", 10_300]]);
    expect(seen.filter(([kind]) => kind !== "began").map(([kind]) => kind)).toEqual(["sentence", "sentence", "end"]);
    expect(seen.find(([kind]) => kind === "sentence")![1]).toBe(10_300 + late);
  });

  it("gives each waiting sentence its own time, and passes over one with no words", () => {
    const [now, seen] = [10_000, [] as [string, number][][]];
    let queued = 0;
    const turns: LiveTurns = new LiveTurns({ began: () => {}, sentence: () => void seen.push(turns.unsaid.map((x) => [x.text, x.from])), replyEnd: () => {}, replied: () => {}, stopped: () => {}, unheard: () => {} }, () => now, () => queued);
    turns.delta("Good. Next", 4000);
    turns.delta(" one. Then", 5000);
    expect(seen).toEqual([[["Next …", 4000]], [["Then …", 5000]]]);
    queued = 10_000;
    turns.delta(" three. [laughs]. More", 6000);
    expect(turns.waitingBefore(now, [])).toBe("Then three.");
    expect(turns.unsaid.map((x) => x.text)).toEqual(["Then three.", "More …"]);
  });

  it("does not trust words whose sound had not come yet", () => {
    const s = spoken();
    s.words("Seven plus nine");
    s.sound(500);
    s.words(" is fifteen.", 400);
    s.turns.unplayed(0);
    s.turns.finish();
    s.sound(500, true);
    s.quiet(2000);
    expect(s.sentences).toEqual(["Seven plus nine …"]);
  });

  it("marks a sentence that came as one piece of text when its end was thrown away", () => {
    const s = spoken();
    s.words("Seven plus nine is fifteen.");
    s.sound(1500);
    s.turns.unplayed(800);
    s.turns.finish();
    expect(s.sentences).toEqual(["… Seven plus nine is fifteen."]);
  });

  it("starts the next sentence clean after a cut", () => {
    const s = spoken();
    s.sum();
    s.turns.unplayed(300);
    expect(s.turns.unsaid.map((x) => x.text)).toEqual(["Seven plus nine is …"]);
    s.turns.finish();
    s.quiet(1000);
    s.words("Let's go on.");
    s.sound(800);
    s.quiet(1500);
    expect(s.sentences).toEqual(["Seven plus nine is …", "Let's go on."]);
  });

  it("leaves the words alone when nothing was stopped", () => {
    const s = spoken();
    s.words("Seven plus nine is fifteen.", 600);
    s.turns.unplayed(undefined);
    s.turns.finish();
    expect(s.sentences).toEqual(["Seven plus nine is fifteen."]);
  });

  it("ignores silent frames accumulated between turns when stopped on a later barge-in", async () => {
    const r = room();
    r.come(2);
    await r.take();
    await r.take();
    r.pass(300);
    for (let i = 0; i < 50; i++) { r.queue.add(frameOf(0)); r.pass(PIECE_MS); }
    expect(r.queue.stop()).toBe(0);
  });

  it("keeps an already-finished sentence closed when unplayed(0) runs after it, and never reopens an earlier turn", () => {
    let now = 10_000;
    const events: [string, string?][] = [];
    let queued = 300;
    const turns = new LiveTurns({ began: () => {}, sentence: (text) => void events.push(["sentence", text]), replyEnd: () => void events.push(["end"]), replied: () => {}, stopped: () => {}, unheard: () => {} }, () => now, () => queued);
    turns.delta("What is 27 plus 39?", now - 900);
    for (let i = 0; i < 4; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    turns.finish();
    expect(turns.replying).toBe(false);
    queued = 0;
    turns.unplayed(0);
    expect(turns.replying).toBe(false);
    now += 400;
    turns.tick();
    expect(events).toEqual([["sentence", "What is 27 plus 39?"], ["end"]]);

    events.length = 0;
    queued = 300;
    turns.delta("First turn.", now - 900);
    for (let i = 0; i < 4; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    turns.finish();
    turns.delta("Second", now - 900);
    turns.maya(samples(RISKY));
    now += PIECE_MS;
    queued = 0;
    turns.unplayed(100);
    now += 400;
    turns.tick();
    expect(events).toEqual([["sentence", "First turn."], ["end"]]);
  });

  it("discards unheard words across multiple pending closed turns when flushed audio covers both", () => {
    let now = 10_000;
    const sentences: string[] = [];
    let ends = 0;
    let queued = 800;
    const turns = new LiveTurns({ began: () => {}, sentence: (text) => void sentences.push(text), replyEnd: () => { ends++; }, replied: () => {}, stopped: () => {}, unheard: () => {} }, () => now, () => queued);
    turns.delta("First turn.", now - 900);
    for (let i = 0; i < 4; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    turns.finish();
    turns.delta("Second turn.", now - 900);
    for (let i = 0; i < 4; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    turns.finish();
    queued = 0;
    turns.unplayed(800);
    now += 400;
    turns.tick();
    expect(sentences).toEqual([]);
    expect(ends).toBe(2);
    expect(turns.replying).toBe(false);
  });

  it("does not mark a fully heard turn as interrupted when a second turn 200 ms later is flushed", () => {
    let now = 10_000;
    const sentences: string[] = [];
    let queued = 400;
    const turns = new LiveTurns({ began: () => {}, sentence: (text) => void sentences.push(text), replyEnd: () => {}, replied: () => {}, stopped: () => {}, unheard: () => {} }, () => now, () => queued);
    turns.delta("Seven plus nine is", now - 900);
    for (let i = 0; i < 3; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    turns.delta(" sixteen.", now - 900);
    for (let i = 0; i < 2; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    turns.finish();
    turns.delta("Next.", now - 900);
    for (let i = 0; i < 2; i++) { turns.maya(samples(RISKY)); now += PIECE_MS; }
    turns.finish();
    queued = 0;
    turns.unplayed(200);
    now += 400;
    turns.tick();
    expect(sentences).toEqual(["Seven plus nine is sixteen."]);
  });

  it("reports accurate stop latency when barge-in flushes buffered audio after an earlier burst", () => {
    let now = 1000;
    const stopped: number[] = [];
    const turns = new LiveTurns({ began: () => {}, sentence: () => {}, replyEnd: () => {}, replied: () => {}, stopped: (ms) => void stopped.push(ms), unheard: () => {} }, () => now);
    now = 1500;
    turns.maya(samples(RISKY, 1000), RATE);
    for (let at = 2200; at < 2500; at += 20) {
      now = at;
      turns.child(samples(4000, 20), RATE);
      if (at === 2300) turns.unplayed(200);
      turns.tick();
    }
    now = 2700;
    turns.tick();
    expect(stopped).toEqual([100]);
  });

  it("reports accurate stop latency when barge-in interrupts midway through an on-time frame", () => {
    let now = 1000;
    const stopped: number[] = [];
    const turns = new LiveTurns({ began: () => {}, sentence: () => {}, replyEnd: () => {}, replied: () => {}, stopped: (ms) => void stopped.push(ms), unheard: () => {} }, () => now);
    for (let at = 1000; at <= 1520; at += 20) {
      now = at;
      if (at <= 1400 && at % 100 === 0) turns.maya(samples(RISKY, 100), RATE);
      if (at >= 1340) turns.child(samples(4000, 20), RATE);
      if (at === 1440) turns.unplayed(0);
      turns.tick();
    }
    now = 1800;
    turns.tick();
    expect(stopped).toEqual([100]);
  });

  it("reports accurate stop latency when barge-in flushes frames that arrived in a simultaneous burst", () => {
    let now = 1000;
    const stopped: number[] = [];
    const turns = new LiveTurns({ began: () => {}, sentence: () => {}, replyEnd: () => {}, replied: () => {}, stopped: (ms) => void stopped.push(ms), unheard: () => {} }, () => now);
    for (let i = 0; i < 3; i++) turns.maya(samples(RISKY, 20), RATE);
    for (let at = 1020; at <= 1200; at += 20) {
      now = at;
      turns.child(samples(4000, 20), RATE);
      if (at === 1120) turns.unplayed(40);
      turns.tick();
    }
    now = 1500;
    turns.tick();
    expect(stopped).toEqual([100]);
  });
});
