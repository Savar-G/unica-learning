import { ReadableStream, type ReadableStreamDefaultController } from "node:stream/web";
import { EventEmitter } from "node:events";
import { initializeLogger, normalizeLanguage, stt, voice } from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoardReceiver, createBoardSender } from "@/lib/board-protocol";
import { createMemoryTransport } from "@/lib/board-protocol-memory";
import { createBoardSpeech } from "@/lib/board-speech";
import { templateSkills } from "@/lib/assessment";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore, PAUSES } from "@/lib/maya";
import { mayaCalls, type CallSeams } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { ruleConversationalModel, ruleMayaModel } from "@/lib/maya-model-fake";
import type { MayaModel } from "@/lib/maya-model";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { asksForNumber, GREETING_ID, GREETING_TEXT, turnSilences, VOICE_TUNING_DEFAULTS, voiceProviders, type TurnSilence } from "@/lib/maya-voice";
import type { QuestionPackage } from "@/lib/question-package";
import { OpeningWait } from "./opening";
import { spokenMath } from "@/lib/maya-voice-spoken";
import type { VoiceCall } from "@/lib/maya-call";
import { VoiceCallRun, voiceSession, type Timers } from "./agent";
import { FakeTTS } from "./fake-providers";
import { makeProviders } from "./providers";

initializeLogger({ pretty: false, level: "silent" });

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const PKG: QuestionPackage = {
  ...SAMPLE_PACKAGES["add-27-39"],
  id: `${TEST}:s1-4`,
  ref: { source: "assessment", assessmentId: TEST, questionId: "s1-4" },
  templateId: "2-add-2-digit",
  skill: { standard: "2.4", skills: templateSkills("2-add-2-digit").map((k) => k.id) },
};

class SilentMicrophone extends voice.AudioInput {
  private controller!: ReadableStreamDefaultController<AudioFrame>;
  constructor() {
    super();
    this.multiStream.addInputStream(new ReadableStream<AudioFrame>({ start: (c) => void (this.controller = c) }));
  }
  push() { this.controller.enqueue(new AudioFrame(new Int16Array(320), 16_000, 1, 320)); }
}

class Speaker extends voice.AudioOutput {
  private captured = 0;
  private pendingStarts = 0;
  constructor() { super(24_000); }
  override async captureFrame(frame: AudioFrame) {
    const before = this.capturedPlayoutSegments;
    await super.captureFrame(frame);
    this.captured += frame.samplesPerChannel / frame.sampleRate;
    if (this.capturedPlayoutSegments > before) {
      this.pendingStarts = this.capturedPlayoutSegments;
      this.onPlaybackStarted(Date.now());
    }
  }
  private finish(interrupted: boolean) {
    if (this.pendingPlayoutSegments > 0) this.onPlaybackFinished({ playbackPosition: interrupted ? 0 : this.captured, interrupted });
    this.captured = 0;
  }
  override flush() { super.flush(); this.finish(false); }
  override clearBuffer() { this.finish(true); }
}

class ProbeSTT extends stt.STT {
  label = "probe.STT";
  events = new EventEmitter();
  constructor() { super({ streaming: true, interimResults: true }); }
  async _recognize(): Promise<stt.SpeechEvent> { throw new Error("stream only"); }
  stream() { return new ProbeStream(this); }
  send(type: stt.SpeechEventType, text = "") {
    this.events.emit("event", { type, ...(text ? { alternatives: [{ language: normalizeLanguage("en"), text, startTime: 0, endTime: 0, confidence: 0.95 }] } : {}) });
  }
  says(text: string) {
    this.send(stt.SpeechEventType.START_OF_SPEECH);
    this.send(stt.SpeechEventType.FINAL_TRANSCRIPT, text);
    this.send(stt.SpeechEventType.END_OF_SPEECH);
  }
}
class ProbeStream extends stt.SpeechStream {
  label = "probe.Stream";
  constructor(readonly source: ProbeSTT) { super(source); }
  async run() {
    const put = (event: stt.SpeechEvent) => this.queue.put(event);
    this.source.events.on("event", put);
    try { for await (const frame of this.input) { void frame; if (this.abortSignal.aborted) break; } }
    finally { this.source.events.off("event", put); }
  }
}

