import { EventEmitter } from "node:events";
import { ReadableStream, type ReadableStreamDefaultController } from "node:stream/web";
import { initializeLogger, voice, type tts } from "@livekit/agents";
import type { GPTLiveModel } from "@livekit/agents/llm/openai_realtime/gpt_live_model";
import { AudioFrame } from "@livekit/rtc-node";
import { vi } from "vitest";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore } from "@/lib/maya";
import { mayaCalls } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { ruleMayaModel } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { voiceProviders } from "@/lib/maya-voice";
import { LiveCallRun } from "../src/live";
import { liveVoice } from "../src/live-mouth";
import { FIRST_WORDS_MS } from "../src/live-times";
import { seeded } from "../src/pcm";
import { said, type Script, type Speak, TALKING } from "./cases";
import { atLevel, FRAME, FRAME_MS, joined, msOf, RATE, rms, samplesIn, silence, toneWord } from "./sound";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const TEST = "33333333-3333-4333-8333-333333333333";
const START = Date.UTC(2026, 10, 1, 16, 0, 0);
const WORDS = ["it's", "sixty", "six", "fifty", "is", "it", "wait"];
const WORD_MS = 320;
const GAP_MS = 60;
const hzOf = (word: string) => 300 + 50 * WORDS.indexOf(word);
const WORD_ENDS_MS = 120;
const MAYA_CHUNK_MS = 100;
const ROOM_BUFFER_MS = 200;
const MAYA_LEVEL = 3000;
const MAYA_HZ = 150;
const WORDS_LATE_MS = 900;
const MARKED_LATE_MS = 500;
const MAYA_MARKED_EARLY_MS = 900;
const LEAST_LEVEL = 60;
const OPEN = 1;
const CLOSED = 3;

export const speak: Speak = (words) => joined(...words.split(" ").flatMap((word) => {
  if (!WORDS.includes(word)) throw new Error(`the pretend voice service does not know "${word}"`);
  return [toneWord(hzOf(word), WORD_MS, TALKING), silence(GAP_MS)];
}));

function share(pcm: Int16Array, hz: number): number {
  let [re, im, power] = [0, 0, 0];
  pcm.forEach((x, i) => { const turn = (2 * Math.PI * hz * i) / RATE; re += x * Math.cos(turn); im += x * Math.sin(turn); power += x * x; });
  return power ? (2 * (re * re + im * im)) / (pcm.length * power) : 0;
}

function wordIn(pcm: Int16Array): string | null {
  if (rms(pcm) < LEAST_LEVEL) return null;
  return WORDS.find((word) => share(pcm, hzOf(word)) > 0.5) ?? null;
}

export class PretendLine extends EventEmitter {
  sessionStarted = false;
  connectionDraining = false;
  closing = false;
  ws = this.socket();
  sessions = 0;
  deaf = false;
  readonly asked: string[] = [];
  private frozen = false;
  private began: number | null = null;
  private position = 0;
  private word: { text: string; from: number; to: number; frames: number } | null = null;
  private out!: ReadableStreamDefaultController<{ frame: AudioFrame }>;
  readonly audioStream = new ReadableStream<{ frame: AudioFrame }>({ start: (to) => { this.out = to; } });
  private mouth: { from: number; to: number; sent: number } | null = null;
  private readonly beat = setInterval(() => this.sound(), MAYA_CHUNK_MS);
  constructor(private readonly reopenMs: number) { super(); setTimeout(() => this.open(), 200); }

  private socket() { return { readyState: OPEN, terminate: () => this.broke() }; }

  private open() {
    if (this.closing) return;
    this.ws = this.socket();
    Object.assign(this, { sessionStarted: true, frozen: false, began: null, position: 0, word: null });
    this.sessions++;
    this.emit("openai_server_event_received", { type: "session.started" });
  }

  private broke() {
    if (!this.sessionStarted) return;
    this.sessionStarted = false;
    this.ws.readyState = CLOSED;
    this.word = null;
    this.mouth = null;
    this.emit("error", { recoverable: true });
    setTimeout(() => this.open(), this.reopenMs);
  }

  breaks() { this.broke(); }
  freezes() { this.frozen = true; }

