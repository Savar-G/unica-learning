import { ReadableStream } from "node:stream/web";
import type { AudioFrame } from "@livekit/rtc-node";

const ROOM_MS = 200;
const lengthOf = (frame: AudioFrame) => (frame.samplesPerChannel * 1000) / frame.sampleRate;

export class LiveQueue {
  private waiting = new WeakMap<AudioFrame, number>();
  private last: { frame: AudioFrame; came: number; sent: number } | null = null;
  private off = false;
  constructor(private readonly now: () => number = Date.now) {}

  get stopped() { return this.off; }

  add(frame: AudioFrame) { if (!this.off) this.waiting.set(frame, this.now()); }

  stop(): number {
    this.off = true;
    this.waiting = new WeakMap();
    const { last } = this;
    if (!last) return 0;
    const ms = lengthOf(last.frame), playing = last.sent + ms + ROOM_MS > this.now();
    last.frame.data.fill(0);
    return Math.max(0, this.now() - (playing ? last.came - ROOM_MS : last.came + ms));
  }

  resume(): number {
    this.off = false;
    return 0;
  }

  sending(audio: AsyncIterable<AudioFrame>): ReadableStream<AudioFrame> { return ReadableStream.from(this.live(audio)); }

  private async *live(audio: AsyncIterable<AudioFrame>) {
    for await (const frame of audio) {
      const came = this.waiting.get(frame);
      if (came === undefined) continue;
      this.last = { frame, came, sent: this.now() };
      yield frame;
    }
  }
}
