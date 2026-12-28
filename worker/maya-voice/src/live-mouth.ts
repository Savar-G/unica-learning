// External (LiveKit Agents 1.9.5): the duplex session buffers the microphone in 100 ms chunks and takes no speech_eagerness option, so both are set on the session it opens. It sends every waiting chunk at once when the line opens, which GPT-Live refuses as too fast, so `Microphone` holds the sound and sends it at a steady pace. While it closes it drops the child's words, so they are read from the server's own events. Its adapter logs the words of a reply that had no sound, so words said while hushed are dropped before it.
import { TransformStream } from "node:stream/web";
import { AudioByteStream, voice, type tts } from "@livekit/agents";
import type { GPTLiveModel } from "@livekit/agents/llm/openai_realtime/gpt_live_model";
import type { AudioFrame } from "@livekit/rtc-node";
import { ChildTranscript, LineWatch, Microphone, SpokenTimes, type TranscriptDelta, WATCH_MS } from "./live-hearing";
import { LiveQueue } from "./live-queue";

export interface LiveMouth {
  think(text: string): void;
  reply(instructions: string): void;
  hush(on: boolean): void;
  cut?(on: boolean): number | undefined;
  queued?(): number | undefined;
  sayFixed(text: string): Promise<void>;
  behind?(): boolean;
  down?(): boolean;
  reopen?(): void;
  close(): Promise<void>;
}

const RATE = 24_000;
const MIC_SAMPLES = 480;
const EAGERNESS = "high";
const SOCKET_OPEN = 1;

type Duplex = ReturnType<GPTLiveModel["session"]>;

export interface Line { sessionStarted: boolean; connectionDraining: boolean; closing: boolean; ws?: { readyState: number; terminate(): void } }
export const lineOpen = (line: Line) => line.sessionStarted && !line.connectionDraining && !line.closing && line.ws?.readyState === SOCKET_OPEN;

export interface LiveEars {
  readonly silent: boolean;
  modelReady(): void;
  modelFailed(fatal: boolean, code?: string): void;
  childAudio(samples: Int16Array, rate: number): void;
  mayaAudio(samples: Int16Array, rate?: number, hushed?: boolean): boolean;
  delta(text: string, from?: number): void;
  partial(text: string, id?: string, from?: number, to?: number, piece?: number, early?: number): void;
  heard(text: string, id?: string, from?: number, to?: number): void;
  closing(): Promise<void>;
}

class LiveAgent extends voice.Agent {
  constructor(options: ConstructorParameters<typeof voice.Agent>[0], private readonly queue: LiveQueue) { super(options); }
  override async realtimeAudioOutputNode(audio: AsyncIterable<AudioFrame>) { return this.queue.sending(audio); }
}

export interface LiveVoiceParts { model: GPTLiveModel; session: voice.AgentSession; agent: voice.Agent; mouth: LiveMouth; listen(ears: LiveEars): void }

export function liveVoice(options: { model: GPTLiveModel; instructions: string; tts: tts.TTS }): LiveVoiceParts {
  let ears: LiveEars | null = null;
  let current: Duplex | null = null;
  let hushed = true;
  let behind = () => false;
  const times = new SpokenTimes();
  const queue = new LiveQueue();
  const { model } = options;
  const openSession = model.session.bind(model);
  model.session = () => {
    const duplex = openSession();
    current = duplex;
    let code: string | undefined;
    let reopened = false;
    const line = duplex as unknown as Line;
    const child = new ChildTranscript(times, { partial: (...words) => ears?.partial(...words), final: (...words) => ears?.heard(...words) });
    const push = duplex.pushAudio.bind(duplex);
    const microphone = new Microphone<AudioFrame>({ open: () => lineOpen(line), send: push, sent: (at, ms) => times.sent(at, ms), now: Date.now, heardTo: () => child.heardTo, set: (ms, run) => setTimeout(run, ms) });
    behind = () => microphone.behind;
    const watch = new LineWatch({ open: () => lineOpen(line), drop: () => line.ws?.terminate() });
    const watching = setInterval(() => watch.tick(), WATCH_MS).unref();
    Object.assign(duplex, { bstream: new AudioByteStream(RATE, 1, MIC_SAMPLES) });
    duplex.on("openai_client_event_queued", (event) => {
      if (event.type === "session.start" && "session" in event) Object.assign(event.session as object, { speech_eagerness: EAGERNESS });
    });
    duplex.on("openai_server_event_received", (event) => {
      watch.heard();
      if (event.type === "session.started") {
        child.finish();
        const { heardTo } = child;
        times.open();
        if (reopened) microphone.reopened(heardTo);
        reopened = true;
        ears?.modelReady();
      }
      if (event.type === "session.input_transcript.delta") child.delta(event as TranscriptDelta);
      const { error } = event as { error?: { code?: unknown; type?: unknown } };
      if (event.type === "error") code = [error?.code, error?.type].find((x) => typeof x === "string") as string | undefined;
    });
    duplex.on("error", (event) => { ears?.modelFailed(event.recoverable !== true, code); code = undefined; });
    duplex.on("transcript_delta", (event) => { ears?.delta(event.text, times.heard(event.startMs)); });
    const emit = duplex.emit.bind(duplex) as (event: string, ...rest: unknown[]) => boolean;
    Object.assign(duplex, { emit: (event: string, ...rest: unknown[]) => {
      if (event !== "transcript_delta" || !(hushed || !ears || ears.silent)) return emit(event, ...rest);
      const { text, startMs } = rest[0] as { text: string; startMs: number };
      ears?.delta(text, times.heard(startMs));
      return false;
    } });
    duplex.pushAudio = (frame: AudioFrame) => {
      ears?.childAudio(frame.data, frame.sampleRate);
      child.quiet((frame.samplesPerChannel * 1000) / frame.sampleRate);
      microphone.push(frame);
    };
    const close = duplex.close.bind(duplex);
    duplex.close = async () => {
      await ears?.closing();
      microphone.stop();
      clearInterval(watching);
      await close();
    };
    const audio = duplex.audioStream.pipeThrough(new TransformStream({
      transform(value, out) {
        if (!ears?.mayaAudio(value.frame.data, value.frame.sampleRate, hushed)) value.frame.data.fill(0);
        queue.add(value.frame);
        out.enqueue(value);
      },
    }));
    Object.defineProperty(duplex, "audioStream", { value: audio });
    return duplex;
  };
  const session = new voice.AgentSession({ tts: options.tts, userAwayTimeout: null });
  const agent = new LiveAgent({ instructions: options.instructions, llm: model }, queue);
  return {
    model, session, agent,
    listen: (to) => { ears = to; },
    mouth: {
      think: (text) => current?.appendThinking(text),
      reply: (text) => current?._generateReply(text),
      hush: (on) => { hushed = on; },
      cut: (on) => {
        if (on === queue.stopped) return undefined;
        if (!on) return void queue.resume();
        const unplayed = queue.stop();
        session.output.audio?.clearBuffer();
        return unplayed;
      },
      queued: () => queue.queued,
      sayFixed: async (text) => { await session.say(text, { allowInterruptions: false, addToChatCtx: false }).waitForPlayout(); },
      behind: () => behind(),
      down: () => { const line = current as unknown as Line | null; return !!line && !line.closing && !lineOpen(line); },
      reopen: () => { const line = current as unknown as Line | null; if (line && lineOpen(line)) line.ws?.terminate(); },
      close: async () => { await session.close(); },
    },
  };
}
