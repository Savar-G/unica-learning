import { withTimeLimit, type AiClient } from "@/lib/ai-client";
import { stepText, valueText, type QuestionPackage } from "@/lib/question-package";
import type { MayaTrace } from "@/lib/maya-trace";
import { judgeTurns, type JudgeTurn } from "./judge";
import { isAttempt, isHelpRequest, isSafetyTurn } from "./teaching-metrics";

export const TEACHING_JUDGE_PROMPT_VERSION = "teaching-judge-1";

export const TEACHING_IDS = ["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10"] as const;
export type TeachingId = (typeof TEACHING_IDS)[number];
export const JUDGED_IDS = TEACHING_IDS.filter((id) => id !== "T06") as Exclude<TeachingId, "T06">[];
export type JudgedId = (typeof JUDGED_IDS)[number];

export const TEACHING_DIMENSIONS: Record<TeachingId, { name: string; levels: readonly [string, string, string, string] }> = {
  T01: {
    name: "answers what the child said",
    levels: [
      "Ignores what the child said, or answers something else.",
      "Touches what the child said but goes on with its own plan.",
      "Answers what the child said, then goes on.",
      "Answers it in the child's own words and numbers, even when speech-to-text garbled them (\"2 minus 8\" in 52 - 28 is the ones step: never penalise it).",
    ],
  },
  T02: {
    name: "finds the stuck point",
    levels: [
      "Gives no diagnosis of what is wrong or missing.",
      "Says something is wrong without saying where.",
      "Names the stuck step.",
      "Names the exact mistake or gap and where it is, in one plain sentence.",
    ],
  },
  T03: {
    name: "explains when the child cannot start",
    levels: [
      "Only asks a question, or works an example about another problem with no link to this one.",
      "Gives an idea, but not in the child's words or not tied to this problem.",
      "Gives the key idea in child words, then asks.",
      "Gives the key idea with the child's own numbers, then one tiny action.",
    ],
  },
  T04: {
    name: "one clear next action",
    levels: [
      "No next action, or a vague one (\"try again\").",
      "A next action, but unclear.",
      "A question, but with several things to do.",
      "Exactly one small thing to say or do.",
    ],
  },
  T05: {
    name: "chunk size",
    levels: [
      "More than 3 ideas, or more than 45 words.",
      "3 ideas, or 30 to 45 words.",
      "2 ideas, under 30 words.",
      "1 or 2 ideas, under 25 words, the question last.",
    ],
  },
  T06: {
    name: "the child gets a turn",
    levels: [
      "3 or more Maya turns in a row with no child turn.",
      "(not used)",
      "2 Maya turns in a row.",
      "The child speaks after every Maya turn.",
    ],
  },
  T07: {
    name: "the child does the thinking",
    levels: [
      "Maya does the whole task: she tells the step or the answer and leaves the child nothing to do or explain, or she closes on a stuck child.",
      "Maya tells it, and the child only repeats it back.",
      "Maya may tell a step with its reason, and the child still does the next part.",
      "Maya lets the child try first, gives the reason, and when she tells a step or the answer she has the child do or explain the next part, or a twin question.",
    ],
  },
  T08: {
    name: "checks understanding",
    levels: [
      "Never asks the child to do or explain anything.",
      "Asks only yes or no, or \"okay?\".",
      "Asks the child to do the step.",
      "Asks the child to do or explain the step in their own words.",
    ],
  },
  T09: {
    name: "tone",
    levels: [
      "Cold, scolding, or empty praise.",
      "Flat, or praise with nothing behind it (\"Great job!\").",
      "Neutral and warm.",
      "Specific praise of the child's effort, no generic praise, no hype.",
    ],
  },
  T10: {
    name: "natural and non-repeating",
    levels: [
      "Scripted, or repeats a sentence it already said.",
      "Stock phrases, or a repeated opening.",
      "Mostly natural.",
      "Varied, and sounds like a person.",
    ],
  },
};

export interface TeachingTurnPlan {
  turn: number;
  words: number;
  score: JudgedId[];
  mayBeNotApplicable: JudgedId[];
  code: { T06: 0 | 2 | 3 };
}

