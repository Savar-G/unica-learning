import { PRINT_RULES, type Face, type Rect, type Side } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import type { AnswerArea, BracketPlace, ItemPlace, PageTemplate, TokenPlace } from "./template-types";

export const DIVISION_REVIEW_TEMPLATE = "division-review-2-plus-4";
export const DIVISION_CONTINUATIONS = {
  brackets: "division-review-brackets",
  fourInline: "division-review-4-plus-4",
  sixInline: "division-review-6-plus-4",
  bracketFirst: "division-review-2-brackets-then-4",
} as const;
const continuationIds: readonly string[] = Object.values(DIVISION_CONTINUATIONS);
export const isDivisionContinuation = (template: string): boolean => continuationIds.includes(template);
export const isDivisionReviewTemplate = (template: string): boolean => template === DIVISION_REVIEW_TEMPLATE || isDivisionContinuation(template);

/** A split fact uses two short number cells. An expression uses one longer prompt cell. */
export function divisionContinuationTokensFit(template: string, face: Face): boolean {
  if (!isDivisionContinuation(template) || face.kind !== "equation" || face.tokens.length !== 5) return true;
  return face.tokens.every(token => !("text" in token) || token.text.length <= 3);
}

/** Paired plain boxes with horizontal clearance for two bracket columns on Letter. */
export const DIVISION_REVIEW = {
  quotientWidth: 78,
  divisorWidth: 16,
  reach: PRINT_RULES.reach,
  workHeight: 90,
  maxInstructionCharacters: 100,
} as const;

function divisionInstructionSplit(instruction: string): number {
  // The Section 09 text column is narrower, so keep the wording and wrap it across the two instruction lines.
  return instruction.startsWith("Divide. ") && instruction.length > 62 ? instruction.lastIndexOf(" ", 62) : -1;
}

export function divisionReviewInstruction(rect: Rect, instruction: string): { rect: Rect; text: string }[] {
  const h = PRINT_RULES.frame.instruction.h;
  const split = divisionInstructionSplit(instruction);
  const lines = split > 0 ? [instruction.slice(0, split), instruction.slice(split + 1)] : [instruction];
  return lines.map((text, i) => ({ rect: { ...rect, y: rect.y + i * h, h }, text }));
}

/** Use the compact day heading when a wrapped instruction needs both lines above the first question. */
export function divisionReviewHeading(template: string, timeLog: boolean, title: string, instruction: string) {
  const pitch = TYPE_ROLES[PRINTED_ROLES.heading].lineHeight;
  const split = isDivisionReviewTemplate(template) && timeLog && title.length > 30 ? title.lastIndexOf(" ", Math.ceil(title.length * 0.6)) : -1;
  if (split <= 0) return { lines: [title], pitch, extra: 0, compact: false };
  const compact = divisionInstructionSplit(instruction) > 0;
  return { lines: [title.slice(0, split), title.slice(split + 1)], pitch, extra: compact ? 0 : pitch, compact };
}

const { bracket, cell, line, outerMargin, spineZone, textHeight, answer } = PRINT_RULES;
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const areaAt = (answer: Rect, reach: Readonly<Record<keyof typeof PRINT_RULES.reach, number>>): AnswerArea => ({
  answer,
  reach: rect(answer.x - reach.left, answer.y - reach.top, answer.w + reach.left + reach.right, answer.h + reach.top + reach.bottom),
});
const liveLeft = (side: Side) => side === "front" ? spineZone : outerMargin;
type MakeSides = (count: number, place: (side: Side, index: number) => ItemPlace) => PageTemplate["sides"];

function bracketPlace(x: number, y: number, width: number, quotientWidth: number, digitPlaces: number, workHeight: number): BracketPlace {
  const { divisorWidth, reach } = DIVISION_REVIEW;
  const remainderOffset = divisorWidth + bracket.sign + quotientWidth + 37;
  const answerY = y + 41, answerHeight = 48;
  const signX = x + divisorWidth, numberX = signX + bracket.sign;
  const quotient = areaAt(rect(numberX, answerY, quotientWidth, answerHeight), reach);
  const remainder = areaAt(rect(x + remainderOffset, answerY + (answerHeight - answer.minHeight) / 2, answer.minWidth, answer.minHeight), reach);
  const bracketTop = quotient.reach.y + quotient.reach.h;
  const digitsY = bracketTop + line.height + line.gap;
  const digitsBottom = digitsY + cell.h;
  const labelX = quotient.reach.x + quotient.reach.w;
  const remainderLabel = rect(labelX, answerY + (answerHeight - textHeight) / 2, remainder.reach.x - labelX, textHeight);
  const digitWidth = quotientWidth / digitPlaces;
  return {
    slot: rect(x, y, width, digitsBottom + line.gap + workHeight - y),
    label: rect(x, y, PRINT_RULES.label.w, cell.h),
    question: rect(x, quotient.reach.y, remainder.reach.x + remainder.reach.w - x, digitsBottom - quotient.reach.y),
    above: [{ text: null, area: quotient }, { text: remainderLabel, area: null }, { text: null, area: remainder }],
    outside: rect(x, digitsY, divisorWidth, cell.h),
    sign: rect(signX, bracketTop + line.height, bracket.sign, line.gap + cell.h),
    inside: Array.from({ length: digitPlaces }, (_, i) => rect(numberX + i * digitWidth, digitsY, digitWidth, cell.h)),
    line: rect(signX, bracketTop, quotientWidth + bracket.sign, line.height),
    work: rect(x, digitsBottom + line.gap, remainderOffset + 9, workHeight),
    alignedQuotient: true,
  };
}

