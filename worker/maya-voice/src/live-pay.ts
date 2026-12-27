import { SPEND_CLOSE, VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import type { Timers } from "./agent";

const COVER_LIMIT_MS = 4_000;
export const PAUSED = { say: [SPEND_CLOSE.paused.line], detail: SPEND_CLOSE.paused.detail };

export async function within<T>(timers: Timers, ms: number, work: Promise<T> | undefined, late: T): Promise<T> {
  let timer: unknown = null;
  const out = new Promise<T>((resolve) => { timer = timers.set(ms, () => resolve(late)); });
  try { return await Promise.race([work ?? Promise.resolve(late), out]); }
  finally { timers.clear(timer); }
}

export class HeldMoney {
  private paying: unknown = null;

  constructor(private readonly timers: Timers, private readonly cover: () => Promise<boolean> | undefined) {}

  once() { return within(this.timers, COVER_LIMIT_MS, this.cover(), false); }

  keep() {
    if (this.paying !== null) return;
    const pay = () => {
      void this.cover();
      this.paying = this.timers.set(VOICE_METER_TICK_MS, pay);
    };
    pay();
  }

  stop() {
    if (this.paying !== null) this.timers.clear(this.paying);
    this.paying = null;
  }
}
