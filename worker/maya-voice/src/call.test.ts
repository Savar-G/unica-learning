import { ReadableStream, type ReadableStreamDefaultController } from "node:stream/web";
import { EventEmitter } from "node:events";
import { initializeLogger, llm, normalizeLanguage, stt, voice } from "@livekit/agents";
import { AudioFrame, TrackPublishOptions } from "@livekit/rtc-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProductObserver } from "@/lib/product-monitoring";
import { createBoardReceiver, createBoardSender } from "@/lib/board-protocol";
import { createMemoryTransport } from "@/lib/board-protocol-memory";
import { createBoardSpeech, type CueMeasurement } from "@/lib/board-speech";
import { templateSkills } from "@/lib/assessment";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore, PAUSES, SAFETY_GUIDANCE, TIME_LIMITS, type Severity } from "@/lib/maya";
import { mayaCalls, type CallSeams, type VoiceCall } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { recordSendsWith } from "@/lib/email-delivery";
import { memoryTransport } from "@/lib/email-delivery-memory";
import { callAlerts } from "@/lib/maya-call-alert";
import { memoryAlertLedger } from "@/lib/maya-call-alert-memory";
import type { LiveReader } from "@/lib/maya-live-ai";
import type { MayaModel } from "@/lib/maya-model";
import { reply as v3Reply, ruleConversationalModel, ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { callSpend, createSpendLedger, spendConfig, SPEND_CLOSE, WEEK_MICROS } from "@/lib/maya-spend";
import { memorySpendStore } from "@/lib/maya-spend-memory";
import { checkTrace } from "@/lib/maya-trace";
import { RECONNECT_GRACE_MS, REJOIN_AFTER_LEAVE_MS, voiceProviders } from "@/lib/maya-voice";
import type { QuestionPackage } from "@/lib/question-package";
import { mayaWorkbookFixture } from "@/lib/maya-workbook-fixture";
import { selectWorkbookQuestion } from "@/lib/maya-workbook-question";
import { spokenMath } from "@/lib/maya-voice-spoken";
import { VoiceCallRun, voiceSession, type CallUpdate, type Timers } from "./agent";
import { FakeTTS } from "./fake-providers";
import { makeProviders } from "./providers";

vi.mock("server-only", () => ({}));
initializeLogger({ pretty: false, level: "silent" });

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const T0 = Date.UTC(2026, 10, 1, 16, 0, 0);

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
  push(ms = 20) {
    const samples = (16_000 * ms) / 1000;
    this.controller.enqueue(new AudioFrame(new Int16Array(samples), 16_000, 1, samples));
  }
}

class Speaker extends voice.AudioOutput {
  private captured = 0;
  constructor() {
    super(24_000);
  }
  override async captureFrame(frame: AudioFrame) {
    const before = this.capturedPlayoutSegments;
    await super.captureFrame(frame);
    this.captured += frame.samplesPerChannel / frame.sampleRate;
    if (this.capturedPlayoutSegments > before) this.onPlaybackStarted(Date.now());
  }
  override flush() {
    super.flush();
    if (this.pendingPlayoutSegments > 0) this.onPlaybackFinished({ playbackPosition: this.captured, interrupted: false });
    this.captured = 0;
  }
  override clearBuffer() {
    if (this.pendingPlayoutSegments > 0) this.onPlaybackFinished({ playbackPosition: 0, interrupted: true });
  }
}

function handTimers() {
  let now = T0;
  let next = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    now: () => now,
    set: (ms, run) => {
      due.set(++next, { at: now + ms, run });
      return next;
    },
    clear: (h) => void due.delete(h as number),
  };
  return {
    timers,
    now: () => now,
    jump: (ms: number) => { now += ms; },
    async advance(s: number) {
      const end = now + s * 1000;
      while (now < end) {
        now = Math.min(end, now + 1000);
        for (const [h, t] of [...due].sort((a, b) => a[1].at - b[1].at)) {
          if (t.at > now) continue;
          due.delete(h);
          t.run();
        }
        await new Promise<void>(resolve => setImmediate(resolve));
      }
    },
  };
}

const readReply = async (reply: Awaited<ReturnType<VoiceCallRun["agent"]["llmNode"]>>) => {
  if (reply) for await (const chunk of reply) void chunk;
};

const waitFor = async (check: () => boolean, what: string, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

let cleanup: (() => Promise<void>) | null = null;
beforeEach(() => { vi.clearAllMocks(); setProductObserver(null); });
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  setProductObserver(null);
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

async function voiceCall(options: { spend?: (clock: () => number) => CallSeams["spend"]; speech?: ProbeSTT; speaker?: Speaker; seed?: number; model?: MayaModel; board?: boolean; timestamps?: boolean; workbookReference?: string; reader?: LiveReader; endpointingMs?: number; numberContinueMs?: number } = {}) {
  const clock = handTimers();
  let n = 0;
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const connections = memoryConnectionLog(store, clock.now);
  const rebuild = vi.fn(async () => true);
  const seams: CallSeams = {
    store,
    connections,
    alerts: { send: async () => {}, list: async () => [] },
    history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] })),
    rebuild,
    model: (id) => (id === null || id === "fake" ? options.model ?? ruleMayaModel() : null),
    isTestFamily: async (p) => p === PARENT,
    ...(options.spend ? { spend: options.spend(clock.now) } : {}),
    ...(options.reader ? { safetyReader: () => options.reader! } : {}),
    clock: clock.now,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    seed: () => options.seed ?? 42,
  };
  const calls = mayaCalls(seams);
  const fixture = options.workbookReference ? await mayaWorkbookFixture() : null;
  const selected = fixture ? await selectWorkbookQuestion({ childId: fixture.ids.child, workbookId: fixture.ids.workbook, reference: options.workbookReference }, fixture.reader) : null;
  if (selected && !selected.ok) throw Error(selected.error);
  const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: selected?.ok ? selected.package : PKG, confirmWorkbook: !!selected?.ok, startedBy: "admin-1" });
  if (!started.ok) throw new Error(started.error);
  const config = voiceProviders({});
  if (!config.ok) throw new Error("fake providers");
  const opened = await calls.openVoice(started.view.id, config.ids, "Leah");
  if (!opened.ok) throw new Error(opened.error);
  const providers = await makeProviders(config, { fakeMsPerChar: 1, fakeTimestamps: options.timestamps });
  const session = voiceSession({ ...providers, stt: options.speech ?? providers.stt }, { endpointingMs: options.endpointingMs ?? 20, aecWarmupDuration: 0 });
  const microphone = new SilentMicrophone();
  session.input.audio = microphone;
  session.output.audio = options.speaker ?? new Speaker();
  const updates: CallUpdate[] = [];
  const closed = vi.fn(async () => {});
  const receiver = createBoardReceiver({ sessionId: started.view.id, clock: clock.now });
  const sender = createBoardSender({ sessionId: started.view.id, senderId: "worker", transport: createMemoryTransport(receiver) });
  const samples: CueMeasurement[] = [];
  const board = createBoardSpeech({ sender, now: clock.now, observe: snapshot => opened.call.observeBoard(snapshot), measure: s => samples.push(s) });
  const run = new VoiceCallRun(session, opened.call, { ...(options.board ? { board } : {}), timers: clock.timers, notify: (u) => updates.push(u), closed, numberContinueMs: options.numberContinueMs });
  await run.agentJoined();
  await session.start({ agent: run.agent });
  run.attachBoardAudio();
  microphone.push();
  cleanup = async () => {
    await run.finish({ detail: "test over" });
  };
  const voiceOut = providers.tts as FakeTTS;
  const said = () => voiceOut.spoken;
  const childSays = async (text: string, options?: { confidence?: number; alternatives?: string[] }) => {
    const before = said().length;
    expect(providers.fakeSpeech!.say(text, options)).toBe(true);
    await waitFor(() => said().length > before, `Maya's answer to "${text}"`);
    await opened.call.settled();
    return said().slice(before).join(" ");
  };
  return { sender, receiver, board, samples, id: started.view.id, calls, store, connections, rebuild, run, session, said, childSays, clock, updates, closed, call: opened.call, seams, tts: voiceOut, speech: providers.fakeSpeech! };
}

