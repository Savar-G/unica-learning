import type { LiveSession } from "@/lib/maya-live";
import { numbersIn } from "@/lib/maya-live-board";
import { allReadings, asSaid, type Words } from "@/lib/maya-live-line";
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
const MOST_TRIES = 4;
const TRIES_AT_GOODBYE = 2;
const DROWNED_MS = 100;
const LATE_WORDS_MS = 10_000;
const SETTLE_MS = 3_000;
const CORRECTS_NOTHING = /\?\W*$|…/;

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
  brokenAt(): number;
  drowning(): boolean;
  mutedSince(at: number): number;
  lost(mark: number | undefined): boolean;
  reply(text: string): void;
  save(): void;
  onEvent?(kind: string, detail: Record<string, unknown>): void;
}

interface Job { spot: Spot; review: LiveCheck }
interface Owed { fix: MathFix; asks: number; tries: number; at: number }

const lastMark = (live: LiveSession, spot: Spot) => { const mark = live.report.marks?.maya.find((x) => sameSpot(x.spot, spot)); return mark?.to ?? mark?.from; };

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
      const { result: read, unclear } = await this.verdict(job);
      if (!this.jobs.delete(job)) return;
      const { corrects, ...rest } = read;
      const result: MathReviewResult = corrects && !this.host.lost(lastMark(live, spot)) ? read : rest;
      const fix = live.reviewed(spot, result);
      if (unclear !== null && !live.ended) {
        this.waiting.push({ fix: live.unclear(spot, unclear), asks: MOST_ASKS - 1, tries: 0, at: this.host.timers.now() });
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
    const { other: moment, ...main } = job.review;
    const { order, ...other } = moment ?? {};
    const mixed = moment && !this.host.live.judges(asSaid(main.sentence));
    const unsure = (why: string, reason: string) => ({ verdict: "unsure" as const, reason: `${why}: ${reason}` });
    let left = moment ? (mixed ? 3 : 2) * TRIES_WITH_OTHER : TRIES;
    const readings = (input: LiveCheck) => allReadings(input, numbersIn(input.question));
    const read = (input: LiveCheck, words: Words) => runMathReview(this.host.checker!, { ...input, ...words }, MATH_LIMIT_MS, undefined, MATH_LIMIT_MS, this.stopped.signal);
    const ask = async (input: LiveCheck, tries: number): Promise<MathReviewResult> => {
      left--;
      const result = await read(input, readings(input)[0]);
      return result.verdict === "unsure" && tries > 1 && left > 0 && this.jobs.has(job) ? ask(input, tries - 1) : result;
    };
    const unclearDash = async (input: LiveCheck): Promise<string | null> => {
      const found = await Promise.all(readings(input).slice(1).map(async (x) => { const first = await read(input, x); return first.verdict === "unsure" ? read(input, x) : first; }));
      if (found.some((x) => x.verdict === "true")) return "a dash can be read two ways";
      return found.some((x) => x.verdict === "unsure") ? "a dash can be read two ways, and one could not be checked" : null;
    };
    if (!moment) {
      const first = await ask(main, 2);
      if (first.verdict !== "false" || !this.jobs.has(job)) return { result: first, unclear: null };
      const [second, dash] = await Promise.all([ask(main, 2), unclearDash(main)]);
      if (dash) return { result: unsure(dash, first.reason), unclear: null };
      return { result: second.verdict === "false" ? first : unsure("a second check did not agree", second.reason), unclear: null };
    }
    const [newest, earlier, alone] = await Promise.all([main, { ...main, ...other }, ...(mixed ? [{ ...main, talk: [], before: [] }] : [])].map(async (input) => {
      const result = await ask(input, TRIES_WITH_OTHER);
      const dash = result.verdict === "false" ? await unclearDash(input) : null;
      return dash ? unsure(dash, result.reason) : result;
    }));
    if (newest.verdict === earlier.verdict) return { result: newest, unclear: null };
    const wrong = [newest, earlier].find((x) => x.verdict === "false");
    if (wrong && alone?.verdict === "false") return { result: alone, unclear: null };
    if (order) return { result: unsure("the child may have answered before she had finished asking", (wrong ?? newest).reason), unclear: null };
    const again = newest.verdict === "false" && this.jobs.has(job) ? await ask(main, 1) : null;
    return { result: unsure("the child changed their answer as she spoke", (wrong ?? newest).reason), unclear: again?.verdict === "false" ? newest.reason : null };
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

  private owe(fixes: readonly MathFix[]) { this.waiting.push(...fixes.map((fix) => ({ fix, asks: 0, tries: 0, at: this.host.timers.now() }))); }

  private get settling() { return this.host.timers.now() - this.host.brokenAt() < SETTLE_MS; }
  private get ready() {
    const { host } = this;
    if (this.settling) return [];
    if (!host.unheard()) return this.waiting;
    const brokenAt = host.brokenAt();
    return this.waiting.filter(({ fix, asks, at }) => !fix.judges || (asks > 0 && this.askedAt > brokenAt) || host.timers.now() - Math.max(at, brokenAt) >= LATE_WORDS_MS);
  }

  private reviewing({ fix }: Owed) {
    const { host } = this;
    return [...this.jobs].some(({ spot, review }) => review.owed?.some((x) => x.id === spotId(fix.spot)) && !CORRECTS_NOTHING.test(review.sentence) && !host.lost(lastMark(host.live, spot)));
  }

  owed(): string {
    const { ready } = this, kept = this.asked.filter((x) => this.reviewing(x));
    const asks = [...this.asked.filter((x) => !kept.includes(x)), ...ready].map((x) => ({ ...x, asks: x.asks + 1, tries: x.tries + 1 }));
    if (this.settling || !asks.length) return "";
    this.asked = [...kept, ...asks];
    this.waiting = this.waiting.filter((x) => !ready.includes(x));
    this.askedAt = this.host.timers.now();
    return asks.map(({ fix }) => fix.ask).join(" ");
  }

  private corrected(ids: readonly string[] = []) {
    const left = ({ fix }: Owed) => !ids.includes(spotId(fix.spot));
    this.asked = this.asked.filter(left);
    this.waiting = this.waiting.filter(left);
  }

  dropped() {
    this.owe(this.asked.splice(0).map(({ fix }) => fix));
  }

  holding(leaving = false): boolean {
    const { host } = this;
    if (this.asked.length) {
      if ([...this.jobs].some((x) => x.review.owed?.length)) return true;
      if (host.timers.now() < Math.min(Math.max(this.askedAt, host.childAt(), host.mayaAt()) + CORRECTION_MS, this.askedAt + CORRECTION_LIMIT_MS)) return true;
      const drowned = host.mutedSince(this.askedAt) >= DROWNED_MS || host.brokenAt() >= this.askedAt;
      this.waiting.unshift(...this.asked.splice(0).map((x) => (drowned ? { ...x, asks: x.asks - 1 } : x)).filter(({ asks, tries }) => asks < MOST_ASKS && tries < (leaving ? TRIES_AT_GOODBYE : MOST_TRIES)));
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
    if (!this.waiting.length || this.asked.length || !host.talking() || host.live.ended || host.muted() || host.drowning()) return;
    if (this.ready.length) host.reply(this.owed());
  }
}