/** The original two inline division facts and four brackets. */
export function divisionReviewPlaces(
  makeSides: MakeSides,
  inlinePlace: (x: number, y: number, answerOffset: number) => TokenPlace,
): PageTemplate {
  const { divisorWidth, quotientWidth, workHeight } = DIVISION_REVIEW;
  const remainderOffset = divisorWidth + bracket.sign + quotientWidth + 37;
  const sides = makeSides(6, (side, index) => {
    const left = liveLeft(side) + 1;
    if (index < 2) return inlinePlace(left, 108 + index * 73, remainderOffset);
    const width = 234;
    return bracketPlace(left + (index - 2) % 2 * width, 246 + Math.floor((index - 2) / 2) * 222, width, quotientWidth, 2, workHeight);
  });
  for (const side of Object.values(sides)) side.frame.instruction.h *= 2;
  return {
    id: DIVISION_REVIEW_TEMPLATE, faces: ["equation", "bracket"],
    holds: {
      "places in its line": 5, "characters in a number": 2,
      "characters outside": 1, "characters inside": 2, "characters in an answer": 2,
      "lines of work": workHeight / PRINT_RULES.workLine,
    },
    sides,
  };
}

function inlineContinuationPlace(x: number, y: number, width: number): TokenPlace {
  const height = 62;
  const textY = y + (height - textHeight) / 2;
  const reach = PRINT_RULES.reach;
  const area = areaAt(rect(x + width - reach.right - answer.minWidth, y + (height - answer.minHeight) / 2, answer.minWidth, answer.minHeight), reach);
  function form(widths: readonly number[]) {
    let left = area.reach.x - line.gap - widths.reduce((sum, partWidth) => sum + partWidth, 0);
    return [...widths.map(partWidth => {
      const text = rect(left, textY, partWidth, textHeight);
      left += partWidth;
      return { text, area: null };
    }), { text: null, area }];
  }
  return {
    slot: rect(x, y, width, height), label: rect(x, textY, PRINT_RULES.label.w, textHeight),
    question: rect(x + PRINT_RULES.label.w, textY, area.reach.x - x - PRINT_RULES.label.w, textHeight),
    forms: [form([76, 12]), form([33, 12, 33, 12])], from: "first", rule: null,
  };
}

/** Use the same bracket design for two- and three-digit dividends, with exactly three lines of working space. */
export function divisionContinuationTemplates(makeSides: MakeSides): PageTemplate[] {
  const workHeight = 3 * PRINT_RULES.workLine;
  const profiles = [
    { id: DIVISION_CONTINUATIONS.brackets, inline: 0, brackets: 4, bracketTop: 120, inlineTop: 108, bracketsFirst: true },
    { id: DIVISION_CONTINUATIONS.bracketFirst, inline: 4, brackets: 2, bracketTop: 120, inlineTop: 344, bracketsFirst: true },
    { id: DIVISION_CONTINUATIONS.fourInline, inline: 4, brackets: 4, bracketTop: 270, inlineTop: 108, bracketsFirst: false },
    { id: DIVISION_CONTINUATIONS.sixInline, inline: 6, brackets: 4, bracketTop: 310, inlineTop: 108, bracketsFirst: false },
  ];
  return profiles.map(({ id, inline, brackets, bracketTop, inlineTop, bracketsFirst }) => {
    const sides = makeSides(inline + brackets, (side, index) => {
      const useBracket = bracketsFirst ? index < brackets : index >= inline;
      const placeIndex = useBracket ? index - (bracketsFirst ? 0 : inline) : index - (bracketsFirst ? brackets : 0);
      const left = liveLeft(side) + 1, width = 234;
      const x = left + placeIndex % 2 * width, row = Math.floor(placeIndex / 2);
      return useBracket
        ? bracketPlace(x, bracketTop + row * 196, width, DIVISION_REVIEW.quotientWidth, 3, workHeight)
        : inlineContinuationPlace(x, inlineTop + row * 64, width);
    });
    for (const side of Object.values(sides)) side.frame.instruction.h *= 2;
    return {
      id, sides, faces: inline ? ["equation", "bracket"] : ["bracket"],
      holds: {
        "places in its line": 5, "characters in a number": 7,
        "characters outside": 1, "characters inside": 3, "characters in an answer": 4,
        "lines of work": 3,
      },
    };
  });
}