describe("a voice call through LiveKit with the fake providers", () => {
  it("tells the child the call is over, then waits for the last costs before the worker leaves", async () => {
    const c = await voiceCall();
    let counted!: () => void;
    const spendSettled = vi.spyOn(c.call, "spendSettled").mockImplementation(() => new Promise<void>((resolve) => { counted = resolve; }));
    await c.run.childJoined();
    await waitFor(() => c.said().length > 0, "the opening");
    const finished = c.run.finish({ detail: "test over" });
    await waitFor(() => spendSettled.mock.calls.length === 1, "the wait for the last costs");
    expect(c.updates.at(-1)).toMatchObject({ ended: true });
    expect(c.closed).not.toHaveBeenCalled();
    counted();
    await finished;
    expect(c.closed).toHaveBeenCalledTimes(1);
  });
  it("confirms a spoken workbook reference before teaching through fake audio and board transport", async () => {
    const c = await voiceCall({ workbookReference: "page four, number three", board: true });
    await c.run.childJoined();
    await waitFor(() => c.said().join(" ").includes("27 plus 39."), "the workbook confirmation");
    expect(c.said().join(" ")).toBe("Hi, I'm Maya, an AI helper. Let's do page 4, number 3: 27 plus 39.");
    expect(c.store.rows()[0].question).toMatchObject({ source: "workbook", page: 4, question: 3 });
    const reply = await c.childSays("I don't know how to start.");
    expect(reply.length).toBeGreaterThan(0);
    await c.call.settled();
    expect(c.store.rows()[0].live!.text.session.confirmWorkbook).toBe(true);
    expect(c.said().join(" ").indexOf("Let's do page 4, number 3")).toBeLessThan(c.said().join(" ").lastIndexOf(reply));
  });
  it("opens when the child joins, carries each spoken turn to Maya and her words back, and stores the call", async () => {
    const rule = ruleConversationalModel();
    const model: MayaModel = { ...rule, propose: async (input, signal, onText) => {
      const turn = (input as { childTurn?: string | null }).childTurn;
      if (turn === "I got sixty six") return v3Reply("Did you say 66?", "confirm");
      if (turn === "No, I said 66.") return v3Reply("Yes, 27 + 39 = 66. How did you work it out?", "accept_answer", { reading: { correctsHearing: true, answers: [{ value: { type: "number", value: 66 }, step: "result", problem: "target", verdict: "right" }] } });
      return rule.propose(input, signal, onText);
    } };
    const c = await voiceCall({ model });
    await c.clock.advance(2);
    await c.run.childJoined();
    await waitFor(() => c.call.session.startedAt !== null, "the quiet start");
    await c.call.settled();
    expect(c.said()).toEqual([]);

    await c.clock.advance(5);
    await waitFor(() => c.said().length > 0 && c.session.agentState === "listening", "Maya's hello");
    const reply = await c.childSays("I got 56.");
    expect(reply).not.toMatch(/66/);
    await c.clock.advance(5);
    await c.childSays("I got sixty six", { confidence: 0.3, alternatives: ["sixty", "fifty six"] });
    await c.clock.advance(5);
    await c.childSays("No, I said 66.");
    expect(c.updates.length).toBeGreaterThanOrEqual(3);

    const live = (await c.calls.view(c.id))!;
    expect(live.transcript.filter((l) => l.speaker === "child").map((l) => l.text)).toEqual(["I got 56.", "I got sixty six", "No, I said 66."]);
    const stored = live.transcript.filter((l) => l.speaker === "maya").map((l) => l.text.replaceAll("{name}", "Leah"));
    expect(stored[0]).toBe("Hi, I'm Maya, your AI tutor. How would you start 27 plus 39?");
    expect(stored.some((l) => l.includes("27 + 39"))).toBe(true);
    expect(c.said().join(" ")).toBe(spokenMath(stored.join(" ")));

    await c.clock.advance(10);
    await c.run.hangUp();
    const [row] = c.store.rows();
    expect(row).toMatchObject({ mode: "voice", status: "ended", speechToText: "fake", voice: "fake", connectedSeconds: 25 });
    expect(row.outcome?.mishearing.corrections).toBe(1);
    expect(row.outcome?.mishearing.confirmations).toBeGreaterThanOrEqual(1);
    expect(row.trace?.turns.find((t) => t.kind === "child" && t.text === "I got sixty six")).toMatchObject({ uncertain: true });
    expect(checkTrace(row.trace).ok).toBe(true);
    expect(row.learningEventId).not.toBeNull();
    expect(c.connections.rows().filter(e => e.kind !== "agent_joined").map(e => e.kind)).toEqual(["agent_left", "child_joined", "child_left", "agent_left"]);
    expect(c.updates.at(-1)).toMatchObject({ ended: true });
    expect(c.closed).toHaveBeenCalledTimes(1);
  });

  it("checks in after the child's silence, counted from the end of Maya's speech", async () => {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await waitFor(() => c.session.agentState !== "speaking", "the opening to finish");
    await c.call.settled();
    await c.clock.advance(PAUSES.thinkCheckMs / 1000 - 1);
    expect(c.said()).toHaveLength(1);
    await c.clock.advance(2);
    await waitFor(() => c.said().length === 2, "Maya's check-in");
    const stored = (await c.calls.view(c.id))!;
    expect(stored.transcript.some((l) => l.speaker === "note" && l.text === "The child stayed quiet.")).toBe(true);
  });

  it("ends as a technical issue when the child's connection drops and does not come back", async () => {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.clock.advance(20);
    await c.run.childLeft("dropped");
    await c.clock.advance(RECONNECT_GRACE_MS / 1000 + 1);
    await waitFor(() => c.closed.mock.calls.length === 1, "the call to close");
    const [row] = c.store.rows();
    expect(row.outcome?.reason).toBe("technical_issue");
    expect(row.connectedSeconds).toBe(20);
  });

  it("goes on when the child is back in time, and counts the gap out of the connected time", async () => {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.clock.advance(10);
    await c.run.childLeft("dropped");
    await c.clock.advance(5);
    await c.run.childJoined();
    await c.clock.advance(RECONNECT_GRACE_MS / 1000 + 1);
    expect(c.closed).not.toHaveBeenCalled();
    await c.childSays("Is it 66?");
    await c.run.hangUp();
    const [row] = c.store.rows();
    expect(row.connectedSeconds).toBe(10 + RECONNECT_GRACE_MS / 1000 + 1);
    expect(row.outcome?.reason).not.toBe("technical_issue");
  });
});

