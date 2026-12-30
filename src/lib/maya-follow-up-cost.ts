import { isDeepStrictEqual } from "node:util";
import type { CallFlag } from "@/lib/maya-call";
import { concept } from "@/lib/maya-concept";
import { freshTries, readLiveReport, type FreshCall } from "@/lib/maya-live-report";
import type { Channel, Evidence } from "@/lib/maya-memory";
import { learningKey, measureLearning, type FollowUp } from "@/lib/maya-outcomes";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { MICROS_PER_CAD, type SpendWhat } from "@/lib/maya-spend";
import type { VoiceEngine } from "@/lib/maya-voice";
import { workedSteps, type Operation, type QuestionPackage } from "@/lib/question-package";

export type CostedCall = Omit<FreshCall, "childId"> & { id: string; childId: string; channel: Channel; model: string; promptVersion: string; pkg: QuestionPackage; engine?: VoiceEngine | null; flag?: CallFlag | null };
export type CostRow = { id: string; callId: string | null; what: SpendWhat | "human_review"; micros: number | null };
export interface CostInput { calls: CostedCall[]; evidence: (Evidence & { childId: string })[]; costs: CostRow[] }

type Access = "solved" | "stopped" | "technical" | "unavailable" | "open";
type Money = { micros: number; gaps: number };
export interface CostGroup {
  title: string;
  calls: number;
  access: Record<Access, number>;
  next: Record<FollowUp, number>;
  ai: Money;
  review: Money;
  perAloneMicros: number | null;
}
export interface CostReport {
  groups: CostGroup[];
  sameCallRight: number;
  leftOut: { calls: number; lessons: number; costs: number; micros: number };
}

function unique<T extends { id: string }>(rows: readonly T[], what: string, ids: readonly (keyof T)[] = ["id"]): Map<string, T> {
  const kept = new Map<string, T>();
  for (const row of rows) {
    if (ids.some((key) => { const id: unknown = row[key]; return typeof id !== "string" || !id.trim(); })) throw new Error(`Each ${what} needs its IDs filled in.`);
    const old = kept.get(row.id);
    if (old && !isDeepStrictEqual(old, row)) throw new Error(`Two copies of one ${what} disagree.`);
    kept.set(row.id, row);
  }
  return kept;
}

function accessOf({ startedAt, outcome }: CostedCall): Access {
  if (!startedAt) return "unavailable";
  if (!outcome) return "open";
  return outcome.reason === "solved" ? "solved" : outcome.reason === "technical_issue" ? "technical" : "stopped";
}

function addCost(money: Money, rows: readonly CostRow[], needs: readonly CostRow["what"][]) {
  for (const row of rows) money.micros += row.micros ?? 0;
  if (!needs.every((what) => rows.some((r) => r.what === what)) || rows.some((r) => r.micros === null)) money.gaps++;
}

function aiNeeds({ channel, engine, live }: CostedCall): SpendWhat[] {
  if (channel === "chat") return ["model"];
  return (engine ? engine === "live" : readLiveReport(live)) ? ["speech_to_text"] : ["speech_to_text", "model", "voice"];
}

function easierSeen({ childId, pkg }: Pick<CostedCall, "childId" | "pkg">, at: number) {
  const operation = pkg.easierExample?.operation;
  return operation && Number.isFinite(at) && !isDeepStrictEqual(operation, pkg.operation) ? [{ childId, operation, at }] : [];
}

const exampleStep = ({ turns }: CostedCall) => turns?.find((t) => t.kind === "maya" && t.output?.act === "example_step");

function timeIn({ startedAt, endedAt }: CostedCall, at: number) {
  const start = Date.parse(startedAt ?? "");
  return at <= (endedAt ? Date.parse(endedAt) : Infinity) ? Math.max(start, at) : start;
}