function handClock() {
  let next = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    now: () => Date.now(),
    set: (ms, run) => { due.set(++next, { at: Date.now() + ms, run }); return next; },
    clear: (h) => void due.delete(h as number),
  };
  const advance = async (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
    for (const [h, t] of [...due].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at > Date.now()) continue;
      due.delete(h);
      t.run();
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  return { timers, advance, pending: () => due.size };
}

const waitFor = async (check: () => boolean, what: string) => {
  const end = performance.now() + 10_000;
  while (!check()) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};
const pause = () => new Promise((r) => setTimeout(r, 120));

let cleanup: (() => Promise<void>) | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 1, 16, 0, 0));
});
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  vi.useRealTimers();
});

const GREETED = { greeting: GREETING_TEXT } as const;
const heard = (said: readonly string[]) => said.join(" ");
const times = (text: string, part: string) => text.split(part).length - 1;

async function voiceCall(options: { greeting?: boolean; numberContinueMs?: number; patience?: { normal: TurnSilence; number: TurnSilence; set(limits: TurnSilence): void }; speech?: ProbeSTT; childFirst?: boolean; model?: MayaModel; beforeJoin?(call: VoiceCall): void } = {}) {
  const clock = handClock();
  let n = 0;
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const seams: CallSeams = {
    store,
    connections: memoryConnectionLog(store, () => Date.now()),
    alerts: { send: async () => {}, list: async () => [] },
    history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] })),
    rebuild: vi.fn(async () => true),
    model: (id) => (id === null || id === "fake" ? options.model ?? (options.childFirst ? ruleConversationalModel() : ruleMayaModel()) : null),
    isTestFamily: async (p) => p === PARENT,
    clock: () => Date.now(),
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    seed: () => 42,
  };
  const calls = mayaCalls(seams);
  const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: PKG, startedBy: "admin-1" });
  if (!started.ok) throw new Error(started.error);
  const config = voiceProviders({});
  if (!config.ok) throw new Error("fake providers");
  const opened = await calls.openVoice(started.view.id, config.ids, "Leah");
  if (!opened.ok) throw new Error(opened.error);
  const providers = await makeProviders(config, { fakeMsPerChar: 1 });
  const session = voiceSession({ ...providers, stt: options.speech ?? providers.stt }, { endpointingMs: 20, aecWarmupDuration: 0 });
  const microphone = new SilentMicrophone();
  session.input.audio = microphone;
  session.output.audio = new Speaker();
  const receiver = createBoardReceiver({ sessionId: started.view.id, clock: () => Date.now() });
  const sender = createBoardSender({ sessionId: started.view.id, senderId: "worker", transport: createMemoryTransport(receiver) });
  const board = createBoardSpeech({ sender, now: () => Date.now(), observe: (snapshot) => opened.call.observeBoard(snapshot) });
  const stage = vi.spyOn(board, "stage");
  const run = new VoiceCallRun(session, opened.call, {
    board, timers: clock.timers, notify: () => {},
    ...(options.greeting ? GREETED : {}),
    ...(options.numberContinueMs !== undefined ? { numberContinueMs: options.numberContinueMs } : {}),
    ...(options.patience ? { patience: options.patience } : {}),
  });
  await run.agentJoined();
  await session.start({ agent: run.agent });
  run.attachBoardAudio();
  run.attachTurnTiming();
  microphone.push();
  cleanup = async () => { await run.finish({ detail: "test over" }); };
  const said = () => (providers.tts as FakeTTS).spoken;
  options.beforeJoin?.(opened.call);
  await run.childJoined();
  if (!options.childFirst) await waitFor(() => heard(said()).length > (options.greeting ? GREETING_TEXT.length : 0) && session.agentState === "listening", "the opening");
  return { clock, said, session, run, stage, board, receiver, calls, call: opened.call, store, id: started.view.id, providers };
}

