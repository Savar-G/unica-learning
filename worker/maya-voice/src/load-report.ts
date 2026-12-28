import { LIVE_GOALS } from "@/lib/maya-live-report";
import type { Check, Open, Piece, Seen } from "./load-watch";

export const TAIL_SAMPLES = 20;
const BUSY_MS = 250;
const UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SIGNS: Record<string, string[]> = { "+": ["plus"], "=": ["is"] };

export interface SaidLine { text: string; from: number; to: number; replyMs: number | null; noReply: boolean }

export interface LoadCall extends Seen {
  name: string;
  planned: number;
  said: SaidLine[];
  error: string | null;
  cancelled: boolean;
  unchecked: string[] | null;
  reason: string | null;
}

export interface LoadBatch { level: number; round: number; calls: LoadCall[]; lagMs: number }
export interface Skipped { level: number; round: number }

export interface LineResult {
  call: string;
  text: string;
  last: boolean;
  loaded: boolean;
  words: number;
  missing: number;
  never: boolean;
  arrivedMs: number | null;
  checkedMs: number | null;
  checked: boolean;
  replyMs: number | null;
  noReply: boolean;
}

export interface Timing { n: number; median: number | null; p95: number | null; slowest: number | null }

export interface LevelReport {
  level: number;
  rounds: number;
  skipped: number;
  atLoad: number;
  peak: number;
  loadSeconds: number;
  lines: number;
  timed: { of: number; replyOf: number; reply: Timing; arrived: Timing; checked: Timing };
  belowLoad: { lines: number; slowestArrivedMs: number | null };
  late: number;
  noReply: number;
  neverArrived: number;
  endingMissing: number;
  innerMissing: number;
  notChecked: number;
  words: { said: number; missing: number };
  lastWords: { expected: number; arrived: number; checked: number };
  uncheckedAtEnd: number;
  failures: string[];
  restarts: number;
  voiceErrors: number;
  lagMs: number;
  verdict: "problems" | "not tested" | "no problems seen";
  why: string[];
}

const numberWords = (digits: string): string[] => {
  const n = Number(digits);
  if (digits.length > 3 || String(n) !== digits) return [...digits].map((d) => UNITS[Number(d)]);
  if (n < 20) return [UNITS[n]];
  if (n < 100) return [TENS[Math.floor(n / 10) - 2], ...(n % 10 ? [UNITS[n % 10]] : [])];
  return [UNITS[Math.floor(n / 100)], "hundred", ...(n % 100 ? numberWords(String(n % 100)) : [])];
};

