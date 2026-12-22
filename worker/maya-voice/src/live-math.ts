import { corrects, type LiveSession } from "@/lib/maya-live";
import { runMathReview, type MathReviewer } from "@/lib/maya-math-review";
import { monitorProduct } from "@/lib/product-monitoring";
import type { Timers } from "./agent";

export const MATH_LIMIT_MS = 9_000;
export const CHECK_WAIT_MS = 2 * MATH_LIMIT_MS + 1_000;
const CORRECTION_MS = 4_000;
const CORRECTION_LIMIT_MS = 10_000;

export interface SpokenMathHost {
  readonly callId: string;
  readonly timers: Timers;
  readonly checker: MathReviewer | null;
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

export class SpokenMath {
  private readonly jobs = new Set<{ text: string }>();
  private readonly work = new Set<Promise<void>>();
  private readonly stopped = new AbortController();
  private readonly fixes: string[] = [];
  private correcting: { text: string; at: number; again: boolean; said: boolean } | null = null;
  private retry = false;

  constructor(private readonly host: SpokenMathHost) {}

  get open() { return this.jobs.size > 0 || this.fixes.length > 0; }

  check(text: string, review: ReturnType<LiveSession["say"]>["review"]) {
    const { checker, live, onEvent, callId } = this.host;
    if (!review || !checker) return;
    const job = { text };
    this.jobs.add(job);
    const work = (async () => {
      const ask = () => runMathReview(checker, review, MATH_LIMIT_MS, undefined, MATH_LIMIT_MS, this.stopped.signal);
      const first = await ask();
      const second = first.verdict === "false" && this.jobs.has(job) ? await ask() : null;
      if (!this.jobs.delete(job)) return;
      const result = !second || second.verdict === "false" ? first : { verdict: "unsure" as const, reason: `a second check did not agree: ${first.reason}` };
      const fix = live.reviewed(text, result);
      onEvent?.("math", { verdict: result.verdict });
      if (!fix) return;
      this.host.save();
      monitorProduct("maya.wrong_math", { callId, mode: "voice" });
      if (live.ended) return;
      this.fixes.push(fix);
      this.correct();
    })();
    this.work.add(work);
    void work.catch(() => {}).finally(() => this.work.delete(work));
  }

  owed(): string {
    const text = this.fixes.splice(0).join(" ");
    if (text) this.correcting = { text, at: this.host.timers.now(), again: this.retry, said: false };
    this.retry = false;
    return text;
  }

  spoke(sentence: string) { if (this.correcting && corrects(this.correcting.text, sentence)) this.correcting.said = true; }

  dropped() {
    const { correcting } = this;
    this.correcting = null;
    if (correcting && !correcting.said) this.fixes.unshift(correcting.text);
  }

  holding(): boolean {
    if (this.correcting !== null) {
      const { text, at, again, said } = this.correcting;
      if (!said) {
        if (this.host.timers.now() < Math.min(Math.max(at, this.host.childAt(), this.host.mayaAt()) + CORRECTION_MS, at + CORRECTION_LIMIT_MS)) return true;
        if (!again) { this.fixes.unshift(text); this.retry = true; }
      }
      this.correcting = null;
    }
    if (this.host.busy()) return false;
    this.correct();
    return this.correcting !== null;
  }

  async done(until: number) {
    const { timers } = this.host;
    for (let wait = until - timers.now(); this.jobs.size && wait > 0; wait = until - timers.now()) {
      await Promise.race([...this.work, new Promise<void>((resolve) => { timers.set(Math.min(wait, 500), resolve); })]);
    }
  }

  stop() {
    this.stopped.abort();
    for (const { text } of this.jobs) this.host.live.reviewed(text, { verdict: "unsure", reason: "the call ended before the check answered" });
    this.jobs.clear();
  }

  private correct() {
    const { host } = this;
    if (!this.fixes.length || this.correcting !== null || !host.talking() || host.live.ended || host.muted()) return;
    host.reply(this.owed());
  }
}
