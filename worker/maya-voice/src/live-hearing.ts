// External (LiveKit Agents 1.9.5, GPT-Live, measured 2026-12-23): the session accepts sound at three times normal speed. Its clock runs with the sound it was sent, or with real time when that is ahead. It ends each line of words 420 to 620 ms after the sound ended, and 220 ms after when the child talks over Maya.
import { loud } from "./live-turns";

const QUIET_KEPT_MS = 300;
const MOST_HELD_MS = 20_000;
const RESEND_MS = 10_000;
const PUMP_MS = 20;
const CATCH_UP = 3;
const ITEM_GAP_MS = 800;
const FAINT_LEVEL = 200;
const WORD_LAG_MS = 300;
export const LEAST_LAG_MS = 100;

export class SpokenTimes {
  private started: number;
  private position = 0;
  private map: { ms: number; at: number }[];
  constructor(private readonly now: () => number = Date.now) {
    this.started = now();
    this.map = [{ ms: 0, at: this.started }];
  }

  open() {
    this.started = this.now();
    this.position = 0;
    this.map = [{ ms: 0, at: this.started }];
  }

  sent(at: number, ms: number) {
    const from = Math.max(this.position, this.now() - this.started);
    this.position = from + ms;
    const last = this.map.at(-1)!;
    if (Math.abs(last.at + from - last.ms - at) >= 50) this.map.push({ ms: from, at });
  }

  at(ms: number | null | undefined): number {
    if (ms === null || ms === undefined) return this.now();
    const spot = this.map.findLast((x) => x.ms <= ms) ?? this.map[0];
    return spot.at + ms - spot.ms;
  }
}

interface Held<T> { frame: T; ms: number; at: number; loud: boolean }

export interface MicrophoneHost<T> {
  open(): boolean;
  send(frame: T): void;
  sent(at: number, ms: number): void;
  now(): number;
  set(ms: number, run: () => void): unknown;
}

export class Microphone<T extends { data: Int16Array; sampleRate: number }> {
  private waiting: Held<T>[] = [];
  private gone: Held<T>[] = [];
  private pumping = false;
  private stopped = false;
  constructor(private readonly host: MicrophoneHost<T>) {}

  push(frame: T) {
    const held = { frame, ms: (frame.data.length * 1000) / frame.sampleRate, at: this.host.now(), loud: loud(frame.data, FAINT_LEVEL) };
    if (this.host.open() && !this.waiting.length) return this.send(held);
    this.hold(held);
    this.pump();
  }

  reopened(heardTo: number) {
    const from = Math.max(heardTo - WORD_LAG_MS, this.host.now() - RESEND_MS);
    const again = [...this.gone.filter((x) => x.at > from), ...this.waiting];
    this.gone = [];
    this.waiting = [];
    for (const held of again) this.hold(held);
    this.pump();
  }

  stop() { this.stopped = true; }

  private hold(held: Held<T>) {
    if (!held.loud) {
      let quiet = 0;
      for (let i = this.waiting.length - 1; i >= 0 && !this.waiting[i].loud; i--) quiet += this.waiting[i].ms;
      if (quiet >= QUIET_KEPT_MS) return;
    }
    this.waiting.push(held);
    for (let total = this.waiting.reduce((sum, x) => sum + x.ms, 0); total > MOST_HELD_MS;) {
      const [old] = this.waiting.splice(Math.max(0, this.waiting.findIndex((x) => !x.loud)), 1);
      total -= old.ms;
    }
  }

  private pump() {
    if (this.pumping || this.stopped || !this.waiting.length) return;
    this.pumping = true;
    this.host.set(PUMP_MS, () => {
      this.pumping = false;
      if (this.stopped) return;
      for (let ms = 0; this.host.open() && this.waiting.length && ms < PUMP_MS * CATCH_UP;) {
        const held = this.waiting.shift()!;
        ms += held.ms;
        this.send(held);
      }
      this.pump();
    });
  }

  private send(held: Held<T>) {
    this.host.sent(held.at, held.ms);
    this.host.send(held.frame);
    this.gone.push(held);
    while (this.gone.length && this.gone[0].at < held.at - RESEND_MS) this.gone.shift();
  }
}

export interface TranscriptDelta { delta?: string; start_ms?: number | null; end_ms?: number | null }
type Heard = (text: string, id: string, from: number, to: number) => void;

export class ChildTranscript {
  private item: { id: string; text: string; from: number; to: number; endMs: number | null; quiet: number } | null = null;
  private count = 0;
  private end = -Infinity;
  constructor(private readonly times: SpokenTimes, private readonly host: { partial: Heard; final: Heard }) {}

  get heardTo() { return this.end; }

  delta({ delta, start_ms, end_ms }: TranscriptDelta) {
    if (!delta) return;
    if (this.item?.endMs != null && start_ms != null && start_ms - this.item.endMs > ITEM_GAP_MS) this.finish();
    const from = this.times.at(start_ms);
    this.item ??= { id: `heard-${++this.count}`, text: "", from, to: from, endMs: null, quiet: 0 };
    const { item } = this;
    item.text += delta;
    item.quiet = 0;
    item.to = Math.max(item.to, end_ms == null ? from : this.times.at(end_ms));
    if (end_ms != null) item.endMs = Math.max(item.endMs ?? 0, end_ms);
    this.end = Math.max(this.end, item.to);
    this.host.partial(item.text, item.id, item.from, item.to);
  }

  quiet(ms: number) {
    if (this.item && (this.item.quiet += ms) >= ITEM_GAP_MS) this.finish();
  }

  finish() {
    const { item } = this;
    this.item = null;
    if (item?.text.trim()) this.host.final(item.text, item.id, item.from, item.to);
  }
}