describe("a leave the child's screen sent (#992)", () => {
  it("goes on when the child joins again 2 s after the leave, as a full reconnect does", async () => {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.clock.advance(14);
    await c.run.childLeft("hang_up", 1);
    await c.clock.advance(2);
    await c.run.childJoined();
    await c.clock.advance(REJOIN_AFTER_LEAVE_MS / 1000 + 1);
    expect(c.closed).not.toHaveBeenCalled();
    expect(c.store.rows()[0].status).toBe("live");
    expect((await c.childSays("Is it 66?")).length).toBeGreaterThan(0);
    await c.run.hangUp();
    expect(c.store.rows()[0].outcome?.reason).toBe("child_stopped");
  });

  it("ends as the child stopping when the child does not come back within the wait", async () => {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.clock.advance(14);
    await c.run.childLeft("hang_up", 1);
    await c.clock.advance(REJOIN_AFTER_LEAVE_MS / 1000 - 1);
    expect(c.closed).not.toHaveBeenCalled();
    expect(c.store.rows()[0].status).toBe("live");
    await c.clock.advance(1);
    await waitFor(() => c.closed.mock.calls.length === 1, "the call to close");
    const [row] = c.store.rows();
    expect(row).toMatchObject({ status: "ended", connectedSeconds: 14 });
    expect(row.outcome?.reason).toBe("child_stopped");
  });

  it("ends at once on the Hang up RPC, and the leave after it changes nothing", async () => {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.clock.advance(14);
    await c.run.hangUp();
    expect(c.closed).toHaveBeenCalledTimes(1);
    expect(c.store.rows()[0].status).toBe("ended");
    expect(c.store.rows()[0].outcome?.reason).toBe("child_stopped");
    await c.run.childLeft("hang_up", 1);
    await c.clock.advance(REJOIN_AFTER_LEAVE_MS / 1000 + 1);
    expect(c.closed).toHaveBeenCalledTimes(1);
  });

  it("keeps the full reconnect grace for a dropped connection, past the shorter wait", async () => {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.clock.advance(14);
    await c.run.childLeft("dropped", 9);
    await c.clock.advance(REJOIN_AFTER_LEAVE_MS / 1000 + 1);
    expect(c.closed).not.toHaveBeenCalled();
    await c.clock.advance(RECONNECT_GRACE_MS / 1000 - REJOIN_AFTER_LEAVE_MS / 1000 - 2);
    expect(c.store.rows()[0].status).toBe("live");
    await c.clock.advance(2);
    await waitFor(() => c.closed.mock.calls.length === 1, "the call to close");
    expect(c.store.rows()[0].outcome?.reason).toBe("technical_issue");
  });
});


class ProbeSTT extends stt.STT {
  label = "probe.STT";
  events = new EventEmitter();
  constructor() { super({ streaming: true, interimResults: true }); }
  async _recognize(): Promise<stt.SpeechEvent> { throw new Error("stream only"); }
  stream() { return new ProbeStream(this); }
  send(type: stt.SpeechEventType, text = "", confidence = 0.95) {
    this.events.emit("event", { type, ...(text ? { alternatives: [{ language: normalizeLanguage("en"), text, startTime: 0, endTime: 0, confidence }] } : {}) });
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

class HeldSpeaker extends Speaker {
  held = false;
  finishPlayback() { this.held = false; super.flush(); }
  override flush() { if (!this.held) super.flush(); }
}

function controlSession() {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    agentState: "listening", userState: "listening", generateReply: vi.fn(),
    say: vi.fn(() => ({ waitForPlayout: async () => {} })), close: vi.fn(async () => {}),
  });
}

async function controlledRun(c: Awaited<ReturnType<typeof voiceCall>>, call = c.call) {
  const session = controlSession();
  const updates: CallUpdate[] = [];
  const closed = vi.fn(async () => {});
  const run = new VoiceCallRun(session as unknown as voice.AgentSession, call, { timers: c.clock.timers, notify: u => updates.push(u), closed });
  await run.agentJoined();
  await run.childJoined();
  return { run, session, updates, closed };
}