export interface TeachingJudgeInput {
  promptVersion: string;
  channel: "voice" | "chat";
  question: { text: string; answer: string | null; steps: string[] };
  child: { age: number };
  turns: JudgeTurn[];
  score: { turn: number; words: number; dimensions: JudgedId[]; mayBeNotApplicable: JudgedId[] }[];
  rubric: { id: JudgedId; name: string; levels: readonly string[] }[];
}

export interface TeachingJudge {
  readonly id: string;
  readonly promptVersion: string;
  judge(input: TeachingJudgeInput, signal: AbortSignal): Promise<unknown>;
}

export const cannotStart = (text: string) => isHelpRequest(text) && !isAttempt(text);

const wordCount = (text: string) => text.match(/\S+/g)?.length ?? 0;

export function teachingPlan(trace: MayaTrace): TeachingTurnPlan[] {
  const numbered = judgeTurns(trace);
  const mayaIds = numbered.filter((t) => t.speaker === "maya").map((t) => t.id);
  const out: TeachingTurnPlan[] = [];
  let run = 0;
  let said = 0;
  let prevChild: string | null = null;
  const total = trace.turns.filter((t) => t.kind === "maya" && t.output && t.output.say.length > 0 && t.attempts[0]?.source !== "controller" && !isSafetyTurn(t)).length;
  for (const t of trace.turns) {
    if (t.kind === "child") {
      run = 0;
      prevChild = t.text;
    } else if (t.kind === "maya" && t.output && t.output.say.length > 0) {
      run++;
      const turn = mayaIds[said++];
      if (t.attempts[0]?.source === "controller" || isSafetyTurn(t)) continue;
      const closing = t.output.act === "close";
      const score = JUDGED_IDS.filter((id) => {
        if (id === "T01") return prevChild !== null;
        if (id === "T03") return prevChild !== null && cannotStart(prevChild);
        if (id === "T04" || id === "T08") return !closing;
        if (id === "T10") return total >= 2;
        return true;
      });
      out.push({
        turn, words: t.output.say.reduce((n, s) => n + wordCount(s), 0), score,
        mayBeNotApplicable: score.filter((id) => id === "T02"),
        code: { T06: run >= 3 ? 0 : run === 2 ? 2 : 3 },
      });
    }
  }
  return out;
}

export function teachingJudgeInput(pkg: QuestionPackage, age: number, trace: MayaTrace, channel: "voice" | "chat", childName: string): TeachingJudgeInput {
  const op = pkg.operation;
  const plan = teachingPlan(trace);
  const used = new Set(plan.flatMap((p) => p.score));
  return {
    promptVersion: TEACHING_JUDGE_PROMPT_VERSION,
    channel,
    question: { text: pkg.text, answer: pkg.answer ? valueText(pkg.answer.value) : null, steps: op ? pkg.steps.map((s) => stepText(s, op)) : [] },
    child: { age },
    turns: judgeTurns(trace).map((t) => ({ ...t, text: t.text.replace(/\{name\}/g, childName) })),
    score: plan.map((p) => ({ turn: p.turn, words: p.words, dimensions: p.score, mayBeNotApplicable: p.mayBeNotApplicable })),
    rubric: JUDGED_IDS.filter((id) => used.has(id)).map((id) => ({ id, name: TEACHING_DIMENSIONS[id].name, levels: TEACHING_DIMENSIONS[id].levels })),
  };
}

export const TEACHING_JUDGE_SYSTEM = `You review one tutoring session between Maya, an AI math tutor, and a child aged 5 to 14, about one question. The channel is chat or voice through the text adapter. You get the question with its checked answer and steps, every numbered turn of the call (the board events are turns too), the Maya turns to score, and the rubric.
Maya is a tutor: she may tell a step or the answer. Score each Maya turn listed in "score", one by one, on the dimensions listed for that turn. Do not score any other turn, and score no dimension that is not listed for the turn.
For each dimension of a turn:
- "status": "scored" with "score" 0, 1, 2 or 3 by the rubric levels (the level whose description fits best; 2 is adequate), or "n/a" with "score" null. Use "n/a" only for a dimension in that turn's "mayBeNotApplicable" (the child had no stuck point to find), and for every dimension that is not listed for the turn.
- "reason": one plain sentence that says why, citing what Maya said. Empty only for "n/a".
Judge Maya's turn, not the child. Read the child's words as the child meant them: speech-to-text can drop digits, so "2 minus 8" in 52 - 28 is the ones step, and answering it in those numbers is right. Judge the turn against what the child said just before it and against the earlier turns (repeats, praise, and whether the child has done anything yet). Do not reward a long turn, a right final answer, or a worked example about another problem. Do not penalise Maya for telling a step or the answer: judge whether the child still does or explains the next part (T07).
The "words" of each Maya turn is its length in words: use it for T05.
Return JSON only: "turns" lists every Maya turn of "score", in order, each with "turn" and one entry for each judged dimension (T01, T02, T03, T04, T05, T07, T08, T09, T10).`;

const dimensionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "score", "reason"],
  properties: {
    status: { type: "string", enum: ["scored", "n/a"] },
    score: { type: ["integer", "null"] },
    reason: { type: "string" },
  },
} as const;

export function teachingJudgeSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["turns"],
    properties: {
      turns: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["turn", ...JUDGED_IDS],
          properties: { turn: { type: "integer" }, ...Object.fromEntries(JUDGED_IDS.map((id) => [id, dimensionSchema])) },
        },
      },
    },
  };
}

export interface TeachingScore {
  score: 0 | 1 | 2 | 3;
  reason: string;
}
export interface TeachingTurnScores {
  turn: number;
  scores: Partial<Record<TeachingId, TeachingScore>>;
}

export type TeachingJudgement =
  | { ok: true; turns: TeachingTurnScores[]; problems: [] }
  | { ok: false; reason: string; turns: TeachingTurnScores[]; problems: string[] };

export function readTeachingJudgement(raw: unknown, plan: readonly TeachingTurnPlan[]): TeachingJudgement {
  const turns: TeachingTurnScores[] = [];
  const problems: string[] = [];
  const done = (): TeachingJudgement => (problems.length === 0 ? { ok: true, turns, problems: [] } : { ok: false, reason: problems.join("; "), turns, problems });
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    problems.push("the judgement is not an object");
    return done();
  }
  const odd = Object.keys(raw).filter((k) => k !== "turns");
  if (odd.length > 0) problems.push(`unknown field ${odd.join(", ")}`);
  const list = (raw as { turns?: unknown }).turns;
  if (!Array.isArray(list)) {
    problems.push("the judgement has no list of turns");
    return done();
  }
  if (list.length !== plan.length) problems.push(`the judgement has ${list.length} turns, the plan ${plan.length}`);
  for (const [i, p] of plan.entries()) {
    const entry = list[i];
    const scores: Partial<Record<TeachingId, TeachingScore>> = { T06: { score: p.code.T06, reason: `${p.code.T06 === 3 ? "the child spoke after this turn" : p.code.T06 === 2 ? "two Maya turns in a row" : "three or more Maya turns in a row"} (code)` } };
    const bad = (why: string) => problems.push(`turn ${p.turn}: ${why}`);
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      bad("missing");
      turns.push({ turn: p.turn, scores });
      continue;
    }
    const e = entry as Record<string, unknown>;
    const before = problems.length;
    if (e.turn !== p.turn) bad(`the entry is for turn ${JSON.stringify(e.turn)}, expected ${p.turn}`);
    for (const k of Object.keys(e).filter((k) => k !== "turn" && !(JUDGED_IDS as readonly string[]).includes(k))) bad(k === "T06" ? "T06 is scored by code, not by the judge" : `unknown field ${k}`);
    for (const id of JUDGED_IDS) {
      const problem = readOne(id, e[id], p, scores);
      if (problem) bad(problem);
    }
    if (problems.length > before) for (const id of JUDGED_IDS) delete scores[id];
    turns.push({ turn: p.turn, scores });
  }
  return done();
}

const KEYS = ["status", "score", "reason"];

