import { CHILD_LEVEL, loud, NOISE_END_MS, ONSET_MS, UNHEARD_MS, YIELD_AFTER_MS, YIELD_GAP_MS } from "./live-turns";

export class FirstWords {
  private state: "quiet" | "heard" | null = null;
  private openedAt = Infinity;
  private heardAt = Infinity;
  private earlyMs = 0;
  private afterMs = 0;
  private spanMs = 0;
  private spanEnd = -Infinity;
  private spokeAt = -Infinity;
  private spoke = false;
  constructor(private readonly host: { now(): number; waitMs(): number; changed(): void; invite(): void }) {}

  get waiting() { return this.state !== null; }
  get quiet() { return this.state === "quiet"; }

  early(samples: Int16Array, rate: number) {
    if (!loud(samples, CHILD_LEVEL)) return;
    const now = this.host.now(), ms = (samples.length * 1000) / rate;
    this.earlyMs += ms;
    this.spanMs = now - this.spanEnd < YIELD_GAP_MS ? this.spanMs + ms : ms;
    this.spanEnd = now + ms;
  }

  sound(samples: Int16Array, rate: number) {
    if (!this.waiting || this.spanMs <= 0) return;
    const now = this.host.now(), ms = (samples.length * 1000) / rate;
    if (now - this.spanEnd >= YIELD_GAP_MS) { this.spanMs = 0; return; }
    if (!loud(samples, CHILD_LEVEL)) return;
    this.spanMs += ms;
    this.afterMs += ms;
    this.spanEnd = now + ms;
    if (this.spanMs >= YIELD_AFTER_MS) { this.spoke = true; this.spokeAt = now; }
    if (this.spanMs >= ONSET_MS) this.heard();
    if (this.afterMs >= ONSET_MS) this.spanMs = 0;
  }

  open(rejoins: boolean) {
    this.openedAt = this.host.now();
    this.afterMs = 0;
    this.spoke ||= this.earlyMs >= YIELD_AFTER_MS;
    this.go(rejoins ? null : this.earlyMs >= ONSET_MS ? "heard" : "quiet");
  }

  started(spoken: boolean) { if (this.waiting && (spoken || !this.host.waitMs())) this.host.invite(); }

  heard() { if (this.quiet) this.go("heard"); }

  done() { this.go(null); }

  left() { this.earlyMs = 0; this.afterMs = 0; this.spanMs = 0; this.spanEnd = -Infinity; this.spokeAt = -Infinity; this.spoke = false; }

  wait(quietMs: number, wordless: boolean, unclear: boolean, lastChild = -Infinity) {
    const waitMs = this.host.waitMs();
    const quiet = Math.min(quietMs, Math.max(0, this.host.now() - this.spokeAt));
    const spoke = this.state === "heard" || this.spoke || lastChild >= this.openedAt;
    const dueMs = waitMs > 0 && spoke ? Math.max(waitMs, NOISE_END_MS) : waitMs;
    const noisy = wordless && this.host.now() - quiet - this.heardAt >= UNHEARD_MS && quiet >= NOISE_END_MS;
    if (noisy || (quiet >= dueMs && !unclear)) this.host.invite();
  }

  private go(state: "quiet" | "heard" | null) {
    this.state = state;
    this.heardAt = state === "heard" ? this.host.now() : Infinity;
    this.host.changed();
  }
}
