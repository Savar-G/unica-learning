// The shapes VoiceCallRun (./agent.ts) keeps around a call: what the child's screen is told, the timers and limits it
// runs on, its options, and the state of one child turn on its way to the child (its pace, the sentences said early, D-341).
import type { FlushSentinel, VAD, voice } from "@livekit/agents";
import type { VoiceCall, VoiceTurn } from "@/lib/maya-call";
import { sentencesOf } from "@/lib/maya";
import { earlyRest, type EarlyRest } from "./early-speech";
import type { BoardSpeech, SpeechScope } from "@/lib/board-speech";
import { GREETING_TEXT, type TurnSilence } from "@/lib/maya-voice";
import { ACK_PHRASES } from "@/lib/maya-voice-ack";
import type { TurnClock, VoiceTurnSample } from "./turn-timing";
import type { VoiceInputObservation } from "./voice-agent";

/** What the child's screen is told: the call changed (read it again), or it ended. */
export interface CallUpdate {
  revision: number;
  segment: number;
  ended: boolean;
  error?: "technical_issue";
  boardDrain?: true;
}

export interface Timers {
  now(): number;
  set(ms: number, run: () => void): unknown;
  clear(handle: unknown): void;
}

export const realTimers: Timers = { now: () => Date.now(), set: (ms, run) => setTimeout(run, Math.max(0, ms)), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

/** One child turn on its way to the child: its marks, and the acknowledgement that may come before the answer. */
export interface TurnPace {
  /** This turn's identity in the telemetry (./telemetry.ts): its marks, requests and speeches are kept under it. */
  turnId: string;
  clock: TurnClock;
  generation: number;
  /** The reply's stream can still take words. */
  writable: boolean;
  /** The controller's turn is done, so no acknowledgement starts now. */
  ready: boolean;
  closed: boolean;
  /** This reply's speech. LiveKit stops reading the stream when it is interrupted, and does not cancel it. */
  handle: voice.SpeechHandle | null;
  /** Safety guidance of this turn already went out: its marks are taken, and only the close can follow. */
  guided: boolean;
  /** The phrase's end never came, so its speech was stopped at the limit. */
  ackStopped: boolean;
  /**
   * A phrase went into this reply's stream. The voice provider closes a stream about 1 s after its last audio
   * (Cartesia contexts), so words written later are lost with no sound: Savar's call of 2026-11-13 heard no answer.
   */
  ackWritten: boolean;
  /** The answer goes out as speech of its own, so the end of this reply's stream does not end the turn. */
  ownSpeech: boolean;
  afterExchange: boolean;
  limit: unknown;
  hold: unknown;
  ack: Promise<void> | null;
  ackOver: (() => void) | null;
  /** The repair's own phrase was asked for in this turn (`VoiceSay.repairing`): never a second one. */
  repairAsked: boolean;
  write(chunk: string | FlushSentinel): void;
  /** Ends the reply's stream. Nothing more can be written to it. */
  end(): void;
  /** The sentences said before the turn was done (D-341). */
  early: EarlySpeech;
  /** This turn's sample was taken (at the answer's first sound, or when it closed). */
  measured: boolean;
  /** What the call said of the turn before any model call (VoiceSay.begun); null until then. */
  plan: { model: boolean; streams: boolean; conversational: boolean } | null;
  /** When the thinking phrase is due for a turn that can stream (the turn's clock); null: no phrase. */
  ackLimitAt: number | null;
}

/**
 * Maya's first sentences of a child turn, said while the rest of her turn (the model's end, the save, the spend read)
 * finishes (D-341). Speech A: the sentences the session streamed, under an empty board plan whose audio does not wait for
 * the board. They go into the reply's own stream, or, after a thinking phrase, into a speech of their own.
 */
export interface EarlySpeech {
  /** Parts given and not yet written. A part waits one microtask: parts given with the output's end are the finished turn's. */
  waiting: { sentence: string; index: number }[];
  /** Sentences written to the voice, in order. */
  said: string[];
  /** Of `said`, the ones a finished turn has not matched yet (each is said once). */
  unmatched: string[];
  /** No more parts are taken: the output ended, the turn finished, or it was stopped. */
  closed: boolean;
  /** The turn is not done yet: more words or its plan can still come, so the turn stays this run's after its first sound. */
  open: boolean;
  write: ((text: string) => void) | null;
  end: (() => void) | null;
  /** The speech that carries them: the reply's own speech, or a speech of their own after a phrase. */
  speech: voice.SpeechHandle | null;
  /** The speech of their own is under way. */
  starting: Promise<void> | null;
}

const noEarly = (): EarlySpeech => ({ waiting: [], said: [], unmatched: [], closed: false, open: false, write: null, end: null, speech: null, starting: null });

/** A child turn as it reaches the worker: nothing said, written or measured yet. */
export const newTurnPace = (turnId: string, clock: TurnClock, generation: number, handle: voice.SpeechHandle | null, afterExchange: boolean): TurnPace => ({
  turnId, clock, generation,
  writable: true, ready: false, closed: false, handle, guided: false, ackStopped: false, ackWritten: false, ownSpeech: afterExchange, afterExchange, limit: null, hold: null, ack: null, ackOver: null, repairAsked: false, write: () => {}, end: () => {},
  early: noEarly(), measured: false, plan: null, ackLimitAt: null,
});

/** The greeting's own wait for its end of playback, if the audio never reports one (its words take about 8 s at a calm pace). */
export const GREETING_HOLD_LIMIT_MS = 20_000;
export const DEADLINE_GUIDANCE_MS = 8_000;

/** Lines with no teaching in them: when their audio does not come, they are not said again. */
export const FILLERS = new Set([GREETING_TEXT, ...ACK_PHRASES.map(p => p.text)]);

export const timeOf = (turns: readonly VoiceTurn[]) => ({
  modelMs: turns.reduce((sum, t) => sum + (t.time?.modelMs ?? 0), 0),
  repairMs: turns.reduce((sum, t) => sum + (t.time?.repairMs ?? 0), 0),
  reviewMs: turns.reduce((sum, t) => sum + (t.time?.reviewMs ?? 0), 0),
});

export interface ScopedSpeech {
  speech: voice.SpeechHandle;
  scope: SpeechScope | null;
  audioEnded?: () => boolean;
}

export interface VoiceCallRunOptions {
  timers?: Timers;
  board?: BoardSpeech;
  notify(update: CallUpdate): void;
  closed?(): Promise<void>;
  /** The turn reaching the worker to the acknowledgement, for a turn that can stream. Default ACK_LIMIT_MS; 0 turns it off. */
  ackLimitMs?: number;
  /** One sample per child turn (./turn-timing.ts). */
  measureTurn?(sample: VoiceTurnSample): void;
  /** Local proof of which final transcripts produced a recorded child turn. */
  observeInput?(observation: VoiceInputObservation): void;
  /**
   * #1139: once per child turn, when its reply's last speech has played (or stopped). A reply of two speeches (the
   * early sentences, then the rest after its board) is done after the second.
   */
  replyDone?(turnId: string): void;
  /** Associates later board cue acknowledgements with the turn that staged the batches. */
  measureBoardPlan?(utteranceId: string, turnId: string, batchIds: readonly string[]): void;
  /**
   * The words said once before Maya's first line (GREETING_TEXT). Said at most once per call: it is saved under
   * GREETING_ID in the call's acknowledged list before it is queued. Absent: no greeting.
   */
  greeting?: string;
  /**
   * The opening in the worker's own words (code-written, the same line the call's start records). With it, Maya
   * speaks the moment the child is here, and the call starts behind the speech. Absent: the call's start gives the words.
   */
  opening?: string;
  openingMark?: (name: string) => void;
  /**
   * The speech-to-text's silence limits for the one child turn after Maya asks for a number (`number`) and for every
   * other turn (`normal`), set through `set` while the call runs. Absent: the limits set at the start stay.
   */
  patience?: { normal: TurnSilence; number: TurnSilence; set(limits: TurnSilence): void };
  /** How long to wait once more when a transcript ends in a number word that can go on (ms). 0 or absent: no wait. */
  numberContinueMs?: number;
  /**
   * A final transcript with no detector speech since the previous one and a peak below this level (dBFS) is dropped
   * (`silentFinal`, VoiceTuning.dropSilentPeakDbfs). Absent or null: nothing is dropped.
   */
  dropSilentPeakDbfs?: number | null;
  /** The detector for that rule when it is not the session's own (tests). */
  heardVad?: VAD;
  /** The worker's detector's minimum silence (VoiceTuning.detectorMinSilenceMs). Absent: the session's VAD as it is. */
  detectorMinSilenceMs?: number;
}

/**
 * The turns with the sentences already said left out, and their cues moved (./early-speech.ts). A finished turn that
 * does not start with them is logged, with counts only (logs hold no words), and the rest is said from where they
 * differ. Each sentence said early is matched once. Moved out of ./agent.ts.
 */
export function unsaidRest(pace: TurnPace | null, turns: VoiceTurn[], call: Pick<VoiceCall, "id" | "lost">): EarlyRest {
  const early = pace?.early;
  if (!early?.unmatched.length) return earlyRest(turns, []);
  const rest = earlyRest(turns, early.unmatched);
  if ((rest.differ || rest.unmatched.length) && !call.lost) {
    console.warn("[maya voice] streamed words differ from the saved turn", call.id, { said: early.said.length, unmatched: rest.unmatched.length, turnSentences: turns.flatMap(t => t.say.flatMap(sentencesOf)).length });
  }
  early.unmatched.length = 0;
  return rest;
}
