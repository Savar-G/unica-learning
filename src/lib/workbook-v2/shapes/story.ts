import { answerLine, type Answer, type FlowToken, type StoryFace, type Step } from "../contract";
import { pick, seedFrom } from "../hash";
import { choosePhrasing, fill, PLACEHOLDER } from "../themes/fill";
import { eachChoice, rangeCount, rangeValue, widestValues } from "../themes/ranges";
import { composedQuantityFormat } from "../themes/composed-story";
import { solveStory, type StoryExpr } from "../themes/fraction-story";
import { rationalSlot } from "../themes/rational-story";
import type { DefinedQuestion, RegionPack, Scenario, SlotRange } from "../themes/types";
import { isExactly, isRecord, type Item, type Shape } from "./shape";

export const STORY_SHAPE_ID = "story";

export interface BoundQuestion { question: DefinedQuestion; scenario: Scenario; pack: RegionPack; ranges: Readonly<Record<string, SlotRange>> }

export interface StoryLimits {
  ids: readonly string[];
  interest: string;
  region: string;
  questions: readonly BoundQuestion[];
  seen: readonly string[];
}

export interface StoryQuestion {
  question: string;
  phrasing: string;
  scenario: string;
  region: string;
  difficulty: number;
  slots: { name: string; value: number }[];
  solver: StoryExpr;
  operandOrder?: number[];
  tokens: FlowToken[];
  unit: string;
}

const valuesOf = (question: StoryQuestion): Record<string, number> => Object.fromEntries(question.slots.map(({ name, value }) => [name, value]));

function answerOf(question: StoryQuestion): Answer {
  const solved = solveStory(question.solver, valuesOf(question));
  if (!solved.ok) throw new Error(`the question "${question.question}" cannot be solved: ${solved.problem}`);
  const solver = question.solver;
  const format = "rational" in solver ? solver.rational.answer : "fractionSum" in solver ? "fraction" : null;
  const part = { name: "answer", kind: "quantity" as const, value: solved.value, unit: question.unit };
  if ("composed" in solver) {
    const quantityFormat = composedQuantityFormat(solver.composed.type);
    return { parts: [{ ...part, ...(quantityFormat && { quantityFormat }) }] };
  }
  if ("exactRoot" in solver) return { parts: [{ ...part, quantityFormat: "finished-root" }] };
  if ("affine" in solver && !solver.affine.at) return { parts: [{ ...part, quantityFormat: "affine-rule" }] };
  if ("bounded" in solver) return { parts: [{ ...part, quantityFormat: solver.bounded.answer }] };
  if (format === "fraction-or-decimal") return { parts: [{ ...part, fractionQuantity: true, decimalEquivalent: true }] };
  if (format === "fraction") return { parts: [{ ...part, fractionQuantity: true }] };
  if (format === "decimal") return { parts: [{ ...part, decimalQuantity: true }] };
  return { parts: [part] };
}

export function storyItem({ question, scenario, pack }: BoundQuestion, phrasingIndex: number, values: Readonly<Record<string, number>>): Item<StoryQuestion> {
  const filled = fill(question, values, scenario, pack, phrasingIndex);
  if (!filled.ok) throw new Error(`the question "${question.id}" cannot be filled: ${filled.problem}`);
  const phrasing = question.phrasings[phrasingIndex];
  const placeholders = phrasing.tokens.flatMap(({ text }) => [...text.matchAll(PLACEHOLDER)].map(m => m[1]));
  const order = placeholders.filter(name => Object.hasOwn(question.slots, name));
  const operandOrder = "rational" in question.solver ? placeholders.map(rationalSlot).filter(index => index >= 0) : null;
  const story: StoryQuestion = {
    question: question.id, phrasing: phrasing.id, scenario: scenario.id, region: pack.id, difficulty: question.difficulty,
    slots: order.map((name) => ({ name, value: values[name] })), solver: question.solver, tokens: filled.tokens, unit: filled.unit,
    ...(operandOrder && { operandOrder }),
  };
  return { question: story, answer: answerOf(story) };
}