function easierOffer(call: CostedCall) {
  const { live, startedAt, outcome } = call;
  const report = readLiveReport(live);
  const event = report?.events.find((e) => e.kind === "fresh_offered");
  const step = exampleStep(call);
  const start = Date.parse(startedAt ?? "");
  const offered = event || report?.fresh || (!step && outcome?.assistance === "worked_example");
  return [...(offered ? easierSeen(call, event ? timeIn(call, event.at) : start) : []), ...(step ? easierSeen(call, Number.isFinite(start) ? timeIn(call, step.at) : step.at) : [])];
}

function easierWorked(row: CostInput["evidence"][number], call?: CostedCall) {
  if (!row.turns.some((t) => t.move === "example" || t.help === "worked_example")) return [];
  if (call?.childId !== row.childId) return easierSeen(row, row.at);
  const step = call.channel === row.channel && isDeepStrictEqual(call.pkg, row.pkg) ? exampleStep(call) : undefined;
  const shown = timeIn(call, step && step.at <= row.at ? step.at : NaN);
  return easierSeen(row, Math.min(row.at, shown || row.at));
}

const flagged = ({ flag, outcome }: CostedCall) => !!(flag || outcome?.safetyFlag || outcome?.safetySeverity);

function teaches(call: CostedCall): boolean {
  const { startedAt, endedAt, outcome, lines } = call;
  return !!outcome && ["solved", "child_stopped", "maya_closed", "time_limit"].includes(outcome.reason) &&
    !flagged(call) && !outcome.mishearing?.corrections &&
    (lines?.childTurns === undefined || (Number.isSafeInteger(lines.childTurns) && lines.childTurns > 0)) &&
    Date.parse(startedAt ?? "") <= Date.parse(endedAt ?? "");
}

function matches(row: CostInput["evidence"][number], call?: CostedCall): boolean {
  return !!call && call.childId === row.childId && call.channel === row.channel && isDeepStrictEqual(call.pkg, row.pkg) && teaches(call) &&
    Date.parse(call.startedAt ?? "") <= row.at && row.at <= Date.parse(call.endedAt ?? "") &&
    (row.result !== "independent" || call.outcome?.assistance === "independent");
}

