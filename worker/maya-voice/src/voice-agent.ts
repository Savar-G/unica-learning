// The LiveKit agent of a voice call (./agent.ts). Speech-to-text turns the child's speech into child turns for the call
// (src/lib/maya-call.ts, `openVoice`), and the voice says exactly the words the call's session accepted. LiveKit never
// asks a model itself: `llmNode` hands each finished turn to the call and returns only what it said (as the text mode
// does, src/lib/maya-livekit-text.ts). The placeholder LLM below exists because AgentSession wants one, and is never asked.
import { ReadableStream, TransformStream } from "node:stream/web";
import { FlushSentinel, stt, voice, type llm, type tts, type VAD } from "@livekit/agents";
import type { AudioFrame } from "@livekit/rtc-node";
import type { VoiceCall, VoiceSay, VoiceTurn } from "@/lib/maya-call";
import type { BoardSpeech, SpeechScope } from "@/lib/board-speech";
import { withRequestContext } from "@/lib/maya-request-trace";
import { childTurnFrom, type Heard, type VoiceTuning } from "@/lib/maya-voice";
import { detectorVad, HeardSignals, PrepareSignal, silentFinal } from "./heard-signals";
import { boardAudio, countedSynthesis, type SilentSpeech } from "./speech-audio";
import { telemetry, type UtteranceOwner } from "./telemetry";
import { finalMark, type FinalMark } from "./turn-timing";

const userTexts = (ctx: llm.ChatContext) =>
  ctx.items.flatMap((i) => (i.type === "message" && i.role === "user" ? [i.textContent ?? ""] : []));
/** When the child stopped speaking by LiveKit's turn metrics (seconds, on the system clock), if it knows. */
const stoppedSpeakingAt = (ctx: llm.ChatContext) => {
  const last = ctx.items.findLast((i) => i.type === "message" && i.role === "user");
  return last?.type === "message" ? last.metrics?.stoppedSpeakingAt : undefined;
};

/** The turn and interruption settings a real call sets (src/lib/maya-voice.ts `VoiceTuning`). */
export type TurnTuning = Pick<VoiceTuning, "turnMinDelayMs" | "interruptMinMs" | "interruptMinWords"> & Partial<Pick<VoiceTuning, "interruptMode" | "falseInterruptionMs">>;

/**
 * A session for a voice call: LiveKit's pipeline with Maya's agent. `fake` turns off voice activity detection. `tuning`
 * is for tests (shorter endpointing, no echo warm-up) and for a real call's `turn` settings: the endpointing `minDelay`
 * LiveKit adds after the speech-to-text end of turn (its default is 500 ms), and when the child's speech stops Maya
 * (`minDuration`, `minWords`). A test's `endpointingMs` wins over `turn.turnMinDelayMs`.
 */
export function voiceSession(providers: { stt: stt.STT; tts: tts.TTS; fake: boolean }, tuning: { endpointingMs?: number; aecWarmupDuration?: number; turn?: TurnTuning } = {}) {
  return new voice.AgentSession({
    stt: providers.stt,
    tts: providers.tts,
    // Never asked: MayaVoiceAgent.llmNode answers every turn.
    llm: new voice.testing.FakeLLM([]),
    // The fakes need no voice activity detection; the real speech-to-text gets LiveKit's local Silero model.
    ...(providers.fake ? { vad: null } : {}),
    // The speech-to-text says when the child's turn ends (AssemblyAI's end of turn; the fake's end of speech).
    turnHandling: {
      turnDetection: "stt",
      preemptiveGeneration: { enabled: false },
      ...(tuning.endpointingMs !== undefined ? { endpointing: { minDelay: tuning.endpointingMs, maxDelay: tuning.endpointingMs } }
        : tuning.turn ? { endpointing: { minDelay: tuning.turn.turnMinDelayMs } } : {}),
      // Speech this long stops Maya, and (with `minWords` above 0) only once the speech-to-text has heard that many words.
      // The other options (the false interruption timeout and its resume) keep LiveKit's defaults.
      // `mode` is set on real calls only: the fakes run no VAD, and LiveKit refuses adaptive detection without one.
      ...(tuning.turn ? { interruption: {
        minDuration: tuning.turn.interruptMinMs, minWords: tuning.turn.interruptMinWords,
        ...(tuning.turn.interruptMode ? { mode: tuning.turn.interruptMode } : {}),
        ...(tuning.turn.falseInterruptionMs !== undefined ? { falseInterruptionTimeout: tuning.turn.falseInterruptionMs } : {}),
      } } : {}),
    },
    ...(tuning.aecWarmupDuration !== undefined ? { aecWarmupDuration: tuning.aecWarmupDuration } : {}),
    // The session's own pause policy (src/lib/maya) decides about silence, not LiveKit's away timer.
    userAwayTimeout: null,
  });
}

