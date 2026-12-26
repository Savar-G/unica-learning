// External (LiveKit Agents 1.9.5, GPT-Live, measured 2026-12-23): the session accepts sound at three times normal speed. Its clock starts with the first sound it is sent, not when the line opens (measured 2026-12-24 with a microphone that came on 2 and 3 seconds later). Then it runs with the sound it was sent, or with real time when that is ahead. It marks the end of the child's words 420 to 620 ms after the sound ended, and 220 ms after when the child talks over Maya. It marks Maya's words about 900 ms before they are heard. All of this holds for sound sent again after a break too: the marks count the sound as it was sent.
import { loud } from "./live-turns";

const QUIET_KEPT_MS = 300;
const MOST_HELD_MS = 30_000;
const PUMP_MS = 20;
const CATCH_UP = 3;
const ITEM_GAP_MS = 800;
const NO_SOUND_LEVEL = 50;
export const MOST_LAG_MS = 600;
export const LEAST_LAG_MS = 100;

interface Spot { ms: number; at: number }
const DRIFT_MS = 50;
const EDGE_MS = 40;
const timeAt = (map: readonly Spot[], ms: number): number => {
  const spot = map.findLast((x) => x.ms <= ms) ?? map[0];
  return spot.at + ms - spot.ms;
};
const mark = (map: Spot[], ms: number, at: number) => {
  const last = map.at(-1)!;
  if (Math.abs(last.at + ms - last.ms - at) >= DRIFT_MS) map.push({ ms, at });
};

export class SpokenTimes {
  private started: number;
  private position: number | null = null;
  private map: Spot[];
  private clock: Spot[];
  constructor(private readonly now: () => number = Date.now) {
    this.started = now();
    this.map = [{ ms: 0, at: this.started }];
    this.clock = [{ ms: 0, at: this.started }];
  }

  open() {
    this.started = this.now();
    this.position = null;
    this.map = [{ ms: 0, at: this.started }];
    this.clock = [{ ms: 0, at: this.started }];
  }

  sent(at: number, ms: number) {
    const now = this.now();
    if (this.position === null) {
      this.started = now;
      this.map = [{ ms: 0, at }];
      this.clock = [{ ms: 0, at: now }];
    }
    const from = Math.max(this.position ?? 0, now - this.started);
    this.position = from + ms;
    mark(this.map, from, at);
    mark(this.clock, from, now);
  }

  at(ms: number | null | undefined): number { return ms === null || ms === undefined ? this.now() : timeAt(this.map, ms); }
  ended(ms: number): number { return this.at(ms - EDGE_MS) + EDGE_MS; }
  heard(ms: number | null | undefined): number { return ms === null || ms === undefined ? this.now() : timeAt(this.clock, ms); }
}

// External (GPT-Live, measured 2026-12-23): an open session sends sound every 100 ms, also when nobody speaks or the microphone is off. Once it froze and sent nothing, with the connection still open.
const FROZEN_MS = 4_000;
export const WATCH_MS = 500;

export class LineWatch {
  private quiet = 0;
  constructor(private readonly host: { open(): boolean; drop(): void }) {}

  heard() { this.quiet = 0; }
  tick() {
    if (!this.host.open()) return this.heard();
    this.quiet += WATCH_MS;
    if (this.quiet < FROZEN_MS) return;
    this.heard();
    this.host.drop();
  }
}

interface Held<T> { frame: T; ms: number; at: number; loud: boolean }

export interface MicrophoneHost<T> {
  open(): boolean;
  send(frame: T): void;
  sent(at: number, ms: number): void;
  now(): number;
  heardTo?(): number;
  set(ms: number, run: () => void): unknown;
}

export class Microphone<T extends { data: Int16Array; sampleRate: number }> {
  private waiting: Held<T>[] = [];
  private gone: Held<T>[] = [];
  private goneMs = 0;
  private pumping = false;
  private stopped = false;
  constructor(private readonly host: MicrophoneHost<T>) {}