  pushAudio(frame: AudioFrame) {
    if (this.frozen || !this.sessionStarted) return;
    const now = Date.now();
    this.began ??= now;
    const from = Math.max(this.position, now - this.began);
    this.position = from + msOf(frame.data);
    const text = this.deaf ? null : wordIn(frame.data);
    if (this.word && (text ? text !== this.word.text : from - this.word.to >= WORD_ENDS_MS)) this.settle(from);
    if (!text) return;
    this.word ??= { text, from, to: from, frames: 0 };
    this.word.to = this.position;
    this.word.frames++;
  }

  private settle(at: number) {
    const { text, from, to, frames } = this.word!;
    this.word = null;
    if (frames * FRAME_MS < WORD_MS / 2) return;
    const { sessions } = this;
    setTimeout(() => {
      if (sessions === this.sessions && this.sessionStarted && !this.frozen) this.emit("openai_server_event_received", { type: "session.input_transcript.delta", delta: ` ${text}`, start_ms: from + MARKED_LATE_MS, end_ms: to + MARKED_LATE_MS });
    }, Math.max(0, WORDS_LATE_MS - (at - to)));
  }

  private get clock() { return this.began === null ? 0 : Math.max(this.position, Date.now() - this.began); }

  says(text: string, ms: number) {
    const from = Date.now() + MAYA_MARKED_EARLY_MS;
    this.mouth = { from, to: from + ms, sent: from };
    const words = text.split(/(?<=\s)/);
    words.forEach((word, i) => setTimeout(() => { if (this.mouth?.from === from && !this.frozen) this.emit("transcript_delta", { text: word, startMs: this.clock }); }, (i * ms) / words.length));
  }

  private sound() {
    if (!this.sessionStarted || this.frozen) return;
    this.emit("openai_server_event_received", { type: "session.output_audio.delta" });
    const now = Date.now();
    if (this.mouth && now >= this.mouth.from && this.mouth.sent < this.mouth.to) {
      const target = Math.min(this.mouth.to, now + MAYA_CHUNK_MS + ROOM_BUFFER_MS);
      while (this.mouth.sent < target) {
        const pcm = toneWord(MAYA_HZ, MAYA_CHUNK_MS, MAYA_LEVEL);
        this.out.enqueue({ frame: new AudioFrame(pcm, RATE, 1, pcm.length) });
        this.mouth.sent += MAYA_CHUNK_MS;
      }
      return;
    }
    const pcm = silence(MAYA_CHUNK_MS);
    this.out.enqueue({ frame: new AudioFrame(pcm, RATE, 1, pcm.length) });
  }

  appendThinking() {}
  _generateReply(text: string) { this.asked.push(text); }
  async close() { this.closing = true; clearInterval(this.beat); this.ws.readyState = CLOSED; }
}

type Network = (capturedAt: number, packet: number) => number | null;

export function uneven(mostMs: number, seed = 1): Network {
  const next = seeded(seed);
  return (at, packet) => at + (Math.floor(packet / 5) % 3 === 0 ? mostMs : next() * 40);
}

export function losing(share: number, seed = 1): Network {
  const next = seeded(seed);
  return (at) => (next() < share ? null : at);
}

export interface RoomOptions { echo?: { share: number; afterMs: number }; network?: Network; reopenMs?: number }