/** Local proof events. Transcript text stays out of worker telemetry. */
export type VoiceInputObservation =
  | { kind: "final"; id: string; text: string; at: number; fromAt: number | null; toAt: number | null }
  | { kind: "turn"; finalIds: string[]; text: string; at: number };

/** What the run gives the agent around a turn: the greeting to wait for, and the wait for a number that may go on. */
interface AgentHooks {
  /** Resolves when the greeting is over (at once when there is none). The opening is staged after it. */
  greetingOver(): Promise<void>;
  /** True when the child went on speaking within the wait; `text` ends in a number word that can go on. */
  childWentOn(text: string): Promise<boolean>;
  /**
   * True when a final transcript is a lone backchannel said while Maya speaks (#1147): the run records it, and the
   * transcript never reaches LiveKit, so a paused speech resumes. Absent: every transcript goes on.
   */
  backchannel?(alternatives: readonly Heard[]): boolean;
  /** Gives the call a prepare hint (`PrepareSignal`). False: dropped (no `prepare`, or a child turn runs). */
  prepare?(text: string): boolean;
  observeInput?(observation: VoiceInputObservation): void;
}

/** The hint the worker gives the call when the child's speech ends (V2b, agreed with the Maya lead, 2026-11-13). */
export interface PrepareHint {
  /** The newest partial transcript as it came, not normalized. */
  text: string;
  reason: "interim";
}

/**
 * The worker uses the call's synchronous prepare result. False leaves the same interim eligible for a later hint.
 * A prepare must not change the call: only a finished child turn does (D-341).
 */
export type PreparingCall = VoiceCall;

