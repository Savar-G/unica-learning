import { CHILD_LEVEL, loud, NOISE_END_MS, ONSET_MS, UNHEARD_MS, YIELD_AFTER_MS } from "./live-turns";

export class FirstWords {
  private state: "quiet" | "heard" | null = null;
  private openedAt = Infinity;
  private heardAt = Infinity;
  private earlyMs = 0;
  constructor(private readonly host: { now(): number; waitMs(): number; changed(): void; invite(): void }) {}

  get waiting() { return this.state !== null; }
  get quiet() { return this.state === "quiet"; }

  early(samples: Int16Array, rate: number) { if (loud(samples, CHILD_LEVEL)) this.earlyMs += (samples.length * 1000) / rate; }

  open(rejoins: boolean) {
    this.openedAt = this.host.now();
    this.go(rejoins ? null : this.earlyMs >= ONSET_MS ? "heard" : "quiet");
  }

  started(spoken: boolean) { if (this.waiting && (spoken || !this.host.waitMs())) this.host.invite(); }

  heard() { if (this.quiet) this.go("heard"); }

  done() { this.go(null); }

  left() { this.earlyMs = 0; }

  wait(quietMs: number, wordless: boolean, unclear: boolean, lastChild = -Infinity) {
    const waitMs = this.host.waitMs();
    const spoke = this.state === "heard" || lastChild >= this.openedAt || this.earlyMs >= YIELD_AFTER_MS;
    const dueMs = waitMs > 0 && spoke ? Math.max(waitMs, NOISE_END_MS) : waitMs;
    const noisy = wordless && this.host.now() - quietMs - this.heardAt >= UNHEARD_MS && quietMs >= NOISE_END_MS;
    if (noisy || (quietMs >= dueMs && !unclear)) this.host.invite();
  }

  private go(state: "quiet" | "heard" | null) {
    this.state = state;
    this.heardAt = state === "heard" ? this.host.now() : Infinity;
    this.host.changed();
  }
}