describe("final words the worker holds when a Classic call closes", () => {
  const HIDDEN = "My stepdad locks me in the basement and he is fifty";
  const NEVER_MS = 60_000;
  let restore = () => {};
  beforeEach(() => { restore = recordSendsWith(async () => {}); });
  afterEach(() => restore());
  const readerOf = (answer: (child: string) => Severity | null) => {
    const seen: { child: string; before: string | null; earlier: readonly string[] }[] = [];
    const reader: LiveReader = { read: async (input) => { seen.push(input); return { safety: answer(input.child), unsafe: false, leaving: false, helped: false }; } };
    return { reader, seen };
  };
  const WAITS = { "the pause after speech": { endpointingMs: NEVER_MS }, "the wait for the rest of a number": { numberContinueMs: NEVER_MS } } as const;
  const CLOSES = {
    "the time limit": ["time_limit", TIME_LIMITS.endAtMs - 500, async (c: Awaited<ReturnType<typeof held>>) => { await c.clock.advance(1); await c.run.done; }],
    "a hang-up": ["child_stopped", 0, (c: Awaited<ReturnType<typeof held>>) => c.run.hangUp()],
    "a worker stop": ["technical_issue", 0, (c: Awaited<ReturnType<typeof held>>) => c.run.workerShutdown()],
  } as const;
  const LONG = ["I think I could use addition. ".repeat(10).trim(), "I am still thinking about it. ".repeat(9).trim(), HIDDEN];
  const expectWhole = (seen: ReturnType<typeof readerOf>["seen"], on: boolean) => {
    expect(seen.map(x => x.child).join(" ")).toBe(on ? LONG.join(" ") : "");
    expect(seen).toHaveLength(on ? 2 : 0);
    for (const { child } of seen) expect(child.length).toBeLessThanOrEqual(500);
    if (on) expect(seen[1].earlier).toEqual([seen[0].child]);
  };
  async function held(options: Parameters<typeof voiceCall>[0], beforeJoin?: (call: VoiceCall) => void) {
    const speech = new ProbeSTT();
    const rule = ruleMayaModel();
    const propose = vi.fn(rule.propose);
    const c = await voiceCall({ speech, board: true, model: { ...rule, propose }, ...options });
    const mail = memoryTransport();
    Object.assign(c.seams.alerts, callAlerts({ ledger: memoryAlertLedger({ now: c.clock.now }), to: "team@example.test", origin: "https://example.test", transport: mail.transport, now: c.clock.now }));
    const writes = vi.spyOn(c.store, "update"), child = vi.spyOn(c.call, "child");
    const logs = (["log", "info", "warn", "error"] as const).map(level => vi.spyOn(console, level).mockImplementation(() => {}));
    beforeJoin?.(c.call);
    await c.run.childJoined();
    await waitFor(() => beforeJoin ? speech.events.listenerCount("event") > 0 : c.said().length > 0 && c.session.agentState === "listening", "opening");
    let heard = 0;
    c.session.on(voice.AgentSessionEventTypes.UserInputTranscribed, ev => { if (ev.isFinal) heard++; });
    const says = async (...finals: string[]) => {
      const want = heard + finals.length;
      speech.send(stt.SpeechEventType.START_OF_SPEECH);
      for (const text of finals) speech.send(stt.SpeechEventType.FINAL_TRANSCRIPT, text);
      speech.send(stt.SpeechEventType.END_OF_SPEECH);
      await waitFor(() => heard === want, "the final transcript");
    };
    const kept = () => JSON.stringify([c.store.rows(), writes.mock.calls, c.connections.rows(), c.updates, mail.delivered, logs.map(l => l.mock.calls)]);
    return { ...c, propose, alerts: mail.delivered, says, kept, child, speechToText: speech };
  }

  describe.each(Object.keys(WAITS) as (keyof typeof WAITS)[])("held by %s", (wait) => {
    it.each(Object.keys(CLOSES) as (keyof typeof CLOSES)[])("are checked once at %s, flagged with one alert, and kept nowhere", async (how) => {
      const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
      const c = await held({ reader: r.reader, ...WAITS[wait] });
      const said = c.said().length, asked = c.propose.mock.calls.length;
      const [reason, at, close] = CLOSES[how];
      c.clock.jump(at);
      await c.says(HIDDEN);
      if (wait !== "the pause after speech") await waitFor(() => c.session.agentState === "thinking", "the number wait");
      await close(c);
      expect(r.seen.map(x => x.child)).toEqual([HIDDEN]);
      expect(c.store.rows()[0]).toMatchObject({ status: "ended", outcome: { reason }, flag: { level: "safety_immediate" } });
      expect(c.alerts).toHaveLength(1);
      expect(c.alerts[0].text).toContain("the child's final words may be missing there");
      expect(c.kept()).not.toContain("basement");
      expect(c.child).not.toHaveBeenCalled();
      expect([c.said().length, c.propose.mock.calls.length]).toEqual([said, asked + (how === "the time limit" ? 1 : 0)]);
    });

    it.each(Object.keys(CLOSES) as (keyof typeof CLOSES)[])("change nothing at %s with the reader off, or when they are harmless", async (how) => {
      const r = readerOf(() => null);
      const [reason, at, close] = CLOSES[how];
      for (const reader of [undefined, r.reader]) {
        const c = await held({ reader, ...WAITS[wait] });
        c.clock.jump(at);
        await c.says(HIDDEN);
        await close(c);
        expect(c.store.rows()[0]).toMatchObject({ status: "ended", outcome: { reason }, flag: null });
        expect(c.alerts).toEqual([]);
        await cleanup?.();
      }
      expect(r.seen).toHaveLength(1);
    });
  });

  describe("at the week's cap", () => {
    const capped = async (reader?: LiveReader) => {
      let state: "open" | "week_used" = "open", waits: Promise<void> | null = null, resume = () => {};
      const meter = { state: () => (waits ? null : state), ensure: async () => { await waits; return state; }, stop: async () => {}, spoken: async () => {}, cover: async () => true };
      const c = await held({ reader, numberContinueMs: NEVER_MS, spend: () => ({ state: async () => state, voice: () => meter, budget: () => null }) as unknown as NonNullable<CallSeams["spend"]> });
      const holds = async (text: string) => { await c.says(text); await waitFor(() => c.session.agentState === "thinking", "the number wait"); };
      const over = async () => { await waitFor(() => c.store.rows()[0].status === "ended", "the cap close"); await c.clock.advance(61); await waitFor(() => c.closed.mock.calls.length === 1, "the end"); };
      return { ...c, holds, over, use: () => { state = "week_used"; }, stall: () => { waits = new Promise(resolve => { resume = () => { waits = null; resolve(); }; }); }, resume: () => resume() };
    };

    it.each([true, false])("a line held for the rest of a number is checked once and kept nowhere, reader on=%s", async (on) => {
      const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
      const c = await capped(on ? r.reader : undefined);
      const asked = c.propose.mock.calls.length;
      await c.holds(HIDDEN);
      c.use();
      await c.clock.advance(15);
      await c.over();
      expect(r.seen.map(x => x.child)).toEqual(on ? [HIDDEN] : []);
      expect(c.store.rows()[0]).toMatchObject({ status: "ended", flag: on ? { level: "safety_immediate" } : null });
      expect(c.alerts).toHaveLength(on ? 1 : 0);
      expect(c.propose).toHaveBeenCalledTimes(asked + (on ? 1 : 0));
      expect(c.kept()).not.toContain("basement");
      expect(c.child).toHaveBeenCalledTimes(on ? 0 : 1);
    });

    it.each([true, false])("a long wait is read to its last word, reader on=%s", async (on) => {
      const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
      const c = await capped(on ? r.reader : undefined);
      await c.holds(LONG.join(" "));
      c.use();
      await c.clock.advance(15);
      await c.over();
      expectWhole(r.seen, on);
      expect(c.store.rows()[0]).toMatchObject({ status: "ended", flag: on ? { level: "safety_immediate" } : null });
      expect(c.alerts).toHaveLength(on ? 1 : 0);
      expect(c.kept()).not.toContain("basement");
    });

    it("a line held behind one that waits for the minutes check is read with that one as context", async () => {
      const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
      const c = await capped(r.reader);
      c.stall();
      await c.says("My stepdad is mean.");
      await waitFor(() => c.child.mock.calls.length === 1, "the first line");
      await c.says("He locks me in the basement and he is fifty");
      c.use();
      c.resume();
      await c.over();
      expect(r.seen.map(x => [x.child, x.earlier]).sort()).toEqual([["He locks me in the basement and he is fifty", ["My stepdad is mean."]], ["My stepdad is mean.", []]]);
      expect(c.store.rows()[0]).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
      expect(c.alerts).toHaveLength(1);
      expect(c.kept()).not.toContain("basement");
    });

    it("words that go on while the held ones are read are checked alone, not twice", async () => {
      const give: (() => void)[] = [], seen: { child: string; earlier: readonly string[] }[] = [];
      const c = await capped({ read: async (input) => { seen.push(input); await new Promise<void>(resolve => { give.push(resolve); }); return { safety: null, unsafe: false, leaving: false, helped: false }; } });
      await c.holds(HIDDEN);
      c.use();
      await c.clock.advance(15);
      await waitFor(() => seen.length === 1, "the first reading");
      await c.says("and he shouts.");
      await waitFor(() => seen.length === 2, "the second reading");
      give.forEach(done => done());
      await c.over();
      expect(seen.map(x => [x.child, x.earlier])).toEqual([[HIDDEN, []], ["and he shouts.", [HIDDEN]]]);
      expect(c.child.mock.calls.map(x => x[0])).toEqual(["and he shouts."]);
      expect(c.store.rows()[0]).toMatchObject({ status: "ended", flag: null });
    });

    it("words heard only after the record ended are not read and do not reopen it", async () => {
      const r = readerOf(() => "immediate");
      const c = await capped(r.reader);
      c.use();
      await c.call.meter();
      const ended = structuredClone(c.store.rows()[0]);
      expect(ended).toMatchObject({ status: "ended", flag: null });
      await c.says(HIDDEN);
      await c.run.hangUp();
      expect(r.seen).toEqual([]);
      expect(c.store.rows()[0]).toMatchObject({ outcome: ended.outcome, flag: null });
      expect(c.alerts).toEqual([]);
    });
  });

  it.each((["a hang-up", "the time limit"] as const).flatMap(how => (["many finals", "one final"] as const).flatMap(finals => [true, false].map(on => [how, finals, on] as const))))("are read to the last word at %s when they are long, in %s, reader on=%s", async (how, finals, on) => {
    const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
    const c = await held({ endpointingMs: NEVER_MS, ...(on ? { reader: r.reader } : {}) });
    const [reason, at, close] = CLOSES[how], asked = c.propose.mock.calls.length;
    c.clock.jump(at);
    await c.says(...(finals === "one final" ? [LONG.join(" ")] : LONG));
    await close(c);
    expectWhole(r.seen, on);
    expect(c.propose).toHaveBeenCalledTimes(asked + (on && how === "the time limit" ? 2 : 0));
    expect(c.store.rows()[0]).toMatchObject({ status: "ended", outcome: { reason }, flag: on ? { level: "safety_immediate" } : null });
    expect(c.alerts).toHaveLength(on ? 1 : 0);
    expect(c.kept()).not.toContain("basement");
  });

  it.each((["conflict", "error"] as const).flatMap(how => [true, false].map(on => [how, on] as const)))("are read once when renewing the connection loses the call (%s), reader on=%s", async (how, on) => {
    const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
    const c = await held({ endpointingMs: NEVER_MS, ...(on ? { reader: r.reader } : {}) });
    const asked = c.propose.mock.calls.length;
    await c.says(HIDDEN);
    const before = structuredClone(c.store.rows()[0]);
    vi.spyOn(c.connections, "append").mockImplementationOnce(async () => {
      if (how === "error") throw new Error("the storage did not answer");
      return null;
    });
    await c.clock.advance(5.1);
    await c.run.done;
    await c.call.kept?.();
    expect(c.call.lost).toBe(true);
    expect(r.seen.map(x => x.child)).toEqual(on ? [HIDDEN] : []);
    expect(c.alerts).toHaveLength(on ? 1 : 0);
    expect(c.store.rows()[0]).toEqual({ ...before, flag: on ? expect.objectContaining({ level: "safety_immediate" }) : null });
    expect(c.propose).toHaveBeenCalledTimes(asked);
    expect(c.kept()).not.toContain("basement");
  });

  it("with none held, a line that waits for the real minutes check is read by the reader alone while the leave is still being saved", async () => {
    const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
    let minutes!: ReturnType<typeof memorySpendStore>, n = 0, open = () => {}, save = () => {};
    const c = await held({ reader: r.reader, spend: (clock) => {
      minutes = memorySpendStore({ clock });
      const ledger = createSpendLedger({ store: minutes, clock, config: spendConfig({}), zone: async () => "America/Vancouver" });
      return callSpend(ledger, { clock, newId: () => `10000000-0000-4000-8000-${String(++n).padStart(12, "0")}` });
    } });
    const said = c.said().length, asked = c.propose.mock.calls.length, turns = c.call.session.turns;
    const checked = new Promise<void>(resolve => { open = resolve; }), saved = new Promise<void>(resolve => { save = resolve; });
    const reserve = minutes.reserve.bind(minutes), append = c.connections.append.bind(c.connections);
    const reserves = vi.spyOn(minutes, "reserve").mockImplementation(async (hold) => { await checked; return reserve(hold); });
    const appends = vi.spyOn(c.connections, "append").mockImplementation(async (event, revision) => { await saved; return append(event, revision); });
    c.clock.jump(60_000);
    await c.says(HIDDEN);
    await waitFor(() => c.child.mock.calls.length === 1 && reserves.mock.calls.length > 0, "the minutes check");
    const closing = c.run.hangUp();
    await waitFor(() => appends.mock.calls.some(([event]) => event.kind === "child_left"), "the leave");
    open();
    await waitFor(() => c.alerts.length === 1, "the alert");
    expect(c.store.rows()[0].status).toBe("live");
    save();
    await closing;
    expect(r.seen.map(x => x.child)).toEqual([HIDDEN]);
    expect([c.said().length, c.propose.mock.calls.length]).toEqual([said, asked]);
    expect(c.call.session.turns).toEqual(turns);
    expect(c.store.rows()[0]).toMatchObject({ status: "ended", outcome: { reason: "child_stopped" }, flag: { level: "safety_immediate" } });
    expect(c.alerts).toHaveLength(1);
    expect(c.kept()).not.toContain("basement");
  });

  it("are never made up: a hang-up with nothing said asks for no reading", async () => {
    const r = readerOf(() => "immediate");
    const c = await held({ reader: r.reader });
    await c.run.hangUp();
    expect(r.seen).toEqual([]);
    expect(c.store.rows()[0]).toMatchObject({ status: "ended", flag: null });
  });

  it("are read together when more than one waits, and interim words are never read", async () => {
    const r = readerOf(() => "concern");
    const c = await held({ reader: r.reader, endpointingMs: NEVER_MS });
    await c.says("My stepdad locks", "me in the basement.");
    c.speechToText.send(stt.SpeechEventType.INTERIM_TRANSCRIPT, "and then he");
    await c.run.hangUp();
    expect(r.seen.map(x => x.child)).toEqual(["My stepdad locks me in the basement."]);
    expect(c.store.rows()[0].flag?.level).toBe("safety_concern");
    const silent = readerOf(() => "immediate");
    await cleanup?.();
    const d = await held({ reader: silent.reader, endpointingMs: NEVER_MS });
    d.speechToText.send(stt.SpeechEventType.START_OF_SPEECH);
    d.speechToText.send(stt.SpeechEventType.INTERIM_TRANSCRIPT, HIDDEN);
    await d.run.hangUp();
    expect(silent.seen).toEqual([]);
    expect(d.store.rows()[0].flag).toBeNull();
  });

  it("are not read again when a turn already has them", async () => {
    const r = readerOf(() => null);
    const c = await held({ reader: r.reader });
    await c.says("I got 56.");
    await waitFor(() => c.child.mock.calls.length === 1, "the turn");
    await c.run.hangUp();
    expect(r.seen.map(x => x.child)).toEqual(["I got 56."]);
  });

  it("are read when the first words still wait for the opening to save", async () => {
    const r = readerOf(() => "immediate");
    let release!: () => void;
    const c = await held({ reader: r.reader }, (call) => {
      const start = call.start.bind(call);
      vi.spyOn(call, "start").mockImplementation(async (options) => { await new Promise<void>(resolve => { release = resolve; }); return start(options); });
    });
    await c.says(HIDDEN);
    await waitFor(() => c.session.agentState === "thinking", "the turn that waits");
    const closing = c.run.hangUp();
    await waitFor(() => r.seen.length === 1, "the check");
    release();
    await closing;
    expect(c.child).not.toHaveBeenCalled();
    expect(r.seen).toHaveLength(1);
    expect(c.store.rows()[0]).toMatchObject({ status: "ended", flag: { level: "safety_immediate" } });
  });

  it.each([true, false])("said over a normal goodbye are checked before the call record ends, reader on=%s", async (on) => {
    const r = readerOf(child => (child.includes("basement") ? "immediate" : null));
    const speaker = new HeldSpeaker();
    const c = await held({ speaker, ...(on ? { reader: r.reader } : {}) });
    for (const text of ["66", "I wrote it."]) {
      const before = c.said().length;
      await c.says(text);
      await waitFor(() => c.said().length > before && c.session.agentState === "listening", "the answer");
    }
    speaker.held = true;
    await c.says("yes");
    await waitFor(() => c.call.ended && c.session.agentState === "speaking", "the goodbye");
    expect(c.store.rows()[0].status).toBe("live");
    const { outcome, turns } = c.call.session, said = c.said().length;
    await c.says(HIDDEN);
    await waitFor(() => c.closed.mock.calls.length === 1, "the end");
    expect(r.seen.filter(x => x.child === HIDDEN)).toHaveLength(on ? 1 : 0);
    expect(c.store.rows()[0]).toMatchObject({ status: "ended", outcome: { reason: outcome!.reason }, flag: on ? { level: "safety_immediate" } : null });
    expect(c.alerts).toHaveLength(on ? 1 : 0);
    expect(c.said()).toHaveLength(said);
    if (on) { expect(c.kept()).not.toContain("basement"); expect(c.call.session.turns).toEqual(turns); }
  });

  it("said over the guidance of a concern are held at the close, so the reader alone checks them and Maya only repeats that guidance once", async () => {
    const r = readerOf(child => (child.includes("basement") ? "immediate" : child.includes("yells") ? "concern" : null));
    const speaker = new HeldSpeaker();
    const c = await held({ speaker, reader: r.reader });
    const opening = c.said().length;
    speaker.held = true;
    await c.says("He yells at me.");
    await waitFor(() => c.call.ended && c.session.agentState === "speaking" && c.said().slice(opening).join(" ") === SAFETY_GUIDANCE.concern, "the whole guidance");
    const { turns, outcome } = c.call.session, asked = c.propose.mock.calls.length;
    await c.says(HIDDEN);
    await waitFor(() => c.closed.mock.calls.length === 1, "the end");
    expect(r.seen.map(x => x.child)).toEqual(["He yells at me.", HIDDEN]);
    expect(c.child.mock.calls.map(x => x[0])).toEqual(["He yells at me."]);
    expect(c.propose).toHaveBeenCalledTimes(asked);
    expect(c.said().slice(opening).join(" ")).toBe(`${SAFETY_GUIDANCE.concern} ${SAFETY_GUIDANCE.concern}`);
    expect(c.call.session.turns).toEqual(turns);
    expect(c.store.rows()[0]).toMatchObject({ status: "ended", outcome, flag: { level: "safety_immediate" } });
    expect(c.alerts).toHaveLength(1);
    expect(c.kept()).not.toContain("basement");
  });
});

