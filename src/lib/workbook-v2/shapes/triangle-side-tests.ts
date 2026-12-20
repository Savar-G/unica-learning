import type { Answer } from "../contract";
import { isRecord } from "../fields";
import { diagramLabel, diagramValues, type LengthDiagram } from "../layout/length-diagram";
import type { Ink } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Limits = { size: Range; mode?: string };
type Triangle = { size: number; mode: string };
const sizes = { min: 1, max: 8 };
const modes = ["right", "not-right"] as const;
const testKey = (right: boolean): Answer => ({ parts: [{ name: "answer", kind: "yes-no", value: right ? "yes" : "no" }] });
const heightKey = (n: number): Answer => ({ parts: [{ name: "answer", kind: "whole-number", value: String(n) }] });
const sides = (q: Triangle) => [3 * q.size, 4 * q.size, (q.mode === "right" ? 5 : 6) * q.size];
const testPrompt = (q: Triangle) => `Right triangle: ${sides(q).join(", ")}?`;
const heightPrompt = (q: Triangle) => `Equal sides ${13 * q.size}, base ${10 * q.size}; h`;

function make(test: boolean): Shape<Limits, Triangle> {
  const forms = test ? modes : ["height"];
  const prompt = test ? testPrompt : heightPrompt;
  const answer = (q: Triangle) => test ? testKey(q.mode === "right") : heightKey(12 * q.size);
  const list = ({ mode, size }: Limits): Triangle[] => forms.filter(form => mode === undefined || mode === "any" || mode === form)
    .flatMap(form => Array.from({ length: size.max - size.min + 1 }, (_, i) => ({ mode: form, size: size.min + i })));
  return {
    id: test ? "geometry.right-triangle-test" : "geometry.isosceles-height", version: 1,
    answerKind: test ? "yes-no" : "whole-number",
    readLimits: raw => readLimitsThat(readLimitFields(raw, { size: sizes }, test ? { mode: [...forms, "any"] } : {}), l => list(l).length),
    ...smallSpace({
      list, item: question => ({ question, answer: answer(question) }),
      form: q => q.mode, width: q => prompt(q).length, difficulty: q => q.size + (q.mode === "not-right" ? 8 : 0),
    }),
    face: q => expressionFace(prompt(q)),
    answer,
    steps(q) {
      const [a, b, c] = sides(q);
      const worked = test ? `The leg squares sum to ${a * a + b * b}. The longest side squared is ${c * c}.` :
        `Half the base is ${5 * q.size}. Subtract its square from the square of an equal side.`;
      return [worked, answer(q).parts[0].value].map(text => ({ text, marks: [] }));
    },
    solveAgain(rows) {
      const printed = expressionOf(rows) ?? "";
      if (test) {
        const found = /^Right triangle: (\d+), (\d+), (\d+)\?$/.exec(printed);
        if (!found) return null;
        const [a, b, c] = found.slice(1).map(Number);
        const size = a / 3;
        const mode = c === 5 * size ? "right" : "not-right";
        if (!Number.isInteger(size) || !within(size, sizes) || a + b <= c || b !== 4 * size || (mode === "not-right" && c !== 6 * size)) return null;
        return { question: { size, mode }, answer: testKey(a ** 2 + b ** 2 === c ** 2) };
      }
      const found = /^Equal sides (\d+), base (\d+); h$/.exec(printed);
      if (!found) return null;
      const hyp = Number(found[1]), base = Number(found[2]), size = hyp / 13;
      if (!Number.isInteger(size) || !within(size, sizes) || base !== 10 * size) return null;
      return { question: { size, mode: "height" }, answer: heightKey(Math.sqrt(hyp ** 2 - (base / 2) ** 2)) };
    },
  };
}

export const rightTriangleTest = make(true);
export const isoscelesHeight = make(false);

export function isoscelesHeightDiagram(shape: string | undefined, raw: unknown): LengthDiagram | null {
  if (shape !== isoscelesHeight.id || !isRecord(raw) || typeof raw.size !== "number" || !Number.isInteger(raw.size) || !within(raw.size, sizes)) return null;
  const a = [110, 112] as const, b = [180, 112] as const, c = [145, 28] as const, foot = [145, 112] as const;
  return { segments: [[a, b], [a, c], [b, c], [c, foot], [[145, 103], [154, 103]], [[154, 103], [154, 112]], [[122, 68], [132, 72]], [[158, 72], [168, 68]]],
    labels: [diagramLabel([107, 114], "AB", 10 * raw.size), diagramLabel([34, 52], "AC", 13 * raw.size),
      diagramLabel([160, 52], "BC", 13 * raw.size), { at: [115, 91], text: "h" }] };
}

export function isoscelesHeightAnswerFromDiagram(ink: readonly Ink[]): Answer | null {
  const sides = diagramValues(ink);
  const base = Number(sides.get("AB")), left = Number(sides.get("AC")), right = Number(sides.get("BC"));
  if (left !== right || !Number.isSafeInteger(base) || !Number.isSafeInteger(left) || base <= 0 || left <= base / 2) return null;
  const value = Math.sqrt(left * left - (base / 2) ** 2);
  return Number.isInteger(value) ? heightKey(value) : null;
}
