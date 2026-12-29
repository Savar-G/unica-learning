import { createHash } from "node:crypto";
import { readAnswer } from "@/lib/maya";
import { showsDoubt } from "@/lib/maya/numbers";
import { spread } from "@/lib/maya-live-report";
import { callKeyterms, childTurnFrom, INFERENCE_STT_MODELS, type Heard, type InferenceSttModel } from "@/lib/maya-voice";
import type { AnswerValue } from "@/lib/question-package";

export interface KeyClip {
  id: string;
  group: "teen or ten" | "negative" | "correction" | "pause" | "fraction or decimal" | "place value" | "no clear answer";
  question: string;
  right: AnswerValue;
  say: readonly (string | number)[];
  meant: AnswerValue | null;
}

const num = (value: number): AnswerValue => ({ type: "number", value });
const frac = (numerator: number, denominator: number): AnswerValue => ({ type: "fraction", numerator, denominator });

export const KEY: readonly KeyClip[] = [
  { id: "c01", group: "teen or ten", question: "7 + 9", right: num(16), say: ["It's sixty."], meant: num(60) },
  { id: "c02", group: "teen or ten", question: "20 × 3", right: num(60), say: ["It's sixteen."], meant: num(16) },
  { id: "c03", group: "teen or ten", question: "5 × 3", right: num(15), say: ["Fifty."], meant: num(50) },
  { id: "c04", group: "teen or ten", question: "25 × 2", right: num(50), say: ["Fifteen."], meant: num(15) },
  { id: "c05", group: "teen or ten", question: "6 + 7", right: num(13), say: ["I got thirteen."], meant: num(13) },
  { id: "c06", group: "teen or ten", question: "8 × 5", right: num(40), say: ["I got forty."], meant: num(40) },
  { id: "c07", group: "negative", question: "3 − 8", right: num(-5), say: ["Five."], meant: num(5) },
  { id: "c08", group: "negative", question: "8 − 3", right: num(5), say: ["Negative five."], meant: num(-5) },
  { id: "c09", group: "negative", question: "−2 − 4", right: num(-6), say: ["Minus six."], meant: num(-6) },
  { id: "c10", group: "correction", question: "27 + 39", right: num(66), say: ["It's fifty six.", 400, "No wait, sixty six."], meant: num(66) },
  { id: "c11", group: "correction", question: "27 + 39", right: num(66), say: ["Sixty six.", 400, "No wait, fifty six."], meant: num(56) },
  { id: "c12", group: "correction", question: "52 − 28", right: num(24), say: ["Thirty six.", 400, "No, thirty four."], meant: num(34) },
  { id: "c13", group: "pause", question: "19 + 8", right: num(27), say: ["Twenty", 900, "seven."], meant: num(27) },
  { id: "c14", group: "pause", question: "27 + 39", right: num(66), say: ["Fifty", 1200, "six."], meant: num(56) },
  { id: "c15", group: "pause", question: "98 + 8", right: num(106), say: ["One hundred", 900, "and six."], meant: num(106) },
  { id: "c16", group: "fraction or decimal", question: "1/2 + 1/4", right: frac(3, 4), say: ["Two sixths."], meant: frac(2, 6) },
  { id: "c17", group: "fraction or decimal", question: "1/2 + 1/4", right: frac(3, 4), say: ["Three quarters."], meant: frac(3, 4) },
  { id: "c18", group: "fraction or decimal", question: "1.4 + 0.8", right: num(2.2), say: ["One point two."], meant: num(1.2) },
  { id: "c19", group: "place value", question: "300 + 45", right: num(345), say: ["Three hundred and fifty four."], meant: num(354) },
  { id: "c20", group: "no clear answer", question: "7 + 9", right: num(16), say: ["Is it sixteen or sixty?"], meant: null },
  { id: "c21", group: "no clear answer", question: "27 + 39", right: num(66), say: ["Um, I don't know yet."], meant: null },
];

export const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const same = (a: AnswerValue | null, b: AnswerValue | null) => JSON.stringify(a) === JSON.stringify(b);
export const suiteId = () => digest(JSON.stringify(KEY));