export function followUpCost(input: CostInput): CostReport {
  const calls = unique(input.calls, "call", ["id", "childId"]);
  const costs = [...unique(input.costs, "cost record").values()];
  if (costs.some((c) => c.micros !== null && !(Number.isSafeInteger(c.micros) && c.micros >= 0))) throw new Error("A cost must be whole micro-dollars (CAD), or null when it is not known.");
  const evidence = [...unique(input.evidence, "lesson", ["id", "childId"]).values()];
  if (evidence.some((e) => !Number.isFinite(e.at))) throw new Error("A lesson needs a time that can be read.");
  const leftOut = { calls: 0, lessons: 0, costs: 0, micros: 0 };
  const byCall = Map.groupBy(costs, (c) => (c.callId !== null && calls.has(c.callId) ? c.callId : null));
  const leave = (rows: readonly CostRow[]) => { for (const r of rows) leftOut.micros += r.micros ?? 0; };
  const loose = byCall.get(null) ?? [];
  leftOut.costs = loose.length;
  leave(loose);

  const groups = new Map<string, CostGroup>();
  const groupOf = new Map<string, CostGroup>();
  for (const call of calls.values()) {
    const rows = byCall.get(call.id) ?? [];
    const skill = learningKey(call.pkg);
    if (!skill) {
      leftOut.calls++;
      leave(rows);
      continue;
    }
    const key = JSON.stringify([skill, call.channel, call.model, call.promptVersion]);
    const { standard, skills } = call.pkg.skill;
    const group: CostGroup = groups.get(key) ?? {
      title: `${concept(call.pkg)!.title} (${standard}, ${[...skills].sort().join(" + ")}, difficulty ${call.pkg.difficulty}), ${call.channel}, ${call.model}, prompt ${call.promptVersion}`,
      calls: 0, access: { solved: 0, stopped: 0, technical: 0, unavailable: 0, open: 0 }, next: { alone: 0, right: 0, missed: 0, unknown: 0, none: 0 },
      ai: { micros: 0, gaps: 0 }, review: { micros: 0, gaps: 0 }, perAloneMicros: null,
    };
    groups.set(key, group);
    groupOf.set(call.id, group);
    group.calls++;
    group.access[accessOf(call)]++;
    addCost(group.ai, rows.filter((r) => r.what !== "human_review"), aiNeeds(call));
    addCost(group.review, rows.filter((r) => r.what === "human_review"), ["human_review"]);
  }

  const matched = new Set(evidence.filter((e) => matches(e, calls.get(e.id))).map((e) => e.id));
  const mismatched = (e: Evidence) => e.channel !== "scan" && !matched.has(e.id);
  const span = (at: number, call?: CostedCall) => ({ from: Date.parse(call?.startedAt ?? ""), until: Math.max(at, Date.parse(call?.endedAt ?? "") || at) });
  const savedAt = new Map(evidence.filter((e) => e.channel !== "scan").map((e) => [e.id, e.at]));
  const taken = new Set(evidence.flatMap((e) => [e.id, e.item]));
  const placed = [
    ...evidence.map((e) => {
      const { from, until } = span(e.at, e.channel === "scan" ? undefined : calls.get(e.id));
      return { ...e, at: (mismatched(e) && from) || e.at, from, until };
    }),
    ...[...calls.values()].flatMap((call) => {
      const at = savedAt.get(call.id) ?? Date.parse(call.startedAt ?? "");
      if (matched.has(call.id) || !Number.isFinite(at)) return [];
      const { from, until } = span(at, call);
      let id = `${call.id}/call`;
      while (taken.has(id)) id += "/call";
      taken.add(id);
      return [{ id, item: id, childId: call.childId, pkg: call.pkg, channel: call.channel, at: from || at, from, until, result: "unknown" as const, turns: [] }];
    }),
  ];
  const operations: QuestionPackage["operation"][] = [];
  for (const row of placed) {
    const same = operations.find((o) => isDeepStrictEqual(o, row.pkg.operation));
    if (same) row.pkg = { ...row.pkg, operation: same };
    else operations.push(row.pkg.operation);
  }
  const offers = [...[...calls.values()].flatMap(easierOffer), ...evidence.flatMap((e) => easierWorked(e, calls.get(e.id)))];
  const followUps = new Map<string, FollowUp>();
  for (const [childId, rows] of Map.groupBy(placed, (e) => e.childId)) {
    const seen = (row: Evidence) => offers.some((o) => o.childId === childId && o.at <= row.at && isDeepStrictEqual(o.operation, row.pkg.operation));
    const similar = (a: Evidence, b: Evidence) => learningKey(a.pkg) === learningKey(b.pkg) && !isDeepStrictEqual(a.pkg.operation, b.pkg.operation);
    const overlapped = (lesson: Evidence) => {
      const end = Date.parse(calls.get(lesson.id)?.endedAt ?? "");
      return rows.some((r) => (r.from === end ? mismatched(r) : r.from < end && r.until > lesson.at) && similar(r, lesson));
    };
    const result = (r: Evidence) => [mismatched(r), r.result, r.turns];
    const disputed = (lesson: Evidence, by: Evidence) => rows.some((r) => r.at === by.at && similar(r, lesson) && !isDeepStrictEqual(result(r), result(by)));
    measureLearning(rows, Infinity, (lesson, next, by) => followUps.set(lesson.id, (by && (mismatched(by) || disputed(lesson, by))) || overlapped(lesson) ? "unknown" : next), seen);
  }
  for (const [id, next] of followUps) {
    const group = matched.has(id) ? groupOf.get(id) : undefined;
    if (group) group.next[next]++;
    else leftOut.lessons++;
  }
  for (const g of groups.values()) if (g.next.alone) g.perAloneMicros = Math.round((g.ai.micros + g.review.micros) / g.next.alone);
  const started = [...calls.values()].filter((c) => c.startedAt).sort((a, b) => (Date.parse(a.startedAt!) || 0) - (Date.parse(b.startedAt!) || 0));
  const askedBefore = (call: CostedCall, i: number) => !!call.pkg.operation && started.slice(0, i).some((c) => c.childId === call.childId && isDeepStrictEqual(c.pkg.operation, call.pkg.operation));
  const firstAsks = started.map((c, i) => (teaches(c) && !askedBefore(c, i) ? c : { ...c, live: undefined }));
  return { groups: [...groups.values()].sort((a, b) => a.title.localeCompare(b.title)), sameCallRight: freshTries(firstAsks).right, leftOut };
}

