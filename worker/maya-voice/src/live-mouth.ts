// External (LiveKit Agents 1.9.5): the duplex session buffers the microphone in 100 ms chunks and takes no speech_eagerness option, so both are set on the session it opens. It keeps every chunk until the line opens and then sends them at once, which GPT-Live refuses as too fast and answers late, so only the newest chunks wait. Its adapter logs the words of a reply that had no sound, so words said while hushed are dropped before it.
import { TransformStream } from "node:stream/web";
import { AudioByteStream, inference, voice, type tts } from "@livekit/agents";
import type { AudioFrame } from "@livekit/rtc-node";
import { LIVE_MODEL } from "@/lib/maya-live";
import type { LiveKeys } from "@/lib/maya-live-ai";

export interface LiveMouth {
  think(text: string): void;
  reply(instructions: string): void;
  hush(on: boolean): void;
  sayFixed(text: string): Promise<void>;
  close(): Promise<void>;
}

const RATE = 24_000;
const MIC_SAMPLES = 480;
const EAGERNESS = "high";
const WAITING_CHUNKS = 25;

type Duplex = ReturnType<inference.DuplexModel["session"]>;

interface Waiting { event: { type: string } }

export function dropStaleAudio(waiting: Waiting[], keep = WAITING_CHUNKS): void {
  const audio = waiting.filter((x) => x.event.type === "session.input_audio.append");
  const stale = new Set(audio.slice(0, Math.max(0, audio.length - keep)));
  if (stale.size) waiting.splice(0, waiting.length, ...waiting.filter((x) => !stale.has(x)));
}

export interface LiveEars {
  readonly silent: boolean;
  readonly yielding: boolean;
  modelReady(): void;
  modelFailed(fatal: boolean, code?: string): void;
  childAudio(samples: Int16Array, rate: number): void;
  mayaAudio(samples: Int16Array): void;
  delta(text: string, from?: number): void;
  partial(text: string, id?: string, from?: number, to?: number): void;
  heard(text: string, id?: string, from?: number, to?: number): void;
}

export class SpokenTimes {
  private latest = -Infinity;
  private opened: number;
  private readonly child = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now) { this.opened = now(); }

  open() {
    this.opened = Math.max(this.now(), this.latest + 1);
    this.child.clear();
  }

  at(ms: number | null | undefined): number {
    const at = ms === null || ms === undefined ? this.now() : this.opened + ms;
    this.latest = Math.max(this.latest, at);
    return at;
  }

  item(id: string, startMs: number | null | undefined): number {
    const at = this.child.get(id) ?? this.at(startMs);
    this.child.set(id, at);
    return at;
  }
}

export interface LiveVoiceParts { session: voice.AgentSession; agent: voice.Agent; mouth: LiveMouth; listen(ears: LiveEars): void }

export function liveVoice(options: { keys: LiveKeys; voice: string; instructions: string; tts: tts.TTS }): LiveVoiceParts {
  let ears: LiveEars | null = null;
  let current: Duplex | null = null;
  let hushed = true;
  const times = new SpokenTimes();
  const model = new inference.DuplexModel({ ...options.keys, model: LIVE_MODEL, voice: options.voice, modelOptions: { delegation: "client" } });
  const openSession = model.session.bind(model);
  model.session = () => {
    const duplex = openSession();
    current = duplex;
    let code: string | undefined;
    let childStart: number | null = null;
    let childEnd: number | null = null;
    Object.assign(duplex, { bstream: new AudioByteStream(RATE, 1, MIC_SAMPLES) });
    duplex.on("openai_client_event_queued", (event) => {
      if (event.type === "session.start" && "session" in event) Object.assign(event.session as object, { speech_eagerness: EAGERNESS });
    });
    duplex.on("openai_server_event_received", (event) => {
      if (event.type === "session.started") { times.open(); ears?.modelReady(); }
      if (event.type === "session.input_transcript.delta") {
        const { start_ms, end_ms } = event as { start_ms?: number | null; end_ms?: number | null };
        childStart = start_ms ?? null;
        childEnd = end_ms ?? null;
      }
      const { error } = event as { error?: { code?: unknown; type?: unknown } };
      if (event.type === "error") code = [error?.code, error?.type].find((x) => typeof x === "string") as string | undefined;
    });
    duplex.on("error", (event) => { ears?.modelFailed(event.recoverable !== true, code); code = undefined; });
    duplex.on("transcript_delta", (event) => { ears?.delta(event.text, times.at(event.startMs)); });
    duplex.on("input_audio_transcription_completed", (event) => {
      if (!event.transcript.trim()) return;
      const from = times.item(event.itemId, childStart);
      const to = childEnd === null ? from : times.at(childEnd);
      if (event.isFinal) ears?.heard(event.transcript, event.itemId, from, to);
      else ears?.partial(event.transcript, event.itemId, from, to);
    });
    const emit = duplex.emit.bind(duplex) as (event: string, ...rest: unknown[]) => boolean;
    Object.assign(duplex, { emit: (event: string, ...rest: unknown[]) => event === "transcript_delta" && (hushed || !ears || ears.silent) ? false : emit(event, ...rest) });
    const push = duplex.pushAudio.bind(duplex);
    duplex.pushAudio = (frame: AudioFrame) => {
      ears?.childAudio(frame.data, frame.sampleRate);
      push(frame);
      dropStaleAudio((duplex as unknown as { queued: Waiting[] }).queued);
    };
    const audio = duplex.audioStream.pipeThrough(new TransformStream({
      transform(value, out) {
        if (hushed || !ears || ears.silent || ears.yielding) value.frame.data.fill(0);
        else ears.mayaAudio(value.frame.data);
        out.enqueue(value);
      },
    }));
    Object.defineProperty(duplex, "audioStream", { value: audio });
    return duplex;
  };
  const session = new voice.AgentSession({ tts: options.tts, userAwayTimeout: null });
  const agent = new voice.Agent({ instructions: options.instructions, llm: model });
  return {
    session, agent,
    listen: (to) => { ears = to; },
    mouth: {
      think: (text) => current?.appendThinking(text),
      reply: (text) => current?._generateReply(text),
      hush: (on) => { hushed = on; },
      sayFixed: async (text) => { await session.say(text, { allowInterruptions: false, addToChatCtx: false }).waitForPlayout(); },
      close: async () => { await session.close(); },
    },
  };
}