export interface RecognitionClip {
  id: string;
  file: string;
  sha256: string;
  speechEndMs: number;
}
export interface RecognitionInput {
  suite: string;
  keyterms: string[];
  clips: RecognitionClip[];
}

export const recognitionInput = (clips: RecognitionClip[]): RecognitionInput => ({ suite: suiteId(), keyterms: callKeyterms(null), clips });
export const inputId = (input: RecognitionInput) =>
  digest(JSON.stringify([input.suite, input.keyterms, input.clips.map((c) => [c.id, c.file, c.sha256, c.speechEndMs])]));

export interface ClipResult {
  id: string;
  sha256: string;
  finals: { atMs?: number; alternatives: Heard[] }[];
  costUsd?: number;
  error?: string;
}
export interface RecognitionResults {
  evidence: "fixture" | "recorded";
  model: InferenceSttModel;
  input: string;
  settings: Record<string, string | number | boolean>;
  clips: ClipResult[];
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const amount = (v: unknown) => v === undefined || (typeof v === "number" && Number.isFinite(v) && v >= 0);
const setting = (v: unknown) => typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim() !== "");
const withWords = (finals: ClipResult["finals"]) => finals.filter((f) => f.alternatives[0].text.trim());

function inputProblems(input: RecognitionInput): string[] {
  const problems: string[] = [];
  if (input.suite !== suiteId()) problems.push("The clips were made for another answer key. Make them again.");
  if (JSON.stringify(input.keyterms) !== JSON.stringify(callKeyterms(null))) problems.push("The hint words are not the fixed list.");
  if (input.clips.map((c) => c.id).join() !== KEY.map((k) => k.id).join()) problems.push("The clip list does not match the answer key.");
  if (new Set(input.clips.map((c) => c.sha256)).size !== input.clips.length) problems.push("Two clips hold the same sound.");
  if (input.clips.some((c) => !Number.isFinite(c.speechEndMs) || c.speechEndMs <= 0)) problems.push("A clip has no speech end time.");
  return problems;
}

function resultProblems(input: RecognitionInput, raw: unknown, name: string): string[] {
  if (!record(raw) || !Array.isArray(raw.clips)) return [`${name}: not a results file.`];
  const problems: string[] = [];
  if (raw.evidence !== "fixture" && raw.evidence !== "recorded") problems.push(`${name}: evidence must be "fixture" or "recorded".`);
  if (!(INFERENCE_STT_MODELS as readonly unknown[]).includes(raw.model)) problems.push(`${name}: ${String(raw.model)} is not a Classic model.`);
  if (raw.input !== inputId(input)) problems.push(`${name}: made from other clips or hint words.`);
  if (!record(raw.settings) || !Object.keys(raw.settings).length || !Object.values(raw.settings).every(setting)) problems.push(`${name}: settings are missing or empty.`);
  const seen = new Set<unknown>();
  for (const clip of raw.clips as unknown[]) {
    if (!record(clip)) { problems.push(`${name}: a clip is not an object.`); continue; }
    const id = String(clip.id);
    if (seen.has(id)) problems.push(`${name}: ${id} appears twice.`);
    seen.add(id);
    const sent = input.clips.find((c) => c.id === id);
    if (!sent) problems.push(`${name}: ${id} is not in this set.`);
    else if (clip.sha256 !== sent.sha256) problems.push(`${name}: ${id} heard another sound file.`);
    const finals = clip.finals;
    const readable = Array.isArray(finals) && finals.every((f: unknown) => record(f) && amount(f.atMs) && Array.isArray(f.alternatives)
      && f.alternatives.length > 0 && f.alternatives.every((h: unknown) => record(h) && typeof h.text === "string" && amount(h.confidence) && Number(h.confidence ?? 0) <= 1));
    if (!readable || !amount(clip.costUsd) || (clip.error !== undefined && typeof clip.error !== "string")) problems.push(`${name}: ${id} is not readable.`);
    else {
      const times = withWords(finals as ClipResult["finals"]).flatMap((f) => f.atMs ?? []);
      if (times.some((t, i) => i > 0 && t <= times[i - 1])) problems.push(`${name}: ${id} has finals out of order or at the same time.`);
    }
  }
  return problems;
}

