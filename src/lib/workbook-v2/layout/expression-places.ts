import { CONTENT_WIDTH, contentLeft, FULL_WIDTH_MATH, FULL_WIDTH_MATH_PROMPT_HEIGHT, FULL_WIDTH_WIDE_ANSWER, PRINT_RULES, faceTokenText, type Face, type Rect, type Region, type Side } from "../contract";
import { roleAdvanceWidth } from "./text-width";
import { tokenRole } from "../type-roles";
import { rect } from "../page-geometry";
import { areaAt } from "./answer-area";
import { ROWS_BOTTOM } from "./beside-frame";
import { frame } from "./page-frame";
import type { Needs } from "./template-needs";
import type { PageTemplate, TokenCell, TokenPlace } from "./template-types";
import { WORKSHEET_MATH_GAP, worksheetAnswerGap, worksheetMathWidth } from "./worksheet-math-ink";

const LINE = { top: 90, pitch: 60, rows: 10 };
export const EXPRESSION_GRID = LINE;
const LABEL = PRINT_RULES.label.w + 2;
const TEXT_HEIGHT = PRINT_RULES.textHeight;

export const EXPRESSION = { sign: 12, characters: 9, line: 40 };
export function expressionPlace(slot: Rect, answerCharacters: number, align?: TokenCell["align"], opticalGap = false, fullAdvanceClearance = false): TokenPlace {
  const { answer, reach } = PRINT_RULES;
  const { x, y, w, h } = slot;
  const areaWidth = answerCharacters * answer.perCharacter + answer.extra;
  const left = x + LABEL + (opticalGap ? 2 : 0);
  const textTop = y + (h - TEXT_HEIGHT) / 2;
  const answerBox = rect(x + w - reach.right - areaWidth, y + (h - answer.minHeight) / 2, areaWidth, answer.minHeight);
  const afterEquals = opticalGap ? worksheetAnswerGap("=", fullAdvanceClearance) : reach.left;
  const equalsWidth = opticalGap ? worksheetMathWidth("=") : EXPRESSION.sign;
  const equalsLeft = answerBox.x - afterEquals - equalsWidth;
  const leftClear = opticalGap ? WORKSHEET_MATH_GAP : reach.left;
  const area = areaAt(answerBox, reach.right, reach.top, leftClear);
  const form: TokenCell[] = [
    { text: rect(left, textTop, equalsLeft - left, TEXT_HEIGHT), area: null, align },
    { text: rect(equalsLeft, textTop, equalsWidth, TEXT_HEIGHT), area: null, ...(opticalGap && { align: "left" }) },
    { text: null, area },
  ];
  return { slot, label: rect(x, textTop, PRINT_RULES.label.w, TEXT_HEIGHT), question: rect(left, textTop, answerBox.x - afterEquals - left, TEXT_HEIGHT), forms: [form], from: "last", rule: null };
}

export function expressionHolds(answerCharacters: number): Needs {
  return { "places in its line": 3, "characters in a number": EXPRESSION.line, "characters in a place name": answerCharacters, "characters in an answer": answerCharacters };
}

export function expressions(id: string, answerCharacters = EXPRESSION.characters, rows = LINE.rows): PageTemplate<TokenPlace> {
  const pitch = LINE.pitch * LINE.rows / rows;
  const side = (s: Side) => ({ frame: frame(s), places: Array.from({ length: rows }, (_, i) =>
    expressionPlace(rect(contentLeft(s), LINE.top + i * pitch, CONTENT_WIDTH, pitch), answerCharacters)) });
  return { id, faces: ["equation"], holds: expressionHolds(answerCharacters), sides: { front: side("front"), back: side("back") } };
}

const FULL_WIDTH_MATH_ROWS = 6;
const FULL_WIDTH_MATH_CHARACTERS = "thousandths".length;

const WIDE_ANSWER_CHARACTERS = 16;

export function fullWidthMathPlaces(
  side: Side, count: number, expressionHeight = FULL_WIDTH_MATH_PROMPT_HEIGHT, wideAnswer = false, top = LINE.top, fullAdvanceClearance = false, faces: readonly Face[] = [],
): TokenPlace[] {
  const pitch = (ROWS_BOTTOM - top) / count;
  const answerCharacters = wideAnswer ? WIDE_ANSWER_CHARACTERS : FULL_WIDTH_MATH_CHARACTERS;
  const x = contentLeft(side);
  const widest = Math.max(0, ...faces.map(face => {
    const prompt = face.kind === "equation" ? face.tokens[0] : undefined;
    if (!prompt || "blank" in prompt) return 0;
    const text = faceTokenText(prompt);
    if ("text" in prompt) return roleAdvanceWidth(text, tokenRole(text));
    return worksheetMathWidth(text.replace(/\s+/g, ""));
  }));
  return Array.from({ length: count }, (_, i) => {
    const y = top + i * pitch;
    const place = expressionPlace(rect(x, y, CONTENT_WIDTH, expressionHeight), answerCharacters, widest ? "left" : "right", wideAnswer, fullAdvanceClearance);
    if (widest) {
      const [prompt, equals, blank] = place.forms[0];
      const room = prompt.text!;
      const offset = Math.min(room.w, Math.ceil(widest) + WORKSHEET_MATH_GAP) - room.w;
      const line = equals.text!;
      const { answer } = blank.area!;
      place.forms = [[{ ...prompt, text: { ...room, w: room.w + offset } },
        { ...equals, text: { ...line, x: line.x + offset } },
        { ...blank, area: areaAt({ ...answer, x: answer.x + offset }, PRINT_RULES.reach.right, PRINT_RULES.reach.top, WORKSHEET_MATH_GAP) }]];
      place.question = { ...place.question, w: place.question.w + offset };
    }
    return { ...place, slot: rect(x, y, CONTENT_WIDTH, pitch),
      work: rect(x + LABEL, y + expressionHeight, CONTENT_WIDTH - LABEL, pitch - expressionHeight) };
  });
}

export function fullWidthMath(id: typeof FULL_WIDTH_MATH | typeof FULL_WIDTH_WIDE_ANSWER): PageTemplate<TokenPlace> {
  const wide = id === FULL_WIDTH_WIDE_ANSWER;
  const side = (s: Side) => ({ frame: frame(s), places: fullWidthMathPlaces(s, FULL_WIDTH_MATH_ROWS, undefined, wide) });
  return {
    id, faces: ["equation"], holds: expressionHolds(wide ? WIDE_ANSWER_CHARACTERS : FULL_WIDTH_MATH_CHARACTERS),
    sides: { front: side("front"), back: side("back") },
  };
}

export function shiftInlineAnswerColumn(region: Region, dx: number): Region {
  const move = (area: Rect) => ({ ...area, x: area.x + dx });
  if (region.role === "answer" || region.role === "reach") {
    return { ...region, rect: move(region.rect), ink: region.ink.map(mark => ({ ...mark, rect: move(mark.rect) })) };
  }
  if (region.role !== "question") return region;
  return { ...region, rect: { ...region.rect, w: region.rect.w + dx },
    ink: region.ink.map((mark, i) => ({ ...mark, rect: i === 0 ? { ...mark.rect, w: mark.rect.w + dx } : move(mark.rect) })) };
}
