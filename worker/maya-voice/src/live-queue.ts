import { ReadableStream } from "node:stream/web";
import type { AudioFrame } from "@livekit/rtc-node";

interface Piece { came: number; ms: number }

export class LiveQueue {
  private known = new WeakMap<AudioFrame, Piece>();
  private waiting: Piece[] = [];
  private playing: (Piece & { ends: number })[] = [];
  private playedTo = -Infinity;
  private last: AudioFrame | null = null;
  private off = false;
  constructor(private readonly now: () => number = Date.now) {}

  get stopped() { return this.off; }

  add(frame: AudioFrame) {
    if (this.off) return;
    const piece = { came: this.now(), ms: (frame.samplesPerChannel * 1000) / frame.sampleRate };
    this.known.set(frame, piece);
    this.waiting.push(piece);
  }

  stop(): number {
    const now = this.settle(), [next] = this.playing;
    const from = next ? next.came + Math.max(0, now - next.ends + next.ms) : this.waiting[0]?.came ?? now;
    this.off = true;
    this.known = new WeakMap();
    this.waiting = [];
    this.playing = [];
    this.last?.data.fill(0);
    return Math.max(0, now - Math.max(from, this.playedTo));
  }

  resume() { this.off = false; }

  sending(audio: AsyncIterable<AudioFrame>): ReadableStream<AudioFrame> { return ReadableStream.from(this.live(audio)); }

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
      this.waiting.splice(0, this.waiting.indexOf(piece) + 1);
      const now = this.settle();
      this.playing.push({ ...piece, ends: (this.playing.at(-1)?.ends ?? now) + piece.ms });
      this.last = frame;
      yield frame;
    }
  }
}