describe("the turn and interruption settings of a session", () => {
  const options = async (tuning?: Parameters<typeof voiceSession>[1]) => {
    const config = voiceProviders({});
    if (!config.ok) throw new Error("fake providers");
    const made = await makeProviders(config);
    const session = voiceSession(made, tuning);
    return (session as unknown as { sessionOptions: { turnHandling: { turnDetection: string; endpointing: { minDelay: number; maxDelay: number }; interruption: { minDuration: number; minWords: number; falseInterruptionTimeout: number; resumeFalseInterruption: boolean } } } }).sessionOptions.turnHandling;
  };

  it("keep LiveKit's defaults with no tuning (the fakes), where the end of the turn is 500 ms and speech of 500 ms stops Maya", async () => {
    const t = await options();
    expect(t.turnDetection).toBe("stt");
    expect(t.endpointing.minDelay).toBe(500);
    expect(t.interruption).toMatchObject({ minDuration: 500, minWords: 0, falseInterruptionTimeout: 2000, resumeFalseInterruption: true });
  });

  it("set the endpointing delay and the interruption options for a real call, and leave the false interruption alone", async () => {
    const t = await options({ turn: { turnMinDelayMs: 100, interruptMinMs: 300, interruptMinWords: 0 } });
    expect(t.turnDetection).toBe("stt");
    expect(t.endpointing.minDelay).toBe(100);
    expect(t.interruption).toMatchObject({ minDuration: 300, minWords: 0, falseInterruptionTimeout: 2000, resumeFalseInterruption: true });
    const words = await options({ turn: { turnMinDelayMs: 0, interruptMinMs: 400, interruptMinWords: 1 } });
    expect(words.endpointing.minDelay).toBe(0);
    expect(words.interruption).toMatchObject({ minDuration: 400, minWords: 1 });
  });

  it("let a test's own endpointing win", async () => {
    const t = await options({ endpointingMs: 20, turn: { turnMinDelayMs: 100, interruptMinMs: 300, interruptMinWords: 0 } });
    expect(t.endpointing).toMatchObject({ minDelay: 20, maxDelay: 20 });
  });
});

describe("the greeting", () => {
  it("is said once, after the opening, with no board batch, and is not in the transcript", async () => {
    const c = await voiceCall({ greeting: true });
    await waitFor(() => heard(c.said()).includes(GREETING_TEXT), "the greeting");
    expect(heard(c.said()).startsWith(GREETING_TEXT)).toBe(false);
    expect(heard(c.said()).endsWith(GREETING_TEXT)).toBe(true);
    expect(times(heard(c.said()), GREETING_TEXT)).toBe(1);
    expect(c.stage.mock.calls.at(-1)![1]).toEqual([]);
    expect(c.stage.mock.calls.length).toBeGreaterThan(1);
    expect(c.call.acknowledged).toContain(GREETING_ID);
    expect((await c.store.get(c.id))!.live!.acknowledged).toContain(GREETING_ID);
    const view = (await c.calls.view(c.id))!;
    expect(view.transcript.map((l) => l.text).join(" ")).not.toContain("computer helper");
    c.providers.fakeSpeech!.say("I got 56.");
    const opened = c.said().length;
    await waitFor(() => c.said().length > opened && c.session.agentState === "listening", "the answer");
    expect(times(heard(c.said()), GREETING_TEXT)).toBe(1);
  });

  it("is not said when there is none to say, and not again by a worker that takes the call over", async () => {
    const plain = await voiceCall({});
    expect(heard(plain.said())).not.toContain("computer helper");
    await cleanup?.();
    cleanup = null;

    const c = await voiceCall({ greeting: true });
    await waitFor(() => heard(c.said()).includes(GREETING_TEXT), "the greeting");
    await c.call.settled();
    const opened = await c.calls.openVoice(c.id, { speechToText: "fake", voice: "fake" }, null);
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.call.acknowledged).toContain(GREETING_ID);
    const config = voiceProviders({});
    if (!config.ok) throw new Error("fake providers");
    const made = await makeProviders(config, { fakeMsPerChar: 1 });
    const session = voiceSession(made, { endpointingMs: 20, aecWarmupDuration: 0 });
    session.input.audio = new SilentMicrophone();
    session.output.audio = new Speaker();
    const run = new VoiceCallRun(session, opened.call, { timers: c.clock.timers, notify: () => {}, ...GREETED });
    await run.agentJoined();
    await session.start({ agent: run.agent });
    await run.childJoined();
    await pause();
    expect(heard((made.tts as FakeTTS).spoken)).not.toContain("computer helper");
    await run.finish({ detail: "test over" });
  });

  it("is not said twice when the child rejoins while it is being staged", async () => {
    const c = await voiceCall({ greeting: true });
    await waitFor(() => heard(c.said()).includes(GREETING_TEXT), "the greeting");
    await c.run.childLeft("dropped");
    await c.run.childJoined();
    await pause();
    expect(times(heard(c.said()), GREETING_TEXT)).toBe(1);
  });
});

