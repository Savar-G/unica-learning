import { CHILD_LEVEL, loud, NOISE_MS, ONSET_MS, UNHEARD_MS } from "./live-turns";

const WORDLESS_MS = UNHEARD_MS + NOISE_MS;

export class FirstWords {
  private state: "quiet" | "heard" | null = null;
  private heardAt = Infinity;
  private earlyMs = 0;
  constructor(private readonly host: { now(): number; waitMs(): number; changed(): void; invite(): void }) {}

  get waiting() { return this.state !== null; }
  get quiet() { return this.state === "quiet"; }

  early(samples: Int16Array, rate: number) { if (loud(samples, CHILD_LEVEL)) this.earlyMs += (samples.length * 1000) / rate; }

  open(rejoins: boolean) { this.go(rejoins ? null : this.earlyMs >= ONSET_MS ? "heard" : "quiet"); }

  started(spoken: boolean) { if (this.waiting && (spoken || !this.host.waitMs())) this.host.invite(); }

  heard() { if (this.quiet) this.go("heard"); }

  done() { this.go(null); }

  left() { this.earlyMs = 0; }

  wait(quietMs: number, wordless: boolean, unclear: boolean) {
    const wait = this.host.waitMs();
    const noisy = wordless && this.host.now() - this.heardAt >= WORDLESS_MS && quietMs >= wait / 2;
    if (noisy || (quietMs >= wait && !unclear)) this.host.invite();
  }

  private go(state: "quiet" | "heard" | null) {
    this.state = state;
    this.heardAt = state === "heard" ? this.host.now() : Infinity;
    this.host.changed();
  }
}
