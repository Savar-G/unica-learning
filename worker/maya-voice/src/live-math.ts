import type { LiveSession } from "@/lib/maya-live";
import { asMinus, type Reading } from "@/lib/maya-live-line";
import { sameSpot, spotId, type LiveCheck, type MathFix, type Spot } from "@/lib/maya-live-math";
import type { MathReviewResult } from "@/lib/maya";
import { runMathReview, type MathReviewer } from "@/lib/maya-math-review";
import { monitorProduct } from "@/lib/product-monitoring";
import type { Timers } from "./agent";

export const MATH_LIMIT_MS = 5_000;
const TRIES = 3;
const TRIES_WITH_OTHER = 2;
export const CHECK_WAIT_MS = TRIES * MATH_LIMIT_MS + 1_000;
const CORRECTION_MS = 4_000;
const CORRECTION_LIMIT_MS = 10_000;
const MOST_ASKS = 2;
const LATE_WORDS_MS = 10_000;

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
  unheard(): boolean;
  reply(text: string): void;
  save(): void;
  onEvent?(kind: string, detail: Record<string, unknown>): void;
}

interface Job { spot: Spot; review: LiveCheck }
interface Owed { fix: MathFix; asks: number; at: number }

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
      const { result, unclear } = await this.verdict(job);
      if (!this.jobs.delete(job)) return;
      const fix = live.reviewed(spot, result);
      if (unclear !== null && !live.ended) {
        this.waiting.push({ fix: live.unclear(spot, unclear), asks: MOST_ASKS - 1, at: this.host.timers.now() });
        this.correct();
      }
      this.corrected(result.corrects);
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

  private async verdict(job: Job): Promise<{ result: MathReviewResult; unclear: string | null }> {
    const { other, readings = [], ...main } = job.review;
    const mixed = other && !this.host.live.judges(main.sentence);
    const unsure = (why: string, reason: string) => ({ verdict: "unsure" as const, reason: `${why}: ${reason}` });
    let left = other ? (mixed ? 3 : 2) * TRIES_WITH_OTHER : TRIES;
    const ask = async (input: LiveCheck, tries: number): Promise<MathReviewResult> => {
      left--;
      const read = ({ sentence, minus = [] }: Reading) => runMathReview(this.host.checker!, { ...input, sentence, talk: input.talk.map((x) => asMinus(x, minus)), before: input.before.map((x) => asMinus(x, minus)) }, MATH_LIMIT_MS, undefined, MATH_LIMIT_MS, this.stopped.signal);
      const result = await read(input);
      if (result.verdict === "false" && readings.length) {
        const again = await Promise.all(readings.map(async (x) => { const first = await read(x); return first.verdict === "unsure" ? read(x) : first; }));
        if (again.some((x) => x.verdict === "true")) return unsure("the dash can be read two ways", result.reason);
        if (again.some((x) => x.verdict === "unsure")) return unsure("the dash can be read two ways, and one could not be checked", result.reason);
      }
      return result.verdict === "unsure" && tries > 1 && left > 0 && this.jobs.has(job) ? ask(input, tries - 1) : result;
    };
    if (!other) {
      const first = await ask(main, 2);
      if (first.verdict !== "false" || !this.jobs.has(job)) return { result: first, unclear: null };
      const second = await ask(main, 2);
      return { result: second.verdict === "false" ? first : unsure("a second check did not agree", second.reason), unclear: null };
    }
    const [newest, earlier, alone] = await Promise.all([main, { ...main, ...other }, ...(mixed ? [{ ...main, talk: [], before: [] }] : [])].map((input) => ask(input, TRIES_WITH_OTHER)));
    if (newest.verdict === earlier.verdict) return { result: newest, unclear: null };
    const wrong = [newest, earlier].find((x) => x.verdict === "false");
    if (wrong && alone?.verdict === "false") return { result: alone, unclear: null };
    return { result: unsure("the child changed their answer as she spoke", (wrong ?? newest).reason), unclear: newest.verdict === "false" ? newest.reason : null };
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

  private owe(fixes: readonly MathFix[]) { this.waiting.push(...fixes.map((fix) => ({ fix, asks: 0, at: this.host.timers.now() }))); }

  private get ready() {
    const { host } = this;
    if (!host.unheard()) return this.waiting;
    return this.waiting.filter(({ fix, asks, at }) => !fix.judges || asks > 0 || host.timers.now() - at >= LATE_WORDS_MS);
  }

  owed(): string {
    const { ready } = this;
    if (!ready.length && !this.asked.length) return "";
    this.asked = [...this.asked, ...ready].map((x) => ({ ...x, asks: x.asks + 1 }));
    this.waiting = this.waiting.filter((x) => !ready.includes(x));
    this.askedAt = this.host.timers.now();
    return this.asked.map(({ fix }) => fix.ask).join(" ");
  }

  private corrected(ids: readonly string[] = []) {
    const left = ({ fix }: Owed) => !ids.includes(spotId(fix.spot));
    this.asked = this.asked.filter(left);
    this.waiting = this.waiting.filter(left);
  }

  dropped() {
    this.owe(this.asked.splice(0).map(({ fix }) => fix));
  }

  holding(): boolean {
    const { host } = this;
    if (this.asked.length) {
      if ([...this.jobs].some((x) => x.review.owed?.length)) return true;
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
    if (this.ready.length) host.reply(this.owed());
  }
}
