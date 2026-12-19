import { regionWithSourceMinus } from "../layout/true-minus";
import { isCheckedLinear, isWorkingMath, WORKING_MIXED } from "../contract";
import { answerLine, isWorkedLinearEquation, isWorkedPolynomial, tokenText, type Answer, type BookItem, type Face, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { GUIDED_FRACTION_TEMPLATE } from "../layout/guided-fraction";
import { FRACTION_GLYPH_ROLE } from "../layout/stacked-fraction-geometry";
import { guidedDenominatorsAlign, readStackedFractionLine } from "./stacked-fraction-read";
import { canonicalJson } from "../hash";
import { notationText } from "../notation";
import { shapeAtVersion, type Shape, type ShapeLibrary } from "../shapes";
import { STORY_SHAPE_ID, storyShape } from "../shapes/story";
import { answerProblem } from "./answer-form";
import { pageIdOf } from "./findings";
import { storyAnswerProblem } from "./story-answers";
import { rewriteTerms } from "../layout/fraction-rewrite-place";
import { readStackedRewrites } from "./rewrite-print";
import { bottom, EPSILON } from "./rects";

export const BLANK = "□";
interface Piece { rect: Rect; text: string }

function sameRow(a: Piece, b: Piece): boolean {
  const shared = Math.min(bottom(a.rect), bottom(b.rect)) - Math.max(a.rect.y, b.rect.y);
  return shared > Math.min(a.rect.h, b.rect.h) / 2;
}

export const rowSeparator = (face: Face): string => (face.kind === "figure" ? " | " : "");

export function printedRows(ink: readonly Ink[], blanks: readonly Rect[] = [], separator = ""): string[] {
  const pieces = ink.flatMap((i): Piece[] => {
    if (i.kind === "text") return [i];
    if (i.kind === "math") return [{ rect: i.rect, text: notationText(i.notation) }];
    return [];
  });
  pieces.push(...blanks.map((rect) => ({ rect, text: BLANK })));
  const mark = separator.trim();
  if (mark !== "" && pieces.some((p) => p.text.includes(mark))) return [];
  const rows: Piece[][] = [];
  for (const piece of pieces.sort((a, b) => a.rect.y - b.rect.y)) {
    const row = rows.find(([first]) => sameRow(first, piece));
    if (row) row.push(piece);
    else rows.push([piece]);
  }
  return rows.map((row) => row.sort((a, b) => a.rect.x - b.rect.x).map((t) => t.text).join(separator));
}

export function questionRows(regions: readonly Region[], face: Face, template?: string): string[] {
  const question = regions.find((r) => r.role === "question");
  if (!question) return [];
  const { rect, ink } = question;
  if (face.kind === "story") {
    const [flow, ...other] = ink;
    const areas = regions.filter(r => r.role === "answer");
    return face.unit === undefined && other.length === 0 && flow?.kind === "flow" && areas.length === 1
      ? [flow.tokens.map(tokenText).join(" ") + BLANK]
      : [];
  }
  const blanks = regions.filter((r) => r.role === "answer" && r.rect.y < bottom(rect) - EPSILON && bottom(r.rect) > rect.y + EPSILON).map((r) => r.rect);
  if (face.kind === "fields" && ink[0]?.kind === "flow") {
    const [flow, ...captions] = ink;
    const readOrder = (a: Rect, b: Rect) => a.x - b.x || a.y - b.y;
    const leftToRight = [...blanks].sort(readOrder);
    const labels = [...captions].sort((a, b) => readOrder(a.rect, b.rect));
    if (flow?.kind !== "flow" || labels.length !== face.rows.length || leftToRight.length !== face.rows.length) return [];
    return [flow.tokens.map(tokenText).join(" "), ...labels.flatMap((label, i) =>
      label.kind === "text" && Math.abs(leftToRight[i].x - label.rect.x) <= EPSILON &&
      bottom(label.rect) < leftToRight[i].y ? [label.text + BLANK] : [])];
  }
  if (ink.some((mark) => mark.kind === "fill") && rewriteTerms(face)) return readStackedRewrites(ink, blanks) ?? [];
  const mathLabel = regions.some(region => region.role === "label" &&
    region.ink.some(mark => mark.kind === "text" && mark.role === FRACTION_GLYPH_ROLE));
  if (face.kind === "equation" && mathLabel && ink.some(mark => mark.kind === "fill")) {
    const rows = readStackedFractionLine(ink, blanks) ?? [];
    return face.tokens.some(token => "notation" in token)
      ? rows.map(row => row.replaceAll("/", "⁄").replace(/[+−-]/g, sign => sign === "+" ? " + " : " − "))
      : rows;
  }
  if (template === GUIDED_FRACTION_TEMPLATE && !guidedDenominatorsAlign(ink, blanks)) return [];
  const check = template && isCheckedLinear(template);
  const checkLabels = check ? ink.filter(mark => mark.kind === "text" && mark.text === "Check:") : [];
  if (check && checkLabels.length !== 1) return [];
  const rows = printedRows(ink.filter(mark => !checkLabels.includes(mark)), blanks, rowSeparator(face));
  if (template && isWorkedLinearEquation(template) && rows.length === 2 && rows[1] === `x=${BLANK}`) {
    return [`${rows[0]}, ${rows[1]}`];
  }
  if (template && (isWorkingMath(template) || template === WORKING_MIXED)) {
    if (rows.length === 2 && rows[1] === "=□") return [printedRows(ink, blanks, " ")[0] + rows[1]];
    if (rows.length === 2 && rows[1] === "x=□") return [`${printedRows(ink, blanks, " ")[0]}, ${rows[1]}`];
    if (face.kind === "equation" && rows.length === 1 && face.tokens.some(token =>
      "text" in token && /^[-−]?\d+(?: [−+×÷-] \d+)+$/.test(token.text))) {
      return [rows[0].replace(/(?<=\d)[−+×÷-](?=\d)/g, " $& ")];
    }
  }
  if ((!template || isWorkedPolynomial(template)) && face.kind === "equation" && rows.length === 2 && rows[1] === `=${BLANK}`) return [rows.join("")];
  return rows;
}

const shown = (answer: Answer): string => (answer.parts.length === 1 ? answerLine(answer) : answer.parts.map((p) => `${p.name} ${p.value}`).join(", "));

const shapeOf = (shapes: ShapeLibrary, id: string, version: number): Shape | undefined =>
  id === STORY_SHAPE_ID ? (storyShape as Shape) : shapeAtVersion(shapes, id, version) ?? shapes.get(id);

function problemOf(item: BookItem, rows: readonly string[], shape: Shape | undefined, regions: readonly Region[]): string | null {
  const { answer } = item;
  const first = shape ? answerProblem(answer, shape.answerKind) : null;
  if (first) return `the answer ${first}`;
  if (shape?.id === STORY_SHAPE_ID && item.face.kind === "story") return storyAnswerProblem(item, regions);
  const printed = shape?.solveAgain(rows);
  if (!shape || !printed) return `the printed question cannot be read as ${item.shape}`;
  const second = answerProblem(printed.answer, shape.answerKind);
  if (second) return `the answer by another computation ${second}`;
  const differs = (other: string, by: string) => `the answer is "${shown(answer)}" by one computation and "${other}" by ${by}`;
  if (canonicalJson(printed.answer) !== canonicalJson(answer)) return differs(shown(printed.answer), "another");
  if (canonicalJson(printed.question) !== canonicalJson(item.question)) return "the page prints another question than the book holds";
  const last = item.steps.at(-1);
  if (last?.text !== answerLine(answer)) return differs(last?.text ?? "", "the worked steps");
  return last.marks.length === 0 ? null : "the last worked step is the answer and must draw nothing";
}

export function regionsByItem(pages: readonly PageModel[]): Map<string, Region[]> {
  const found = new Map<string, Region[]>();
  for (const page of pages) for (const printed of page.regions) {
    if (printed.item === null) continue;
    const region = page.mathSymbols === "true-minus" ? regionWithSourceMinus(printed) : printed;
    const own = found.get(printed.item);
    if (own) own.push(region);
    else found.set(printed.item, [region]);
  }
  return found;
}

const placeOf = (item: BookItem): string => `Sheet "${item.sheetId}", ${item.side} side, question ${item.number}`;

export function answerFormProblem(item: BookItem, shapes: ShapeLibrary): string | null {
  const shape = shapeOf(shapes, item.shape, item.shapeVersion);
  const problem = shape && answerProblem(item.answer, shape.answerKind);
  return problem ? `the answer ${problem}` : null;
}

export function checkAnswerForms(items: readonly BookItem[], shapes: ShapeLibrary): string[] {
  return items.flatMap((item) => {
    const problem = answerFormProblem(item, shapes);
    return problem ? [`${placeOf(item)}: ${problem}.`] : [];
  });
}

export function printedAnswerProblem(item: BookItem, own: readonly Region[], shapes: ShapeLibrary, template?: string): { rows: string[]; problem: string } | null {
  const rows = questionRows(own, item.face, template);
  const problem = problemOf(item, rows, shapeOf(shapes, item.shape, item.shapeVersion), own);
  return problem ? { rows, problem } : null;
}

export function printedAnswerChecker(pages: readonly PageModel[], shapes: ShapeLibrary, regions = regionsByItem(pages)) {
  const templates = new Map(pages.map(page => [page.id, page.template]));
  return (item: BookItem) => printedAnswerProblem(item, regions.get(item.id) ?? [], shapes, templates.get(pageIdOf(item)));
}

export function checkPrintedAnswers(pages: readonly PageModel[], items: readonly BookItem[], shapes: ShapeLibrary): string[] {
  const check = printedAnswerChecker(pages, shapes);
  return items.flatMap((item) => {
    const found = check(item);
    return found ? [`${placeOf(item)} (${found.rows.join(" ")}): ${found.problem}.`] : [];
  });
}
