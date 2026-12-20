import { answerLine, PROOF_SHAPE, type Answer, type FieldsFace } from "../contract";
import { pick } from "../hash";
import { readLimitFields, readLimitsThat, within, wholeFields, type Range, type Shape } from "./shape";

const BLANK = "□";

type Question = { variant: number };
type Limits = { variant: Range };

const letters = ["abc", "abc", "pqr", "uvw"] as const;
const reasons = [
  { id: "equal-areas", label: "They count the same area." },
  { id: "equal-perimeters", label: "They count the same perimeter." },
  { id: "equal-sides", label: "All three sides are equal." },
] as const;
const first = "Four matching right triangles surround a square.";
const reason = "Why does inner area plus the four areas equal outer area?";

function optionsFor(variant: number) {
  const first = variant % reasons.length;
  return [...reasons.slice(first), ...reasons.slice(0, first)];
}

const squareLabels = ["Outer square area =", "Inner square area ="];
const triangleLabel = "Total area of the four triangles =";
const finish = "Expand and cancel.";

function parts({ variant }: Question) {
  const [a, b, c] = letters[variant];
  const guided = variant < 2;
  const values = [
    ...(guided ? [
      { kind: "proof-expression" as const, value: `(${a}+${b})^2` },
      { kind: "proof-expression" as const, value: `${c}^2` },
    ] : []),
    { kind: "proof-expression" as const, value: `2${a}${b}` },
    { kind: "proof-reason" as const, value: reasons[0].id, options: optionsFor(variant) },
    { kind: "proof-equation" as const, value: `${a}^2+${b}^2=${c}^2` },
  ];
  return {
    prompt: [first, `The legs are ${a} and ${b}. The hypotenuse is ${c}.`,
      `The outer side is ${a} + ${b}. The inner side is ${c}.`],
    labels: [...(guided ? squareLabels : []), triangleLabel, reason, finish],
    answer: { parts: values.map((part, i) => ({ name: `blank-${i + 1}`, ...part })) } satisfies Answer,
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
  const [setup, sides, squares, ...responseRows] = rows;
  const match = /^The legs are ([a-z]) and ([a-z])\. The hypotenuse is ([a-z])\.$/.exec(sides);
  if (!match) return null;
  const [, a, b, c] = match;
  const variant = letters.findIndex((group, index) => group === a + b + c &&
    responseRows.includes(JSON.stringify(optionsFor(index).map(option => option.label))));
  if (variant < 0 || setup !== first || squares !== `The outer side is ${a} + ${b}. The inner side is ${c}.`) return null;

  const guided = variant < 2;
  const options = optionsFor(variant);
  const expectedRows = [
    ...(guided ? squareLabels.map(label => label + BLANK) : []),
    triangleLabel + BLANK, reason, JSON.stringify(options.map(option => option.label)), finish + BLANK,
  ];
  if (responseRows.length !== expectedRows.length || responseRows.some((row, i) => row !== expectedRows[i])) return null;
  const values = [
    ...(guided ? [
      { kind: "proof-expression" as const, value: `(${a}+${b})^2` },
      { kind: "proof-expression" as const, value: `${c}^2` },
    ] : []),
    { kind: "proof-expression" as const, value: `${4 / 2}${a}${b}` },
    { kind: "proof-reason" as const, value: "equal-areas", options },
    { kind: "proof-equation" as const, value: `${a}^2+${b}^2=${c}^2` },
  ];
  return { question: { variant }, answer: { parts: values.map((part, i) => ({ name: `blank-${i + 1}`, ...part })) } };
}

const count = ({ variant }: Limits) => variant.max - variant.min + 1;
const at = (variant: number) => ({ question: { variant }, answer: parts({ variant }).answer });

export const areaProof: Shape<Limits, Question> = {
  id: PROOF_SHAPE, version: 2, answerKind: "proof-steps",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { variant: { min: 0, max: letters.length - 1 } }, {}), count),
  count,
  space: ({ variant }) => ({ count: count({ variant }), at: index => at(variant.min + index) }),
  generate: (limits, seed) => at(limits.variant.min + pick(seed, count(limits))),
  difficulty: ({ variant }) => variant < 2 ? 1 : 2,
  difficultyRange: ({ variant }) => ({ easiest: variant.min < 2 ? 1 : 2, hardest: variant.max < 2 ? 1 : 2 }),
  worstCase: ({ variant }) => at(variant.min),
  forms: ({ variant }) => variant.min < 2 && variant.max >= 2 ? [at(variant.min), at(2)] : [at(variant.min)],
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
