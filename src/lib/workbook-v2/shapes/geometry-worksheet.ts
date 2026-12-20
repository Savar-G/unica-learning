import { answerLine, type Answer, type FieldsFace, type Ink } from "../contract";
import { diagramLabel, diagramValues, type LengthDiagram } from "../layout/length-diagram";
import { isRecord } from "../fields";
import { readLevel9Root } from "../level-9-roots";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const modes = ["relation", "equilateral"] as const;
type Mode = typeof modes[number];
type Question = { mode: Mode; size: number };
type Limits = { mode: Mode | "any"; size: Range };
const sizes = { min: 1, max: 6 };
const permutations = ["abc", "acb", "bac", "bca", "cab", "cba"];
const labels = { relation: ["Hyp.", "Rule"], equilateral: ["Height", "Area"] };
const square = (n: string) => n + "^2";

function relation(first: string, second: string, hyp: string): Answer {
  return { parts: [
    { name: "blank-1", kind: "proof-expression", value: hyp },
    { name: "blank-2", kind: "proof-equation", value: [first, second].sort().map(square).join("+") + "=" + square(hyp) },
  ] };
}
function equalSide(n: number): Answer {
  const multiple = (value: number) => value === 1 ? "sqrt(3)" : `${value}sqrt(3)`;
  return { parts: [
    { name: "blank-1", kind: "finished-root", value: multiple(n) },
    { name: "blank-2", kind: "finished-root", value: multiple(n * n) },
  ] };
}
function answer(q: Question) {
  if (q.mode === "equilateral") return equalSide(q.size);
  const [first, second, hyp] = permutations[q.size - 1];
  return relation(first, second, hyp);
}
const prompt = (q: Question) => q.mode === "relation" ? `Legs ${permutations[q.size - 1][0]} and ${permutations[q.size - 1][1]}` :
  `Equal sides of ${2 * q.size}`;
const face = (q: Question): FieldsFace => ({ kind: "fields", prompt: prompt(q), graphing: false, labelledDiagram: true,
  rows: labels[q.mode].map((label, i) => ({ label, blank: `blank-${i + 1}` })) });
const list = ({ mode, size }: Limits): Question[] => modes.filter(form => mode === "any" || mode === form)
  .flatMap(form => Array.from({ length: size.max - size.min + 1 }, (_, i) => ({ mode: form, size: size.min + i })));

export const geometryWorksheet: Shape<Limits, Question> = {
  id: "geometry.worksheet", version: 1, answerKind: "geometry-worksheet",
  readLimits: raw => readLimitsThat(readLimitFields(raw, { size: sizes }, { mode: [...modes, "any"] }), l => list(l).length),
  ...smallSpace({
    list, item: question => ({ question, answer: answer(question) }),
    form: q => q.mode, difficulty: q => q.size + (q.mode === "equilateral" ? 6 : 0),
    width: q => 100 * Math.max(...answer(q).parts.map(p => p.value.length)) + prompt(q).length,
  }),
  face, answer,
  steps(q) {
    const work = q.mode === "relation" ? "The hypotenuse is opposite the marked right angle. Add the squares of the two legs." :
      "The altitude divides the base into two equal parts. Find the height using a right triangle, then use half the base times the height.";
    return [work, answerLine(answer(q))].map(text => ({ text, marks: [] }));
  },
  solveAgain([prompt, ...rows]) {
    const match = /^Legs ([abc]) and ([abc])$/.exec(prompt ?? "");
    const equal = /^Equal sides of (2|4|6|8|10|12)$/.exec(prompt ?? "");
    const mode = match ? "relation" : "equilateral";
    if (rows.length !== 2 || rows.some((row, i) => row !== labels[mode][i] + "□")) return null;
    if (match && match[1] !== match[2]) {
      const hyp = [..."abc"].find(letter => !match.slice(1).includes(letter))!;
      return { question: { mode, size: permutations.indexOf(match[1] + match[2] + hyp) + 1 },
        answer: relation(match[1], match[2], hyp) };
    }
    if (!equal) return null;
    const side = Number(equal[1]), half = side / 2;
    const height = readLevel9Root(`sqrt(${side * side - half * half})`);
    const area = readLevel9Root(`${half}*${height?.value}`);
    if (!height || !area) return null;
    const parts = [height.value, area.value].map((value, i) => ({ name: `blank-${i + 1}`, kind: "finished-root" as const, value }));
    return { question: { mode, size: half }, answer: { parts } };
  },
};

const lowerLeft = [25, 106] as const, lowerRight = [120, 106] as const, topLeft = [25, 27] as const;
const base: LengthDiagram["segments"] = [[lowerLeft, lowerRight], [lowerLeft, topLeft], [topLeft, lowerRight]];
const rightAngle: LengthDiagram["segments"] = [[[25, 96], [35, 96]], [[35, 96], [35, 106]]];

export function geometryWorksheetDiagram(shape: string | undefined, raw: unknown): LengthDiagram | null {
  if (shape !== geometryWorksheet.id || !isRecord(raw) || typeof raw.size !== "number" || !within(raw.size, sizes)) return null;
  if (raw.mode === "relation") {
    const [bottom, vertical, hyp] = permutations[raw.size - 1];
    return { segments: [...base, ...rightAngle], labels: [
      { at: [35, 109], text: bottom }, { at: [-32, 64], text: vertical }, { at: [53, 54], text: hyp },
    ] };
  }
  if (raw.mode !== "equilateral") return null;
  const apex = [73, 22] as const, middle = [73, 106] as const;
  return { segments: [[lowerLeft, lowerRight], [lowerLeft, apex], [lowerRight, apex], [apex, middle]],
    labels: [diagramLabel([63, 109], "AB", 2 * raw.size), { at: [43, 68], text: "h" }] };
}

export function geometryWorksheetAnswerFromDiagram(ink: readonly Ink[], question: unknown): Answer | null {
  if (isRecord(question) && question.mode === "equilateral") {
    const side = Number(diagramValues(ink).get("AB"));
    if (!Number.isInteger(side) || side % 2 !== 0 || !within(side / 2, sizes)) return null;
    return equalSide(side / 2);
  }
  const letters = ink.flatMap(mark => mark.kind === "text" ? mark.text : []);
  return letters.length === 3 && [...letters].sort().join("") === "abc" ? relation(letters[0], letters[1], letters[2]) : null;
}