const HELLO = spokenMath("Hi, I'm Maya, your AI tutor. How would you start 27 plus 39?");

describe("a call where the child may speak first", () => {
  const heldStart = (fail = false) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started: string[][] = [];
    const hold = (call: VoiceCall) => {
      const real = call.start.bind(call);
      vi.spyOn(call, "start").mockImplementation(async (options) => {
        await gate;
        if (fail) throw new Error("the database is down");
        const turn = await real(options);
        started.push(turn.say);
        return turn;
      });
    };
    return { hold, release: () => release(), started };
  };
  const quietCall = async (options: Parameters<typeof voiceCall>[0] = {}) => {
    const speech = new ProbeSTT();
    const c = await voiceCall({ childFirst: true, speech, ...options });
    await waitFor(() => c.call.session.startedAt !== null, "the start");
    await c.call.settled();
    await c.board.settled();
    await pause();
    return { ...c, speech };
  };
  const settle = async (c: { call: VoiceCall; session: voice.AgentSession }) => {
    await waitFor(() => c.session.agentState === "listening" && !c.call.working, "the call to settle");
    await c.call.settled();
    await pause();
  };

  it("shows the question at once and makes no sound", async () => {
    const c = await quietCall();
    expect(c.said()).toEqual([]);
    expect(c.session.agentState).toBe("listening");
    expect(c.receiver.snapshot().events.flatMap((e) => (e.kind === "batch" ? [e.batchId] : []))).toEqual([`${c.id}-b1`]);
    expect(c.receiver.staged()).toEqual([]);
    expect((await c.calls.view(c.id))!.transcript).toEqual([]);
  });

  it("says the short hello once when the child stays quiet", async () => {
    const c = await quietCall();
    await c.clock.advance(PAUSES.firstWordsMs - 1_000);
    await pause();
    expect(c.said()).toEqual([]);
    await c.clock.advance(1_000);
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
    await settle(c);
    expect((await c.calls.view(c.id))!.transcript.filter((l) => l.speaker !== "note").map((l) => [l.speaker, l.text])).toEqual([["maya", "Hi, I'm Maya, your AI tutor. How would you start 27 plus 39?"]]);
    await c.clock.advance(PAUSES.firstWordsMs + 1_000);
    await pause();
    expect(heard(c.said())).toBe(HELLO);
  });

  it("answers a hi with the short hello, and does not say it again", async () => {
    const c = await quietCall();
    c.speech.says("Hi Maya!");
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
    await settle(c);
    await c.clock.advance(PAUSES.firstWordsMs + 1_000);
    await pause();
    expect(times(heard(c.said()), HELLO)).toBe(1);
  });

  it("lets a child who says um go on, and says the hello only after the quiet", async () => {
    const c = await quietCall();
    c.speech.says("Um...");
    await waitFor(() => c.call.session.turns.length === 1, "the child's um");
    await settle(c);
    expect(c.said()).toEqual([]);
    await c.clock.advance(PAUSES.firstWordsMs - 500);
    await pause();
    expect(c.said()).toEqual([]);
    await c.clock.advance(500);
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
  });

  it("answers the math with no hello", async () => {
    const c = await quietCall();
    c.speech.says("I got 56.");
    await waitFor(() => c.said().length > 0, "the answer");
    await settle(c);
    await c.clock.advance(PAUSES.firstWordsMs + 1_000);
    await pause();
    expect(heard(c.said())).not.toContain("Hi, I'm Maya");
    expect((await c.calls.view(c.id))!.transcript[0]).toMatchObject({ speaker: "child", text: "I got 56." });
  });

  it("starts the wait again when the child makes a sound", async () => {
    const c = await quietCall();
    await c.clock.advance(PAUSES.firstWordsMs - 500);
    c.speech.send(stt.SpeechEventType.START_OF_SPEECH);
    await waitFor(() => c.session.userState === "speaking", "the child's sound");
    await c.clock.advance(2_000);
    await pause();
    expect(c.said()).toEqual([]);
    c.speech.send(stt.SpeechEventType.END_OF_SPEECH);
    await waitFor(() => c.session.userState !== "speaking", "the end of the sound");
    await c.clock.advance(1_000);
    await c.clock.advance(PAUSES.firstWordsMs - 1_500);
    await pause();
    expect(c.said()).toEqual([]);
    await c.clock.advance(500);
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
  });

  it("waits for the rest when the child's words come slowly", async () => {
    const c = await quietCall();
    await c.clock.advance(PAUSES.firstWordsMs - 500);
    c.speech.send(stt.SpeechEventType.INTERIM_TRANSCRIPT, "So I think");
    await pause();
    await c.clock.advance(PAUSES.firstWordsMs - 500);
    await pause();
    expect(c.said()).toEqual([]);
  });

  it("makes a child turn that comes while the start is still saving wait for the start, and then answers it", async () => {
    const start = heldStart();
    const speech = new ProbeSTT();
    const c = await voiceCall({ childFirst: true, speech, beforeJoin: start.hold });
    const asked = vi.spyOn(c.call, "child");
    await pause();
    speech.says("I got 56.");
    await pause();
    await pause();
    expect(asked).not.toHaveBeenCalled();
    expect(c.said()).toEqual([]);
    start.release();
    await waitFor(() => asked.mock.calls.length === 1, "the turn after the start");
    expect(asked.mock.calls[0][0]).toBe("I got 56.");
    await waitFor(() => c.said().length > 0 && c.session.agentState === "listening", "the answer");
    expect(heard(c.said())).not.toContain("Hi, I'm Maya");
  });

  it("shows the question when the child says um while the start is still saving", async () => {
    const start = heldStart();
    const speech = new ProbeSTT();
    const c = await voiceCall({ childFirst: true, speech, beforeJoin: start.hold });
    await pause();
    speech.send(stt.SpeechEventType.START_OF_SPEECH);
    await waitFor(() => c.session.userState === "speaking", "the child's sound");
    start.release();
    await waitFor(() => c.call.session.startedAt !== null, "the start");
    await pause();
    const shown = () => c.receiver.snapshot().events.flatMap((e) => (e.kind === "batch" ? [e.batchId] : []));
    expect(shown()).toEqual([`${c.id}-b1`]);
    speech.says("Um...");
    await waitFor(() => c.call.session.turns.length === 1, "the child's um");
    await settle(c);
    await c.clock.advance(PAUSES.firstWordsMs);
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
    expect(shown()).toEqual([`${c.id}-b1`]);
  });

  it("keeps the call when the child drops and rejoins while the question is on its way", async () => {
    let observed = 0;
    let arrive = () => {};
    const c = await voiceCall({ childFirst: true, beforeJoin: (call) => {
      const observe = call.observeBoard.bind(call);
      vi.spyOn(call, "observeBoard").mockImplementation(async (snapshot) => {
        const saved = observe(snapshot);
        if (++observed === 2) await new Promise<void>((resolve) => { arrive = resolve; });
        return saved;
      });
    } });
    await waitFor(() => observed === 2, "the question on its way");
    await c.run.childLeft("dropped");
    await c.run.childJoined();
    arrive();
    await pause();
    expect(c.run.done).toBeNull();
    await c.clock.advance(PAUSES.firstWordsMs);
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
  });

  it("starts once and says one hello to a child who drops and rejoins before the start is saved", async () => {
    const start = heldStart();
    const c = await voiceCall({ childFirst: true, beforeJoin: start.hold });
    await c.run.childLeft("dropped");
    await c.run.childJoined();
    start.release();
    await waitFor(() => c.call.session.startedAt !== null, "the start");
    await c.call.settled();
    await pause();
    expect(c.said()).toEqual([]);
    await c.clock.advance(PAUSES.firstWordsMs);
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
    await settle(c);
    expect(times(heard(c.said()), HELLO)).toBe(1);
    expect(start.started).toEqual([[]]);
  });

  it("waits again for a child who drops and rejoins before the hello", async () => {
    const c = await quietCall();
    await c.clock.advance(PAUSES.firstWordsMs - 500);
    await c.run.childLeft("dropped");
    await c.clock.advance(3_000);
    expect(c.said()).toEqual([]);
    await c.run.childJoined();
    await c.clock.advance(PAUSES.firstWordsMs - 1_000);
    await pause();
    expect(c.said()).toEqual([]);
    await c.clock.advance(1_000);
    await waitFor(() => heard(c.said()) === HELLO, "the hello");
  });

  it("says the closing words when the call has to close as it starts", async () => {
    const line = "That is all our time for this week.";
    const c = await voiceCall({ childFirst: true, beforeJoin: (call) => {
      vi.spyOn(call, "start").mockResolvedValue({ say: [line], newBatches: 0, safetyMessage: null, ended: true });
    } });
    await waitFor(() => c.run.done !== null, "the end");
    await c.run.done;
    expect(heard(c.said())).toBe(line);
  });

  it("leaves the hello to the worker that takes the call over", async () => {
    const c = await quietCall();
    const opened = await c.calls.openVoice(c.id, { speechToText: "fake", voice: "fake" }, null);
    if (!opened.ok) throw new Error(opened.error);
    const config = voiceProviders({});
    if (!config.ok) throw new Error("fake providers");
    const made = await makeProviders(config, { fakeMsPerChar: 1 });
    const session = voiceSession(made, { endpointingMs: 20, aecWarmupDuration: 0 });
    session.input.audio = new SilentMicrophone();
    session.output.audio = new Speaker();
    const run = new VoiceCallRun(session, opened.call, { timers: c.clock.timers, notify: () => {} });
    await run.agentJoined();
    await session.start({ agent: run.agent });
    await run.childJoined();
    await pause();
    const said = () => heard((made.tts as FakeTTS).spoken);
    expect(said()).toBe("");
    await c.clock.advance(PAUSES.firstWordsMs);
    await waitFor(() => said() === HELLO, "the hello");
    await run.finish({ detail: "test over" });
  });

  it("ends the call with a technical outcome when the start fails", async () => {
    const start = heldStart(true);
    const c = await voiceCall({ childFirst: true, beforeJoin: start.hold });
    start.release();
    await waitFor(() => c.run.done !== null, "the end");
    await c.run.done;
    const record = (await c.store.get(c.id))!;
    expect(record.status).toBe("ended");
    expect(record.outcome?.reason).toBe("technical_issue");
  });
});