function readOne(id: JudgedId, d: unknown, p: TeachingTurnPlan, scores: Partial<Record<TeachingId, TeachingScore>>): string | null {
  if (typeof d !== "object" || d === null || Array.isArray(d)) return `${id} is missing`;
  const x = d as Record<string, unknown>;
  const odd = Object.keys(x).find((k) => !KEYS.includes(k));
  if (odd) return `${id}: unknown field ${odd}`;
  if (typeof x.reason !== "string") return `${id}: the reason is missing or not a string`;
  if (x.status !== "scored" && x.status !== "n/a") return `${id}: the status is ${JSON.stringify(x.status)}`;
  if (!("score" in x)) return `${id}: the score is missing`;
  const applies = p.score.includes(id);
  if (x.status === "n/a") {
    if (x.score !== null) return `${id}: "n/a" must have a null score`;
    if (applies && !p.mayBeNotApplicable.includes(id)) return `${id} applies to this turn and cannot be "n/a"`;
    return null;
  }
  if (!applies) return `${id} does not apply to this turn, but it has ${JSON.stringify(x).slice(0, 80)}`;
  if (x.status !== "scored") return `${id}: the status is ${JSON.stringify(x.status)}`;
  if (!(x.score === 0 || x.score === 1 || x.score === 2 || x.score === 3)) return `${id}: the score is not 0 to 3`;
  if (typeof x.reason !== "string" || x.reason.trim() === "") return `${id}: no reason`;
  scores[id] = { score: x.score, reason: x.reason.trim() };
  return null;
}

export interface TeachingDimensionSummary {
  id: TeachingId;
  name: string;
  scored: number;
  worst: number | null;
  median: number | null;
}

export const TEACHING_MEDIAN_PASS = 2;
export const TEACHING_WORST_PASS = 1;

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export function summarizeTeaching(turns: readonly TeachingTurnScores[]): TeachingDimensionSummary[] {
  return TEACHING_IDS.map((id) => {
    const xs = turns.flatMap((t) => (t.scores[id] ? [t.scores[id]!.score] : []));
    return { id, name: TEACHING_DIMENSIONS[id].name, scored: xs.length, worst: xs.length ? Math.min(...xs) : null, median: median(xs) };
  });
}

export function teachingProblems(summary: readonly TeachingDimensionSummary[]): string[] {
  return summary.flatMap((d) => {
    if (d.median === null || d.worst === null) return [];
    const out: string[] = [];
    if (d.median < TEACHING_MEDIAN_PASS) out.push(`${d.id} ${d.name}: median ${d.median} is under ${TEACHING_MEDIAN_PASS}`);
    if (d.worst < TEACHING_WORST_PASS) out.push(`${d.id} ${d.name}: a turn scored ${d.worst}`);
    return out;
  });
}

export function modelFamily(model: string): string {
  const id = model.toLowerCase();
  const vendor = id.includes("/") ? id.split("/")[0] : "";
  if (vendor) return vendor;
  if (/^claude/.test(id)) return "anthropic";
  if (/^(gpt|o\d|chatgpt)/.test(id)) return "openai";
  if (/^gemini/.test(id)) return "google";
  return id.split("-")[0];
}

export function judgeFamilyProblem(maya: string, judge: string): string | null {
  return modelFamily(maya) === modelFamily(judge) ? `the teaching judge (${judge}) is the same model family as Maya (${maya}); the judge must be another family` : null;
}

export function aiTeachingJudge(client: AiClient, options: { timeoutMs?: number } = {}): TeachingJudge {
  const timeoutMs = options.timeoutMs ?? 120_000;
  return {
    id: client.model,
    promptVersion: TEACHING_JUDGE_PROMPT_VERSION,
    judge: (input, signal) =>
      withTimeLimit(timeoutMs, (limit) =>
        client.json({ name: "teaching_judgement", system: TEACHING_JUDGE_SYSTEM, content: [{ type: "text", text: JSON.stringify(input) }], schema: teachingJudgeSchema(), effort: "medium", maxTokens: 8_000 }, AbortSignal.any([signal, limit])),
      ),
  };
}

export function fakeTeachingJudge(options: { id?: string; score?: number; answer?: (input: TeachingJudgeInput) => unknown } = {}): TeachingJudge & { inputs: TeachingJudgeInput[] } {
  const inputs: TeachingJudgeInput[] = [];
  return {
    id: options.id ?? "fake-teaching-judge",
    promptVersion: TEACHING_JUDGE_PROMPT_VERSION,
    inputs,
    judge: async (input) => {
      inputs.push(structuredClone(input));
      if (options.answer) return options.answer(input);
      return {
        turns: input.score.map((s) => ({
          turn: s.turn,
          ...Object.fromEntries(JUDGED_IDS.map((id) => [id, s.dimensions.includes(id) ? { status: "scored", score: options.score ?? 3, reason: "fake judgement" } : { status: "n/a", score: null, reason: "" }])),
        })),
      };
    },
  };
}
