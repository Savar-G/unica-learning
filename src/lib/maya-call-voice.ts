// A Maya voice call as the worker holds it (#326), split out of src/lib/maya-call.ts: the open handle, its turns and
// the worker's ear on a turn while it runs.
import type { Batch } from "@/lib/board";
import type { BoardSnapshot } from "@/lib/board-protocol";
import type { BoardCue } from "@/lib/board-speech";
import type { PrepareRecord } from "@/lib/maya-prepared";
import type { ExchangeTarget } from "@/lib/maya/checked-exchange";
import type { SelectionTarget } from "@/lib/maya/board-selection";
import type { FinishOptions, TextSession } from "@/lib/maya-text";
import type { ConnectionKind } from "@/lib/maya-voice";

/** What reached the child after one input of a voice call. */
export interface VoiceTurn {
  boardCues?: BoardCue[];
  exchangeTurnId?: string;
  say: string[];
  newBatches: number;
  safetyMessage: string | null;
  /** The call ended with this input. */
  ended: boolean;
  /**
   * Safety guidance after a child's disclosure, or words past the closing time (`gate` and `step` in
   * src/lib/maya/session.ts): the worker says them at once and waits for nothing that came before them.
   */
  priority?: boolean;
  /** The exact safety guidance among `say`, which the worker says once more if it was cut (#589). */
  guidance?: string;
  /** How long this input spent on the model, its repair and the free-talk reviews (#532). Absent when no input ran. */
  time?: { modelMs: number; repairMs: number; reviewMs: number };
  /**
   * D-341: the child is thinking ("um", "wait"). `say` holds at most one short patient line, and nothing more is said
   * until the child speaks or the silence rule comes: no thinking phrase for this turn.
   */
  wait?: boolean;
}

/**
 * The worker's ear on one child turn while it runs (D-341, the streaming contract of src/lib/maya-text.ts). `begun`
 * comes once, when the child's words reached the session and before any model call: `model` false when no model call
 * is made (a thinking turn, a call that ended), `streams` false when the reply cannot stream, so its first words wait for
 * the whole reply (`conversational` false: a version 2 model, which never streams). `part` gives each checked sentence in index order, once; a sentence given is never taken back.
 * `cancel(fromIndex)` drops sentences from that index that were not given yet; `end` ends the output. The finished
 * turn (`VoiceTurn.say`) holds the same sentences in the same order, then any that follow.
 */
/**
 * What the spend gate waited for before one turn's input, measured at its seam (`turn`), for the worker's telemetry.
 * Times are the call's clock. It adds no read, no reservation and no wait: it only times the ones the gate makes.
 */
export interface AdmissionSample {
  startedAt: number;
  endedAt: number;
  /** Speech-to-text coverage: no meter, a state already held (cached), or a read that was awaited (network). */
  stt: "none" | "cached" | "network";
  sttMs: number;
  /** The model block: taken in memory with no wait, or awaited (its allowance was 0, so the refill decided). */
  block: "memory" | "awaited";
  blockMs: number;
  outcome: "admitted" | "cap" | "inactive" | "error";
}

export interface VoiceSay {
  /** The turn's admission interval, once, when the gate is done (also when it refuses the turn). */
  admission?(sample: AdmissionSample): void;
  begun?(plan: { model: boolean; streams: boolean; conversational: boolean }): void;
  part?(sentence: string, index: number): void;
  cancel?(fromIndex: number): void;
  end?(): void;
  checkedBoardSettled?(): Promise<void> | undefined;
  /**
   * After #1072: the turn's one repair starts (a tutor teaching message was refused) and nothing of the turn was said yet.
   * The worker may say its thinking phrase now, with its own choice rule, and returns the phrase's id, or null when it
   * said none. It must decide at once (no wait): the id goes into the repair attempt of the trace.
   */
  repairing?(): string | null;
}

/**
 * A voice call open in the worker. Inputs run one at a time, in order; each returns as soon as Maya's words are known
 * and the call is saved behind it (`settled` waits for the saves). Once a save is refused (another writer changed the
 * call) or fails, the handle is `lost`: inputs return nothing and nothing more is written.
 */