export class MayaVoiceAgent extends voice.Agent {
  private seen = 0;
  private opened = false;
  private finals: Heard[][] = [];
  /** One mark per entry of `finals`, kept and joined with them. */
  private marks: FinalMark[] = [];
  /** The held words were already waited on once, so the turn that joins them is not waited on again. */
  private extended = false;
  /** The prepare signal of this call's speech (V2b). */
  private readonly prepareSignal = new PrepareSignal(text => {
    // The hint gets its id before the call can start a request, so that request carries it (never a turn: none is known yet).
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

  /**
   * The speech-to-text as LiveKit runs it, keeping each final transcript's confidence and alternatives, and its time
   * marks (FinalMark). The child's last word ends at the time the first audio frame went in plus the last word's end
   * time, as LiveKit reads it (`inputStartedAt` in voice/audio_recognition.js); the worker's own detector gives a second
   * end of speech that uses no provider time.
   */
  override async sttNode(audio: ReadableStream<AudioFrame> | AsyncIterable<AudioFrame>, settings: voice.ModelSettings) {
    let inputStartedAt: number | null = null;
    // The signals of each final transcript, for the worker log; one rule drops a transcript on them (./heard-signals.ts).
    let vad: VAD | undefined = this.hearing.vad;
    if (!vad) {
      let sessionVad: VAD | undefined;
      try { sessionVad = this.session.vad; } catch { sessionVad = undefined; }
      // A VAD of its own with its own minimum silence; the session's VAD (interruptions) keeps LiveKit's settings.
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
    const callId = this.call.id;
    const hooks = this.hooks;
    /**
     * A start of speech held back while the input is silent (no detector speech, a low peak): a phantom transcript then
     * leaves the session's user state alone. It goes on as soon as anything of the speech is kept.
     */
    let heldStart: stt.SpeechEvent | null = null;
    return stream.pipeThrough(
      new TransformStream<stt.SpeechEvent | string, stt.SpeechEvent | string>({
        transform(event, controller) {
          if (typeof event === "string") return controller.enqueue(event);
          const type = event.type;
          // While the input is silent, the speech-to-text's start of speech and its interim words wait: a phantom
          // transcript then never raises the child's "speaking" state, and never stops Maya's speech by its words.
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
              // Words in digital silence: not a child turn, never answered. The signals go in the log, no words.
              console.warn("[maya voice] dropped transcript", callId, heard);
              return;
            }
            if (hooks.backchannel?.(event.alternatives.map((a) => ({ text: a.text, confidence: a.confidence })))) {
              // Maya goes on: LiveKit never reads the words, so its pause ends in a resume. The signals go in the log, no words.
              console.info("[maya voice] backchannel over Maya", callId, heard);
              return;
            }
            finals.push(event.alternatives.map((a) => ({ text: a.text, confidence: a.confidence })));
            // The last word's end, never the transcript's own end time, which can hold the turn's end (`finalMark`).
            // This final's marks belong to it alone, under its own id: a later final cannot reset or borrow them (./telemetry.ts).
            // The detector's end of speech (put back by its minimum silence), when it reported it, and the last loud input
            // frame before it: the browser's audio end lines up with `levelEnd` (docs/maya-voice.md, "Clock marks").
            const finalId = telemetry().final({ at: finalAt, detectorEndAt: detectorEnd?.endAt ?? null, detectorHeardAt: detectorEnd?.heardAt ?? null, levelEndAt: detectorEnd?.levelEndAt ?? null, prepareAt: prepared.firstPrepareAt });
            const best = event.alternatives[0];
            const mark = finalMark(best, inputStartedAt, finalAt, detectorEndAt);
            marks.push({ ...mark, prepare: prepared, finalId });
            if (hooks.observeInput && best?.text.trim()) {
              const start = best.words?.[0]?.startTime;
              const fromAt = inputStartedAt !== null && typeof start === "number" && Number.isFinite(start) && start >= 0 ? inputStartedAt + start * 1000 : null;
              try {
                hooks.observeInput({ kind: "final", id: finalId, text: best.text, at: finalAt, fromAt, toAt: mark.wordEndAt });
              } catch { /* Diagnostics never block a final transcript. */ }
            }
            console.info("[maya voice] final transcript", callId, heard);
          }
          // Kept speech: a start held back goes first.
          if (heldStart) { controller.enqueue(heldStart); heldStart = null; }
          controller.enqueue(event);
        },
      }),
    );
  }

  override async ttsNode(text: ReadableStream<string> | AsyncIterable<string>, settings: voice.ModelSettings) {
    const ungated = this.ungatedNext;
    this.ungatedNext = false;
    return this.synthesizeSpeech(text, settings, this.utteranceOwner?.() ?? { turnId: null, kind: "other" }, this.board?.scope(), !ungated);
  }

  audioWithoutBoard(text: string, scope: SpeechScope, owner: UtteranceOwner) {
    let reader: ReadableStreamDefaultReader<AudioFrame> | undefined;
    let cancelled = false;
    let ended = false;
    const stream = new ReadableStream<AudioFrame>({
      pull: async controller => {
        reader ??= (await this.synthesizeSpeech(ReadableStream.from([text]), {}, owner, scope, false))?.getReader();
        if (cancelled) { await reader?.cancel(); return; }
        if (!reader) return controller.close();
        const next = await reader.read();
        if (cancelled) return;
        if (next.done) {
          ended = !!this.board?.sync.owns(scope);
          controller.close();
        } else controller.enqueue(next.value);
      },
      cancel: async reason => { cancelled = true; await reader?.cancel(reason); },
    }, { highWaterMark: 0 });
    return { stream, audioEnded: () => ended };
  }

  private synthesizeSpeech(text: ReadableStream<string> | AsyncIterable<string>, settings: voice.ModelSettings, owner: UtteranceOwner, scope: SpeechScope | null | undefined, gate: boolean) {
    // Every line reaches the voice provider here: replies, acknowledgement phrases and guidance said again.
    const sentence = telemetry().speech(owner);
    let sentenceIndex = 0;
    const synthesize = (input: ReadableStream<string> | AsyncIterable<string>) =>
      countedSynthesis(input, counted => voice.Agent.default.ttsNode(this, counted, settings), said => void this.call.spoken(said), sentence(sentenceIndex++));
    if (!this.board) return synthesize(text);
    if (!scope || !this.board.sync.owns(scope)) return null;
    return boardAudio(text, synthesize, this.board.sync, scope, speech => this.onSilent?.(speech), gate, this.requireSpokenCues?.(scope));
  }

  /**
   * The silent-transcript rule (`silentFinal`): its peak limit (null: off, the default here; a call sets it from its
   * tuning), and the detector to read, when it is not the session's own (tests).
   */
  hearing: { dropSilentPeakDbfs: number | null; vad?: VAD; detectorMinSilenceMs?: number | null } = { dropSilentPeakDbfs: null };

  /** One-shot: the next speech's audio does not wait for its (empty) board plan to be sent (the worker's own opening). */
  ungatedNext = false;
  /** Who owns the speech whose voice stream starts now (the run knows its turns). Absent: the speech is not attributed. */
  utteranceOwner: (() => UtteranceOwner) | null = null;
  /** A speech with a board plan whose voice gave no audio (./speech-audio.ts `boardAudio`). */
  onSilent: ((speech: SilentSpeech) => void) | null = null;
  requireSpokenCues?: (scope: SpeechScope) => boolean;
  private starting: Promise<unknown> | null = null;
  /** The worker spoke the opening itself, and the call starts behind it: no opening reply, and a child turn waits for the start. */
  openedByWorker(starting: Promise<unknown>) {
    this.opened = true;
    this.starting = starting;
  }

  /** Opens the call (the first reply), then answers each finished child turn with what the call's session said. */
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
      // A transcript that ends in "fifty" may be the start of "fifty six": wait once for more words (one extension). If
      // they come, these words are not answered: the child's next turn is read with them, as one answer.
      if (opening === false && !this.extended && await this.hooks.childWentOn(heard.text)) {
        this.seen = before;
        this.finals.unshift(...held);
        this.marks.unshift(...heldMarks);
        this.extended = true;
        return null;
      }
      this.extended = false;
      // The reply's first sentences may stream (D-341), unless the call's own start runs in the same work.
      const finalIds = heldMarks.flatMap(m => m.finalId ? [m.finalId] : []);
      const observeInput = this.hooks.observeInput;
      // Another reading (a sound-alike number, #1146) goes with the turn even when no part was unsure: no credit before a confirm.
      const hearing = heard.uncertain || heard.alternatives.length ? { uncertain: heard.uncertain, alternatives: heard.alternatives } : undefined;
      return this.reply(stoppedSpeakingAt(chatCtx), async (say) => {
        await this.starting;
        const turns = opening ? [await this.call.start()] : [];
        let listener = opening ? undefined : say;
        if (observeInput) listener = { ...listener, childHeard: text => observeInput({ kind: "turn", finalIds, text, at: Date.now() }) };
        turns.push(await this.call.child(heard.text, hearing, listener));
        return turns;
      }, heldMarks.at(-1) ?? null, finalIds);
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