const cad = (micros: number) => `CA$${(micros / MICROS_PER_CAD).toFixed(4)}`;
const total = ({ micros, gaps }: Money, calls: number) => (gaps === calls && !micros ? "not known" : `${gaps ? "at least " : ""}${cad(micros)}`) + (gaps ? ` (missing or unfinished for ${gaps} of ${calls} calls)` : "");

export function renderFollowUpCost({ groups, sameCallRight, leftOut }: CostReport): string {
  const lines = ["# Cost of each follow-up solved alone", ""];
  for (const g of groups) {
    const { access: a, next: n } = g;
    const short = g.ai.gaps + g.review.gaps + leftOut.costs > 0;
    const helped = n.alone + n.right + n.missed + n.unknown + n.none;
    lines.push(`## ${g.title}`, "",
      `- Cost of each follow-up solved alone: ${g.perAloneMicros === null ? "no figure, because none was solved alone" : short && !g.perAloneMicros ? "not known" : `${short ? "at least " : ""}${cad(g.perAloneMicros)}`}`,
      `- Calls: ${g.calls} (${a.solved} solved, ${a.stopped} ended early, ${a.technical} technical problem, ${a.unavailable} never started, ${a.open} with no ending saved)`,
      `- Lessons to follow up: ${helped}. Next similar question: ${n.alone} right alone, ${n.right} right but not verified alone, ${n.missed} wrong or with help, ${n.unknown} with no clear result, ${n.none} not seen yet`,
      `- AI and voice cost: ${total(g.ai, g.calls)}`,
      `- Human review cost: ${total(g.review, g.calls)}`, "");
  }
  lines.push(`Not counted as follow-ups: ${sameCallRight} easier questions right alone in the same call.`,
    `Left out: ${leftOut.calls} calls with no comparable skill, ${leftOut.lessons} lessons with no matching call, ${leftOut.costs} cost records with no matching call. Known cost of these: ${cad(leftOut.micros)}.`,
    "Every call's cost counts, also when the child stopped or the call failed. The cost of a follow-up call stays in the group that call belongs to. Groups with the same title differ in which columns trade or carry. A difference between groups does not show what caused it.");
  return lines.join("\n");
}

type Sampled<T> = Omit<T, "pkg"> & { question: string };
export interface SampleInput { calls: Sampled<CostedCall>[]; evidence: (Omit<Sampled<CostInput["evidence"][number]>, "at" | "item"> & { at: string })[]; costs: CostRow[] }

function samplePackage(question: string): QuestionPackage {
  const [, a, sign, b] = /^(\d+) ([+-]) (\d+)$/.exec(question) ?? [];
  if (!sign) throw new Error("A question must look like \"52 - 28\" or \"27 + 39\". This tool takes made-up lessons only.");
  const operation: Operation = { kind: sign === "+" ? "add" : "subtract", operands: [Number(a), Number(b)] };
  return { ...SAMPLE_PACKAGES[sign === "+" ? "add-27-39" : "subtract-52-28"], text: `${question} = ?`, operation, steps: workedSteps(operation) };
}

export const sampleInput = ({ calls, evidence, costs }: SampleInput): CostInput => ({
  calls: calls.map(({ question, ...call }) => ({ ...call, pkg: samplePackage(question) })),
  evidence: evidence.map(({ question, at, ...row }) => ({ ...row, item: question, at: Date.parse(at), pkg: samplePackage(question) })),
  costs,
});
