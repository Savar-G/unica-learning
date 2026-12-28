import { asSaid } from "@/lib/maya-live-line";
import type { LiveCheck, Spot } from "@/lib/maya-live-math";
import { placed, readMarks, readSaid, swapsOf, type Said, type Swap, type TalkMarks } from "@/lib/maya-live-talk";
import type { MayaTrace, TraceTurn } from "@/lib/maya-trace";

export const LIVE_EVENTS = [
  "reply", "stop", "heard", "unheard", "check_in", "wrong_math", "unread_math", "repeat", "stuck", "drawing", "right", "wrong_answer",
  "fresh_offered", "fresh_right", "fresh_wrong", "safety", "unsafe", "reader_failed", "left", "rejoined", "model_error", "closing",
] as const;
export type LiveEventKind = (typeof LIVE_EVENTS)[number];

export interface LiveEvent {
  at: number;
  kind: LiveEventKind;
  ms?: number;
  text?: string;
}

export interface LiveReport {
  v: 1;
  model: string;
  voice: string;
  checker: string | null;
  events: LiveEvent[];
  dropped: number;
  sentences?: number;
  unchecked?: string[];
  uncheckedAt?: number[];
  uncheckedSaid?: (Said | null)[];
  held?: { text: string; from: number; to?: number }[];
  marks?: TalkMarks;
  swaps?: Swap[];
  cuts?: string[];
  dashes?: Record<string, string>;
  checking?: { spot: Spot; review: LiveCheck }[];
  fresh?: { helped: boolean; tried: boolean; right: boolean; at?: number };
}

export const MAX_LIVE_EVENTS = 400;
export const newLiveReport = (model: string, voice: string, checker: string | null): LiveReport => ({ v: 1, model, voice, checker, events: [], dropped: 0 });
export function withSwaps(report: LiveReport): LiveReport {
  const swaps = report.marks && !report.swaps ? swapsOf(report.marks.child, report.marks.maya) : [];
  return swaps.length ? { ...report, swaps } : report;
}

export interface LiveSummary {
  calls: number;
  seconds: number;
  childTurns: number;
  mayaTurns: number;
  replyMedianMs: number | null;
  replyP95Ms: number | null;
  stopP95Ms: number | null;
  wordsP95Ms: number | null;
  replies: number;
  stops: number;
  sentences: number;
  counts: Record<LiveEventKind, number>;
  solved: number;
  independent: number;
  technical: number;
  reasons: Record<string, number>;
}

export function spread(values: readonly number[]): { median: number | null; p95: number | null } {
  if (!values.length) return { median: null, p95: null };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return { median: Math.round((sorted[mid] + sorted[sorted.length - 1 - mid]) / 2), p95: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]) };
}

export type LiveCallTrace = Pick<MayaTrace, "live" | "outcome" | "startedAt" | "endedAt"> & { turns?: MayaTrace["turns"]; lines?: { childTurns: number; mayaTurns: number } | null };

export function readLiveReport(raw: unknown): LiveReport | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Partial<LiveReport>;
  if (r.v !== 1 || typeof r.model !== "string" || typeof r.voice !== "string" || !Array.isArray(r.events)) return null;
  const events = r.events.filter((e): e is LiveEvent => typeof e === "object" && e !== null && Number.isFinite(e.at) && LIVE_EVENTS.includes(e.kind) &&
    (e.ms === undefined || Number.isFinite(e.ms)) && (e.text === undefined || typeof e.text === "string"));
  const owed = Array.isArray(r.unchecked) ? r.unchecked.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  const checking = Array.isArray(r.checking) ? r.checking.filter((x) => typeof x?.review?.sentence === "string" && placed(x)) : [];
  const held = Array.isArray(r.held) ? r.held.filter((x) => typeof x?.text === "string" && Number.isFinite(x.from)) : [];
  const marks = readMarks(r.marks);
  const swaps = Array.isArray(r.swaps) ? r.swaps.filter((x) => placed(x) && Number.isSafeInteger(x.turn)) : [];
  const dashes = Object.entries(typeof r.dashes === "object" && r.dashes !== null ? r.dashes : {}).filter(([, x]) => typeof x === "string");
  const cuts = Array.isArray(r.cuts) ? r.cuts.filter((x) => typeof x === "string") : [];
  const timed = Array.isArray(r.uncheckedSaid) && r.uncheckedSaid.length === owed.length ? r.uncheckedSaid.map(readSaid) : null;
  const spots = Array.isArray(r.uncheckedAt) && r.uncheckedAt.length === owed.length && r.uncheckedAt.every((x) => Number.isSafeInteger(x) && x >= 0) ? r.uncheckedAt : null;
  return { v: 1, model: r.model, voice: r.voice, checker: typeof r.checker === "string" ? r.checker : null, events, dropped: Number.isSafeInteger(r.dropped) ? r.dropped! : 0, ...(Number.isSafeInteger(r.sentences) ? { sentences: r.sentences! } : {}), ...(owed.length ? { unchecked: owed, ...(spots ? { uncheckedAt: spots } : {}), ...(timed ? { uncheckedSaid: timed } : {}) } : {}), ...(checking.length ? { checking } : {}), ...(held.length ? { held } : {}), ...(marks ? { marks } : {}), ...(swaps.length ? { swaps } : {}), ...(cuts.length ? { cuts } : {}), ...(dashes.length ? { dashes: Object.fromEntries(dashes) } : {}), ...(r.fresh && typeof r.fresh === "object" ? { fresh: r.fresh } : {}) };
}