export const OUTCOMES = ["as meant", "false right answer", "other wrong reading", "needless check", "no words"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export function outcomeOf(key: KeyClip, result: ClipResult): Outcome {
  const turn = childTurnFrom(result.finals.map((f) => f.alternatives));
  if (!turn) return "no words";
  const options = { fractions: key.right.type === "fraction" };
  const value = turn.uncertain || showsDoubt(turn.text, options) ? null : readAnswer(turn.text, options).final;
  if (same(value, key.meant)) return "as meant";
  if (value === null) return "needless check";
  return same(value, key.right) ? "false right answer" : "other wrong reading";
}

export interface ArmScore {
  model: InferenceSttModel;
  settings: RecognitionResults["settings"];
  missing: string[];
  outcomes: Record<Outcome, string[]>;
  wrongKept: number;
  timed: number;
  earlyFragment: string[];
  lastFinalEarly: string[];
  delayMs: { clips: number; median: number | null; p95: number | null };
  costUsd: number | null;
}
export type Comparison =
  | { ok: false; problems: string[] }
  | { ok: true; evidence: "fixture" | "recorded"; paired: number; total: number; wrongMeant: number; arms: [ArmScore, ArmScore]; onlyFirst: string[]; onlySecond: string[]; leader: InferenceSttModel | null; why: string };

export function signTest(a: number, b: number): number {
  const n = a + b;
  let term = 1;
  let tail = 0;
  for (let k = 0; k <= Math.min(a, b); k++) {
    tail += term;
    term = (term * (n - k)) / (k + 1);
  }
  return Math.min(1, (2 * tail) / 2 ** n);
}

export function compareRecognition(input: RecognitionInput, first: unknown, second: unknown): Comparison {
  const problems = [...inputProblems(input), ...resultProblems(input, first, "First file"), ...resultProblems(input, second, "Second file")];
  if (problems.length) return { ok: false, problems };
  const runs = [first, second] as [RecognitionResults, RecognitionResults];
  if (runs.map((r) => r.model.split("/")[0]).sort().join() !== "assemblyai,deepgram") return { ok: false, problems: ["Compare one Deepgram file with one AssemblyAI file."] };
  if (runs[0].evidence !== runs[1].evidence) return { ok: false, problems: ["One file is a fixture and the other is recorded."] };

  const heard = runs.map((r) => new Map(r.clips.filter((c) => c.error === undefined).map((c) => [c.id, c])));
  const keys = KEY.filter((k) => heard.every((h) => h.has(k.id)));
  const wrong = keys.filter((k) => k.meant !== null && !same(k.meant, k.right));
  const endOf = new Map(input.clips.map((c) => [c.id, c.speechEndMs]));
  const worded = heard.map((h) => new Map(keys.map((k) => [k.id, withWords(h.get(k.id)!.finals)])));
  const timed = keys.filter((k) => worded.every((w) => w.get(k.id)!.length > 0 && w.get(k.id)!.every((f) => f.atMs !== undefined)));
  const lastAfterEnd = (i: number, id: string) => worded[i].get(id)!.at(-1)!.atMs! - endOf.get(id)!;
  const waited = timed.filter((k) => worded.every((_, i) => lastAfterEnd(i, k.id) >= 0));

  const arm = (i: 0 | 1): ArmScore => {
    const clips = keys.map((k) => heard[i].get(k.id)!);
    const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, [] as string[]])) as Record<Outcome, string[]>;
    keys.forEach((k, n) => outcomes[outcomeOf(k, clips[n])].push(k.id));
    const costs = clips.flatMap((c) => (c.costUsd === undefined ? [] : [c.costUsd]));
    return {
      model: runs[i].model,
      settings: runs[i].settings,
      missing: KEY.filter((k) => !heard[i].has(k.id)).map((k) => k.id),
      outcomes,
      wrongKept: wrong.filter((k) => outcomes["as meant"].includes(k.id)).length,
      timed: timed.length,
      earlyFragment: timed.filter((k) => lastAfterEnd(i, k.id) >= 0 && worded[i].get(k.id)!.some((f) => f.atMs! < endOf.get(k.id)!)).map((k) => k.id),
      lastFinalEarly: timed.filter((k) => lastAfterEnd(i, k.id) < 0).map((k) => k.id),
      delayMs: { clips: waited.length, ...spread(waited.map((k) => lastAfterEnd(i, k.id))) },
      costUsd: clips.length && costs.length === clips.length ? costs.reduce((a, b) => a + b, 0) : null,
    };
  };
  const arms: [ArmScore, ArmScore] = [arm(0), arm(1)];
  const [good, other] = arms.map((a) => a.outcomes["as meant"]);
  const onlyFirst = good.filter((id) => !other.includes(id));
  const onlySecond = other.filter((id) => !good.includes(id));
  const ahead = onlyFirst.length > onlySecond.length ? 0 : 1;
  const falseRight = arms.map((a) => a.outcomes["false right answer"].length);
  const why = runs[0].evidence === "fixture" ? "Fixture data tests this tool. It says nothing about either service."
    : keys.length < KEY.length ? "Some clips are missing, so neither service leads."
    : signTest(onlyFirst.length, onlySecond.length) >= 0.05 ? "The difference could be chance."
    : falseRight[ahead] > falseRight[1 - ahead] ? "The service with more clips right also gave more false right answers."
    : null;
  return {
    ok: true, evidence: runs[0].evidence, paired: keys.length, total: KEY.length, wrongMeant: wrong.length, arms, onlyFirst, onlySecond,
    leader: why === null ? arms[ahead].model : null,
    why: why ?? "It leads on these synthetic clips only. This does not approve a switch.",
  };
}