interface Token { words: string[]; end: number }
const tokens = (text: string): Token[] => Array.from(text.toLowerCase().matchAll(/\d+|[+=]|[\p{L}]+(?:['’]\p{L}+)*/gu), (found) => {
  const [raw] = found;
  return { words: /^\d/.test(raw) ? numberWords(raw) : SIGNS[raw] ?? [raw.replace(/['’]/g, "")], end: found.index + raw.length };
});

export const wordsOf = (text: string): string[] => tokens(text).flatMap((x) => x.words);

interface Heard<T> { word: string; at: number; from: T }

export function heardWords(pieces: readonly Piece[]): Heard<Piece>[] {
  let text = "";
  const ends = pieces.map((piece) => (text += `${piece.apart && text ? " " : ""}${piece.text}`).length);
  return tokens(text).flatMap(({ words, end }) => {
    const from = pieces[ends.findIndex((x) => x >= end)];
    return words.map((word) => ({ word, at: from.at, from }));
  });
}

export function settledChecks(checks: readonly Check[]): Check[] {
  const taken = new Set<Check>();
  return checks.flatMap((check, i) => {
    if (taken.has(check)) return [];
    let last = check;
    for (const next of checks.slice(i + 1)) {
      if (last.ok) break;
      if (next.child !== check.child || taken.has(next)) continue;
      taken.add(next);
      last = next;
    }
    return [{ ...last, at: check.at }];
  });
}

export function matched<T>(script: readonly { word: string; after: number }[], heard: readonly Heard<T>[]): (Heard<T> | null)[] {
  const width = heard.length + 1;
  const best = new Float64Array((script.length + 1) * width);
  const pair = new Float64Array(best.length).fill(-Infinity);
  for (let i = 1; i <= script.length; i++) {
    for (let j = 1; j < width; j++) {
      const at = i * width + j, before = at - width - 1;
      if (script[i - 1].word === heard[j - 1].word && heard[j - 1].at >= script[i - 1].after) pair[at] = Math.max(best[before] + 2, pair[before] + 3);
      best[at] = Math.max(pair[at], best[at - 1], best[at - width]);
    }
  }
  const out: (Heard<T> | null)[] = script.map(() => null);
  let i = script.length, j = heard.length, joined = false;
  while (i > 0 && j > 0) {
    const at = i * width + j;
    if (!joined && best[at - 1] === best[at]) { j--; continue; }
    if (!joined && best[at - width] === best[at]) { i--; continue; }
    out[i - 1] = heard[j - 1];
    joined = pair[at] === pair[at - width - 1] + 3;
    i--;
    j--;
  }
  return out;
}

const covers = (open: readonly Open[], from: number, to: number) => open.some((x) => x.from <= from && (x.to ?? Infinity) >= to);

export function overlap(calls: readonly { open: readonly Open[] }[]): { peak: number; fullMs: number } {
  const marks = [...new Set(calls.flatMap((c) => c.open.flatMap((x) => [x.from, x.to ?? x.from])))].sort((a, b) => a - b);
  let peak = 0, fullMs = 0;
  for (const [i, from] of marks.slice(0, -1).entries()) {
    const to = marks[i + 1];
    const open = calls.filter((c) => covers(c.open, from, to)).length;
    peak = Math.max(peak, open);
    if (open === calls.length) fullMs += to - from;
  }
  return { peak, fullMs };
}

export function lineResults(batch: LoadBatch): LineResult[] {
  return batch.calls.flatMap((call) => {
    const script = call.said.flatMap((line, i) => wordsOf(line.text).map((word) => ({ word, line: i, after: line.from })));
    const heard = matched(script, heardWords(call.pieces));
    const read = matched(script, settledChecks(call.checks).flatMap((check) => wordsOf(check.child).map((word) => ({ word, at: check.at, from: check }))));
    return call.said.map((line, i): LineResult => {
      const mine = script.flatMap((x, at) => (x.line === i ? [at] : []));
      const got = mine.map((at) => heard[at]), checks = mine.map((at) => read[at]);
      const enough = (found: readonly unknown[]) => found.filter(Boolean).length * 2 >= found.length;
      const missing = got.filter((x) => !x).length;
      const never = !enough(got);
      const ending = never ? null : got.at(-1)!;
      const checked = !never && enough(checks) && !!checks[got.findLastIndex(Boolean)] && checks.every((x) => !x || x.from.ok);
      return {
        call: call.name, text: line.text, last: i === call.planned - 1, loaded: batch.calls.every((c) => covers(c.open, line.from, line.to)),
        words: mine.length, missing, never,
        arrivedMs: ending && Math.max(...got.flatMap((x) => (x ? [x.at] : []))) - line.to,
        checkedMs: checked && ending ? Math.max(...checks.flatMap((x) => (x ? [x.from.done!] : []))) - line.to : null,
        checked, replyMs: line.replyMs, noReply: line.noReply,
      };
    });
  });
}

export function timing(values: readonly (number | null)[]): Timing {
  const sorted = values.filter((x) => x !== null).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return { n, median: null, p95: null, slowest: null };
  const mid = Math.floor(n / 2);
  return { n, median: Math.round((sorted[mid] + sorted[n - 1 - mid]) / 2), p95: n < TAIL_SAMPLES ? null : Math.round(sorted[Math.ceil(n * 0.95) - 1]), slowest: Math.round(sorted[n - 1]) };
}

export function failureOf(call: LoadCall): string | null {
  if (call.cancelled) return null;
  if (call.error) return call.error;
  if (!call.open.length) return "the voice line never opened";
  if (call.said.length < call.planned) return `the call ended after ${call.said.length} of ${call.planned} lines`;
  if (call.unchecked === null) return "the call left no report";
  return call.reason === "technical_issue" ? "the call ended as a technical problem" : null;
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const seconds = (ms: number | null) => (ms === null ? "not measured" : `${(ms / 1000).toFixed(1)} s`);

export function levelReport(level: number, batches: readonly LoadBatch[], skipped = 0): LevelReport {
  const mine = batches.filter((b) => b.level === level);
  const calls = mine.flatMap((b) => b.calls);
  const overlaps = mine.map((b) => overlap(b.calls));
  const lines = mine.flatMap(lineResults);
  const loaded = lines.filter((x) => x.loaded), below = lines.filter((x) => !x.loaded);
  const lastLines = lines.filter((x) => x.last);
  const failures = calls.flatMap((c) => { const why = failureOf(c); return why ? [`${c.name}: ${why}`] : []; });
  const count = (test: (x: LineResult) => boolean) => lines.filter(test).length;
  const sum = (of: (c: LoadCall) => number) => calls.reduce((n, c) => n + of(c), 0);
  const report = {
    level, rounds: mine.length, skipped,
    atLoad: mine.filter((_, i) => overlaps[i].peak === level).length, peak: Math.max(0, ...overlaps.map((x) => x.peak)), loadSeconds: Math.round(overlaps.reduce((ms, x) => ms + x.fullMs, 0) / 1000),
    lines: lines.length,
    timed: { of: loaded.length, replyOf: loaded.filter((x) => !x.last).length, reply: timing(loaded.map((x) => x.replyMs)), arrived: timing(loaded.map((x) => x.arrivedMs)), checked: timing(loaded.map((x) => x.checkedMs)) },
    belowLoad: { lines: below.length, slowestArrivedMs: timing(below.map((x) => x.arrivedMs)).slowest },
    late: count((x) => x.arrivedMs !== null && x.arrivedMs > LIVE_GOALS.wordsP95Ms), noReply: count((x) => x.noReply), neverArrived: count((x) => x.never), endingMissing: count((x) => !x.never && x.arrivedMs === null), innerMissing: count((x) => !x.never && x.missing > (x.arrivedMs === null ? 1 : 0)), notChecked: count((x) => !x.never && !x.checked),
    words: { said: lines.reduce((n, x) => n + x.words, 0), missing: lines.reduce((n, x) => n + x.missing, 0) },
    lastWords: { expected: calls.filter((c) => !c.cancelled).length, arrived: lastLines.filter((x) => x.arrivedMs !== null).length, checked: lastLines.filter((x) => x.arrivedMs !== null && x.checked).length },
    uncheckedAtEnd: sum((c) => c.unchecked?.length ?? 0), failures, restarts: sum((c) => Math.max(0, c.open.length - 1)), voiceErrors: sum((c) => c.errors.length), lagMs: Math.round(Math.max(0, ...mine.map((b) => b.lagMs))),
  };
  const why = [
    ...failures,
    ...(report.late ? [`${many(report.late, "line")} reached safety more than ${LIVE_GOALS.wordsP95Ms / 1000} s after the child stopped`] : []),
    ...(report.neverArrived ? [`${many(report.neverArrived, "line")} never arrived as words`] : []),
    ...(report.endingMissing ? [`the last word of ${many(report.endingMissing, "line")} was missing or misheard`] : []),
    ...(report.innerMissing ? [`${many(report.innerMissing, "line")} arrived with an earlier word missing or misheard`] : []),
    ...(report.noReply ? [`${many(report.noReply, "line")} got no sound from Maya in time`] : []),
    ...(report.notChecked ? [`${many(report.notChecked, "line")} arrived but had no finished safety check that matches`] : []),
    ...(report.uncheckedAtEnd ? [`${many(report.uncheckedAtEnd, "line")} still unchecked when the call ended`] : []),
    ...(report.restarts ? [`the voice line opened again ${many(report.restarts, "time")}`] : []),
    ...(report.voiceErrors ? [`${many(report.voiceErrors, "voice service error")}`] : []),
  ];
  const apart = mine.filter((b) => b.calls.some((c) => c.cancelled)).length;
  const untested = [
    ...(skipped ? [`${many(skipped, "round")} not run`] : []),
    ...(apart ? [`${many(apart, "round")} did not start together`] : []),
    ...(report.atLoad < mine.length ? [`${report.atLoad} of ${many(mine.length, "round")} had ${level} open at once`] : []),
    ...(loaded.length ? [] : ["no line was said with all calls open"]),
  ];
  return { ...report, verdict: why.length ? "problems" : untested.length ? "not tested" : "no problems seen", why: [...why, ...untested] };
}

export interface LoadReport { room: boolean; on: "openai" | "livekit"; startedAt: string; rounds: number; levels: LevelReport[] }

export function loadReport(batches: readonly LoadBatch[], skipped: readonly Skipped[], about: Pick<LoadReport, "room" | "on" | "startedAt" | "rounds">): LoadReport {
  const levels = [...new Set([...batches, ...skipped].map((x) => x.level))].sort((a, b) => a - b);
  return { ...about, levels: levels.map((level) => levelReport(level, batches, skipped.filter((x) => x.level === level).length)) };
}

export const couldBe = (n: number): number => Math.ceil((1 - 0.05 ** (1 / n)) * 100);

export function reading({ levels, on, room }: LoadReport): string[] {
  const bad = levels.find((x) => x.verdict === "problems");
  const clean = levels.filter((x) => x.verdict === "no problems seen" && (!bad || x.level < bad.level)).at(-1);
  const busy = levels.filter((x) => x.lagMs > BUSY_MS);
  return [
    ...(bad ? [bad.level === 1 ? "One call alone had problems, so this run cannot say what more calls add." : `Problems showed at ${bad.level} at once.`] : []),
    ...(clean ? [`At ${clean.level} at once, ${many(clean.timed.arrived.n, "line")} had no problem. Even so, up to ${couldBe(clean.timed.arrived.n)} in 100 such lines could still go wrong.`] : []),
    "This is not a safe number of families. Do not set a limit from it without many more rounds, at different times of day, on the plan that families use.",
    on === "openai" ? "The voice ran on OpenAI directly, so this says nothing about LiveKit's limits." : "The voice ran on this LiveKit project's plan. Real calls at the same time share its limits.",
    room ? "Every call ran on this computer, not on the worker that families use." : "No room or family worker was used. Add --room to include a LiveKit room.",
    ...(busy.length ? [`This computer stalled for up to ${seconds(Math.max(...busy.map((x) => x.lagMs)))} at ${busy.map((x) => x.level).join(", ")} at once, so part of the delay can be its own.`] : []),
  ];
}

const cell = (x: Timing, of: number) => (x.n ? `${seconds(x.median)} / ${x.p95 === null ? "too few" : seconds(x.p95)} / ${seconds(x.slowest)} (${x.n} of ${of})` : "not measured");

export function loadText(report: LoadReport): string {
  const rows = report.levels.map((x) => `| ${x.level} | ${x.peak} (${x.loadSeconds} s) | ${cell(x.timed.reply, x.timed.replyOf)} | ${cell(x.timed.arrived, x.timed.of)} | ${cell(x.timed.checked, x.timed.of)} | ${x.lastWords.arrived} / ${x.lastWords.checked} of ${x.lastWords.expected} | ${x.verdict} |`);
  const notes = report.levels.flatMap((x) => [
    `**${x.level} at once:** ${x.why.length ? x.why.join("; ") : "nothing to report"}.${x.words.said ? ` ${x.words.missing} of ${many(x.words.said, "word")} missing or misheard.` : ""}${x.belowLoad.lines ? ` ${many(x.belowLoad.lines, "line")} said with fewer calls open, not in the times above; slowest words ${seconds(x.belowLoad.slowestArrivedMs)}.` : ""}`,
    "",
  ]);
  return [
    "# Maya: calls at the same time", "",
    `${report.startedAt}, ${report.on === "openai" ? "OpenAI" : "LiveKit"} voice, ${report.room ? "in rooms" : "no room"}, ${many(report.rounds, "round")}. Made-up speech only.`, "",
    `Times count from the end of the child's line: typical / 19 in 20 are faster / slowest (lines timed). The second number needs ${TAIL_SAMPLES} lines.`, "",
    "| Asked | Really open at once | Maya's first sound | Words reach safety | Safety check done | Last words arrived / checked | Result |", "|---|---|---|---|---|---|---|", ...rows, "",
    ...notes, "## How to read this", "", ...reading(report).map((x) => `- ${x}`), "",
  ].join("\n");
}
