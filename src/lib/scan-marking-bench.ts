import type { ScanCalibrationResult } from "@/lib/scan-crops";
import { normalizeClockText, type TimeLogReading } from "@/lib/scan-marking-time-log";
import type { MarkResult, Observation } from "@/lib/scan-observation";

export type Condition = "clean" | "shadow" | "faint-pencil" | "dim" | "curl" | "print-through" | "soft";
export interface WrittenRegion { regionId: string; text: string | null; last?: string; verdict?: "solves" | "does-not-solve" }
export interface BenchItem { number: number; kind: string; case: string; regions: WrittenRegion[] }
export interface BenchPage {
  id: string; source: "v2" | "legacy"; page: number; condition: Condition; image: string; sha256: string;
  calibration?: ScanCalibrationResult; questions?: unknown[]; items: BenchItem[]; time?: { start: string; finish: string };
}
export interface BenchSet { name: string; workbook: string; pages: BenchPage[] }

export interface BenchCall { ms: number; status: number; costUsd: number | null; inputTokens: number | null; outputTokens: number | null; provider: string | null; error: string | null }
export interface BenchRecord {
  page: string; sha256: string; repeat: number; first: string; second: string | null; status: string;
  observations: Observation[]; timeLog: TimeLogReading | null; calls: BenchCall[]; secondCalls: BenchCall[]; content: string | null; at: string;
}
export type Truth = ReadonlyMap<string, { marks: readonly Observation[]; last: readonly Observation[] }>;

export interface Tally { wrong: number; of: number }
export interface Score {
  name: string; pages: number; failedPages: number; items: number;
  wrongMarks: Tally; wrongAsRight: Tally; rightAsWrong: Tally; guessedUnreadable: Tally; misreads: Tally; unsure: Tally; clearUnsure: Tally; clearWrong: Tally; timeWrong: Tally; timeUnsure: Tally;
  costPerPage: number; medianSeconds: number; slowSeconds: number; passes: boolean;
  errors: { page: string; repeat: number; number: number; kind: string; case: string; condition: string; truth: string; read: string; mark: string }[];
}

const CLEAR_CASES = new Set(["right", "wrong", "blank"]);
const percentile = (values: readonly number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] : NaN;
};
const seen = (o: Observation) => o.regions.map(r => r.text ?? "?").join(" | ");
const values = (o: Observation) => o.regions.filter(r => r.regionId !== "drawing").map(r => r.value ?? (r.result === "blank" ? "" : "?")).join("|");

export interface Mark { key: string; clear: boolean; truth: MarkResult | null; mark: MarkResult | null; bad: boolean }
export function marksOf(set: BenchSet, truth: Truth, records: readonly BenchRecord[]): Mark[] {
  return records.flatMap(record => {
    const page = set.pages.find(p => p.id === record.page)!;
    return page.items.map((item, n) => {
      const { marks, last } = truth.get(page.id)!, expected = marks[n], got = record.observations[n], mark = got?.result ?? null;
      return { key: `${page.id}#${item.number}#${record.repeat}`, clear: page.condition !== "soft" && CLEAR_CASES.has(item.case) && expected.result !== null, truth: expected.result, mark, bad: mark !== null && mark !== expected.result && mark !== last[n].result };
    });
  });
}