describe("the wait before the hello", () => {
  const wait = () => {
    let at = 0;
    const w = new OpeningWait(() => at);
    w.joined();
    return { w, to: (ms: number) => { at = ms; } };
  };

  it("is two seconds of quiet, counted again after each sound and each word", () => {
    const { w, to } = wait();
    expect(w.leftMs()).toBe(2_000);
    to(1_500); w.sound(); to(2_000); w.soundEnded();
    expect(w.leftMs()).toBe(2_000);
    to(3_000); w.words(); to(4_000);
    expect(w.leftMs()).toBe(1_000);
    to(5_000);
    expect(w.leftMs()).toBe(0);
  });

  it("is a shorter pause once noise has gone on for six seconds without a word", () => {
    const { w, to } = wait();
    to(1_000); w.sound(); to(7_000); w.soundEnded();
    expect(w.leftMs()).toBe(1_000);
    w.words();
    expect(w.leftMs()).toBe(2_000);
  });
});

describe("the speech-to-text's silence limit while Maya asks for a number", () => {
  const { normal, number } = turnSilences(VOICE_TUNING_DEFAULTS);
  const patienceLog = () => {
    const sets: TurnSilence[] = [];
    return { sets, patience: { normal, number, set: (limits: TurnSilence) => void sets.push(limits) } };
  };

  it("has short normal limits and keeps the number turn long", () => {
    expect(normal).toEqual({ minMs: 400, maxMs: 1600 });
    expect(number).toEqual({ minMs: 512, maxMs: 2500 });
  });

  it("is raised when she asks the child to try the question, and put back when the child's turn arrives", async () => {
    const log = patienceLog();
    const speech = new ProbeSTT();
    const inner = ruleMayaModel();
    const repairs: unknown[] = [];
    const model: MayaModel = { ...inner, propose: (input, signal) => { if (input.repair) repairs.push(input.repair); return inner.propose(input, signal); } };
    const c = await voiceCall({ patience: log.patience, speech, model });
    expect(c.said().at(-1)).toBe("I'm Maya, an AI math helper.");
    expect(log.sets).toEqual([]);
    speech.says("Yes.");
    await waitFor(() => log.sets.length === 1 && c.session.agentState === "listening", "her request");
    expect(log.sets).toEqual([number]);
    expect(c.said().at(-1)).toBe("What can you do there?");
    expect(repairs).toEqual([]);
    speech.says("I got 56.");
    await waitFor(() => log.sets.length >= 2, "the turn");
    expect(log.sets[1]).toEqual(normal);
    await waitFor(() => c.session.agentState === "listening", "the answer");
    for (let i = 1; i < log.sets.length; i++) expect(log.sets[i]).not.toEqual(log.sets[i - 1]);
    const asks = asksForNumber(c.said().join(" "), c.call.session.state);
    expect(log.sets.at(-1)).toEqual(asks ? number : normal);
  });

  it("stay normal while the child may speak first, after the hello, and for the child's first turn", async () => {
    const log = patienceLog();
    const speech = new ProbeSTT();
    const c = await voiceCall({ patience: log.patience, speech, childFirst: true });
    await waitFor(() => c.call.session.startedAt !== null, "the start");
    await c.call.settled();
    await pause();
    expect(log.sets).toEqual([]);
    speech.says("Hi Maya.");
    await waitFor(() => heard(c.said()) === HELLO && c.session.agentState === "listening", "the hello");
    await c.call.settled();
    await pause();
    expect(log.sets).toEqual([]);
  });

  it("is untouched when the route has no live update", async () => {
    const c = await voiceCall({});
    c.providers.fakeSpeech!.say("I got 56.");
    await waitFor(() => c.session.agentState === "listening" && c.said().length > 1, "the answer");
    expect(c.said().length).toBeGreaterThan(1);
  });
});

