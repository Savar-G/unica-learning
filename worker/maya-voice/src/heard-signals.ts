// External (LiveKit Agents 1.9.5): with turnDetection 'stt', voice/audio_recognition.js emits userState 'speaking' on phantom STT events, requiring a separate local Silero VAD.
import { inference, VADEventType, type stt, type VAD, type VADStream } from "@livekit/agents";
import type { AudioFrame } from "@livekit/rtc-node";
import { speechWords } from "@/lib/board-speech";
import { normalizeTranscript } from "@/lib/maya-voice";

export function detectorVad(sessionVad: VAD | undefined, minSilenceMs: number | null): VAD | undefined {
  if (!sessionVad || minSilenceMs === null || !(sessionVad instanceof inference.VAD)) return sessionVad;
  return new inference.VAD({ model: "silero", minSilenceDuration: minSilenceMs });
}

export const LEVEL_END_DBFS = -40;

export interface DetectorEnd {
  endAt: number;
  heardAt: number;
  levelEndAt: number | null;
}

export interface FinalSignals {
  words: number;
  // External (LiveKit Inference): synthesizes confidence = 1 whenever the upstream STT gateway omits a confidence score.
  confidence: number | null;
  minWordConfidence: number | null;
  sttSpeechMs: number | null;
  vadSpeechMs: number | null;
  peakDbfs: number;
  rmsDbfs: number;
}

const FLOOR_DBFS = -120;
const dbfs = (ratio: number) => (ratio > 0 ? Math.max(FLOOR_DBFS, Math.round(20 * Math.log10(ratio) * 10) / 10) : FLOOR_DBFS);

export function finalSignals(alternatives: readonly stt.SpeechData[], levels: { peak: number; sumSquares: number; samples: number }, vadSpeechMs: number | null): FinalSignals {
  const best = alternatives[0];
  const wordConfidences = (best?.words ?? []).map(w => w.confidence).filter((c): c is number => typeof c === "number" && Number.isFinite(c));
  const span = best && Number.isFinite(best.startTime) && Number.isFinite(best.endTime) && best.endTime > best.startTime ? Math.round((best.endTime - best.startTime) * 1000) : null;
  return {
    words: best ? speechWords(best.text).length : 0,
    confidence: best && Number.isFinite(best.confidence) ? best.confidence : null,
    minWordConfidence: wordConfidences.length ? Math.min(...wordConfidences) : null,
    sttSpeechMs: span,
    vadSpeechMs: vadSpeechMs === null ? null : Math.round(vadSpeechMs),
    peakDbfs: dbfs(levels.peak),
    rmsDbfs: dbfs(levels.samples ? Math.sqrt(levels.sumSquares / levels.samples) : 0),
  };
}

export function silentFinal(signals: Pick<FinalSignals, "vadSpeechMs" | "peakDbfs">, limitDbfs: number | null): boolean {
  return limitDbfs !== null && signals.vadSpeechMs === 0 && signals.peakDbfs < limitDbfs;
}

export class HeardSignals {
  private peak = 0;
  private sumSquares = 0;
  private samples = 0;
  private stream: VADStream | null = null;
  private ended = 0;
  private going = 0;
  private counted = 0;
  private end: DetectorEnd | null = null;
  private loudAt: number | null = null;
  onSpeechEnd: ((end: DetectorEnd) => void) | null = null;
  onSpeechStart: (() => void) | null = null;

  constructor(vad: VAD | undefined, private readonly now: () => number = Date.now) {
    if (!vad) return;
    try {
      this.stream = vad.stream();
      void this.read(this.stream);
    } catch {
      this.stream = null;
    }
  }

