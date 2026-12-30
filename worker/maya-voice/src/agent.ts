// External (LiveKit Agents): AgentSession requires a non-null llm instance even when llmNode overrides it completely.
import { ReadableStream, TransformStream } from "node:stream/web";
import { FlushSentinel, stt, voice, type llm, type tts, type VAD } from "@livekit/agents";
import type { AudioFrame } from "@livekit/rtc-node";
import type { Batch } from "@/lib/board";
import type { FinishOptions } from "@/lib/maya-text";
import type { VoiceCall, VoiceSay, VoiceTurn } from "@/lib/maya-call";
import { speechWords, type BoardSpeech, type SpeechScope } from "@/lib/board-speech";
import { CuePlaybackOutput } from "./cue-playback";
import { earlyRest, type EarlyRest } from "./early-speech";
import { detectorVad, HeardSignals, PrepareSignal, silentFinal } from "./heard-signals";
import { voiceDisconnectReason } from "@/lib/maya-voice-close-reason";
import { telemetry, type CloseEntry, type CloseProbe, type UtteranceKind, type UtteranceOwner } from "./telemetry";
import { withRequestContext } from "@/lib/maya-request-trace";
import { childOpens, OpeningWait } from "./opening";
import { boardAudio, countedSynthesis, type SilentSpeech } from "./speech-audio";
import { VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import { monitorProduct } from "@/lib/product-monitoring";
import type { NewLines } from "@/lib/maya-voice-lines";
import { limitsOf, sentencesOf } from "@/lib/maya";
import { asksForNumber, CONNECTION_RENEW_MS, childTurnFrom, endsInOpenNumber, GREETING_ID, GREETING_TEXT, nextTickAt, RECONNECT_GRACE_MS, REJOIN_AFTER_LEAVE_MS, type Heard, type TurnSilence, type VoiceTuning } from "@/lib/maya-voice";
import { ACK_HOLD_LIMIT_MS, ACK_LIMIT_MS, ACK_NOT_STREAMED_MS, ACK_PHRASES, nextAcknowledgement } from "@/lib/maya-voice-ack";
import { finalMark, heardMarks, TurnClock, type AckSkip, type FinalMark, type TurnOutcome, type VoiceTurnSample } from "./turn-timing";

const userTexts = (ctx: llm.ChatContext) =>
  ctx.items.flatMap((i) => (i.type === "message" && i.role === "user" ? [i.textContent ?? ""] : []));
const stoppedSpeakingAt = (ctx: llm.ChatContext) => {
  const last = ctx.items.findLast((i) => i.type === "message" && i.role === "user");
  return last?.type === "message" ? last.metrics?.stoppedSpeakingAt : undefined;
};

export type TurnTuning = Pick<VoiceTuning, "turnMinDelayMs" | "interruptMinMs" | "interruptMinWords">;

export function voiceSession(providers: { stt: stt.STT; tts: tts.TTS; fake: boolean }, tuning: { endpointingMs?: number; aecWarmupDuration?: number; turn?: TurnTuning } = {}) {
  return new voice.AgentSession({
    stt: providers.stt,
    tts: providers.tts,
    llm: new voice.testing.FakeLLM([]),
    ...(providers.fake ? { vad: null } : {}),
    turnHandling: {
      turnDetection: "stt",
      preemptiveGeneration: { enabled: false },
      ...(tuning.endpointingMs !== undefined ? { endpointing: { minDelay: tuning.endpointingMs, maxDelay: tuning.endpointingMs } }
        : tuning.turn ? { endpointing: { minDelay: tuning.turn.turnMinDelayMs } } : {}),
      ...(tuning.turn ? { interruption: { minDuration: tuning.turn.interruptMinMs, minWords: tuning.turn.interruptMinWords } } : {}),
    },
    ...(tuning.aecWarmupDuration !== undefined ? { aecWarmupDuration: tuning.aecWarmupDuration } : {}),
    userAwayTimeout: null,
  });
}

interface AgentHooks {
  greetingOver(): Promise<void>;
  childWentOn(text: string): Promise<boolean>;
  prepare?(text: string): boolean;
}

export type PreparingCall = VoiceCall;

export class MayaVoiceAgent extends voice.Agent {
  private seen = 0;
  private opened = false;
  private finals: Heard[][] = [];
  private marks: FinalMark[] = [];
  private readonly unpassed = new Set<Heard[]>();
  private sealed = false;
  private extended = false;
  private readonly prepareSignal = new PrepareSignal(text => {
    const t = telemetry();
    const prepareId = t.reserveHint();
    const accepted = withRequestContext({ source: "prepared_interim", turnId: null, prepareId }, () => this.hooks.prepare?.(text) ?? false);
    if (accepted) t.hintAccepted(prepareId);
    return accepted;
  });
  constructor(
    private readonly call: VoiceCall,
    private readonly onTurn: (turn: VoiceTurn) => Promise<boolean>,
    private readonly board: { sync: BoardSpeech; scope(): SpeechScope | null } | undefined,
    private readonly reply: (stoppedAt: number | undefined, work: (say: VoiceSay) => Promise<VoiceTurn[]>, mark: FinalMark | null, finalIds?: readonly (string | undefined)[]) => ReadableStream<string | FlushSentinel>,
    private readonly hooks: AgentHooks = { greetingOver: async () => {}, childWentOn: async () => false },
  ) {
    super({ instructions: "Maya's words come from her session through the text adapter, not from these instructions." });
  }

  override async sttNode(audio: ReadableStream<AudioFrame> | AsyncIterable<AudioFrame>, settings: voice.ModelSettings) {
    let inputStartedAt: number | null = null;
    let vad: VAD | undefined = this.hearing.vad;
    if (!vad) {
      let sessionVad: VAD | undefined;
      try { sessionVad = this.session.vad; } catch { sessionVad = undefined; }
      vad = detectorVad(sessionVad, this.hearing.detectorMinSilenceMs ?? null);
    }
    const signals = new HeardSignals(vad);
    const prepare = this.prepareSignal;
    signals.onSpeechEnd = end => prepare.speechEnd(end.heardAt);
    signals.onSpeechStart = () => prepare.speechStart();
    const limit = this.hearing.dropSilentPeakDbfs;
    const input = "pipeThrough" in audio
      ? audio.pipeThrough(new TransformStream<AudioFrame, AudioFrame>({
        transform(frame, controller) {
          inputStartedAt ??= Date.now() - (frame.samplesPerChannel / frame.sampleRate) * 1000;
          signals.frame(frame);
          controller.enqueue(frame);
        },
        flush() { signals.close(); },
      }))
      : audio;
    const stream = await voice.Agent.default.sttNode(this, input, settings);
    if (!stream) return null;
    const finals = this.finals;
    const marks = this.marks;
    const unpassed = this.unpassed;
    const callId = this.call.id;
    let heldStart: stt.SpeechEvent | null = null;
    return stream.pipeThrough(
      new TransformStream<stt.SpeechEvent | string, stt.SpeechEvent | string>({
        transform(event, controller) {
          if (typeof event === "string") return controller.enqueue(event);
          const type = event.type;
          if (type === stt.SpeechEventType.START_OF_SPEECH && signals.quiet(limit)) { heldStart = event; return; }
          if ((type === stt.SpeechEventType.INTERIM_TRANSCRIPT || type === stt.SpeechEventType.PREFLIGHT_TRANSCRIPT) && signals.quiet(limit)) return;
          if ((type === stt.SpeechEventType.INTERIM_TRANSCRIPT || type === stt.SpeechEventType.PREFLIGHT_TRANSCRIPT) && event.alternatives?.[0]) prepare.partial(event.alternatives[0].text);
          if (type === stt.SpeechEventType.END_OF_SPEECH && heldStart) { heldStart = null; return; }
          if (type === stt.SpeechEventType.FINAL_TRANSCRIPT && event.alternatives) {
            const detectorEnd = signals.speechEnd;
            const detectorEndAt = detectorEnd?.endAt ?? null;
            const heard = signals.final(event.alternatives);
            const finalAt = Date.now();
            const prepared = prepare.final(event.alternatives[0]?.text ?? "", finalAt);
            if (silentFinal(heard, limit)) {
              console.warn("[maya voice] dropped transcript", callId, heard);
              return;
            }
            const said = event.alternatives.map((a) => ({ text: a.text, confidence: a.confidence }));
            finals.push(said);
            unpassed.add(said);
            const finalId = telemetry().final({ at: finalAt, detectorEndAt: detectorEnd?.endAt ?? null, detectorHeardAt: detectorEnd?.heardAt ?? null, levelEndAt: detectorEnd?.levelEndAt ?? null, prepareAt: prepared.firstPrepareAt });
            marks.push({ ...finalMark(event.alternatives[0], inputStartedAt, finalAt, detectorEndAt), prepare: prepared, finalId });
            console.info("[maya voice] final transcript", callId, heard);
          }
          if (heldStart) { controller.enqueue(heldStart); heldStart = null; }
          controller.enqueue(event);
        },
      }),
    );
  }

  override async ttsNode(text: ReadableStream<string> | AsyncIterable<string>, settings: voice.ModelSettings) {
    const sentence = telemetry().speech(this.utteranceOwner?.() ?? { turnId: null, kind: "other" });
    let sentenceIndex = 0;
    const synthesize = (input: ReadableStream<string> | AsyncIterable<string>) =>
      countedSynthesis(input, counted => voice.Agent.default.ttsNode(this, counted, settings), said => void this.call.spoken(said), sentence(sentenceIndex++));
    const ungated = this.ungatedNext;
    this.ungatedNext = false;
    if (!this.board) return synthesize(text);
    const scope = this.board.scope();
    if (!scope || !this.board.sync.owns(scope)) return null;
    return boardAudio(text, synthesize, this.board.sync, scope, speech => this.onSilent?.(speech), !ungated);
  }

  hearing: { dropSilentPeakDbfs: number | null; vad?: VAD; detectorMinSilenceMs?: number | null } = { dropSilentPeakDbfs: null };

  ungatedNext = false;
  utteranceOwner: (() => UtteranceOwner) | null = null;
  onSilent: ((speech: SilentSpeech) => void) | null = null;
  private starting: Promise<unknown> | null = null;
  openedQuietly(starting: Promise<unknown>) {
    this.opened = true;
    this.starting = starting;
  }

  takeUnpassed(closed: boolean): string | null {
    this.sealed ||= closed;
    const left = [...this.unpassed];
    this.unpassed.clear();
    return childTurnFrom(left)?.text ?? null;
  }

  private pass<T>(held: readonly Heard[][], heard: T) {
    if (this.sealed) return null;
    const left = held.filter(said => this.unpassed.delete(said));
    return left.length === held.length ? heard : childTurnFrom(left);
  }

  override async llmNode(...[chatCtx]: Parameters<voice.Agent["llmNode"]>): ReturnType<voice.Agent["llmNode"]> {
    const users = userTexts(chatCtx);
    const before = this.seen;
    const fresh = users.slice(this.seen).filter((t) => t.trim());
    this.seen = users.length;
    const opening = !this.opened;
    this.opened = true;
    if (fresh.length > 0) {
      const held = this.finals.splice(0);
      const heldMarks = this.marks.splice(0);
      const heard = childTurnFrom(held) ?? { text: fresh.join(" "), uncertain: false, alternatives: [] };
      if (opening === false && !this.extended && await this.hooks.childWentOn(heard.text)) {
        this.seen = before;
        this.finals.unshift(...held);
        this.marks.unshift(...heldMarks);
        this.extended = true;
        return null;
      }
      this.extended = false;
      return this.reply(stoppedSpeakingAt(chatCtx), async (say) => {
        const first = (await this.starting, opening) ? [await this.call.start()] : [];
        const line = this.pass(held, heard);
        return line ? [...first, await this.call.child(line.text, line.uncertain ? { uncertain: true, alternatives: line.alternatives } : undefined, opening ? undefined : say)] : first;
      }, heldMarks.at(-1) ?? null, heldMarks.map(m => m.finalId));
    }
    if (!opening) return null;
    const turn = await this.call.start();
    const text = (await this.onTurn(turn)) ? turn.say.join(" ") : "";
    if (!text) return null;
    return new ReadableStream<string>({
      start(controller) {
        controller.enqueue(text);
        controller.close();
      },
    });
  }
}

export interface CallUpdate {
  revision: number;
  segment: number;
  ended: boolean;
  error?: "technical_issue";
  more?: NewLines;
}

export interface Timers {
  now(): number;
  set(ms: number, run: () => void): unknown;
  clear(handle: unknown): void;
}

export const realTimers: Timers = { now: () => Date.now(), set: (ms, run) => setTimeout(run, Math.max(0, ms)), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

interface TurnPace {
  turnId: string;
  reply: number;
  clock: TurnClock;
  generation: number;
  writable: boolean;
  ready: boolean;
  closed: boolean;
  // External (LiveKit Agents): on speech interruption, LiveKit stops reading the llmNode stream without cancelling it.
  handle: voice.SpeechHandle | null;
  guided: boolean;
  ackStopped: boolean;
  ackWritten: boolean;
  ownSpeech: boolean;
  limit: unknown;
  hold: unknown;
  ack: Promise<void> | null;
  ackOver: (() => void) | null;
  repairAsked: boolean;
  write(chunk: string | FlushSentinel): void;
  end(): void;
  early: EarlySpeech;
  measured: boolean;
  plan: { model: boolean; streams: boolean; conversational: boolean } | null;
  ackLimitAt: number | null;
}

interface EarlySpeech {
  waiting: { sentence: string; index: number }[];
  said: string[];
  unmatched: string[];
  closed: boolean;
  open: boolean;
  write: ((text: string) => void) | null;
  end: (() => void) | null;
  speech: voice.SpeechHandle | null;
  starting: Promise<void> | null;
}

const noEarly = (): EarlySpeech => ({ waiting: [], said: [], unmatched: [], closed: false, open: false, write: null, end: null, speech: null, starting: null });

export const GREETING_HOLD_LIMIT_MS = 20_000;

const FILLERS = new Set([GREETING_TEXT, ...ACK_PHRASES.map(p => p.text)]);

const timeOf = (turns: readonly VoiceTurn[]) => ({
  modelMs: turns.reduce((sum, t) => sum + (t.time?.modelMs ?? 0), 0),
  repairMs: turns.reduce((sum, t) => sum + (t.time?.repairMs ?? 0), 0),
  reviewMs: turns.reduce((sum, t) => sum + (t.time?.reviewMs ?? 0), 0),
});

export class VoiceCallRun {
  private lastTickAt: number | null = null;
  private speechEndedAt: number | null = null;
  private tickTimer: unknown = null;
  private graceTimer: unknown = null;
  private limitTimer: unknown = null;
  private leaseTimer: unknown = null;
  private meterTimer: unknown = null;
  private finishing: Promise<void> | null = null;
  private childHere = false;
  private generation = 0;
  private speech: voice.SpeechHandle | null = null;
  private replayingFinal = false;
  private utterance = 0;
  private boardScope: SpeechScope | null = null;
  private openingScope: SpeechScope | null = null;
  private boardAudio: CuePlaybackOutput | null = null;
  private childStoppedAt: number | null = null;
  private speechEndSeenAt: number | null = null;
  private pace: TurnPace | null = null;
  private resaid = new Set<string>();
  private guidance: { speech: voice.SpeechHandle; over: Promise<void>; scope: SpeechScope | null; cut: boolean; repeated: boolean } | null = null;
  private guidanceOwed: string | null = null;
  private finalOwed: VoiceTurn | null = null;
  private greeted: Promise<void> | null = null;
  private greetStarted = false;
  private openedQuietly = false;
  private readonly openingWait = new OpeningWait(() => this.timers.now());
  private acksRefused = false;
  private owedBatches: Batch[] = [];
  private wordCount = 0;
  private wordWaiter: (() => void) | null = null;
  private numberWait = false;
  private replies = 0;
  readonly agent: MayaVoiceAgent;
  readonly segment: number;
  private closeProbe?: CloseProbe;
  private closeMark(entry: CloseEntry, reason?: unknown, phase?: "origin" | "observation" | "media_close") {
    try { this.closeProbe?.(entry, reason, phase); } catch { }
  }

  constructor(
    private readonly session: voice.AgentSession,
    private readonly call: VoiceCall,
    private readonly options: {
      timers?: Timers;
      board?: BoardSpeech;
      notify(update: CallUpdate): void;
      closed?(): Promise<void>;
      ackLimitMs?: number;
      measureTurn?(sample: VoiceTurnSample): void;
      greeting?: string;
      patience?: { normal: TurnSilence; number: TurnSilence; set(limits: TurnSilence): void };
      numberContinueMs?: number;
      dropSilentPeakDbfs?: number | null;
      heardVad?: VAD;
      detectorMinSilenceMs?: number;
    },
  ) {
    this.segment = call.revision;
    this.agent = new MayaVoiceAgent(call, turn => this.after(turn), options.board ? { sync: options.board, scope: () => this.boardScope } : undefined,
      (stoppedAt, work, mark, finalIds) => this.reply(stoppedAt, work, mark, finalIds),
      { greetingOver: () => this.greetingOver(), childWentOn: text => this.childWentOn(text), prepare: text => this.prepareHint(text) });
    this.agent.hearing = { dropSilentPeakDbfs: options.dropSilentPeakDbfs ?? null, ...(options.heardVad ? { vad: options.heardVad } : {}), detectorMinSilenceMs: options.detectorMinSilenceMs ?? null };
    this.agent.onSilent = speech => this.silentSpeech(speech);
    this.agent.utteranceOwner = () => this.utteranceOwner();
    call.onGuidance(turn => this.guidanceNow(turn));
    call.onCapClose?.(() => this.agent.takeUnpassed(false));
    const registry = telemetry();
    try { this.closeProbe = registry.closeProbe(this.segment); } catch { }
    try { call.onPreparation?.(record => { try { registry.preparationDecision(record); } catch { } }); } catch { }
    session.on(voice.AgentSessionEventTypes.UserInputTranscribed, ev => { if (ev.transcript.trim()) this.wordsHeard(); });
    session.on(voice.AgentSessionEventTypes.UserStateChanged, ev => {
      if (ev.newState === "speaking") {
        this.openingWait.sound();
        this.speechEndSeenAt = null;
        if (this.pace) this.cutAck(this.pace);
        if (this.boardScope && this.boardScope !== this.openingScope) this.stopBoard(this.boardScope);
      } else if (ev.oldState === "speaking") {
        this.openingWait.soundEnded();
        this.childStoppedAt = this.timers.now();
        this.speechEndSeenAt = ev.createdAt;
      }
    });
    session.on(voice.AgentSessionEventTypes.SpeechCreated, ev => { this.speech = ev.speechHandle; });
    session.on(voice.AgentSessionEventTypes.Close, ev => { void this.finish({ detail: "the voice session closed unexpectedly" }, false, "sdk_close", ev?.reason); });
    session.on(voice.AgentSessionEventTypes.Error, ev => {
      monitorProduct(ev.error.recoverable ? "maya.voice_provider_retry" : "maya.voice_provider_failed", { callId: this.call.id, step: "voice" });
      if (!ev.error.recoverable) void this.finish({ detail: "the voice provider failed" }, false, "sdk_error", "fatal");
      else this.closeMark("sdk_error", "recoverable", "observation");
    });
    session.on(voice.AgentSessionEventTypes.AgentStateChanged, ev => {
      if (ev.oldState === "speaking" && ev.newState !== "speaking") {
        this.speechEndedAt = this.timers.now();
        this.schedule();
      }
    });
  }

  attachBoardAudio() {
    const audio = this.session.output.audio;
    if (!audio || !this.options.board) return;
    this.boardAudio = new CuePlaybackOutput(audio, this.options.board, this.timers,
      (work, scope) => this.boardTask(work, scope), scope => this.stopBoard(scope));
    this.session.output.audio = this.boardAudio.audio;
  }

  attachTurnTiming() {
    const audio = this.session.output.audio;
    audio?.on(voice.AudioOutput.EVENT_PLAYBACK_STARTED, () => {
      const pace = this.pace;
      const sound = pace?.clock.sound() ?? null;
      if (pace && sound) telemetry().playbackStarted(pace.turnId, sound);
      if (pace && sound === "answer") this.closeTurn(pace, "answered");
    });
    audio?.on(voice.AudioOutput.EVENT_PLAYBACK_FINISHED, () => {
      if (this.pace?.clock.ackHeard) this.cutAck(this.pace);
    });
  }

  private prepareHint(text: string): boolean {
    const call = this.call as PreparingCall;
    if (typeof call.prepare !== "function" || this.finishing || !this.childHere || this.call.ended) return false;
    if (this.call.working || (this.pace !== null && !this.pace.ready)) return false;
    try {
      return call.prepare({ text, reason: "interim" });
    } catch { }
    return false;
  }

  private wordsHeard() {
    this.wordCount++;
    this.openingWait.words();
    this.wordWaiter?.();
  }

  private async childWentOn(text: string): Promise<boolean> {
    const ms = this.options.numberContinueMs ?? 0;
    if (ms <= 0 || !endsInOpenNumber(text) || this.finishing || !this.childHere) return false;
    const seen = this.wordCount;
    await new Promise<void>(resolve => {
      const timer = this.timers.set(ms, () => { this.wordWaiter = null; resolve(); });
      this.wordWaiter = () => { this.timers.clear(timer); this.wordWaiter = null; resolve(); };
    });
    return this.wordCount > seen && !this.finishing && this.childHere;
  }

  private setPatience(number: boolean) {
    const patience = this.options.patience;
    if (!patience || this.numberWait === number) return;
    this.numberWait = number;
    try { patience.set(number ? patience.number : patience.normal); } catch { }
  }

  private expectNumber(turn: VoiceTurn) {
    if (!turn.say.length) return;
    this.setPatience(!turn.ended && asksForNumber(turn.say.join(" "), this.call.session.state));
  }

  private openQuietly() {
    this.openedQuietly = true;
    const generation = this.generation;
    this.agent.openedQuietly((async () => {
      const turn = await this.call.start({ quiet: true });
      if (this.call.lost) return void this.finish({ detail: "the call could not be saved" });
      if (turn.say.length) return await this.sayFirst(null, [turn]);
      await this.showOpening(turn);
      await this.after(turn, null, () => false);
    })().catch(() => { if (generation === this.generation && this.childHere) void this.finish({ detail: "the opening could not be saved" }); }));
  }

  private async showOpening(turn: VoiceTurn) {
    if (this.finishing || !this.childHere || this.boardScope) { this.owedBatches.push(...(turn.boardCues ?? []).map(c => c.batch)); return; }
    const staging = this.stageBoard(turn);
    const scope = this.openingScope = this.boardScope;
    await staging;
    if (scope) await this.options.board?.show(scope);
  }

  private greetingOver(): Promise<void> { return this.greeted ?? Promise.resolve(); }

  private async greet(generation: number) {
    const text = this.options.greeting;
    if (!text || this.greetStarted || this.call.acknowledged.includes(GREETING_ID)) return;
    if (this.pace || this.session.userState === "speaking") return;
    this.greetStarted = true;
    const stale = () => this.finishing !== null || generation !== this.generation || !this.childHere;
    try { await this.stageBoard({}); } catch { return; }
    if (stale()) return;
    if (!(await this.call.acknowledge(GREETING_ID))) return;
    if (stale()) return;
    const speech = this.sayAs(text, { addToChatCtx: true }, { turnId: null, kind: "opening" });
    // External (LiveKit Agents): a speech handle whose playout never finishes permanently blocks LiveKit's speech queue.
    const hold = this.timers.set(GREETING_HOLD_LIMIT_MS, () => speech.interrupt(true));
    this.greeted = speech.waitForPlayout().catch(() => {}).then(() => { this.timers.clear(hold); });
  }

  private reply(stoppedAt: number | undefined, work: (say: VoiceSay) => Promise<VoiceTurn[]>, mark: FinalMark | null = null, finalIds?: readonly (string | undefined)[]) {
    this.replies++;
    this.setPatience(false);
    this.closeTurn();
    const heardAt = this.timers.now();
    const systemNow = Date.now();
    const sinceThen = (at: number) => heardAt - Math.max(0, systemNow - at);
    // External (LiveKit Agents): turn end-of-speech metric uses system wall-clock time and can precede user_state_changed.
    const speechEndedAt = stoppedAt === undefined ? this.childStoppedAt ?? heardAt : sinceThen(stoppedAt * 1000);
    const heard = heardMarks(mark, this.speechEndSeenAt, sinceThen);
    const turnId = telemetry().turn(finalIds ?? [mark?.finalId]);
    const pace: TurnPace = {
      turnId, reply: this.replies,
      clock: new TurnClock(this.timers.now, speechEndedAt, heardAt, heard, { prepare: mark?.prepare ?? null, onMark: name => telemetry().turnMark(turnId, name) }), generation: this.generation,
      writable: true, ready: false, closed: false, handle: this.speech, guided: false, ackStopped: false, ackWritten: false, ownSpeech: false, limit: null, hold: null, ack: null, ackOver: null, repairAsked: false, write: () => {}, end: () => {},
      early: noEarly(), measured: false, plan: null, ackLimitAt: null,
    };
    this.pace = pace;
    return new ReadableStream<string | FlushSentinel>({
      start: controller => {
        pace.write = chunk => { if (pace.writable) controller.enqueue(chunk); };
        pace.end = () => { if (pace.writable) { pace.writable = false; controller.close(); } };
        this.runTurn(pace, heardAt, work).then(
          () => pace.end(),
          error => {
            pace.early.closed = true;
            pace.early.open = false;
            this.closeTurn(pace);
            if (pace.early.said.length) { pace.early.end?.(); pace.end(); }
            else if (pace.writable) { pace.writable = false; controller.error(error); }
          },
        );
      },
      cancel: () => {
        pace.writable = false;
        this.cutAck(pace);
        if (!pace.ownSpeech) this.closeTurn(pace);
      },
    });
  }

  private ackAt(pace: TurnPace, at: number) {
    this.clearLimit(pace);
    if (pace.ready || pace.early.said.length || pace.early.waiting.length || pace.ack) return;
    pace.limit = this.timers.set(at - this.timers.now(), () => {
      pace.limit = null;
      pace.ack = this.acknowledge(pace);
    });
  }

  private async runTurn(pace: TurnPace, heardAt: number, work: (say: VoiceSay) => Promise<VoiceTurn[]>) {
    const limit = this.options.ackLimitMs ?? ACK_LIMIT_MS;
    pace.ackLimitAt = limit > 0 ? heardAt + limit : null;
    if (pace.ackLimitAt !== null) this.ackAt(pace, pace.ackLimitAt);
    let turns: VoiceTurn[];
    try { turns = await telemetry().runInTurn(pace.turnId, () => work(this.listen(pace))); }
    finally {
      pace.ready = true;
      pace.early.closed = true;
      pace.early.waiting.length = 0;
      this.clearLimit(pace);
    }
    if (turns.some(t => t.say.length)) telemetry().sentence(pace.turnId, 0, "turn_end");
    if (pace.guided) return this.sayFirst(null, this.unsaid(pace, turns));
    pace.clock.ready(timeOf(turns));
    if (pace.early.said.length) return this.finishEarly(pace, turns);
    if (turns.some(t => t.priority)) return this.sayFirst(pace, turns);
    if (pace.ack) await pace.ack;
    if (pace.ackStopped || pace.ackWritten || pace.ownSpeech) return this.sayFirst(pace, turns);
    pace.clock.held();
    const said: string[] = [];
    for (const turn of turns) if (await this.after(turn, undefined, () => this.ownsReply(pace), true)) said.push(...turn.say);
    const text = said.join(" ");
    if (!text || !this.ownsReply(pace)) {
      pace.clock.staged();
      return this.closeTurn(pace, this.ownsReply(pace) ? "no_words" : "interrupted");
    }
    const scope = this.boardScope;
    if (scope && this.options.board) void this.options.board.sent(scope).then(() => pace.clock.planSent(), () => {});
    pace.clock.staged();
    pace.write(text);
  }

  private listen(pace: TurnPace): VoiceSay {
    const early = pace.early;
    return {
      begun: (plan) => {
        pace.plan = plan;
        if (pace.ackLimitAt === null) return;
        if (!plan.model) return this.clearLimit(pace);
        if (plan.conversational && !plan.streams) this.ackAt(pace, this.timers.now() + ACK_NOT_STREAMED_MS);
      },
      admission: sample => telemetry().admission(pace.turnId, sample),
      part: (sentence, index) => {
        telemetry().sentence(pace.turnId, index, "stream");
        if (early.closed) return;
        this.clearLimit(pace);
        early.waiting.push({ sentence, index });
        queueMicrotask(() => this.flushEarly(pace));
      },
      cancel: (fromIndex) => { early.waiting = early.waiting.filter(p => p.index < fromIndex); },
      end: () => { early.waiting.length = 0; early.closed = true; },
      repairing: () => {
        if (pace.ackLimitAt === null || early.closed || pace.repairAsked) return null;
        pace.repairAsked = true;
        if (pace.ack) return pace.ackOver === null ? this.repairPhrase(pace) : null;
        this.clearLimit(pace);
        let queued: string | null = null;
        pace.ack = this.acknowledge(pace, (id) => { queued = id; });
        return queued;
      },
    };
  }

  private flushEarly(pace: TurnPace) {
    const early = pace.early;
    const parts = early.waiting.splice(0);
    if (!parts.length || early.closed) return;
    const fresh = this.pace === pace && !pace.guided && !this.finishing && this.childHere && pace.generation === this.generation
      && (early.speech ? !early.speech.interrupted : pace.writable && !pace.handle?.interrupted);
    if (!fresh || parts.some((p, i) => p.index !== early.said.length + i)) { early.closed = true; return; }
    const sentences = parts.map(p => p.sentence);
    if (!early.write) this.openEarly(pace);
    early.said.push(...sentences);
    early.unmatched.push(...sentences);
    // External (LiveKit Agents): LiveKit's text-stream filter buffers trailing punctuation until more text arrives, so append a trailing space.
    early.write!(`${sentences.join(" ")} `);
  }

  private openEarly(pace: TurnPace) {
    const early = pace.early;
    early.open = true;
    pace.clock.firstPart();
    if (!pace.ackWritten && !pace.ownSpeech) {
      void this.stageBoard({}, false).catch(() => {});
      this.agent.ungatedNext = true;
      pace.clock.held();
      pace.clock.staged();
      early.speech = pace.handle;
      early.write = text => pace.write(text);
      early.end = () => pace.end();
      return;
    }
    pace.ownSpeech = true;
    const queued: string[] = [];
    let controller: ReadableStreamDefaultController<string> | null = null;
    let ended = false;
    early.write = text => { if (ended) return; if (controller) controller.enqueue(text); else queued.push(text); };
    early.end = () => { if (ended) return; ended = true; controller?.close(); };
    early.starting = (async () => {
      await pace.ack;
      if (this.pace !== pace || pace.guided || this.finishing || !this.childHere || pace.generation !== this.generation || this.session.userState === "speaking") {
        early.closed = true;
        ended = true;
        return;
      }
      pace.end();
      void this.stageBoard({}, false).catch(() => {});
      this.agent.ungatedNext = true;
      pace.clock.held();
      pace.clock.staged();
      const text = new ReadableStream<string>({ start: c => {
        controller = c;
        for (const t of queued.splice(0)) c.enqueue(t);
        if (ended) c.close();
      } });
      early.speech = this.sayAs(text, { addToChatCtx: true }, { turnId: pace.turnId, kind: "answer" });
    })().catch(() => { early.closed = true; ended = true; });
  }

  private unsaidRest(pace: TurnPace | null, turns: VoiceTurn[]): EarlyRest {
    const early = pace?.early;
    if (!early?.unmatched.length) return earlyRest(turns, []);
    const rest = earlyRest(turns, early.unmatched);
    if ((rest.differ || rest.unmatched.length) && !this.call.lost) {
      console.warn("[maya voice] streamed words differ from the saved turn", this.call.id, { said: early.said.length, unmatched: rest.unmatched.length, turnSentences: turns.flatMap(t => t.say.flatMap(sentencesOf)).length });
    }
    early.unmatched.length = 0;
    return rest;
  }

  private unsaid(pace: TurnPace | null, turns: VoiceTurn[]): VoiceTurn[] {
    return pace?.early.unmatched.length ? this.unsaidRest(pace, turns).turns : turns;
  }

  private async finishEarly(pace: TurnPace, all: VoiceTurn[]) {
    const early = pace.early;
    const { turns, cues: shifted } = this.unsaidRest(pace, all);
    const rest = turns.flatMap(t => t.say).join(" ");
    const owns = () => this.pace === pace && pace.generation === this.generation && this.childHere && !this.finishing && !early.speech?.interrupted && !pace.guided;
    const done = () => { early.open = false; if (pace.measured) this.closeTurn(pace, "answered"); };
    if (!owns()) {
      early.end?.();
      for (const turn of turns) await this.after(turn, undefined, () => false, true);
      early.open = false;
      return this.closeTurn(pace, "interrupted");
    }
    const priority = turns.some(t => t.priority);
    if (!shifted.length && !priority) {
      if (rest) early.write?.(`${rest} `);
      early.end?.();
      for (const turn of turns) await this.after(turn, early.speech ?? undefined, () => false, true);
      return done();
    }
    early.end?.();
    pace.ownSpeech = true;
    await early.starting;
    await early.speech?.waitForPlayout().catch(() => {});
    if (!owns()) {
      for (const turn of turns) await this.after(turn, undefined, () => false, true);
      early.open = false;
      return this.closeTurn(pace, "interrupted");
    }
    if (priority) { early.open = false; return this.sayFirst(pace, turns); }
    const generation = this.generation;
    try { await this.stageBoard({ boardCues: shifted }, false); }
    catch (error) { this.boardFailed(error); if (generation === this.generation && this.childHere) void this.finish({ detail: "the speech board could not be staged" }); return this.closeTurn(pace); }
    const scope = this.boardScope;
    const speech = rest ? this.sayAs(rest, { addToChatCtx: true }, { turnId: pace.turnId, kind: "answer" }) : null;
    if (!speech && scope && this.options.board) { const board = this.options.board; this.boardTask(board.sent(scope).then(() => board.show(scope)), scope); }
    for (const turn of turns) await this.after(turn, speech ?? early.speech ?? undefined, () => false, !speech);
    done();
  }

  private guidanceNow(turn: VoiceTurn) {
    const pace = this.pace;
    if (pace) {
      pace.guided = true;
      pace.ready = true;
      this.clearLimit(pace);
      if (pace.ack) pace.clock.ackSkipped("closing");
      pace.clock.ready(timeOf([turn]));
      pace.early.closed = true;
      pace.early.waiting.length = 0;
      pace.early.open = false;
    }
    void this.sayFirst(pace, this.unsaid(pace, [turn])).catch(() => this.finish({ detail: "the safety guidance failed" }));
    pace?.end();
  }

  // External (LiveKit Agents): LiveKit plays segments sequentially and drops unread text on interruption, so urgent guidance stops the active reply and queues a new speech handle.
  private async sayFirst(pace: TurnPace | null, turns: VoiceTurn[]) {
    if (pace) {
      pace.ownSpeech = true;
      this.cutAck(pace);
      pace.clock.held();
    }
    const text = turns.flatMap(t => t.say).join(" ");
    const guidance = turns.findLast(t => t.guidance)?.guidance;
    const last = turns.at(-1)!;
    let speech: voice.SpeechHandle | null = null;
    const superseded = () => pace !== null && pace.reply !== this.replies && !turns.some(t => t.priority || t.guidance || t.ended);
    const drop = async () => { const ids = turns.flatMap(t => (t.boardCues ?? []).map(c => c.batch.transactionId)); this.call.boardRefused?.(this.options.board?.unsent(ids) ?? ids); for (const turn of turns) await this.after({ ...turn, say: [] }, null, () => false); };
    if (text) {
      pace?.handle?.interrupt(true);
      if (guidance) pace?.early.speech?.interrupt(true);
      if (guidance) this.dropGuidance();
      else await this.guidance?.over;
      if (guidance && !this.childHere && !this.finishing) {
        this.guidanceOwed = guidance;
        return this.closeTurn(pace);
      }
      if (superseded()) return drop();
      const generation = guidance ? this.generation : pace?.generation ?? this.generation;
      try { await this.stageBoard(last, !!last.boardCues?.length); }
      catch (error) { this.boardFailed(error); if (generation === this.generation && this.childHere) void this.finish({ detail: "the speech board could not be staged" }); return this.closeTurn(pace); }
      if (this.finishing || !this.childHere || generation !== this.generation) {
        this.finalDropped({ ...last, say: turns.flatMap(t => t.say) });
        return this.closeTurn(pace);
      }
      if (superseded()) return drop();
      pace?.clock.staged();
      speech = this.sayAs(text, { addToChatCtx: true }, { turnId: pace?.turnId ?? null, kind: guidance ? "guidance" : "answer" });
      if (guidance) this.followGuidance(guidance, speech);
    } else this.closeTurn(pace, "no_words");
    for (const turn of turns) await this.after(turn, speech, () => false);
  }

  private finalDropped(turn: VoiceTurn) {
    if (!turn.ended || this.finishing) return;
    if (!this.childHere) { if (turn.say.length || !this.finalOwed) this.finalOwed = turn; return; }
    void this.sayFirst(null, [turn]).catch(() => this.finish({ detail: "the final speech failed" }));
  }

  private dropGuidance() {
    const old = this.guidance;
    this.guidance = null;
    old?.speech.interrupt(true);
  }

  private followGuidance(text: string, speech: voice.SpeechHandle, repeated = false) {
    const followed = { speech, scope: this.boardScope, cut: false, repeated, over: Promise.resolve() };
    const run = async () => {
      await speech.waitForPlayout();
      if (this.guidance !== followed) return;
      if ((followed.cut || speech.interrupted) && !followed.repeated && !this.finishing) {
        if (this.childHere) await this.repeatGuidance(text);
        else this.guidanceOwed = text;
      }
      if (this.guidance === followed) this.guidance = null;
    };
    this.guidance = followed;
    followed.over = run().catch(() => { if (this.guidance === followed) this.guidance = null; });
  }

  private async repeatGuidance(text: string) {
    this.pace?.handle?.interrupt(true);
    await this.stageBoard({}, false);
    const speech = this.sayAs(text, { addToChatCtx: true }, { turnId: null, kind: "guidance" });
    this.followGuidance(text, speech, true);
    await speech.waitForPlayout();
  }

  private nextUtterance: { turnId: string | null; kind: UtteranceKind; handle: voice.SpeechHandle | null } | null = null;

  private sayAs(text: string | ReadableStream<string>, options: { addToChatCtx: boolean }, owner: { turnId: string | null; kind: UtteranceKind }): voice.SpeechHandle {
    const claim = { ...owner, handle: null as voice.SpeechHandle | null };
    this.nextUtterance = claim;
    const speech = this.session.say(text, options);
    claim.handle = speech;
    return speech;
  }

  private utteranceOwner(): UtteranceOwner {
    const claim = this.nextUtterance;
    this.nextUtterance = null;
    if (claim && !claim.handle?.interrupted) return { turnId: claim.turnId, kind: claim.kind, cancelled: () => !!claim.handle?.interrupted };
    const pace = this.pace;
    if (pace && !pace.handle?.interrupted) return { turnId: pace.turnId, kind: () => (pace.ackWritten ? "ack" : "answer"), cancelled: () => !!pace.handle?.interrupted };
    return { turnId: null, kind: "other" };
  }

  private ownsReply(pace: TurnPace) { return this.pace === pace && pace.writable && !pace.handle?.interrupted; }

  private repairPhrase(pace: TurnPace): string | null {
    if (pace.guided || pace.early.waiting.length || pace.early.said.length || pace.ready || this.pace !== pace) return null;
    const state = this.call.session;
    if (!this.childHere || this.finishing || pace.generation !== this.generation || this.childTalking(pace)) return null;
    if (state.safety.flagged || state.contentProblem !== null || state.outcome !== null || state.state === "TIME_CLOSE") return null;
    if (this.acksRefused || this.call.lost) return null;
    const phrase = nextAcknowledgement(this.call.id, this.call.acknowledged);
    if (!phrase) return null;
    pace.ownSpeech = true;
    pace.end();
    void this.stageBoard({}, false).catch(() => {});
    this.agent.ungatedNext = true;
    void this.call.acknowledge(phrase.id).then(saved => { if (!saved) this.acksRefused = true; }, () => { this.acksRefused = true; });
    pace.clock.ackQueued(phrase.id);
    const speech = this.sayAs(phrase.text, { addToChatCtx: false }, { turnId: pace.turnId, kind: "ack" });
    pace.ack = new Promise<void>(resolve => {
      pace.ackOver = resolve;
      pace.hold = this.timers.set(ACK_HOLD_LIMIT_MS, () => { speech.interrupt(true); this.cutAck(pace); });
      void speech.waitForPlayout().then(() => this.cutAck(pace), () => this.cutAck(pace));
    });
    return phrase.id;
  }

  private async acknowledge(pace: TurnPace, queued?: (id: string) => void) {
    const skip = (reason: AckSkip) => pace.clock.ackSkipped(reason);
    const stopped = () => {
      if (pace.guided) { skip("closing"); return true; }
      if (pace.early.waiting.length || pace.early.said.length) { skip("streamed"); return true; }
      if (pace.ready || this.pace !== pace || !pace.writable) return true;
      const state = this.call.session;
      const why: AckSkip | null = !this.childHere || this.finishing || pace.generation !== this.generation ? "child_away"
        : this.childTalking(pace) ? "child_talking"
        : state.safety.flagged || state.contentProblem !== null || state.outcome !== null || state.state === "TIME_CLOSE" ? "closing"
        : null;
      if (why) skip(why);
      return why !== null;
    };
    if (stopped()) return;
    if (this.acksRefused || this.call.lost) return skip("save");
    const phrase = nextAcknowledgement(this.call.id, this.call.acknowledged);
    if (!phrase) return skip("bank_used");
    void this.stageBoard({}, false).catch(() => {});
    this.agent.ungatedNext = true;
    void this.call.acknowledge(phrase.id).then(saved => { if (!saved) this.acksRefused = true; }, () => { this.acksRefused = true; });
    pace.clock.ackQueued(phrase.id);
    queued?.(phrase.id);
    await new Promise<void>(resolve => {
      pace.ackOver = resolve;
      pace.hold = this.timers.set(ACK_HOLD_LIMIT_MS, () => {
        pace.ackStopped = pace.ownSpeech = true;
        pace.handle?.interrupt(true);
        this.cutAck(pace);
      });
      pace.ackWritten = true;
      pace.write(phrase.text);
      pace.write(FlushSentinel);
    });
  }

  private childTalking(pace: TurnPace) { return this.session.userState === "speaking" || !!pace.handle?.interrupted; }

  private clearLimit(pace: TurnPace) {
    if (pace.limit !== null) this.timers.clear(pace.limit);
    pace.limit = null;
  }

  private cutAck(pace: TurnPace) {
    this.clearLimit(pace);
    if (pace.hold !== null) this.timers.clear(pace.hold);
    pace.hold = null;
    pace.clock.ackEnded();
    pace.ackOver?.();
    pace.ackOver = null;
  }

  private closeTurn(pace = this.pace, outcome: TurnOutcome = "interrupted") {
    if (!pace || pace.closed) return;
    if (outcome === "answered" && pace.early.open) return this.measure(pace, outcome);
    pace.closed = true;
    this.cutAck(pace);
    if (this.pace === pace) this.pace = null;
    this.measure(pace, outcome);
  }

  private measure(pace: TurnPace, outcome: TurnOutcome) {
    if (pace.measured) return;
    pace.measured = true;
    this.options.measureTurn?.({ ...pace.clock.sample(outcome), turnId: pace.turnId, interimHint: pace.guided ? null : telemetry().interimHint(pace.turnId) });
  }

  private boardTask(task: Promise<unknown>, scope: SpeechScope) {
    const generation = this.generation;
    void task.catch(() => {
      if (!this.finishing && (this.call.lost || (generation === this.generation && this.childHere && this.options.board?.owns(scope)))) void this.finish({ detail: "the speech board connection failed" });
    });
  }
  private stopBoard(scope: SpeechScope) {
    const board = this.options.board;
    if (!board?.owns(scope)) return;
    if (this.guidance?.scope === scope && !this.guidance.repeated) this.guidance.cut = true;
    this.boardAudio?.cancelPending(scope);
    if (this.childHere) this.boardTask(board.interrupt(scope), scope);
    else board.detach(scope);
  }

  private silentSpeech(speech: SilentSpeech) {
    const { scope, text, heardAny, failed } = speech;
    const repeat = this.resaid.has(`${scope.utteranceId}:${scope.generation}`);
    console.warn("[maya voice] speech had no audio", this.call.id, { words: speechWords(text).length, heardAny, failed, repeat });
    if (heardAny || repeat || !text.trim() || FILLERS.has(text.trim())) return;
    const current = this.boardScope;
    const fresh = () => this.childHere && !this.finishing && !this.guidance && this.session.userState !== "speaking";
    if (current?.utteranceId !== scope.utteranceId || current.generation !== scope.generation || !fresh()) return;
    const generation = this.generation;
    const silentHandle = this.speech;
    void (async () => {
      // External (LiveKit Agents): LiveKit clears its thinking agent state only when no speech handle remains queued behind active playout.
      await silentHandle?.waitForPlayout();
      if (generation !== this.generation || this.boardScope !== current || !fresh()) return;
      const staging = this.stageBoard({});
      const mine = this.boardScope;
      await staging;
      if (!mine || this.boardScope !== mine || generation !== this.generation || !fresh()) return;
      this.resaid.add(`${mine.utteranceId}:${mine.generation}`);
      this.sayAs(text, { addToChatCtx: false }, { turnId: null, kind: "other" });
    })().catch(() => {});
  }

  private boardFailed(error: unknown) {
    console.warn("[maya voice] board stage failed", this.call.id, error instanceof Error ? error.message : String(error));
  }

  private async stageBoard(turn: Pick<VoiceTurn, "boardCues">, wait = true) {
    if (!this.options.board) return;
    const id = `speech-${this.segment}-${++this.utterance}`;
    const owed = this.owedBatches.splice(0).map(batch => ({ batch, word: 1 }));
    const staging = this.options.board.stage(id, [...owed, ...(turn.boardCues ?? [])]);
    void staging.then(r => { if (r.refused.length) { console.warn("[maya voice] board batch refused", this.call.id, r.refused); this.call.boardRefused?.(r.refused.map(x => x.batchId)); } }, () => {});
    const scope = this.options.board.capture(id);
    this.boardScope = scope;
    if (wait) await staging;
    else if (scope) this.boardTask(staging, scope);
  }

  private get timers() { return this.options.timers ?? realTimers; }

  async agentJoined() {
    await this.call.connection("agent_left");
    await this.call.connection("agent_joined");
    if (this.call.lost) return this.finish({ detail: "the connection could not be saved" });
    this.renewLease();
    this.scheduleLimit();
    this.scheduleMeter();
  }

  private scheduleMeter() {
    if (this.finishing) return;
    this.meterTimer = this.timers.set(VOICE_METER_TICK_MS, () => void this.meterTick());
  }

  private async meterTick() {
    this.meterTimer = null;
    if (this.finishing) return;
    let close: VoiceTurn | null = null;
    try { close = await this.call.meter(); } catch { }
    if (this.finishing) return;
    if (!close) return this.scheduleMeter();
    this.closeTurn();
    await this.sayFirst(null, [close]).catch(() => this.finish({ detail: "the final speech failed" }));
  }

  private renewLease() {
    if (this.finishing) return;
    this.leaseTimer = this.timers.set(CONNECTION_RENEW_MS, () => {
      void (async () => {
        await this.call.connection("agent_joined");
        if (this.call.lost) await this.finish({ detail: "the connection lease could not be saved" });
        else this.renewLease();
      })();
    });
  }

  async childJoined() {
    if (this.finishing || this.childHere) return;
    const generation = ++this.generation;
    this.childHere = true;
    if (this.graceTimer !== null) this.timers.clear(this.graceTimer);
    this.graceTimer = null;
    this.openingWait.joined();
    const opens = !this.openedQuietly && childOpens(this.call.session) && !this.call.pendingFinal && !this.guidanceOwed && !this.finalOwed;
    const connectingScope = this.boardScope;
    const row = this.call.connection("child_joined");
    try {
      if (this.options.board) {
        if (connectingScope) await this.options.board.reconnect(connectingScope);
        else {
          const connecting = this.options.board.connect();
          if (opens) this.openQuietly();
          await connecting;
        }
        if (this.boardScope === connectingScope) this.boardScope = null;
      } else if (opens) this.openQuietly();
    }
    catch { if (generation === this.generation && this.childHere) return this.finish({ detail: "the board reconnect failed" }); return; }
    void row.then(() => { if (this.call.lost && !this.finishing) void this.finish({ detail: "the connection could not be saved" }); }, () => {});
    if (generation !== this.generation || !this.childHere || this.finishing) return;
    if (this.call.lost) return this.finish({ detail: "the connection could not be saved" });
    this.speechEndedAt = this.timers.now();
    this.lastTickAt = this.timers.now();
    const owed = this.guidanceOwed;
    const lastWords = this.finalOwed;
    this.guidanceOwed = this.finalOwed = null;
    if (owed || lastWords) {
      void (async () => {
        if (owed) await this.repeatGuidance(owed);
        if (lastWords) await this.sayFirst(null, [lastWords]);
        else if (this.call.ended) await this.finish({ reason: "child_stopped" }, false, "controller_end", this.call.session.outcome?.reason);
      })().catch(() => this.finish({ detail: "the final speech failed" }));
    }
    this.scheduleLimit(this.call.session.startedAt ?? this.timers.now());
    const final = this.call.pendingFinal;
    if (final && !this.replayingFinal) {
      this.replayingFinal = true;
      try {
        await this.stageBoard(final);
        const speech = final.say.length ? this.sayAs(final.say.join(" "), { addToChatCtx: true }, { turnId: null, kind: "answer" }) : null;
        await this.after(final, speech, () => false);
      } catch { await this.finish({ detail: "the saved final speech failed" }); }
    } else if (this.call.session.startedAt === null && !this.openedQuietly) {
      const opening = this.session.generateReply() as voice.SpeechHandle | undefined;
      void Promise.resolve(opening?.waitForPlayout()).catch(() => {}).then(() => {
        if (generation !== this.generation || !this.childHere || this.finishing || opening?.interrupted) return;
        return this.greet(generation);
      });
    } else {
      this.schedule();
      const { state, safety, outcome } = this.call.session;
      if (state === "SAFETY" && safety.guided && !outcome && !this.call.working) {
        if (this.tickTimer !== null) this.timers.clear(this.tickTimer);
        this.tickTimer = this.timers.set(0, () => void this.tick());
      }
    }
  }

  async childLeft(how: "hang_up" | "dropped", protocolReason?: unknown) {
    const reason = voiceDisconnectReason(protocolReason);
    this.closeMark("participant_disconnect", reason, "observation");
    if (this.finishing) return;
    const generation = ++this.generation;
    this.childHere = false;
    if (this.pace) this.cutAck(this.pace);
    if (this.boardScope) this.stopBoard(this.boardScope);
    if (this.tickTimer !== null) this.timers.clear(this.tickTimer);
    this.tickTimer = null;
    await this.call.connection("child_left");
    if (this.finishing || this.childHere || generation !== this.generation) return;
    if (this.call.lost) return this.finish({ detail: "the disconnect could not be saved" });
    // External (LiveKit): a full reconnect sends a participant leave event before rejoining ~2 s later, so leave alone cannot immediately end a call.
    if (this.graceTimer !== null) this.timers.clear(this.graceTimer);
    this.graceTimer = this.timers.set(how === "hang_up" ? REJOIN_AFTER_LEAVE_MS : RECONNECT_GRACE_MS, () => {
      if (this.childHere || generation !== this.generation) return;
      this.graceTimer = null;
      if (how === "hang_up") void this.finish({ reason: "child_stopped" }, false, "participant_disconnect", reason);
      else void this.finish({ detail: "the child's connection dropped and did not come back" }, false, "participant_disconnect", reason);
    });
  }

  hangUp() { return this.finish({ reason: "child_stopped" }, false, "explicit_rpc"); }

  workerShutdown() { return this.finish({ detail: "the voice worker stopped" }, false, "worker_shutdown"); }

  async tick() {
    this.tickTimer = null;
    if (this.finishing) return;
    const started = this.call.session.startedAt;
    if (started !== null && this.timers.now() >= started + limitsOf(this.call.session).endAtMs) return this.finish({}, true);
    if (!this.childHere || this.call.ended) return;
    const busy = this.session.agentState === "speaking" || this.session.agentState === "thinking" || this.session.userState === "speaking" || this.call.working;
    const waitMs = busy ? 1000 : this.call.session.helloDue ? this.openingWait.leftMs() : 0;
    if (waitMs > 0) { this.tickTimer = this.timers.set(waitMs, () => void this.tick()); return; }
    this.lastTickAt = this.timers.now();
    const generation = this.generation;
    const repliesBefore = this.replies;
    const childTurnBegan = () => this.replies !== repliesBefore;
    try {
      const turn = await this.call.tick();
      if (this.call.lost) return this.finish({ detail: "the call could not be saved" });
      if (this.finishing) return;
      if (turn.priority) {
        this.closeTurn();
        return await this.sayFirst(null, [turn]);
      }
      if (!childTurnBegan()) await this.stageBoard(turn);
      if (generation !== this.generation || !this.childHere || this.finishing) return this.finalDropped(turn);
      if (childTurnBegan() && !turn.ended) {
        if (turn.say.length) console.info("[maya voice] check-in not said: the child spoke", this.call.id, { sentences: turn.say.length });
        await this.after({ ...turn, say: [] }, null, () => false);
        return;
      }
      this.closeTurn();
      const speech = turn.say.length ? this.sayAs(turn.say.join(" "), { addToChatCtx: true }, { turnId: null, kind: "answer" }) : null;
      await this.after(turn, speech, () => false);
    } catch { if (generation === this.generation && this.childHere) await this.finish({ detail: "the voice turn failed" }); }
  }

  private async after(turn: VoiceTurn, handle = this.speech, stage: () => boolean = () => true, overlap = false): Promise<boolean> {
    if (!overlap) await this.call.settled();
    if (this.call.lost) { void this.finish({ detail: "the call could not be saved" }); return false; }
    if (this.finishing || !this.childHere) { this.finalDropped(turn); return false; }
    const generation = this.generation;
    if (stage()) {
      try { await this.stageBoard(turn, !overlap); }
      catch (error) { this.boardFailed(error); if (generation === this.generation && this.childHere) void this.finish({ detail: "the speech board could not be staged" }); return false; }
    }
    if (this.finishing || generation !== this.generation || !this.childHere) { this.finalDropped(turn); return false; }
    this.options.notify({ revision: this.call.revision, segment: this.segment, ended: false });
    this.expectNumber(turn);
    this.scheduleLimit();
    if (turn.ended) {
      // External (LiveKit Agents): awaiting handle.waitForPlayout() inside llmNode deadlocks because the speech handle waits for llmNode to yield first.
      void (async () => {
        try { await handle?.waitForPlayout(); await this.guidance?.over; await this.options.board?.settled(); }
        catch { await this.finish({ detail: "the final speech failed" }); return; }
        await this.finish({ reason: "child_stopped" }, false, "controller_end", this.call.session.outcome?.reason);
      })();
    } else this.schedule();
    return true;
  }

  private scheduleLimit(startedAt = this.call.session.startedAt) {
    if (this.limitTimer !== null || this.finishing || startedAt === null) return;
    this.limitTimer = this.timers.set(startedAt + limitsOf(this.call.session).endAtMs - this.timers.now(), () => void this.finish({}, true));
  }

  private schedule() {
    if (this.tickTimer !== null) this.timers.clear(this.tickTimer);
    this.tickTimer = null;
    if (this.finishing || !this.childHere) return;
    const at = nextTickAt(this.call.session, { speechEndedAt: this.speechEndedAt, lastTickAt: this.lastTickAt });
    if (at !== null) this.tickTimer = this.timers.set(at - this.timers.now(), () => void this.tick());
  }

  finish(how: FinishOptions, limit = false, entry: CloseEntry = "finish", reason?: unknown): Promise<void> {
    this.closeMark(limit ? "deadline" : entry, limit ? "time_limit" : reason, this.finishing ? "observation" : "origin");
    const scope = this.boardScope;
    this.finishing ??= Promise.resolve().then(async () => {
      for (const t of [this.tickTimer, this.graceTimer, this.limitTimer, this.leaseTimer, this.meterTimer]) if (t !== null) this.timers.clear(t);
      this.tickTimer = this.graceTimer = this.limitTimer = this.leaseTimer = this.meterTimer = null;
      this.closeTurn();
      if (scope) this.stopBoard(scope);
      this.closeMark(entry, reason, "media_close");
      const closing = this.session.close().catch(() => {});
      const unread = this.call.readLate && this.agent.takeUnpassed(true);
      if (unread) this.call.readLate?.(unread);
      let failed = this.call.lost;
      try {
        if (this.childHere) {
          try { await this.options.board?.settled(); } catch { }
        }
        if (this.childHere) await this.call.connection("child_left");
        await this.call.connection("agent_left");
        if (limit) await this.call.limit();
        else await this.call.end(how);
        failed ||= this.call.lost;
      } catch { failed = true; }
      if (!this.call.replaced) this.options.notify({ revision: this.call.revision, segment: this.segment, ended: !failed, ...(failed ? { error: "technical_issue" as const } : {}) });
      await closing;
      await this.call.spendSettled();
      await this.options.closed?.();
    });
    return this.finishing;
  }

  get done() { return this.finishing; }

  async standDown() {
    if (this.finishing || this.childHere) return;
    this.closeMark("stand_down");
    this.finishing = Promise.resolve();
    this.closeMark("stand_down", "unknown", "media_close");
    await this.session.close().catch(() => {});
  }
}