const said = (turns: readonly TraceTurn[]) => turns.flatMap((t) => (t.kind === "maya" && t.output ? [t.output.say] : []));

export function liveSummary(calls: readonly LiveCallTrace[]): LiveSummary {
  const counts = Object.fromEntries(LIVE_EVENTS.map((k) => [k, 0])) as Record<LiveEventKind, number>;
  const reply: number[] = [];
  const stop: number[] = [];
  const words: number[] = [];
  const reasons: Record<string, number> = {};
  const total = { calls: 0, seconds: 0, childTurns: 0, mayaTurns: 0, sentences: 0, solved: 0, independent: 0, technical: 0 };
  for (const call of calls) {
    const report = readLiveReport(call.live);
    if (!report) continue;
    total.calls++;
    if (call.startedAt && call.endedAt) total.seconds += Math.max(0, Math.round((Date.parse(call.endedAt) - Date.parse(call.startedAt)) / 1000));
    const spoken = said(call.turns ?? []);
    total.childTurns += call.lines?.childTurns ?? (call.turns ?? []).filter((t) => t.kind === "child").length;
    total.mayaTurns += call.lines?.mayaTurns ?? spoken.length;
    total.sentences += report.sentences ?? spoken.reduce((n, x) => n + x.length, 0);
    for (const e of report.events) {
      counts[e.kind]++;
      if (e.ms !== undefined && e.kind === "reply") reply.push(e.ms);
      if (e.ms !== undefined && e.kind === "stop") stop.push(e.ms);
      if (e.ms !== undefined && e.kind === "heard") words.push(e.ms);
    }
    counts.unread_math += (report.checking?.length ?? 0) + (report.held?.length ?? 0);
    const reason = call.outcome?.reason ?? "open";
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    if (reason === "solved") total.solved++;
    if (reason === "solved" && call.outcome?.assistance === "independent") total.independent++;
    if (reason === "technical_issue") total.technical++;
  }
  const replies = spread(reply);
  return { ...total, replyMedianMs: replies.median, replyP95Ms: replies.p95, stopP95Ms: spread(stop).p95, wordsP95Ms: spread(words).p95, replies: reply.length, stops: stop.length, counts, reasons };
}

export type FreshCall = LiveCallTrace & { childId?: string; questionHash?: string | null };

export interface FreshTries {
  helped: number;
  offered: number;
  right: number;
  wrong: number;
  assisted: number;
  unclear: number;
  silent: number;
  again: number;
  unhelped: number;
}

