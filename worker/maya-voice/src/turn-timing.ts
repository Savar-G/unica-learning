import type { PrepareStats } from "./heard-signals";

export interface TurnParts {
  heardMs: number;
  modelMs: number;
  repairMs: number;
  reviewMs: number;
  codeMs: number;
  ackHoldMs: number;
  boardMs: number;
  voiceMs: number;
}
export const TURN_PARTS = ["heardMs", "modelMs", "repairMs", "reviewMs", "codeMs", "ackHoldMs", "boardMs", "voiceMs"] as const satisfies readonly (keyof TurnParts)[];

export type TurnOutcome = "answered" | "no_words" | "interrupted";
export type AckSkip = "child_talking" | "child_away" | "closing" | "bank_used" | "board" | "save" | "streamed";
export type SpeechEndSource = "stt_words" | "detector" | "vad";

export interface HeardMarks {
  speechEndAt: number | null;
  source: SpeechEndSource | null;
  finalAt: number | null;
  detectorEndAt?: number | null;
}

export interface FinalMark {
  finalAt: number;
  wordEndAt: number | null;
  detectorEndAt: number | null;
  prepare?: PrepareStats | null;
  finalId?: string;
}

export interface TurnExtras {
  prepare?: PrepareStats | null;
  onMark?: (name: "turnReady" | "answerQueued") => void;
}

interface TimedWords {
  words?: readonly { endTime?: number }[];
}

// External (LiveKit Agents 1.9.5): LiveKit Inference transcript end timestamps equal start + duration including endpointing silence, so derive end from inputStartedAt + lastWord.end.
export function finalMark(best: TimedWords | undefined, inputStartedAt: number | null, finalAt: number, detectorEndAt: number | null): FinalMark {
  const end = best?.words?.at(-1)?.endTime;
  const wordEndAt = inputStartedAt !== null && typeof end === "number" && Number.isFinite(end) && end > 0 ? inputStartedAt + end * 1000 : null;
  return {
    finalAt,
    wordEndAt: wordEndAt !== null && wordEndAt <= finalAt ? wordEndAt : null,
    detectorEndAt: detectorEndAt !== null && detectorEndAt <= finalAt ? detectorEndAt : null,
  };
}

export function heardMarks(mark: FinalMark | null, vadEndAt: number | null, onTurnClock: (systemAt: number) => number): HeardMarks {
  if (!mark) return { speechEndAt: null, source: null, finalAt: null, detectorEndAt: null };
  const finalAt = onTurnClock(mark.finalAt);
  const detectorEndAt = mark.detectorEndAt === null ? null : onTurnClock(mark.detectorEndAt);
  const end: [number, SpeechEndSource] | null = mark.wordEndAt !== null ? [onTurnClock(mark.wordEndAt), "stt_words"]
    : detectorEndAt !== null ? [detectorEndAt, "detector"]
    : vadEndAt !== null && vadEndAt < mark.finalAt ? [onTurnClock(vadEndAt), "vad"]
    : null;
  return { speechEndAt: end?.[0] ?? null, source: end?.[1] ?? null, finalAt, detectorEndAt };
}

export interface VoiceTurnSample {
  turnId?: string;
  interimHint?: "used" | "discarded" | null;
  outcome: TurnOutcome;
  firstSoundMs: number | null;
  answerMs: number | null;
  parts: TurnParts | null;
  sttWaitMs: number | null;
  speechEnd: SpeechEndSource | null;
  sttHoldMs: number | null;
  interimWordsAtEnd: number | null;
  interimEqualsFinal: boolean | null;
  prepareLeadMs: number | null;
  prepares: number;
  waitMs: number | null;
  stageMs: number | null;
  firstPartMs: number | null;
  streamed: boolean;
  ack: string | null;
  ackHeard: boolean;
  ackSkipped: AckSkip | null;
}

export interface ControllerTime {
  modelMs: number;
  repairMs: number;
  reviewMs: number;
}

export class TurnClock {
  private controller: ControllerTime = { modelMs: 0, repairMs: 0, reviewMs: 0 };
  private readyAt: number | null = null;
  private heldAt: number | null = null;
  private stagedAt: number | null = null;
  private answerQueued = false;
  private ackSoundAt: number | null = null;
  private answerSoundAt: number | null = null;
  private ackId: string | null = null;
  private ackOver = false;
  private ackSkip: AckSkip | null = null;
  private sentAt: number | null = null;
  private partAt: number | null = null;
  constructor(
    private readonly now: () => number,
    private readonly speechEndedAt: number,
    private readonly heardAt: number,
    private readonly heard: HeardMarks = { speechEndAt: null, source: null, finalAt: null },
    private readonly extras: TurnExtras = {},
  ) {}

  ready(time: ControllerTime) { this.controller = time; this.readyAt = this.now(); this.extras.onMark?.("turnReady"); }
  firstPart() { this.partAt ??= this.now(); }
  held() { this.heldAt = this.now(); }
  staged() { this.stagedAt = this.now(); this.answerQueued = true; this.extras.onMark?.("answerQueued"); }
  planSent() { this.sentAt ??= this.now(); }
  ackQueued(id: string) { this.ackId = id; }
  ackEnded() { this.ackOver = true; }
  ackSkipped(reason: AckSkip) { if (this.ackId === null) this.ackSkip = reason; }
  get ackHeard() { return this.ackSoundAt !== null; }