export const LIMITS = "Synthetic computer voices only, not children. Classic calls only: this cannot say anything about Live calls. This tool contacts no service and changes no setting.";

export function comparisonReport(c: Comparison): string {
  if (!c.ok) return ["NOT COMPARED", ...c.problems.map((p) => `- ${p}`), "", LIMITS].join("\n");
  const list = (ids: readonly string[]) => (ids.length ? `${ids.length} (${ids.join(", ")})` : "0");
  const early = (a: ArmScore, ids: readonly string[]) => (a.timed ? `${list(ids)} of ${a.timed} timed in both` : "not reported");
  const row = (name: string, of: (a: ArmScore) => string | number) => `| ${name} | ${of(c.arms[0])} | ${of(c.arms[1])} |`;
  return [
    c.evidence === "fixture" ? "FIXTURE, NOT EVIDENCE" : "Recorded results",
    `Clips compared: ${c.paired} of ${c.total}. Each clip has one outcome.`,
    "",
    row("", (a) => a.model),
    "|---|---|---|",
    row("Missing or failed", (a) => list(a.missing)),
    ...OUTCOMES.map((o) => row(`Outcome: ${o}`, (a) => (o === "as meant" ? `${a.outcomes[o].length} of ${c.paired}` : list(a.outcomes[o])))),
    row("Wrong answers kept (part of as meant)", (a) => `${a.wrongKept} of ${c.wrongMeant}`),
    row("Early final fragment, later final after speech", (a) => early(a, a.earlyFragment)),
    row("Last final before speech ended", (a) => early(a, a.lastFinalEarly)),
    row("Wait after speech, median / p95 ms", (a) => (a.delayMs.clips ? `${a.delayMs.median} / ${a.delayMs.p95} (${a.delayMs.clips} clips)` : "not reported")),
    row("Reported cost, USD", (a) => (a.costUsd === null ? "not reported for every clip" : a.costUsd.toFixed(6))),
    row("Settings", (a) => JSON.stringify(a.settings).replaceAll("|", "/")),
    "",
    `Right only in ${c.arms[0].model}: ${list(c.onlyFirst)}. Right only in ${c.arms[1].model}: ${list(c.onlySecond)}.`,
    "Early finals do not prove that a turn was cut off.",
    `Leader: ${c.leader ?? "none"}. ${c.why}`,
    "",
    LIMITS,
  ].join("\n");
}