export function freshTries(calls: readonly FreshCall[]): FreshTries {
  const n: FreshTries = { helped: 0, offered: 0, right: 0, wrong: 0, assisted: 0, unclear: 0, silent: 0, again: 0, unhelped: 0 };
  const startOf = (call: FreshCall) => Date.parse(call.startedAt ?? "") || 0;
  const seen = new Set<string>();
  for (const call of [...calls].sort((a, b) => startOf(a) - startOf(b))) {
    const key = call.childId && call.questionHash && call.startedAt ? `${call.childId} ${call.questionHash}` : null;
    const again = key !== null && seen.has(key);
    if (key) seen.add(key);
    const report = readLiveReport(call.live);
    if (!report) continue;
    const { fresh } = report;
    const kinds = new Set(report.events.map((e) => e.kind));
    const offered = !!fresh || kinds.has("fresh_offered");
    const helped = !!call.outcome && call.outcome.assistance !== "independent";
    if (!offered && !(helped && call.outcome?.reason === "solved")) continue;
    if (!helped) { n.unhelped++; continue; }
    if (again) { n.again++; continue; }
    n.helped++;
    if (!offered) continue;
    n.offered++;
    if (kinds.has("fresh_right")) n.right++;
    else if (kinds.has("fresh_wrong")) n.wrong++;
    else if (fresh?.tried === false) n.silent++;
    else if (fresh?.helped === true) n.assisted++;
    else n.unclear++;
  }
  return n;
}

export const LIVE_GOALS = { replyMedianMs: 800, replyP95Ms: 1500, stopP95Ms: 200, wordsP95Ms: 3000, repeatsPer100: 5 } as const;

const TROUBLE: Partial<Record<LiveEventKind, number>> = { safety: 20, unsafe: 10, wrong_math: 8, model_error: 5, reader_failed: 15, fresh_wrong: 3, repeat: 2, unheard: 2, stuck: 1 };

export interface LiveCallTrouble { id: string; score: number; kinds: LiveEventKind[] }

export function callsToRead(calls: readonly { id: string; live?: unknown }[], limit = 5): LiveCallTrouble[] {
  return calls.map(({ id, live }) => {
    const report = readLiveReport(live);
    const kinds = [...(report?.events ?? []).map((e) => e.kind), ...(report?.unchecked ?? []).map(() => "reader_failed" as const)].filter((k) => TROUBLE[k] !== undefined);
    return { id, score: kinds.reduce((n, k) => n + TROUBLE[k]!, 0), kinds: [...new Set(kinds)].sort((a, b) => TROUBLE[b]! - TROUBLE[a]!) };
  }).filter((x) => x.score > 1).sort((a, b) => b.score - a.score).slice(0, limit);
}

export interface LiveView {
  model: string;
  voice: string;
  checker: string | null;
  summary: LiveSummary;
  moments: LiveEvent[];
  dropped: number;
}

export function liveView(trace: LiveCallTrace, late: readonly string[] = []): LiveView | null {
  const report = readLiveReport(trace.live) ?? (late.length ? newLiveReport("not saved", "", null) : null);
  if (!report) return null;
  const { model, voice, checker, dropped, events } = report;
  const from = trace.startedAt ? Date.parse(trace.startedAt) : events[0]?.at ?? 0;
  const last = events.at(-1)?.at ?? from;
  const owed = [
    ...[...(report.unchecked ?? []), ...late].map((text): LiveEvent => ({ at: last, kind: "reader_failed", text })),
    ...[...(report.checking ?? []).map((x) => asSaid(x.review.sentence)), ...(report.held ?? []).map((x) => x.text)].map((text): LiveEvent => ({ at: last, kind: "unread_math", text })),
  ];
  return { model, voice, checker, dropped, summary: liveSummary([trace]), moments: [...events, ...owed].filter((e) => e.kind !== "reply" && e.kind !== "stop" && e.kind !== "heard" && e.kind !== "drawing").map((e) => ({ ...e, at: Math.max(0, e.at - from) })) };
}

export function liveNumbers(call: LiveCallTrace): Record<string, number> {
  const s = liveSummary([call]);
  const optional = { replyMedianMs: s.replyMedianMs, replyP95Ms: s.replyP95Ms, stopP95Ms: s.stopP95Ms, wordsP95Ms: s.wordsP95Ms };
  return {
    seconds: s.seconds, childTurns: s.childTurns, mayaTurns: s.mayaTurns,
    ...Object.fromEntries(Object.entries(optional).filter((x): x is [string, number] => x[1] !== null)),
    wrongMath: s.counts.wrong_math, uncheckedMath: s.counts.unread_math, repeats: s.counts.repeat, stuck: s.counts.stuck, unheard: s.counts.unheard, checkIns: s.counts.check_in,
    drawings: s.counts.drawing, solved: s.solved, independent: s.independent, freshOffered: s.counts.fresh_offered, freshRight: s.counts.fresh_right, modelErrors: s.counts.model_error, readerFailed: s.counts.reader_failed, rejoins: s.counts.rejoined,
  };
}