describe("a number word that can go on", () => {
  it("makes the worker wait once; more words are read with it as one answer", async () => {
    const speech = new ProbeSTT();
    const c = await voiceCall({ numberContinueMs: 1500, speech });
    const before = c.said().length;
    const asked = vi.spyOn(c.call, "child");
    speech.says("I think it is fifty");
    await waitFor(() => c.run.agent !== undefined && c.session.agentState === "thinking", "the wait");
    await pause();
    expect(asked).not.toHaveBeenCalled();
    expect(c.said().length).toBe(before);
    await c.clock.advance(600);
    speech.send(stt.SpeechEventType.START_OF_SPEECH);
    speech.send(stt.SpeechEventType.INTERIM_TRANSCRIPT, "six");
    speech.send(stt.SpeechEventType.FINAL_TRANSCRIPT, "six");
    speech.send(stt.SpeechEventType.END_OF_SPEECH);
    await waitFor(() => asked.mock.calls.length === 1, "the joined turn");
    expect(asked.mock.calls[0][0]).toBe("I think it is fifty six");
    await waitFor(() => c.session.agentState === "listening" && c.said().length > before, "the answer");
  });

  it("goes on after the wait when nothing more comes, with the words as they were, and waits only once", async () => {
    const speech = new ProbeSTT();
    const c = await voiceCall({ numberContinueMs: 1500, speech });
    const before = c.said().length;
    const asked = vi.spyOn(c.call, "child");
    speech.says("fifty");
    await pause();
    expect(asked).not.toHaveBeenCalled();
    await c.clock.advance(1499);
    await pause();
    expect(asked).not.toHaveBeenCalled();
    await c.clock.advance(1);
    await waitFor(() => asked.mock.calls.length === 1, "the turn after the wait");
    expect(asked.mock.calls[0][0]).toBe("fifty");
    await waitFor(() => c.session.agentState === "listening" && c.said().length > before, "the answer");
    speech.says("twenty");
    await pause();
    expect(asked).toHaveBeenCalledTimes(1);
    await c.clock.advance(1500);
    await waitFor(() => asked.mock.calls.length === 2, "the second turn after its wait");
  });

  it("does not wait for a transcript that is done, or when the wait is off", async () => {
    const speech = new ProbeSTT();
    const c = await voiceCall({ numberContinueMs: 1500, speech });
    const asked = vi.spyOn(c.call, "child");
    speech.says("I got fifty six.");
    await waitFor(() => asked.mock.calls.length === 1, "the turn with no wait");
    await waitFor(() => c.session.agentState === "listening", "the answer");
    await cleanup?.();
    cleanup = null;

    const off = new ProbeSTT();
    const d = await voiceCall({ numberContinueMs: 0, speech: off });
    const askedOff = vi.spyOn(d.call, "child");
    off.says("fifty");
    await waitFor(() => askedOff.mock.calls.length === 1, "the turn with the wait off");
  });
});