  private async read(stream: VADStream) {
    try {
      for await (const ev of stream) {
        if (ev.type === VADEventType.INFERENCE_DONE) {
          this.going = ev.speaking ? ev.speechDuration : 0;
          if (ev.speaking) this.end = null;
        } else if (ev.type === VADEventType.START_OF_SPEECH) {
          try { this.onSpeechStart?.(); } catch { }
        } else if (ev.type === VADEventType.END_OF_SPEECH) {
          this.ended += Math.max(0, ev.speechDuration - this.counted);
          this.going = 0;
          this.counted = 0;
          const heardAt = this.now();
          const end = { endAt: heardAt - Math.max(0, ev.silenceDuration), heardAt, levelEndAt: this.loudAt };
          this.end = end;
          try { this.onSpeechEnd?.(end); } catch { }
        }
      }
    } catch {
      this.stream = null;
    }
  }

  frame(frame: AudioFrame) {
    const data = frame.data;
    let framePeak = 0;
    for (let i = 0; i < data.length; i++) {
      const s = Math.abs(data[i]) / 32768;
      if (s > framePeak) framePeak = s;
      this.sumSquares += s * s;
    }
    if (framePeak > this.peak) this.peak = framePeak;
    if (dbfs(framePeak) >= LEVEL_END_DBFS) this.loudAt = this.now();
    this.samples += data.length;
    if (!this.stream) return;
    try { this.stream.pushFrame(frame); } catch { this.stream = null; }
  }

  private detected() { return this.stream || this.ended || this.going ? this.ended + Math.max(0, this.going - this.counted) : null; }

  quiet(limitDbfs: number | null): boolean {
    const detected = this.detected();
    return silentFinal({ vadSpeechMs: detected === null ? null : Math.round(detected), peakDbfs: dbfs(this.peak) }, limitDbfs);
  }

  get speechEndAt(): number | null { return this.end?.endAt ?? null; }

  get speechEnd(): DetectorEnd | null { return this.end; }

  final(alternatives: readonly stt.SpeechData[]): FinalSignals {
    this.end = null;
    this.loudAt = null;
    const detected = this.detected();
    const signals = finalSignals(alternatives, { peak: this.peak, sumSquares: this.sumSquares, samples: this.samples }, detected);
    this.peak = this.sumSquares = this.samples = 0;
    this.ended = 0;
    this.counted = this.going;
    return signals;
  }

  close() {
    const stream = this.stream;
    this.stream = null;
    try { stream?.close(); } catch { }
  }
}

export interface PrepareStats {
  interimWordsAtEnd: number | null;
  interimEqualsFinal: boolean | null;
  prepareLeadMs: number | null;
  prepares: number;
  firstPrepareAt: number | null;
}

export class PrepareSignal {
  private interim = "";
  private armed = false;
  private atEnd: { words: number; text: string } | null = null;
  private heardAt: number | null = null;
  private lastSent: string | null = null;
  private sent = 0;
  private firstAt: number | null = null;

  constructor(private readonly send: (text: string) => boolean, private readonly now: () => number = Date.now) {}

  partial(text: string) {
    this.interim = text;
    if (this.armed) this.offer();
  }

  speechEnd(heardAt: number) {
    this.armed = true;
    this.heardAt = heardAt;
    this.atEnd = { words: speechWords(this.interim).length, text: normalizeTranscript(this.interim) };
    this.offer();
  }

  speechStart() { this.armed = false; }

  final(text: string, at: number): PrepareStats {
    const atEnd = this.atEnd;
    const stats: PrepareStats = {
      interimWordsAtEnd: atEnd ? atEnd.words : null,
      interimEqualsFinal: atEnd ? atEnd.text !== "" && atEnd.text === normalizeTranscript(text) : null,
      prepareLeadMs: this.heardAt !== null ? Math.max(0, at - this.heardAt) : null,
      prepares: this.sent,
      firstPrepareAt: this.firstAt,
    };
    this.interim = "";
    this.armed = false;
    this.atEnd = this.heardAt = this.lastSent = this.firstAt = null;
    this.sent = 0;
    return stats;
  }

  private offer() {
    const text = normalizeTranscript(this.interim);
    if (!text || text === this.lastSent) return;
    if (!this.send(this.interim)) return;
    this.lastSent = text;
    this.sent++;
    this.firstAt ??= this.now();
  }
}
