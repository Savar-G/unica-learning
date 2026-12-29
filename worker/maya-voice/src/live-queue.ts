import { ReadableStream } from "node:stream/web";
import type { AudioFrame } from "@livekit/rtc-node";
import { loud, MAYA_LEVEL } from "./live-turns";

const UNREAD_MS = 1_000;

interface Piece { came: number; ms: number; loud: boolean }

export class LiveQueue {
  private known = new WeakMap<AudioFrame, Piece>();
  private waiting: Piece[] = [];
  private playing: (Piece & { ends: number })[] = [];
  private playedTo = -Infinity;
  private last: AudioFrame | null = null;
  private off = false;
  private read = false;
  constructor(private readonly now: () => number = Date.now) {}

  get stopped() { return this.off; }
  get queued(): number | undefined {
    const ms = this.unplayed((x) => x.loud);
    return this.read || ms < UNREAD_MS ? ms : undefined;
  }

  add(frame: AudioFrame) {
    if (this.off) return;
    const piece = { came: this.now(), ms: (frame.samplesPerChannel * 1000) / frame.sampleRate, loud: loud(frame.data, MAYA_LEVEL) };
    this.known.set(frame, piece);
    if (piece.loud) this.waiting.push(piece);
  }

  stop(): number | undefined {
    const unplayed = this.queued;
    this.off = true;
    this.known = new WeakMap();
    this.waiting = [];
    this.playing = [];
    this.last?.data.fill(0);
    this.last = null;
    return unplayed;
  }

  private unplayed(counts: (piece: Piece) => boolean): number {
    const now = this.settle(), next = this.playing.find(counts);
    const from = next ? next.came + Math.max(0, now - next.ends + next.ms) : this.waiting.find(counts)?.came ?? now;
    return Math.max(0, now - Math.max(from, this.playedTo));
  }

  resume() { this.off = false; }

  sending(audio: AsyncIterable<AudioFrame>): ReadableStream<AudioFrame> {
    this.read = true;
    return ReadableStream.from(this.live(audio));
  }

  private settle(): number {
    const now = this.now();
    while (this.playing.length && this.playing[0].ends <= now) {
      const { came, ms } = this.playing.shift()!;
      this.playedTo = Math.max(this.playedTo, came + ms);
    }
    return now;
  }

  private async *live(audio: AsyncIterable<AudioFrame>) {
    for await (const frame of audio) {
      const piece = this.known.get(frame);
      if (!piece) continue;
      const at = this.waiting.indexOf(piece);
      if (at >= 0) this.waiting.splice(0, at + 1);
      const now = this.settle();
      this.playing.push({ ...piece, ends: (this.playing.at(-1)?.ends ?? now) + piece.ms });
      this.last = frame;
      yield frame;
    }
  }
}
