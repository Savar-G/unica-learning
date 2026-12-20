import { geometryPromptLines, longGeometryPrompt } from "./level-nine-style";
import { faceTokenText, type Answer, type Face, type FaceToken } from "../contract";
import type { Item, Shape } from "../shapes/shape";
import type { PageTemplate } from "./templates";
import { columnTrailingPlaces } from "./decimal-stack-positions";

export type Needs = Readonly<Record<string, number>>;

const answerSize = (parts: Answer["parts"]): number => parts.reduce((most, part) => Math.max(most, part.value.length), 0);

function numberCharacters(token: FaceToken): number {
  if ("text" in token) return longGeometryPrompt(token.text) ? Math.max(...geometryPromptLines(token.text).map(line => line.length)) : token.text.length;
  if ("notation" in token) {
    const n = token.notation;
    if (n.kind === "mixed" || (n.kind === "frac" && n.num.kind === "num" && n.den.kind === "num")) return faceTokenText(token).length;
  }
  return 0;
}

export function needsOf(face: Face, { parts }: Answer, holds?: Needs): Needs {
  const answer = answerSize(parts);
  if (face.kind === "column") {
    const [topTrailing, bottomTrailing] = columnTrailingPlaces(face);
    const top = face.top.length + topTrailing, bottom = face.bottom.length + bottomTrailing;
    return holds?.["characters in a stack answer"] === undefined
      ? { "digit places": Math.max(top, face.sign.length + bottom, answer) }
      : { "digit places": Math.max(top, bottom), "characters in a stack answer": answer };
  }
  if (face.kind === "bracket") {
    const bracketAnswer = face.above.some((token) => "blank" in token && token.blank === "remainder") ? Math.max(answer, face.outside.length) : answer;
    return { "characters outside": face.outside.length, "characters inside": face.inside.length, "characters in an answer": bracketAnswer, "lines of work": face.workLines };
  }
  if (face.kind === "figure") return { bars: face.figure.parts.length };
  if (face.kind === "story") return { "characters in an answer": answer };
  if (face.kind === "fields") return { rows: face.rows.length, "characters in the prompt": face.prompt.length, "characters in a label": face.rows.reduce((most, r) => Math.max(most, r.label.length), 0), "characters in an answer": answer };
  const answerBudget = holds?.["characters in an inline answer"] === undefined ? "characters in an answer" : "characters in an inline answer";
  const separateAnswer = face.kind === "equation" && holds?.[answerBudget] !== undefined;
  const characters = face.tokens.reduce((most, token) => Math.max(most, numberCharacters(token)), separateAnswer ? 0 : answer);
  if (face.kind === "sequence") return { terms: face.tokens.length, "characters in a number": characters };
  const needs = { "places in its line": face.tokens.length, "characters in a number": characters };
  const withPlaceName = parts.some(part => part.kind === "place-name") ? { ...needs, "characters in a place name": "thousandths".length } : needs;
  return separateAnswer ? { ...withPlaceName, [answerBudget]: answer } : withPlaceName;
}

export function oversizedEquationAnswer(template: PageTemplate, shape: Shape, limits: unknown): Item<unknown> | null {
  const capacity = template.holds["characters in an inline answer"] ?? template.holds["characters in an answer"];
  if (capacity === undefined || !template.faces.includes("equation")) return null;
  let widest: Item<unknown> | null = null;
  let width = capacity;
  for (const question of shape.list?.(limits) ?? []) {
    if (shape.face(question).kind !== "equation") continue;
    const answer = shape.answer(question);
    const size = answerSize(answer.parts);
    if (size <= width) continue;
    width = size;
    widest = { question, answer };
  }
  return widest;
}

export function oversizedColumnItem(template: PageTemplate, shape: Shape, limits: unknown): Item<unknown> | null {
  if (!template.faces.includes("column") || template.holds["characters in a stack answer"] === undefined) return null;
  for (const question of shape.list?.(limits) ?? []) {
    const face = shape.face(question);
    if (face.kind !== "column") continue;
    const answer = shape.answer(question);
    const needs = needsOf(face, answer, template.holds);
    if (Object.entries(needs).some(([name, value]) => value > template.holds[name])) return { question, answer };
  }
  return null;
}