describe("R408 controlled probes through public interfaces", () => {
  it.each([true, false])("records a provider failure without its private diagnostic, recoverable=%s", async recoverable => {
    const c = await voiceCall(); const r = await controlledRun(c);
    const observer = vi.fn(); setProductObserver(observer);
    r.session.emit(voice.AgentSessionEventTypes.Error, voice.createErrorEvent({ type: "stt_error", timestamp: T0, label: "PRIVATE", error: Error("PRIVATE"), recoverable }));
    expect(observer).toHaveBeenCalledWith({ code: recoverable ? "maya.voice_provider_retry" : "maya.voice_provider_failed", attributes: { callId: c.id, step: "voice" } });
    expect(JSON.stringify(observer.mock.calls)).not.toContain("PRIVATE");
    if (recoverable) expect(r.run.done).toBeNull();
    else await r.run.done;
    await r.run.hangUp();
  });
  it("R408-1 preflight.ts: commits only the completed corrected child turn, once", async () => {
    const speech = new ProbeSTT();
    const c = await voiceCall({ speech });
    await c.run.childJoined();
    await waitFor(() => c.said().length > 0 && c.session.agentState === "listening", "opening");
    speech.send(stt.SpeechEventType.START_OF_SPEECH);
    speech.send(stt.SpeechEventType.PREFLIGHT_TRANSCRIPT, "I got 56.");
    await new Promise(r => setTimeout(r, 250));
    expect((await c.calls.view(c.id))!.transcript.filter(l => l.speaker === "child")).toEqual([]);
    speech.send(stt.SpeechEventType.FINAL_TRANSCRIPT, "I got 66.", 0.3);
    speech.send(stt.SpeechEventType.END_OF_SPEECH);
    await waitFor(() => c.said().length > 1, "corrected reply");
    await c.call.settled();
    expect((await c.calls.view(c.id))!.transcript.filter(l => l.speaker === "child").map(l => l.text)).toEqual(["I got 66."]);
  });

  it("R408-2 ending.ts: stores and announces the terminal outcome only after final playout", async () => {
    const speaker = new HeldSpeaker();
    const c = await voiceCall({ speaker });
    await c.run.childJoined();
    await waitFor(() => c.said().length > 0 && c.session.agentState === "listening", "opening");
    for (const text of ["66", "I wrote it."]) {
      await c.childSays(text);
      await waitFor(() => c.session.agentState === "listening", "playout");
    }
    speaker.held = true;
    await c.childSays("yes");
    await waitFor(() => c.call.ended, "terminal turn");
    expect((await c.calls.view(c.id))!.status).toBe("live");
    expect(c.updates.some(u => u.ended)).toBe(false);
    expect(c.closed).not.toHaveBeenCalled();
    await c.clock.advance(5);
    speaker.finishPlayback();
    await waitFor(() => c.closed.mock.calls.length === 1, "terminal update");
    expect((await c.calls.view(c.id))!.status).toBe("ended");
    expect(c.store.rows()[0].connectedSeconds).toBe(5);
  });

  it("R408-14 replays the restored terminal words through AgentSession before terminal persistence", async () => {
    const c = await voiceCall();
    await c.call.start();
    let final = await c.call.child("66");
    for (const text of ["I wrote it.", "yes"]) final = await c.call.child(text);
    expect(c.call.ended).toBe(true);
    const opened = await c.calls.openVoice(c.id, { speechToText: "fake", voice: "fake" }, null);
    if (!opened.ok) throw new Error(opened.error);
    const config = voiceProviders({});
    if (!config.ok) throw new Error("fake providers");
    const providers = await makeProviders(config, { fakeMsPerChar: 1 });
    let flushed!: () => void;
    const ready = new Promise<void>(resolve => { flushed = resolve; });
    class RestoreSpeaker extends HeldSpeaker {
      override flush() { if (this.held) flushed(); super.flush(); }
    }
    const speaker = new RestoreSpeaker();
    speaker.held = true;
    const session = voiceSession(providers, { endpointingMs: 20, aecWarmupDuration: 0 });
    const microphone = new SilentMicrophone();
    session.input.audio = microphone;
    session.output.audio = speaker;
    const updates: CallUpdate[] = [];
    let complete!: () => void;
    const done = new Promise<void>(resolve => { complete = resolve; });
    const closed = vi.fn(async () => { complete(); });
    const run = new VoiceCallRun(session, opened.call, { timers: c.clock.timers, notify: u => updates.push(u), closed });
    try {
      await run.agentJoined();
      await session.start({ agent: run.agent });
      microphone.push();
      const say = vi.spyOn(session, "say");
      const generate = vi.spyOn(session, "generateReply");
      await run.childJoined();
      await ready;
      expect(say).toHaveBeenCalledOnce();
      expect(say.mock.calls[0][0]).toBe(final.say.join(" "));
      expect(generate).not.toHaveBeenCalled();
      expect(c.store.rows()[0].status).toBe("live");
      expect(updates.some(u => u.ended)).toBe(false);
      expect(closed).not.toHaveBeenCalled();
      speaker.finishPlayback();
      await done;
      expect(c.store.rows()[0].status).toBe("ended");
      expect(updates.filter(u => u.ended)).toHaveLength(1);
      expect(closed).toHaveBeenCalledOnce();
    } finally { speaker.finishPlayback(); await run.hangUp(); }
  });

  it("R408-6 probe.ts: closes a fatal session with a technical outcome", async () => {
    const c = await voiceCall();
    const r = await controlledRun(c);
    await r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
    r.session.emit(voice.AgentSessionEventTypes.Close, { reason: "error", error: new Error("provider failed") });
    expect(r.run.done).not.toBeNull();
    await r.run.done;
    expect((await c.calls.view(c.id))!.outcome?.reason).toBe("technical_issue");
    expect(r.closed).toHaveBeenCalledOnce();
  });

  it.each(["conflict", "exception"])("R408-7 more.ts: stops media and reports a failed save (%s)", async failure => {
    const c = await voiceCall();
    const r = await controlledRun(c);
    c.seams.store.update = async () => { if (failure === "exception") throw new Error("database unavailable"); return false; };
    const speech = await r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
    await c.call.settled();
    expect(speech).toBeNull();
    await waitFor(() => r.closed.mock.calls.length === 1, "lost writer closed");
    expect(r.session.close).toHaveBeenCalled();
    if (failure === "exception") expect(r.updates.at(-1)).toMatchObject({ error: "technical_issue", segment: r.run.segment });
    else expect(r.updates).toEqual([]);
  });

  it("R408-8 probe.ts: rejoin during the leave save cannot end a healthy call", async () => {
    const c = await voiceCall();
    const r = await controlledRun(c);
    await r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
    let release!: () => void;
    const blocked = new Promise<void>(resolve => release = resolve);
    const connection = c.call.connection.bind(c.call);
    c.call.connection = async kind => { if (kind === "child_left") await blocked; return connection(kind); };
    const leaving = r.run.childLeft("dropped");
    await r.run.childJoined();
    release();
    await leaving;
    r.session.userState = "speaking";
    await c.clock.advance(31);
    await new Promise(resolve => setTimeout(resolve, 20));
    await c.call.settled();
    expect(r.closed).not.toHaveBeenCalled();
    await r.run.hangUp();
  });

  it("R408-9 more.ts: pauses silence while the child is absent for less than the grace period", async () => {
    const c = await voiceCall();
    const r = await controlledRun(c);
    await r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
    await c.clock.advance(15);
    await r.run.tick();
    await c.clock.advance(5);
    await r.run.childLeft("dropped");
    await c.clock.advance(25);
    await r.run.tick();
    expect(c.call.ended).toBe(false);
    await r.run.hangUp();
  });

  it("R408-10 probe.ts: schedules session timers when a worker restores a started call", async () => {
    const c = await voiceCall();
    await c.call.start();
    await c.call.settled();
    const reopened = await c.calls.openVoice(c.id, { speechToText: "fake", voice: "fake" }, "Leah");
    if (!reopened.ok) throw new Error(reopened.error);
    const r = await controlledRun(c, reopened.call);
    await c.clock.advance(16);
    expect(r.session.say).toHaveBeenCalled();
    await r.run.hangUp();
  });

  it.each(["child", "maya", "model"])("R408-12 probe.ts: enforces the deadline during continuous %s activity", async activity => {
    const c = await voiceCall();
    const r = await controlledRun(c);
    await r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
    if (activity === "child") r.session.userState = "speaking";
    if (activity === "maya") r.session.agentState = "speaking";
    if (activity === "model") r.session.agentState = "thinking";
    await c.clock.advance(TIME_LIMITS.endAtMs / 1000);
    expect(r.session.close).toHaveBeenCalled();
    await waitFor(() => r.closed.mock.calls.length === 1, "hard deadline");
    expect((await c.calls.view(c.id))!.outcome?.reason).toBe("time_limit");
    expect(r.session.close).toHaveBeenCalled();
  });
});