export interface VoiceCall {
  readonly id: string;
  /** The session now (plain data), for the tick planner. */
  readonly session: TextSession["session"];
  readonly ended: boolean;
  readonly lost: boolean;
  /** The store confirmed that this handle no longer owns its revision. A thrown save is only uncertain. */
  readonly replaced: boolean;
  /** The revision of the last save. */
  readonly revision: number;
  /** An input is still running: a close call can be out after its guidance went out (#589). */
  readonly working: boolean;
  /**
   * Hears safety guidance as soon as the session accepts it, before the model is asked for the close (#589). The input's
   * own turn then holds only what comes after it. The save follows behind, as `settled` shows.
   */
  onGuidance(listener: (turn: VoiceTurn) => void): void;
  guidancePlayback?(text: string): Promise<void>;
  safetyDeadline?(): Promise<VoiceTurn | null>;
  deferGuidance?(): Promise<boolean>;
  /** Diagnostic decisions from the controller, including discards outside a child turn. The observer gets a copy. */
  onPreparation?(listener: (record: PrepareRecord) => void): void;
  /** Saved last words and unplayed guidance when this handle restored a safety close. */
  readonly pendingFinal: VoiceTurn | null;
  readonly boardSnapshot: BoardSnapshot;
  /** The acknowledgement phrases this call has said (#532), kept across a worker replacement. */
  readonly acknowledged: readonly string[];
  /**
   * Saves a phrase before it is said, on the last saved session and never on a turn in progress, at the next revision
   * like any other save. False: this handle no longer owns the call, so the phrase must not be said.
   */
  acknowledge(id: string): Promise<boolean>;
  /**
   * Persist receiver outcomes with their presentation times, under this worker's revision. B1: the session hears what
   * the child's screen did with each batch in it (shown or cancelled), saved with the next turn.
   */
  observeBoard(snapshot: BoardSnapshot): Promise<void>;
  /** Reports worker playout for a checked turn. A finished handle does not prove the child heard it. */
  exchangePlayback?(turnId: string, playback: "finished" | "interrupted"): Promise<void>;
  reconcileExchange?(retiredTurns: readonly string[]): Promise<void>;
  /** B1: batches the board core refused at staging (board-speech `refused`): the session counts them as skipped. */
  boardRefused?(batchIds: readonly string[]): void;
  /** `openingSpoken`: the worker speaks the opening itself, so the turn comes back with no say (D-341). */
  start(options?: { openingSpoken?: boolean }): Promise<VoiceTurn>;
  /** Prepares an interim reply without speech, credit or a saved input. */
  prepare(input: { text: string; reason: "interim" }): boolean;
  /** `say` hears this turn's sentences while it runs (VoiceSay), before the save behind it. */
  child(text: string, options?: { uncertain?: boolean; alternatives?: string[] }, say?: VoiceSay): Promise<VoiceTurn>;
  exchange?(target: ExchangeTarget, onAccepted?: () => void): Promise<VoiceTurn | null>;
  /**
   * #1152: the child pointed to a board object. Null for a tap already answered or one this call cannot take now; a turn
   * with no words for a stale tap after Maya already asked to point again. `onAccepted` runs once the reply is committed,
   * before it is saved. `stopsSpeech` is true only for a current object: then the worker stops older speech first. A stale
   * tap's request to point again waits until Maya has finished.
   */
  select?(target: SelectionTarget, onAccepted?: (stopsSpeech: boolean) => void): Promise<VoiceTurn | null>;
  /** A durable child action whose board change the receiver has not confirmed yet. */
  readonly pendingExchange?: Batch;
  tick(): Promise<VoiceTurn>;
  writing(status: "started" | "done"): Promise<VoiceTurn>;
  /** Ends from the last durable state without waiting for active model work. */
  limit(): Promise<void>;
  /** Stores a connection event (on the server's clock). Never throws. */
  connection(kind: ConnectionKind): Promise<void>;
  /**
   * Renews speech-to-text ahead of its end, whatever the child is doing; the worker asks on its own timer. When no more
   * fits and no input is running, the call closes and this returns code's closing words. Else null.
   */
  meter(): Promise<VoiceTurn | null>;
  stopMeter(): Promise<void>;
  /** Counts the voice of words that became audio at the provider. Never throws, and nothing waits for it. */
  spoken(text: string): Promise<void>;
  /**
   * Ends the call if it has not ended: "child_stopped" when the child hung up, else a technical issue with `detail`.
   * Stores the outcome, the connected seconds, the learning event and the profile rebuild. Safe to call twice.
   */
  end(how: FinishOptions): Promise<void>;
  /** Waits until every save so far is done. */
  settled(): Promise<void>;
  /**
   * #1203: waits, under one deadline of BLOCK_DRAIN_MS (src/lib/maya-spend-block.ts), until the call's spend is written:
   * the budget blocks with their real totals (a prepared reply may still be asking its provider's receipt) and the
   * speech-to-text and voice rows. `end`, `limit` and the guidance close do not wait for these writes. For the worker's
   * exit, after the media closed and the child was told. Never throws.
   */
  spendSettled(): Promise<void>;
}

export type OpenVoiceResult = { ok: true; call: VoiceCall } | { ok: false; error: "not_found" | "not_voice" | "ended" | "conflict" | "model_unavailable" | "unavailable" };
