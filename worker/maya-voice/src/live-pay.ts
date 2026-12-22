import { VOICE_METER_TICK_MS } from "@/lib/maya-spend";
import type { Timers } from "./agent";

const COVER_LIMIT_MS = 4_000;

export class HeldMoney {
  private paying: unknown = null;

  constructor(private readonly timers: Timers, private readonly cover: () => Promise<void> | undefined) {}

  async once() {
    let timer: unknown = null;
    const late = new Promise<void>((resolve) => { timer = this.timers.set(COVER_LIMIT_MS, resolve); });
    await Promise.race([this.cover(), late]);
    this.timers.clear(timer);
  }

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