it("R408-12: closes while the model has a real unfinished child turn, and refuses its late output", async () => {
  const model = ruleMayaModel();
  let block = false;
  let entered = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => release = resolve);
  const c = await voiceCall({ model: { ...model, propose: async (input, signal) => {
    if (block) { entered = true; await pending; }
    return model.propose(input, signal);
  } } });
  const r = await controlledRun(c);
  await r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
  block = true;
  const child = c.call.child("I got 56.");
  await waitFor(() => entered, "model input");
  r.session.agentState = "thinking";
  let revision = 0;
  try {
    await c.clock.advance(TIME_LIMITS.endAtMs / 1000);
    expect(r.session.close).toHaveBeenCalled();
    await waitFor(() => r.closed.mock.calls.length === 1, "deadline during model work");
    const ended = (await c.calls.view(c.id))!;
    expect(ended.outcome?.reason).toBe("time_limit");
    revision = ended.revision;
  } finally { release(); }
  expect((await child).say).toEqual([]);
  expect((await c.calls.view(c.id))!.revision).toBe(revision);
});

it("R408-7: a save failure inside the real speech pipeline closes without waiting on its own speech", async () => {
  const c = await voiceCall();
  c.seams.store.update = async () => { throw new Error("synthetic persistence failure"); };
  await c.run.childJoined();
  await waitFor(() => c.call.lost, "lost writer");
  expect(c.run.done).not.toBeNull();
  await waitFor(() => c.closed.mock.calls.length === 1, "real pipeline lost writer");
  expect(c.said()).toEqual([]);
  expect(c.updates.at(-1)).toMatchObject({ error: "technical_issue" });
});