const timesAgree = (read: string | null, written: string) => read !== null && normalizeClockText(read) === written;
export function score(name: string, set: BenchSet, truth: Truth, records: readonly BenchRecord[]): Score {
  const tally = (): Tally => ({ wrong: 0, of: 0 });
  const add = (t: Tally, wrong: boolean) => { t.of++; if (wrong) t.wrong++; };
  const out: Score = { name, pages: records.length, failedPages: 0, items: 0, wrongMarks: tally(), wrongAsRight: tally(), rightAsWrong: tally(), guessedUnreadable: tally(), misreads: tally(), unsure: tally(), clearUnsure: tally(), clearWrong: tally(),
    timeWrong: tally(), timeUnsure: tally(), costPerPage: NaN, medianSeconds: NaN, slowSeconds: NaN, passes: false, errors: [] };
  const seconds: number[] = [];
  let cost = 0;
  for (const record of records) {
    const page = set.pages.find(p => p.id === record.page);
    const expected = truth.get(record.page)?.marks;
    if (!page || !expected || page.sha256 !== record.sha256) throw Error(`${record.page} is not the photo that was read`);
    if (!record.observations.length || record.content === null) out.failedPages++;
    const calls = [...record.calls, ...record.secondCalls];
    cost += calls.reduce((sum, c) => sum + (c.costUsd ?? 0), 0);
    if (record.content !== null) seconds.push(calls.reduce((sum, c) => sum + c.ms, 0) / 1000);
    const marks = marksOf(set, truth, [record]);
    page.items.forEach((item, n) => {
      const { clear, truth: want, mark, bad } = marks[n], got = record.observations[n];
      out.items++;
      add(out.unsure, mark === null);
      if (clear) add(out.clearUnsure, mark === null);
      if (want === "wrong") add(out.wrongAsRight, mark === "right");
      if (want === "right") add(out.rightAsWrong, mark === "wrong" || mark === "blank");
      if (want === null) add(out.guessedUnreadable, mark !== null);
      if (mark === null) return;
      add(out.wrongMarks, bad);
      if (clear) add(out.clearWrong, bad);
      if (want !== null) add(out.misreads, bad || values(got) !== values(expected[n]));
      if (bad) out.errors.push({ page: page.id, repeat: record.repeat, number: item.number, kind: item.kind, case: item.case, condition: page.condition, truth: `${want ?? "unreadable"} (${item.regions.map(r => r.text ?? "?").join(" | ")})`, read: seen(got), mark });
    });
    if (page.time) {
      const log = record.timeLog, blank = page.time.start === "", certain = !!log && log.state !== "unclear";
      add(out.timeUnsure, !certain);
      if (certain) add(out.timeWrong, blank ? log.state !== "blank" : log.state === "blank" || !timesAgree(log.start, page.time.start) || !timesAgree(log.finish, page.time.finish));
    }
  }
  out.costPerPage = cost / records.length;
  out.medianSeconds = percentile(seconds, 0.5);
  out.slowSeconds = percentile(seconds, 0.95);
  out.passes = out.failedPages === 0 && out.wrongMarks.of > 0 && out.wrongMarks.wrong * 100 <= out.wrongMarks.of && out.wrongAsRight.wrong === 0 && out.clearUnsure.wrong * 20 <= out.clearUnsure.of;
  return out;
}

const logFactorial = (n: number) => { let sum = 0; for (let i = 2; i <= n; i++) sum += Math.log(i); return sum; };
function atMost(k: number, n: number, p: number): number {
  if (p <= 0) return 1;
  if (p >= 1) return k >= n ? 1 : 0;
  let sum = 0;
  const whole = logFactorial(n);
  for (let i = 0; i <= k; i++) sum += Math.exp(whole - logFactorial(i) - logFactorial(n - i) + i * Math.log(p) + (n - i) * Math.log(1 - p));
  return Math.min(1, sum);
}
export function exactInterval({ wrong, of }: Tally): [number, number] {
  if (!of) return [0, 1];
  const solve = (goal: (p: number) => boolean) => { let low = 0, high = 1; for (let i = 0; i < 50; i++) { const p = (low + high) / 2; if (goal(p)) low = p; else high = p; } return low; };
  return [wrong === 0 ? 0 : solve(p => 1 - atMost(wrong - 1, of, p) < 0.025), wrong === of ? 1 : solve(p => atMost(wrong, of, p) > 0.025)];
}

export function differenceInterval(candidate: readonly Mark[], baseline: readonly Mark[], random: () => number, rounds = 4000): [number, number] {
  const pages = [...new Set(candidate.map(m => m.key.split("#")[0]))];
  const tally = (marks: readonly Mark[]) => new Map(pages.map(page => { const mine = marks.filter(m => m.key.startsWith(`${page}#`) && m.mark !== null); return [page, [mine.filter(m => m.bad).length, mine.length]]; }));
  const a = tally(candidate), b = tally(baseline), rates: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const sums = [0, 0, 0, 0];
    for (let n = 0; n < pages.length; n++) {
      const page = pages[Math.floor(random() * pages.length)], [x, y] = [a.get(page)!, b.get(page)!];
      sums[0] += x[0]; sums[1] += x[1]; sums[2] += y[0]; sums[3] += y[1];
    }
    rates.push(sums[0] / Math.max(1, sums[1]) - sums[2] / Math.max(1, sums[3]));
  }
  return [percentile(rates, 0.025), percentile(rates, 0.975)];
}

export interface Paired { both: number; onlyCandidate: number; onlyBaseline: number; pairs: number; p: number }
export function paired(candidate: readonly Mark[], baseline: readonly Mark[], bad: (m: Mark) => boolean = m => m.bad): Paired {
  const other = new Map(baseline.map(m => [m.key, m]));
  const out = { both: 0, onlyCandidate: 0, onlyBaseline: 0, pairs: 0 };
  for (const mine of candidate) {
    const theirs = other.get(mine.key);
    if (!theirs) continue;
    out.pairs++;
    if (bad(mine) && bad(theirs)) out.both++;
    else if (bad(mine)) out.onlyCandidate++;
    else if (bad(theirs)) out.onlyBaseline++;
  }
  const split = out.onlyCandidate + out.onlyBaseline;
  return { ...out, p: split ? Math.min(1, 2 * atMost(Math.min(out.onlyCandidate, out.onlyBaseline), split, 0.5)) : 1 };
}