  push(frame: T) {
    const held = { frame, ms: (frame.data.length * 1000) / frame.sampleRate, at: this.host.now(), loud: loud(frame.data, NO_SOUND_LEVEL) };
    if (this.host.open() && !this.waiting.length) return this.send(held);
    this.hold(held);
    this.pump();
  }

  reopened(heardTo: number) {
    const again = [...this.gone.filter((x) => x.at > heardTo), ...this.waiting];
    this.gone = [];
    this.goneMs = 0;
    if (again.every(({ loud, ms }) => loud && Number.isSafeInteger(ms) && ms > 0 && ms <= MOST_HELD_MS)) {
      let remaining = MOST_HELD_MS;
      let first = again.length;
      while (first > 0 && again[first - 1].ms <= remaining) {
        first--;
        remaining -= again[first].ms;
      }
      this.waiting = again.slice(first);
    } else {
      this.waiting = [];
      for (const held of again) this.hold(held);
    }
    this.pump();
  }

  stop() { this.stopped = true; }
  get behind() { return this.waiting.some((x) => x.loud); }

  private hold(held: Held<T>) {
    if (!this.keeps(this.waiting, held)) return;
    this.waiting.push(held);
    this.trim(this.waiting, this.waiting.reduce((sum, x) => sum + x.ms, 0));
  }

  private trim(kept: Held<T>[], total: number): number {
    while (total > MOST_HELD_MS) total -= kept.splice(Math.max(0, kept.findIndex((x) => !x.loud)), 1)[0].ms;
    return total;
  }

  private keeps(kept: readonly Held<T>[], held: Held<T>) {
    if (held.loud) return true;
    let quiet = 0;
    for (let i = kept.length - 1; i >= 0 && !kept[i].loud; i--) quiet += kept[i].ms;
    return quiet < QUIET_KEPT_MS;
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
    if (!this.keeps(this.gone, held)) return;
    this.gone.push(held);
    this.goneMs += held.ms;
    const heardTo = this.host.heardTo?.() ?? -Infinity;
    while (this.goneMs > MOST_HELD_MS && this.gone[0].at <= heardTo) this.goneMs -= this.gone.shift()!.ms;
    this.goneMs = this.trim(this.gone, this.goneMs);
  }
}

export interface TranscriptDelta { delta?: string; start_ms?: number | null; end_ms?: number | null }
type Heard = (text: string, id: string, from: number, to: number) => void;
type Partly = (text: string, id: string, from: number, to: number, piece?: number, early?: number) => void;

export class ChildTranscript {
  private item: { id: string; text: string; from: number; to: number; known: number; endMs: number | null; quiet: number } | null = null;
  private count = 0;
  private end = -Infinity;
  constructor(private readonly times: SpokenTimes, private readonly host: { partial: Partly; final: Heard }) {}

  get heardTo() { return this.end; }

  delta({ delta, start_ms, end_ms }: TranscriptDelta) {
    if (!delta) return;
    const end = end_ms == null ? null : this.times.ended(end_ms - MOST_LAG_MS);
    const start = start_ms == null ? null : Math.max(this.times.at(start_ms - MOST_LAG_MS), end === null ? -Infinity : end - end_ms! + start_ms);
    if (this.item?.endMs != null && start !== null && Math.max(start_ms! - this.item.endMs, start - this.item.to) > ITEM_GAP_MS) this.finish();
    const marked = end ?? start;
    const from = start ?? marked ?? this.times.at(null) - MOST_LAG_MS;
    const first = this.times.at(0) - MOST_LAG_MS;
    this.item ??= { id: `heard-${++this.count}`, text: "", from, to: from, known: Math.max(this.end, first), endMs: null, quiet: 0 };
    const { item } = this;
    item.text += delta;
    item.quiet = 0;
    item.known = Math.max(item.known, marked ?? first);
    item.to = marked === null ? Math.max(item.known, from) : item.known;
    item.from = Math.min(item.from, from, item.to);
    if (end_ms != null) item.endMs = Math.max(item.endMs ?? 0, end_ms);
    if (marked !== null) this.end = Math.max(this.end, marked);
    this.host.partial(item.text, item.id, item.from, item.to, start ?? undefined, marked === null ? item.known : undefined);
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
