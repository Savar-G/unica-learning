import { ORDERED_ROOTS_SHAPE, answerLine, notationToken, tokenText, wordToken, type Answer, type FieldsFace } from "../contract";
import { readLimitFields, readLimitsThat, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { scale: Range };
type Question = { scale: number };
const scales = { min: 1, max: 7 };
const positions = ["First", "Second", "Third", "Fourth"];
const decimal = (tenths: number) => tenths % 10 === 0 ? String(tenths / 10) : `${Math.floor(tenths / 10)}.${tenths % 10}`;
const root = (base: number, scale: number) => (scale === 1 ? "" : String(scale)) + `sqrt(${base})`;
const answer = ({ scale }: Question): Answer => ({
  parts: [
    { kind: "root-value" as const, value: root(2, scale) },
    { kind: "decimal" as const, value: decimal(15 * scale) },
    { kind: "root-value" as const, value: root(3, scale) },
    { kind: "decimal" as const, value: decimal(18 * scale) },
  ].map((part, i) => ({ ...part, name: `blank-${i + 1}` })),
});

function face({ scale }: Question): FieldsFace {
  const rootToken = (base: number) => notationToken({
    kind: "root", index: null, radicand: { kind: "num", text: String(base * scale ** 2) },
  });
  const mathPrompt = [rootToken(3), wordToken(","), wordToken(decimal(18 * scale)), wordToken(","),
    rootToken(2), wordToken(","), wordToken(decimal(15 * scale))];
  return {
    kind: "fields", prompt: mathPrompt.map(tokenText).join(" "), mathPrompt,
    rows: positions.map((label, i) => ({ label, blank: `blank-${i + 1}` })),
  };
}

const list = ({ scale }: Limits): Question[] =>
  Array.from({ length: scale.max - scale.min + 1 }, (_, i) => ({ scale: scale.min + i }));
const item = (question: Question) => ({ question, answer: answer(question) });

export const orderRoots: Shape<Limits, Question> = {
  id: ORDERED_ROOTS_SHAPE,
  version: 1,
  answerKind: "ordered-roots",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { scale: scales }, {}), limits => limits.scale.max - limits.scale.min + 1),
  ...smallSpace({
    list, item,
    difficulty: ({ scale }) => scale,
    width: q => 100 * q.scale + face(q).prompt.length,
  }),
  forms(limits) {
    const questions = list(limits);
    const longestPrompt = questions.reduce((widest, q) => face(q).prompt.length > face(widest).prompt.length ? q : widest);
    const largest = questions[questions.length - 1];
    return [...new Set([longestPrompt, largest])].map(item);
  },
  face,
  answer,
  steps({ scale }) {
    return [
      { text: `${2 * scale ** 2} < ${(15 * scale) ** 2 / 100} < ${3 * scale ** 2} < ${(18 * scale) ** 2 / 100}`, marks: [] },
      { text: answerLine(answer({ scale })), marks: [] },
    ];
  },
  solveAgain([prompt, ...labels]) {
    if (labels.length !== positions.length || labels.some((row, i) => row !== `${positions[i]}□`)) return null;
    const read = /^√\((\d+)\) , (\d+(?:\.\d)?) , √\((\d+)\) , (\d+(?:\.\d)?)$/.exec(prompt);
    if (!read) return null;
    const [, larger, high, smaller, low] = read;
    const scale = Math.sqrt(Number(smaller) / 2);
    if (!Number.isInteger(scale) || scale < scales.min || scale > scales.max ||
        String(3 * scale ** 2) !== larger || String(2 * scale ** 2) !== smaller ||
        decimal(18 * scale) !== high || decimal(15 * scale) !== low) return null;
    const entries = [
      { kind: "root-value" as const, square: 100 * Number(larger), value: root(3, scale) },
      { kind: "decimal" as const, square: Math.round(10 * Number(high)) ** 2, value: high },
      { kind: "root-value" as const, square: 100 * Number(smaller), value: root(2, scale) },
      { kind: "decimal" as const, square: Math.round(10 * Number(low)) ** 2, value: low },
    ].sort((a, b) => a.square - b.square);
    return { question: { scale }, answer: { parts: entries.map(({ kind, value }, i) => ({
      kind, value, name: `blank-${i + 1}`,
    })) } };
  },
};
