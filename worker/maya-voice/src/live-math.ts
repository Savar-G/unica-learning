import type { LiveSession } from "@/lib/maya-live";
import { corrected, sameSpot, type LiveCheck, type MathFix, type Spot } from "@/lib/maya-live-math";
import { runMathReview, type MathReviewer } from "@/lib/maya-math-review";
import { monitorProduct } from "@/lib/product-monitoring";
import type { Timers } from "./agent";

export const MATH_LIMIT_MS = 9_000;
export const CHECK_WAIT_MS = 2 * MATH_LIMIT_MS + 1_000;
const CORRECTION_MS = 4_000;
const CORRECTION_LIMIT_MS = 10_000;
const MOST_ASKS = 2;

export interface SpokenMathHost {
  readonly callId: string;
  readonly timers: Timers;
  readonly checker: MathReviewer<LiveCheck> | null;
  readonly live: LiveSession;
  talking(): boolean;
  muted(): boolean;
  busy(): boolean;
  mayaAt(): number;
  childAt(): number;
  reply(text: string): void;
  save(): void;
  onEvent?(kind: string, detail: Record<string, unknown>): void;
}

interface Job { spot: Spot; review: LiveCheck }
interface Owed { fix: MathFix; asks: number }

export class SpokenMath {
  private readonly jobs = new Set<Job>();
  private readonly work = new Set<Promise<void>>();
  private readonly stopped = new AbortController();
  private waiting: Owed[] = [];
  private asked: Owed[] = [];
  private askedAt = -Infinity;
  private old: NonNullable<LiveSession["report"]["checking"]> = [];

  constructor(private readonly host: SpokenMathHost) {}

  get open() { return this.jobs.size > 0 || this.waiting.length > 0; }

  check(spot: Spot, review: LiveCheck | null) {
    const { checker, live, onEvent, callId } = this.host;
    if (!review || !checker) return;
    const job = { spot, review };
    this.jobs.add(job);
    live.checking(spot, review);
    this.host.save();
    const work = (async () => {
      const ask = () => runMathReview(checker, review, MATH_LIMIT_MS, undefined, MATH_LIMIT_MS, this.stopped.signal);
      const first = await ask();
      const second = first.verdict === "false" && this.jobs.has(job) ? await ask() : null;
      if (!this.jobs.delete(job)) return;
      const result = !second || second.verdict === "false" ? first : { verdict: "unsure" as const, reason: `a second check did not agree: ${first.reason}` };
      const fix = live.reviewed(spot, result);
      onEvent?.("math", { verdict: result.verdict });
      if (!fix) return;
      this.host.save();
      monitorProduct("maya.wrong_math", { callId, mode: "voice" });
      if (live.ended) return;
      this.owe([fix]);
      this.correct();
    })();
    this.work.add(work);
    void work.catch(() => {}).finally(() => this.work.delete(work));
  }

  again(jobs: readonly Job[]) {
    for (const { spot, review } of jobs) {
      for (const job of [...this.jobs]) if (sameSpot(job.spot, spot)) this.jobs.delete(job);
      const other = ({ fix }: Owed) => !sameSpot(fix.spot, spot);
      this.waiting = this.waiting.filter(other);
      this.asked = this.asked.filter(other);
      this.check(spot, review);
    }
  }

  get owes() { return this.old.length > 0; }
  recover() {
    this.old = this.host.live.report.checking ?? [];
    this.owe(this.host.live.uncorrected());
  }
  readOwed() { for (const { spot, review } of this.old.splice(0)) this.check(spot, review); }

  private owe(fixes: readonly MathFix[]) { this.waiting.push(...fixes.map((fix) => ({ fix, asks: 0 }))); }

  owed(): string {
    this.asked = [...this.asked, ...this.waiting.splice(0)].map(({ fix, asks }) => ({ fix, asks: asks + 1 }));
    this.askedAt = this.host.timers.now();
    return this.asked.map(({ fix }) => fix.ask).join(" ");
  }

  spoke(sentence: string) {
    const done = corrected(this.asked.map(({ fix }) => fix), sentence);
    this.asked = this.asked.filter(({ fix }) => !done.includes(fix));
  }

  dropped() {
    this.owe(this.asked.splice(0).map(({ fix }) => fix));
  }

  holding(): boolean {
    const { host } = this;
    if (this.asked.length) {
      if (host.timers.now() < Math.min(Math.max(this.askedAt, host.childAt(), host.mayaAt()) + CORRECTION_MS, this.askedAt + CORRECTION_LIMIT_MS)) return true;
      this.waiting.unshift(...this.asked.splice(0).filter(({ asks }) => asks < MOST_ASKS));
    }
    if (host.busy()) return false;
    this.correct();
    return this.asked.length > 0;
  }

  async done(until: number) {
    const { timers } = this.host;
    for (let wait = until - timers.now(); this.jobs.size && wait > 0; wait = until - timers.now()) {
      await Promise.race([...this.work, new Promise<void>((resolve) => { timers.set(Math.min(wait, 500), resolve); })]);
    }
  }

  stop() {
    this.stopped.abort();
    for (const { spot } of this.jobs) this.host.live.reviewed(spot, { verdict: "unsure", reason: "the call ended before the check answered" });
    this.jobs.clear();
  }

  private correct() {
    const { host } = this;
    if (!this.waiting.length || this.asked.length || !host.talking() || host.live.ended || host.muted()) return;
    host.reply(this.owed());
  }
}