export function longestAnswer(bound: BoundQuestion): Record<string, number> {
  let best = widestValues(bound.ranges);
  let length = 0;
  eachChoice(bound.ranges, (values) => {
    const solved = solveStory(bound.question.solver, values);
    if (solved.ok && solved.value.length > length) [best, length] = [values, solved.value.length];
    return true;
  });
  return best;
}

function generateBound(bound: BoundQuestion, limits: StoryLimits, seed: string): Item<StoryQuestion> {
  const values = Object.fromEntries(Object.entries(bound.ranges).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, range]) => [name, rangeValue(range, pick(seedFrom(seed, "slot", name), rangeCount(range)))]));
  const prefix = `${bound.question.id}/`;
  const seen = limits.seen.filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
  return storyItem(bound, choosePhrasing(bound.question, seedFrom(seed, "phrasing"), seen), values);
}

function slotValues(bound: BoundQuestion, slots: unknown): Record<string, number> | null {
  if (!Array.isArray(slots)) return null;
  const values: Record<string, number> = {};
  for (const slot of slots) {
    if (!isRecord(slot) || typeof slot.name !== "string" || typeof slot.value !== "number" || !Object.hasOwn(bound.ranges, slot.name) || Object.hasOwn(values, slot.name)) return null;
    const range = bound.ranges[slot.name];
    const { name, value } = slot;
    if (!Array.from({ length: rangeCount(range) }, (_, i) => rangeValue(range, i)).includes(value)) return null;
    values[name] = value;
  }
  return Object.keys(bound.ranges).every((name) => Object.hasOwn(values, name)) ? values : null;
}

export function storyRendering(question: unknown, limits: StoryLimits): StoryQuestion | null {
  if (!isRecord(question)) return null;
  const bound = limits.questions.find((b) => b.question.id === question.question);
  const phrasing = bound ? bound.question.phrasings.findIndex((p) => p.id === question.phrasing) : -1;
  const values = bound && phrasing >= 0 ? slotValues(bound, question.slots) : null;
  if (!bound || !values) return null;
  try {
    return storyItem(bound, phrasing, values).question;
  } catch {
    return null;
  }
}

function containsStory(question: unknown, limits: StoryLimits): boolean {
  const rendering = storyRendering(question, limits);
  return rendering !== null && isExactly(question, rendering);
}

export const storyShape: Shape<StoryLimits, StoryQuestion> = {
  id: STORY_SHAPE_ID,
  version: 1,
  answerKind: "quantity",
  readLimits: () => ({ ok: false, problem: "a story row is read with the questions of its snapshot" }),
  generate(limits, seed) {
    return generateBound(limits.questions[pick(seedFrom(seed, "question"), limits.questions.length)], limits, seed);
  },
  space(limits) {
    return { count: limits.questions.length, at: (index, seed) => generateBound(limits.questions[index], limits, seed) };
  },
  answer: answerOf,
  solveAgain: () => null,
  steps(question) {
    const solved = solveStory(question.solver, valuesOf(question));
    if (!solved.ok) throw new Error(`the question "${question.question}" cannot be solved: ${solved.problem}`);
    const lines: Step[] = solved.lines.map((text) => ({ text, marks: [] }));
    return [...lines, { text: answerLine(answerOf(question)), marks: [] }];
  },
  difficulty: (question) => question.difficulty,
  difficultyRange: ({ questions }) => ({ easiest: Math.min(...questions.map((b) => b.question.difficulty)), hardest: Math.max(...questions.map((b) => b.question.difficulty)) }),
  worstCase: (limits) => storyItem(limits.questions[0], 0, widestValues(limits.questions[0].ranges)),
  forms: ({ questions }) => questions.flatMap((bound) => [storyItem(bound, 0, widestValues(bound.ranges)), storyItem(bound, 0, longestAnswer(bound))]),
  count: ({ questions }) => questions.length,
  identity: (question) => question.question,
  contains: containsStory,
  face: (question): StoryFace => ({ kind: "story", tokens: question.tokens, ...(answerOf(question).parts[0]?.quantityFormat !== "affine-rule" && { unit: question.unit }), blank: "answer" }),
};