  sound(): "ack" | "answer" | null {
    if (this.ackId !== null && this.ackSoundAt === null && !this.ackOver) {
      this.ackSoundAt = this.now();
      return "ack";
    }
    if (this.answerQueued && this.answerSoundAt === null) {
      this.answerSoundAt = this.now();
      return "answer";
    }
    return null;
  }

  sample(outcome: TurnOutcome): VoiceTurnSample {
    const since = (at: number | null) => (at === null ? null : at - this.speechEndedAt);
    const streamed = this.partAt !== null;
    const readyAt = streamed ? this.partAt : this.readyAt;
    const answered = outcome === "answered" && this.answerSoundAt !== null && readyAt !== null && this.heldAt !== null && this.stagedAt !== null;
    const { modelMs, repairMs, reviewMs } = this.controller;
    const end = this.heard.speechEndAt === null ? null : Math.min(this.heard.speechEndAt, this.speechEndedAt);
    const finalAt = this.heard.finalAt;
    return {
      outcome,
      firstSoundMs: since(this.ackSoundAt ?? this.answerSoundAt),
      answerMs: answered ? since(this.answerSoundAt) : null,
      parts: answered ? {
        heardMs: this.heardAt - this.speechEndedAt,
        ...(streamed ? { modelMs: readyAt! - this.heardAt, repairMs: 0, reviewMs: 0, codeMs: 0 }
          : { modelMs, repairMs, reviewMs, codeMs: readyAt! - this.heardAt - modelMs - repairMs - reviewMs }),
        ackHoldMs: this.heldAt! - readyAt!,
        boardMs: this.stagedAt! - this.heldAt!,
        voiceMs: this.answerSoundAt! - this.stagedAt!,
      } : null,
      sttWaitMs: end !== null && finalAt !== null ? Math.max(0, finalAt - end) : null,
      speechEnd: end !== null ? this.heard.source : null,
      sttHoldMs: this.heard.detectorEndAt != null && finalAt !== null ? Math.max(0, finalAt - this.heard.detectorEndAt) : null,
      interimWordsAtEnd: this.extras.prepare?.interimWordsAtEnd ?? null,
      interimEqualsFinal: this.extras.prepare?.interimEqualsFinal ?? null,
      prepareLeadMs: this.extras.prepare?.prepareLeadMs ?? null,
      prepares: this.extras.prepare?.prepares ?? 0,
      waitMs: answered && end !== null ? this.answerSoundAt! - end : null,
      stageMs: answered && this.sentAt !== null ? Math.max(0, this.sentAt - this.heldAt!) : null,
      firstPartMs: since(this.partAt),
      streamed,
      ack: this.ackId,
      ackHeard: this.ackHeard,
      ackSkipped: this.ackSkip,
    };
  }
}

const percentile = (sorted: readonly number[], p: number) => (sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null);
const spread = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { count: sorted.length, p50Ms: percentile(sorted, 0.5), p95Ms: percentile(sorted, 0.95) };
};

export function voiceTurnReport(samples: readonly VoiceTurnSample[]) {
  const skipped: Partial<Record<AckSkip, number>> = {};
  for (const s of samples) if (s.ackSkipped) skipped[s.ackSkipped] = (skipped[s.ackSkipped] ?? 0) + 1;
  const parts = samples.flatMap((s) => (s.parts ? [s.parts] : []));
  return {
    turns: samples.length,
    answered: samples.filter((s) => s.outcome === "answered").length,
    interrupted: samples.filter((s) => s.outcome === "interrupted").length,
    noWords: samples.filter((s) => s.outcome === "no_words").length,
    streamed: samples.filter((s) => s.streamed).length,
    firstPart: spread(samples.flatMap((s) => (s.firstPartMs === null ? [] : [s.firstPartMs]))),
    acksQueued: samples.filter((s) => s.ack !== null).length,
    acksHeard: samples.filter((s) => s.ackHeard).length,
    acksSkipped: skipped,
    firstSound: spread(samples.flatMap((s) => (s.firstSoundMs === null ? [] : [s.firstSoundMs]))),
    answer: spread(samples.flatMap((s) => (s.answerMs === null ? [] : [s.answerMs]))),
    sttWait: spread(samples.flatMap((s) => (s.sttWaitMs === null ? [] : [s.sttWaitMs]))),
    sttHold: spread(samples.flatMap((s) => (s.sttHoldMs === null ? [] : [s.sttHoldMs]))),
    prepared: samples.filter((s) => s.prepares > 0).length,
    interimEqualsFinal: samples.filter((s) => s.interimEqualsFinal === true).length,
    prepareLead: spread(samples.flatMap((s) => (s.prepareLeadMs === null ? [] : [s.prepareLeadMs]))),
    wait: spread(samples.flatMap((s) => (s.waitMs === null ? [] : [s.waitMs]))),
    waitByInterimHint: {
      used: spread(samples.flatMap((s) => (s.interimHint === "used" && s.waitMs !== null ? [s.waitMs] : []))),
      discarded: spread(samples.flatMap((s) => (s.interimHint === "discarded" && s.waitMs !== null && s.parts && s.parts.modelMs > 0 ? [s.waitMs] : []))),
    },
    stage: spread(samples.flatMap((s) => (s.stageMs === null ? [] : [s.stageMs]))),
    parts: Object.fromEntries(TURN_PARTS.map((k) => [k, spread(parts.map((p) => p[k]))])) as Record<keyof TurnParts, ReturnType<typeof spread>>,
  };
}