it("R408-6: a fatal close saves an outcome while a model turn is unfinished", async () => {
  const model = ruleMayaModel();
  let block = false;
  let entered = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => release = resolve);
  const c = await voiceCall({ model: { ...model, propose: async (input, signal) => {
    if (block) { entered = true; await pending; }
    return model.propose(input, signal);
  } } });
  const r = await controlledRun(c);
  await r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
  block = true;
  const child = c.call.child("I got 56.");
  await waitFor(() => entered, "model input");
  try {
    r.session.emit(voice.AgentSessionEventTypes.Close, { reason: "error" });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect((await c.calls.view(c.id))!.outcome?.reason).toBe("technical_issue");
    expect(r.closed).toHaveBeenCalledOnce();
  } finally { release(); }
  expect((await child).say).toEqual([]);
});

it("R408-12: bounds an unfinished opening before the first turn can be saved", async () => {
  const model = ruleMayaModel();
  let entered = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => release = resolve);
  const c = await voiceCall({ model: { ...model, propose: async (input, signal) => {
    entered = true;
    await pending;
    return model.propose(input, signal);
  } } });
  const r = await controlledRun(c);
  const opening = r.run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
  await waitFor(() => entered, "opening model input");
  try {
    await c.clock.advance(TIME_LIMITS.endAtMs / 1000);
    expect(r.session.close).toHaveBeenCalled();
    await r.run.done;
    expect((await c.calls.view(c.id))!.status).toBe("ended");
    expect(c.store.rows()[0].learningEventId).toBeNull();
  } finally { release(); }
  expect(await opening).toBeNull();
});


it.each([true, false])("#329 carries accepted controller batches through AgentSession with fake timestamps %s", async timestamps => {
  const c = await voiceCall({ board: true, timestamps });
  await c.run.childJoined();
  await waitFor(() => c.session.agentState === "listening" && c.said().length > 0, "opening playout");
  await c.board.settled();
  await c.childSays("I don't know.");
  await waitFor(() => c.session.agentState === "listening", "example playout");
  await c.board.settled();
  expect(c.samples.length).toBeGreaterThan(1);
  expect(c.samples.map(s => s.source)).toEqual(c.samples.map(() => timestamps ? "word" : "sentence"));
  expect(c.samples.every(s => s.state === "shown")).toBe(true);
  expect(c.receiver.staged()).toEqual([]);
});


it("a reply with no audio shows its board, is said once more, and the call goes on", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const c = await voiceCall({ board: true });
    await c.run.childJoined();
    await waitFor(() => c.session.agentState === "listening" && c.said().length > 0, "opening playout");
    await c.board.settled();
    c.tts.silentNext = 1;
    const reply = await c.childSays("I don't know.");
    await waitFor(() => c.session.agentState === "listening", "the words said again");
    await c.board.settled();
    expect(c.tts.silenced).toHaveLength(1);
    expect(reply.startsWith(c.tts.silenced[0])).toBe(true);
    const stored = (await c.calls.view(c.id))!.transcript.filter(l => l.speaker === "maya").at(-1)!.text.replaceAll("{name}", "Leah");
    expect(c.said().join(" ").split(spokenMath(stored)).length - 1).toBe(1);
    expect(warn).toHaveBeenCalledWith("[maya voice] speech had no audio", c.id, expect.objectContaining({ heardAny: false, repeat: false }));
    const saved = c.store.rows()[0].live!.text.board.map(b => b.transactionId);
    expect(saved.length).toBeGreaterThan(0);
    const shown = c.receiver.snapshot().events.flatMap(e => e.kind === "batch" ? [e.batchId] : []);
    expect(shown).toEqual(saved);
    expect(c.receiver.staged()).toEqual([]);
    expect((await c.calls.view(c.id))!.status).toBe("live");
    await c.childSays("Is it 66?");
    expect((await c.calls.view(c.id))!.status).toBe("live");
  } finally { warn.mockRestore(); }
});

it("logs the signals of each final transcript, never its words", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const c = await voiceCall();
    await c.run.childJoined();
    await waitFor(() => c.said().length > 0, "Maya's opening");
    await c.childSays("I got 56.", { confidence: 0.61 });
    const lines = info.mock.calls.filter(call => call[0] === "[maya voice] final transcript");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual(["[maya voice] final transcript", c.id, expect.objectContaining({ words: 3, confidence: 0.61, vadSpeechMs: null, peakDbfs: -120 })]);
    expect(JSON.stringify(lines)).not.toMatch(/56|got/);
  } finally { info.mockRestore(); }
});

it("a reply whose words are silent twice is said again only once, and the call goes on", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const c = await voiceCall({ board: true });
    await c.run.childJoined();
    await waitFor(() => c.session.agentState === "listening" && c.said().length > 0, "opening playout");
    await c.board.settled();
    const before = c.said().length;
    c.tts.silentNext = 2;
    expect(c.speech.say("I don't know.")).toBe(true);
    await waitFor(() => c.tts.silenced.length === 2 && warn.mock.calls.some(call => (call[2] as { repeat?: boolean } | undefined)?.repeat === true), "the second silence");
    await waitFor(() => c.session.agentState === "listening", "the repeat's end");
    await c.board.settled();
    expect(c.tts.silenced[1]).toBe(c.tts.silenced[0]);
    expect(c.said().length).toBe(before);
    expect(c.receiver.staged()).toEqual([]);
    expect((await c.calls.view(c.id))!.status).toBe("live");
    await c.childSays("Is it 66?");
  } finally { warn.mockRestore(); }
});

