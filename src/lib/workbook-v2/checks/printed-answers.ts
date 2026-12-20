import { readPrintedLine } from "../layout/printed-line";
import { proofDiagram } from "../layout/area-proof";
import { isWorkingMath, WORKING_MIXED, PROOF_SHAPE } from "../contract";
import { answerLine, isWorkedLinearEquation, isWorkedPolynomial, tokenText, type Answer, type BookItem, type Face, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { GUIDED_FRACTION_TEMPLATE } from "../layout/guided-fraction";
import { FRACTION_GLYPH_ROLE } from "../layout/stacked-fraction-geometry";
import { guidedDenominatorsAlign, readStackedFractionLine } from "./stacked-fraction-read";
import { canonicalJson } from "../hash";
import { notationText } from "../notation";
import type { Shape, ShapeLibrary } from "../shapes";
import { STORY_SHAPE_ID, storyShape } from "../shapes/story";
import { answerProblem } from "./answer-form";
import { pageIdOf } from "./findings";
import { storyAnswerProblem } from "./story-answers";
import { rewriteTerms } from "../layout/fraction-rewrite-place";
import { readStackedRewrites } from "./rewrite-print";
import { bottom, EPSILON, inside, isBefore, overlaps } from "./rects";

export const BLANK = "□";
interface Piece { rect: Rect; text: string }

function sameRow(a: Pick<Piece, "rect">, b: Pick<Piece, "rect">): boolean {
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

function proofRows(regions: readonly Region[], answer: Answer, diagramRequired = false): string[] {
  const questions = regions.filter(region => region.role === "question");
  const areas = regions.filter(region => region.role === "answer");
  if (questions.length !== 1 || areas.length !== answer.parts.length) return [];
  const [question] = questions;
  const ordered = answer.parts.map(part => areas.find(area => area.part === part.name));
  if (ordered.some((area, i) => !area || !inside(area.rect, question.rect) ||
    (i > 0 && (!ordered[i - 1] || !isBefore(ordered[i - 1]!.rect, area.rect))))) return [];

  const sides = question.ink.find(mark => mark.kind === "text" && mark.text.startsWith("The legs are "));
  const diagram = sides?.kind === "text" ? proofDiagram(question.rect, sides.text) : null;
  if (!diagram && diagramRequired) return [];
  const diagramMarks = new Set(diagram ? question.ink.filter(mark => inside(mark.rect, diagram.rect)) : []);
  if (diagram && canonicalJson([...diagramMarks].map(mark => {
    if (mark.kind === "math") { const { displayAlign: _align, displayInset: _inset, ...structural } = mark; return structural; }
    if (mark.kind !== "text") return mark;
    const { displayText: _displayText, displayRole: _displayRole, displayAlign: _displayAlign, displayNotation: _notation, displayInset: _inset, ...structural } = mark;
    return structural;
  })) !== canonicalJson(diagram.ink)) return [];
  const ink = new Set(question.ink.filter(mark => !diagramMarks.has(mark)));
  for (const [i, part] of answer.parts.entries()) {
    if (part.kind !== "proof-reason") continue;
    const rect = ordered[i]!.rect;
    const contained = question.ink.filter(mark => inside(mark.rect, rect));
    const labels = contained.filter(mark => mark.kind === "text");
    const boxes = contained.filter(mark => mark.kind === "outline");
    labels.sort((a, b) => sameRow(a, b) ? a.rect.x - b.rect.x : a.rect.y - b.rect.y);
    if (labels.length !== part.options?.length || boxes.length !== labels.length || contained.length !== labels.length * 2 ||
      labels.some((label, index) => label.text !== part.options?.[index].label)) return [];
    const paired = labels.map((label, index) => boxes.filter(box => sameRow(box, label) &&
      isBefore(box.rect, label.rect) && (index === 0 || isBefore(labels[index - 1].rect, box.rect))));
    if (paired.some(matches => matches.length !== 1) || new Set(paired.flat()).size !== boxes.length) return [];
    for (const mark of contained) ink.delete(mark);
    ink.add({ kind: "text", rect, role: labels[0].role, text: JSON.stringify(labels.map(label => label.text)), align: "left" });
  }
  const blanks = ordered.flatMap((area, i) => area && answer.parts[i].kind !== "proof-reason" ? [area.rect] : []);
  if (blanks.some(blank => [...ink].some(mark => overlaps(blank, mark.rect)))) return [];
  if (answer.parts.length === 5) {
    for (const blank of blanks.splice(0, 2)) {
      const caption = [...ink].find(mark => mark.kind === "text" && mark.rect.x === blank.x &&
        Math.abs(bottom(mark.rect) - blank.y + 10) <= EPSILON);
      if (caption?.kind !== "text") return [];
      ink.delete(caption);
      ink.add({ ...caption, text: caption.text + BLANK, rect: { ...caption.rect, y: blank.y } });
    }
    const areaCaptions = [...ink].filter(mark => mark.kind === "text" && mark.rect.y === ordered[0]!.rect.y);
    if (areaCaptions.length !== 2) return [];
    areaCaptions.forEach(mark => ink.delete(mark));
    const rows = printedRows([...ink], blanks);
    return [...rows.slice(0, 3), ...areaCaptions.map(mark => mark.kind === "text" ? mark.text : ""), ...rows.slice(3)];
  }
  return printedRows([...ink].map(mark => mark.kind === "flow"
    ? { ...mark, kind: "text", text: mark.tokens.map(tokenText).join(" "), align: "left" } : mark), blanks);
}

export function questionRows(regions: readonly Region[], face: Face, template?: string, answer?: Answer): string[] {
  if (answer?.parts.some(part => part.kind === "proof-reason")) return proofRows(regions, answer);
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
  if (face.kind === "fields" && face.lineReading) {
    const graphs = regions.filter(region => region.role === "graph");
    const line = graphs.length === 1 ? readPrintedLine(graphs[0]) : null;
    const [prompt, ...labels] = printedRows(ink, blanks);
    return line && prompt ? [prompt, line, ...labels] : [];
  }
  if (face.kind === "fields" && face.mathPrompt) {
    const first = Math.min(...ink.filter(mark => mark.kind === "text" || mark.kind === "math").map(mark => mark.rect.y));
    const prompt = ink.filter(mark => mark.rect.y === first);
    return [...printedRows(prompt, [], " "), ...printedRows(ink.filter(mark => !prompt.includes(mark)), blanks)];
  }
  if (face.kind === "fields" && ink[0]?.kind === "flow") {
    const [flow, ...captions] = ink;
    const leftToRight = [...blanks].sort((a, b) => a.x - b.x);
    const labels = [...captions].sort((a, b) => a.rect.x - b.rect.x);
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
  const rows = printedRows(ink, blanks, rowSeparator(face));
  if (template && isWorkedLinearEquation(template) && rows.length === 2 && rows[1] === `x=${BLANK}`) {
    return [`${rows[0]}, ${rows[1]}`];
  }
  if (template && (isWorkingMath(template) || template === WORKING_MIXED) && rows.length === 2 && rows[1] === "=□") {
    return [printedRows(ink, blanks, " ")[0] + rows[1]];
  }
  if ((!template || isWorkedPolynomial(template)) && face.kind === "equation" && rows.length === 2 && rows[1] === `=${BLANK}`) return [rows.join("")];
  return rows;
}

const shown = (answer: Answer): string => (answer.parts.length === 1 ? answerLine(answer) : answer.parts.map((p) => `${p.name} ${p.value}`).join(", "));

const shapeOf = (shapes: ShapeLibrary, id: string): Shape | undefined => (id === STORY_SHAPE_ID ? (storyShape as Shape) : shapes.get(id));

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
  for (const region of pages.flatMap((p) => p.regions)) {
    if (region.item === null) continue;
    const own = found.get(region.item);
    if (own) own.push(region);
    else found.set(region.item, [region]);
  }
  return found;
}

const placeOf = (item: BookItem): string => `Sheet "${item.sheetId}", ${item.side} side, question ${item.number}`;

export function answerFormProblem(item: BookItem, shapes: ShapeLibrary): string | null {
  const shape = shapeOf(shapes, item.shape);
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
  const rows = item.shape === PROOF_SHAPE ? proofRows(own, item.answer, item.shapeVersion >= 2) : questionRows(own, item.face, template);
  const problem = problemOf(item, rows, shapeOf(shapes, item.shape), own);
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