export async function deviceRoom(options: RoomOptions = {}) {
  initializeLogger({ pretty: false, level: "silent" });
  vi.useFakeTimers({ now: START, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  let id = 0;
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const calls = mayaCalls({
    store, connections: memoryConnectionLog(store, Date.now), alerts: { send: async () => {}, list: async () => [] }, history: memoryWordingHistoryStore(),
    events: learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [{ id: TEST, childId: CHILD }] })), rebuild: async () => true, model: () => ({ ...ruleMayaModel(), output: 3 as const }), isTestFamily: async () => true,
    clock: Date.now, newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, seed: () => 42,
  });
  const started = await calls.startVoice({ kind: "admin_test", parentId: PARENT, childId: CHILD, childName: "Leah", package: { ...SAMPLE_PACKAGES["add-27-39"], id: `${TEST}:s1-4`, ref: { source: "assessment", assessmentId: TEST, questionId: "s1-4" } }, confirmWorkbook: false, startedBy: "device test" });
  const config = voiceProviders({});
  if (!started.ok || !config.ok) throw new Error("the pretend call did not start");
  const opened = await calls.openVoice(started.view.id, config.ids, "Leah", { voice: "live/marin", checker: "check" });
  if (!opened.ok || !opened.call.live) throw new Error("the pretend call did not open");
  const { live } = opened.call;
  const line = new PretendLine(options.reopenMs ?? 1500);
  const parts = liveVoice({ model: { session: () => line } as unknown as GPTLiveModel, instructions: "", tts: {} as tts.TTS });
  const mouth = { ...parts.mouth, sayFixed: async () => {}, close: async () => { await duplex.close(); } };
  const run = new LiveCallRun(opened.call, { mouth, reader: { read: async () => ({ safety: null, unsafe: false, leaving: false, helped: false }) }, checker: null, notify: () => {} });
  parts.listen(run);
  const duplex = parts.model.session() as unknown as PretendLine;

  const played: { at: number; pcm: Int16Array }[] = [];
  let queued: { at: number; pcm: Int16Array }[] = [];
  let playTo = -Infinity;
  const drain = (at: number) => { while (queued[0]?.at <= at) played.push(queued.shift()!); };
  class RoomAudio extends voice.AudioOutput {
    constructor() { super(RATE); }
    override async captureFrame() {}
    override clearBuffer() { queued = []; playTo = -Infinity; }
  }
  parts.session.output.audio = new RoomAudio();
  const output = await parts.agent.realtimeAudioOutputNode((async function* () { for await (const { frame } of duplex.audioStream) yield frame; })(), {} as never);
  void (async () => {
    for await (const frame of output as AsyncIterable<AudioFrame>) {
      const now = Date.now();
      if (rms(frame.data) === 0 && !queued.length) { played.push({ at: now, pcm: frame.data }); continue; }
      const at = Math.max(now, playTo);
      playTo = at + MAYA_CHUNK_MS;
      if (at <= now) played.push({ at, pcm: frame.data });
      else queued.push({ at, pcm: frame.data });
    }
  })();

  let voices: { at: number; pcm: Int16Array }[] = [];
  const speaker = (at: number) => {
    const chunk = played.findLast((x) => x.at <= at);
    return chunk?.pcm[Math.floor(((at - chunk.at) * RATE) / 1000)] ?? 0;
  };
  const microphone = (at: number) => {
    const out = new Int16Array(FRAME);
    const { echo } = options;
    for (let i = 0; i < FRAME; i++) {
      const now = at + (i * 1000) / RATE;
      let sum = echo ? echo.share * speaker(now - echo.afterMs) : 0;
      for (const voice of voices) sum += voice.pcm[samplesIn(at - voice.at) + i] ?? 0;
      out[i] = Math.max(-32_768, Math.min(32_767, Math.round(sum)));
    }
    return out;
  };

  const network: { due: number; pcm: Int16Array }[] = [];
  let packet = 0;
  let last = -Infinity;
  const pass = async (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const at = Date.now();
      drain(at);
      const due = options.network ? options.network(at - START, packet) : at - START;
      packet++;
      if (due !== null) { last = Math.max(last, due + START); network.push({ due: last, pcm: microphone(at) }); }
      await vi.advanceTimersByTimeAsync(FRAME_MS);
      while (network[0]?.due <= at) { const { pcm } = network.shift()!; duplex.pushAudio(new AudioFrame(pcm, RATE, 1, FRAME)); }
      await new Promise<void>((done) => setImmediate(done));
      drain(Date.now());
      voices = voices.filter((x) => x.at + msOf(x.pcm) > at);
    }
  };

  const plays = (pcm: Int16Array) => { voices.push({ at: Date.now(), pcm }); return Date.now() + msOf(pcm); };
  return {
    line, pass, plays,
    child: (script: Script, level = TALKING) => plays(said(script, (words) => atLevel(speak(words, "child"), level))),
    async join() { await run.agentJoined(); await run.childJoined(); await pass(FIRST_WORDS_MS + 500); },
    async asks(text: string, ms = 1500) { line.says(text, ms); await pass(MAYA_MARKED_EARLY_MS + ms + 1500); },
    audible: (from: number, to: number) => played.filter((x) => x.at >= from && x.at < to && rms(x.pcm) > 0).length * MAYA_CHUNK_MS,
    get answered() { return live.trace().turns.flatMap((t) => (t.kind === "child" ? [t.text.trim()] : [])); },
    get told() { return live.trace().turns.flatMap((t) => (t.kind === "maya" ? t.output!.say : [])); },
    get solved() { return live.session.solved; },
    events: (kind: string) => live.report.events.filter((e) => e.kind === kind),
    async leave() { const end = run.hangUp(); await pass(50_000); await end; vi.useRealTimers(); },
  };
}