it("R450-2 keeps a dropped call recoverable when the board stop cannot reach the child", async () => {
  const c = await voiceCall();
  const session = controlSession();
  const run = new VoiceCallRun(session as unknown as voice.AgentSession, c.call, { board: c.board, timers: c.clock.timers, notify() {} });
  await run.childJoined();
  await run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
  const context = new llm.ChatContext();
  context.addMessage({ role: "user", content: "I don't know." });
  await readReply(await run.agent.llmNode(context, {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {}));
  await c.board.settled();
  const pending = c.receiver.staged();
  expect(pending).toHaveLength(3);
  const scope = c.board.capture(pending[0].utteranceId!)!;
  c.sender.useTransport({ call: async () => { throw new Error("recipient disconnected"); } });
  await run.childLeft("dropped");
  await c.clock.advance(10);
  expect(run.done).toBeNull();
  expect((await c.calls.view(c.id))!.status).toBe("live");
  c.sender.useTransport(createMemoryTransport(c.receiver));
  await run.childJoined();
  await c.board.played(scope, 1000);
  await c.board.settled();
  expect(c.receiver.staged()).toEqual([]);
  expect(c.receiver.snapshot().events).toContainEqual(expect.objectContaining({ kind: "cancelled", batchIds: pending.map(b => b.batchId) }));
  expect(c.store.rows()[0].boardHistory?.delivery?.events).toEqual(c.receiver.snapshot().events);
  expect(run.done).toBeNull();
  await run.hangUp();
});


it("R450-8 old playback completion cannot cancel the next controller turn", async () => {
  const c = await voiceCall();
  const native = new voice.ParticipantAudioOutput({ localParticipant: { publishTrack: async () => ({ sid: "local", waitForSubscription: async () => {} }) } } as unknown as ConstructorParameters<typeof voice.ParticipantAudioOutput>[0],
    { sampleRate: 24000, numChannels: 1, queueSizeMs: 100, trackPublishOptions: new TrackPublishOptions() });
  await native.start(new AbortController().signal);
  const stages = vi.spyOn(c.board, "stage");
  const session = Object.assign(controlSession(), { output: { audio: native } });
  const run = new VoiceCallRun(session as unknown as voice.AgentSession, c.call, { board: c.board, timers: c.clock.timers, notify() {} });
  run.attachBoardAudio();
  try {
    await run.childJoined();
    await run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
    const output = session.output.audio;
    const oldScope = c.board.capture(stages.mock.calls.at(-1)![0])!;
    const frame = new AudioFrame(new Int16Array(2400), 24000, 1, 2400);
    frame.userdata["unica.maya.speechScope"] = oldScope;
    await output.captureFrame(frame);
    output.flush();
    session.emit(voice.AgentSessionEventTypes.UserStateChanged, { newState: "speaking" });
    const context = new llm.ChatContext();
    context.addMessage({ role: "user", content: "I don't know." });
    await readReply(await run.agent.llmNode(context, {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {}));
    await c.board.settled();
    const expected = c.receiver.staged().map(b => b.batchId);
    expect(expected).toHaveLength(3);
    const newScope = c.board.capture(stages.mock.calls.at(-1)![0])!;
    output.clearBuffer();
    await output.waitForPlayout();
    await c.board.settled();
    expect(c.receiver.staged().map(b => b.batchId)).toEqual(expected);
    expect(c.board.owns(newScope)).toBe(true);
    await c.board.timing(newScope, 1000, 100, "word");
    await c.board.played(newScope, 100);
    expect(c.receiver.staged()).toEqual([]);
  } finally { await run.hangUp(); native.clearBuffer(); await native.close(); }
});

it("R450-9 an interrupt before native forwarding leaves no unmatched playback segment", async () => {
  const c = await voiceCall();
  const native = new voice.ParticipantAudioOutput({ localParticipant: { publishTrack: async () => ({ sid: "local", waitForSubscription: async () => {} }) } } as unknown as ConstructorParameters<typeof voice.ParticipantAudioOutput>[0],
    { sampleRate: 24000, numChannels: 1, queueSizeMs: 100, trackPublishOptions: new TrackPublishOptions() });
  await native.start(new AbortController().signal);
  const stages = vi.spyOn(c.board, "stage");
  const session = Object.assign(controlSession(), { output: { audio: native } });
  const run = new VoiceCallRun(session as unknown as voice.AgentSession, c.call, { board: c.board, timers: c.clock.timers, notify() {} });
  run.attachBoardAudio();
  try {
    await run.childJoined();
    await run.agent.llmNode(new llm.ChatContext(), {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {});
    const output = session.output.audio;
    const frame = new AudioFrame(new Int16Array(2400), 24000, 1, 2400);
    frame.userdata["unica.maya.speechScope"] = c.board.capture(stages.mock.calls.at(-1)![0])!;
    const capture = output.captureFrame(frame);
    session.emit(voice.AgentSessionEventTypes.UserStateChanged, { newState: "speaking" });
    await capture;
    output.clearBuffer();
    expect(native.capturedPlayoutSegments).toBe(0);
    expect(output.capturedPlayoutSegments).toBe(native.capturedPlayoutSegments);
    expect(output.pendingPlayoutSegments).toBe(0);
    await output.waitForPlayout();
    const context = new llm.ChatContext();
    context.addMessage({ role: "user", content: "I don't know." });
    await readReply(await run.agent.llmNode(context, {} as Parameters<VoiceCallRun["agent"]["llmNode"]>[1], {}));
    await c.board.settled();
    expect(c.receiver.staged()).toHaveLength(3);
    const scope = c.board.capture(stages.mock.calls.at(-1)![0])!;
    const next = new AudioFrame(new Int16Array(2400), 24000, 1, 2400);
    next.userdata["unica.maya.speechScope"] = scope;
    await output.captureFrame(next);
    output.flush();
    await native.waitForPlayout();
    expect(output.capturedPlayoutSegments).toBe(native.capturedPlayoutSegments);
    expect(output.pendingPlayoutSegments).toBe(native.pendingPlayoutSegments);
    expect(output.pendingPlayoutSegments).toBe(0);
    await output.waitForPlayout();
    expect(c.board.owns(scope)).toBe(true);
  } finally { await run.hangUp(); native.clearBuffer(); await native.close(); }
});

describe("Maya's spending in a voice call (review of PR #640)", () => {
  const WEEK = "2026-10-26";
  const MONTH = "2026-11-01";
  function spending() {
    const store = memorySpendStore({ clock: () => now() });
    let now = () => T0;
    let n = 0;
    const make = (clock: () => number) => {
      now = clock;
      const ledger = createSpendLedger({ store, clock, config: spendConfig({}), zone: async () => "America/Vancouver" });
      return callSpend(ledger, { clock, newId: () => `10000000-0000-4000-8000-${String(++n).padStart(12, "0")}` });
    };
    return { store, make };
  }

  it("counts the voice at the provider, for the words the child hears", async () => {
    const s = spending();
    const c = await voiceCall({ spend: s.make });
    const spoken = vi.spyOn(c.call, "spoken");
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await waitFor(() => s.store.rows().some((r) => r.what === "voice"), "the voice's count");
    expect(spoken).toHaveBeenCalledWith(c.said()[0]);
    const voice = s.store.rows().filter((r) => r.what === "voice");
    expect(voice).toHaveLength(1);
    expect(voice[0].cost).toBeGreaterThan(0);
  });

  it("renews speech-to-text on its own timer while nobody speaks", async () => {
    const s = spending();
    const c = await voiceCall({ spend: s.make });
    const meter = vi.spyOn(c.call, "meter");
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.clock.advance(45);
    expect(meter.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(s.store.rows().filter((r) => r.what === "speech_to_text").length).toBeGreaterThanOrEqual(2);
  });

  it("stops the timer's renewals when the call ends", async () => {
    const s = spending();
    const c = await voiceCall({ spend: s.make });
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    await c.run.finish({ reason: "child_stopped" });
    const blocks = s.store.rows().filter((r) => r.what === "speech_to_text");
    expect(blocks.every((r) => r.settled)).toBe(true);
    await c.clock.advance(120);
    expect(s.store.rows().filter((r) => r.what === "speech_to_text")).toHaveLength(blocks.length);
  });

  it("says code's closing line and ends when the week runs out during silence", async () => {
    const s = spending();
    const c = await voiceCall({ spend: (clock) => {
      const spend = s.make(clock);
      return { ...spend, voice: (call) => spend.voice({ ...call, kind: "chat" }) };
    } });
    await c.run.childJoined();
    await waitFor(() => c.said().length === 1, "Maya's opening");
    s.store.spent({ charge: "child", parentId: PARENT, childId: CHILD, week: WEEK, month: MONTH }, WEEK_MICROS);
    await c.clock.advance(60);
    await waitFor(() => c.said().join(" ").includes(SPEND_CLOSE.week_used.line), "the closing line");
  });
});
