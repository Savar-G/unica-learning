import { answerLine, PROOF_SHAPE, type Answer, type FieldsFace } from "../contract";
import { pick } from "../hash";
import { readLimitFields, readLimitsThat, within, wholeFields, type Range, type Shape } from "./shape";

const BLANK = "□";

type Question = { variant: number };
type Limits = { variant: Range };

const letters = ["abc", "xyz", "pqr", "uvw"] as const;
const reasons = [
  { id: "equal-areas", label: "They count the same area." },
  { id: "equal-perimeters", label: "They count the same perimeter." },
  { id: "equal-sides", label: "All three sides are equal." },
] as const;
const first = "Four identical right triangles surround a square.";
const reason = "Why does inner area plus the four areas equal outer area?";

function optionsFor(variant: number) {
  const first = variant % reasons.length;
  return [...reasons.slice(first), ...reasons.slice(0, first)];
}

function parts({ variant }: Question) {
  const [a, b, c] = letters[variant];
  return {
    prompt: [
      first,
      `Each triangle has legs ${a} and ${b} and hypotenuse ${c}.`,
      variant < 2 ? `Outer area: square of (${a} + ${b}). Inner area: square of ${c}.`
        : `The outer side is ${a} + ${b}. The inner side is ${c}.`,
    ],
    labels: ["Total area of the four triangles =", reason, "Expand the outer area and cancel the triangle area."],
    answer: { parts: [
      { kind: "proof-expression", name: "blank-1", value: `2${a}${b}` },
      { kind: "proof-reason", name: "blank-2", value: reasons[0].id, options: optionsFor(variant) },
      { kind: "proof-equation", name: "blank-3", value: `${a}^2+${b}^2=${c}^2` },
    ] } satisfies Answer,
  };
}

function face(question: Question): FieldsFace {
  const { prompt, labels, answer } = parts(question);
  return {
    kind: "fields", prompt: prompt.join("\n"),
    rows: labels.map((label, i) => ({ label, blank: answer.parts[i].name })),
  };
}

function solveAgain(rows: readonly string[]) {
  const [setup, sides, squares, expression, why, choices, simplify, equation] = rows;
  const match = /^Each triangle has legs ([a-z]) and ([a-z]) and hypotenuse ([a-z])\.$/.exec(sides);
  if (!match) return null;
  const [, a, b, c] = match;
  const variant = letters.findIndex(group => group === a + b + c);
  if (variant < 0 || rows.length !== 8 || setup !== first ||
      squares !== (variant < 2 ? `Outer area: square of (${a} + ${b}). Inner area: square of ${c}.`
        : `The outer side is ${a} + ${b}. The inner side is ${c}.`) ||
      expression !== `Total area of the four triangles =${BLANK}` || why !== reason ||
      simplify !== "Expand the outer area and cancel the triangle area." || equation !== BLANK) return null;

  const options = optionsFor(variant);
  if (choices !== JSON.stringify(options.map(option => option.label))) return null;
  return { question: { variant }, answer: { parts: [
    { kind: "proof-expression" as const, name: "blank-1", value: `${4 / 2}${a}${b}` },
    { kind: "proof-reason" as const, name: "blank-2", value: "equal-areas", options },
    { kind: "proof-equation" as const, name: "blank-3", value: `${a}^2+${b}^2=${c}^2` },
  ] } };
}

const count = ({ variant }: Limits) => variant.max - variant.min + 1;
const at = (variant: number) => ({ question: { variant }, answer: parts({ variant }).answer });

export const areaProof: Shape<Limits, Question> = {
  id: PROOF_SHAPE, version: 1, answerKind: "proof-steps",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { variant: { min: 0, max: letters.length - 1 } }, {}), count),
  count,
  space: ({ variant }) => ({ count: count({ variant }), at: index => at(variant.min + index) }),
  generate: (limits, seed) => at(limits.variant.min + pick(seed, count(limits))),
  difficulty: ({ variant }) => variant < 2 ? 1 : 2,
  difficultyRange: ({ variant }) => ({ easiest: variant.min < 2 ? 1 : 2, hardest: variant.max < 2 ? 1 : 2 }),
  worstCase: ({ variant }) => at(variant.min),
  contains: (question, limits) => {
    const parsed = wholeFields(question, ["variant"]);
    return parsed !== null && within(parsed.variant, limits.variant);
  },
  face, solveAgain,
  answer: question => parts(question).answer,
  steps: question => [
    { text: "Use the area of four triangles and the inner square.", marks: [] },
    { text: answerLine(parts(question).answer), marks: [] },
  ],
};
