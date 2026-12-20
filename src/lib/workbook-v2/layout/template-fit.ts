import { geometryPromptFits, geometryPromptLines, longGeometryPrompt } from "./level-nine-style";
import { fieldMathPrompt } from "./field-math-prompt";
import { proofDrawing } from "./area-proof";
import { AREA_PROOF_TEMPLATE, templateFamily, WORKING_MIXED, isStoryPairTemplate, isSystemTemplate, WORKED_SYSTEMS, isFactoringGuide, FULL_WIDTH_WIDE_ANSWER, answerLine, BRACKET_SIGN, pairedDivisionTemplate, faceTokenText, tokenText, type Answer, type Face, type FaceToken } from "../contract";
import { divisionContinuationTokensFit } from "./division-continuations";
import { bookGuidedPlace } from "./book-guided-fraction";
import { guidedFractionPlace, isBookFractionTemplate } from "./guided-fraction";
import { needsOf, type Needs } from "./template-needs";
import type { ItemPlace, PageTemplate, TokenCell, TokenPlace } from "./template-types";
import { unitFits } from "./story-unit";
import { placeRewrite, rewriteTerms, STACKED_REWRITE_TEMPLATE } from "./fraction-rewrite-place";
import { placeLinearWork } from "./linear-working";
import { PRINTED_ROLES, tokenRole } from "../type-roles";
import { roleTextWidth } from "./text-width";
import { placeForFace } from "./fraction-places";
import { storyPairRowsFit } from "./story-pair-working";
import { systemDrawing, systemLines } from "./system-working";
import { worksheetMathWidth } from "./worksheet-math-ink";
import { runCells } from "./text-run";
import { bookEquationOf, bookEquationRails, bookLinePlace } from "./book-equation";

export function cellsFor({ forms, from }: TokenPlace, tokens: readonly FaceToken[]): TokenCell[] | null {
  for (const form of forms) {
    const cells = from === "first" ? form.slice(0, tokens.length) : form.slice(Math.max(0, form.length - tokens.length));
    if (cells.length === tokens.length && tokens.every((token, i) => isAt(cells[i], token))) return cells;
  }
  return null;
}

const isAt = (cell: TokenCell, token: FaceToken): boolean => ("blank" in token ? cell.area : cell.text) !== null;

export function tokensOf(face: Face): readonly FaceToken[] {
  if (face.kind === "story") return [{ text: face.tokens.map(tokenText).join(" ") }, ...(face.unit === undefined ? [] : [{ text: face.unit }]), { blank: face.blank }];
  if (face.kind === "figure") return [...face.figure.parts.map((text) => ({ text })), { text: face.figure.totalLabel }, { text: face.prompt }, { blank: face.blank }];
  if (face.kind === "fields") return [{ text: face.prompt }, ...face.rows.flatMap((row): FaceToken[] => [{ text: row.label }, { blank: row.blank }])];
  return face.kind === "column" ? [] : face.kind === "bracket" ? face.above : face.tokens;
}

function hasCells(place: ItemPlace, face: Face): boolean {
  const tokens = tokensOf(face);
  if (face.kind === "column") return "topCells" in place;
  if (face.kind === "fields") return "fields" in place && face.rows.length <= place.fields.length;
  if (face.kind === "figure") return "frame" in place;
  if (face.kind === "story") return "flow" in place;
  if (face.kind === "bracket") return "above" in place && (!place.alignedQuotient || face.inside.length >= 2) && place.above.length === tokens.length && tokens.every((token, i) => isAt(place.above[i], token));
  return "forms" in place && cellsFor(place, tokens) !== null;
}

export function questionText(face: Face, answer: Answer): string {
  if (face.kind === "column") return `${face.top} ${face.sign} ${face.bottom} = ${answerLine(answer)}`;
  const value = (blank: string) => answer.parts.find((p) => p.name === blank)?.value ?? "?";
  const tokens = tokensOf(face).map((t) => ("blank" in t ? `[${value(t.blank)}]` : faceTokenText(t))).join(" ");
  return face.kind === "bracket" ? `${face.outside}${BRACKET_SIGN}${face.inside} = ${tokens}` : tokens;
}

function needsProblem(id: string, holds: Needs, needs: Needs): string | null {
  const name = Object.keys(needs).find((n) => !(needs[n] <= holds[n]));
  return name === undefined ? null : `needs ${needs[name]} ${name} and the template "${id}" has ${holds[name]}`;
}

export function placeProblem(template: PageTemplate, base: ItemPlace, face: Face, answer: Answer, number?: number): string | null {
  const place = placeForFace(base, face);
  if (!template.faces.includes(face.kind)) return `is ${face.kind === "equation" ? "an" : "a"} ${face.kind} question and the template "${template.id}" has no place for one`;
  if (template.id === AREA_PROOF_TEMPLATE && face.kind === "fields") {
    return proofDrawing(place.slot, face, answer) ? null : "does not fit the proof steps and choice row";
  }
  if (templateFamily(template.id) === "mixed-products") {
    const sign = face.kind === "equation" ? face.tokens[1] : undefined;
    const product = face.kind === "column" ? face.sign === "×" : sign && "text" in sign && sign.text === "×";
    if (!product) return "needs a multiplication question";
  }
  const digits = template.id === STACKED_REWRITE_TEMPLATE && "rewrite" in place ? place.maxNumeratorDigits : undefined;
  const holds = digits === undefined ? template.holds : { ...template.holds, "characters in an answer": digits };
  const problem = needsProblem(template.id, holds, needsOf(face, answer, holds));
  if (problem) return problem;
  if (pairedDivisionTemplate(template.id) && face.kind === "bracket") {
    const [quotient, marker, remainder] = face.above;
    const [q, r] = answer.parts;
    if (!/^[2-9]$/.test(face.outside) || face.above.length !== 3 || !("blank" in quotient) || quotient.blank !== "quotient" ||
        !("text" in marker) || marker.text !== "R" || !("blank" in remainder) || remainder.blank !== "remainder" ||
        answer.parts.length !== 2 || q.name !== "quotient" || r.name !== "remainder" || !/^\d$/.test(r.value)) {
      return `needs a one-digit divisor and named quotient and one-digit remainder answers in the template "${template.id}"`;
    }
  }
  if ("forms" in place && face.kind === "equation") {
    const cells = cellsFor(place, face.tokens);
    const checkPlainText = place.practice || place.fieldsVariant || template.id === AREA_PROOF_TEMPLATE;
    if (cells?.some(({ text }, i) => {
      const token = face.tokens[i];
      if (!text || !("text" in token)) return false;
      if (longGeometryPrompt(token.text)) {
        return !geometryPromptFits(geometryPromptLines(token.text), text);
      }
      return checkPlainText && roleTextWidth(token.text, tokenRole(token.text)) > text.w;
    })) return "does not fit the expression space beside the answer box";
  }
  if (face.kind === "fields" && face.labelledDiagram && (!("practice" in place) || place.practice?.kind !== "worksheet-diagram")) {
    return "needs a labelled figure next to the responses";
  }
  if (face.kind === "fields" && (face.lineReading || face.graphing === true) && (!("practice" in place) || (place.practice?.kind !== "grid" && place.practice?.kind !== "side-grid"))) {
    return "needs the printed line grid";
  }
  if ("fields" in place && face.kind === "fields") {
    const { prompt } = place;
    if ((place.practice?.kind === "side-grid" || place.practice?.kind === "worksheet-diagram") && face.rows.some((row, index) =>
      roleTextWidth(row.label, PRINTED_ROLES.fieldsLabel) > place.fields[index].label.w)) {
      return "does not fit the answer label beside the grid";
    }
    if (face.mathPrompt && fieldMathPrompt(prompt, face.mathPrompt).some(({ rect }) => rect.x + rect.w > prompt.x + prompt.w)) {
      return "does not fit the printed maths prompt";
    }
    if (!face.mathPrompt && (place.practice || "fieldsVariant" in base) &&
        roleTextWidth(face.prompt, place.practice?.kind === "side-grid" && face.prompt.startsWith("Table ")
          ? PRINTED_ROLES.expression : PRINTED_ROLES.fieldsPrompt) > prompt.w) return "does not fit the space for the drawing prompt";
  }
  if (template.id === FULL_WIDTH_WIDE_ANSWER && face.kind === "equation" && "forms" in place) {
    const [prompt, sign, blank] = face.tokens;
    const room = place.forms[0][0].text;
    if (face.tokens.length !== 3 || "blank" in prompt || !("text" in sign) || sign.text !== "=" || !("blank" in blank)) {
      return "needs one expression followed by an equals sign and an answer box";
    }
    if ("text" in prompt && room && roleTextWidth(prompt.text, tokenRole(prompt.text)) > room.w) {
      return "does not fit the space before the equals sign";
    }
  }
  if (isStoryPairTemplate(template.id) && face.kind === "fields" && "fields" in place && !storyPairRowsFit(place, face, template.id)) {
    return isFactoringGuide(template.id) ? "needs one or two labelled factoring answers" : "needs a story and two distinct quantity labels";
  }
  if (face.kind === "fields" && face.systemGuide && !isSystemTemplate(template.id)) return "needs a template that prints the system working guides";
  if (isSystemTemplate(template.id) && face.kind === "fields" && "fields" in place) {
    const lines = systemLines(face);
    if (!lines || lines.some(line => worksheetMathWidth(line) > place.prompt.w) || !systemDrawing(place.slot, face, template.id !== WORKED_SYSTEMS)) {
      return "needs room for its equations, working and labelled answer boxes";
    }
  }
  if ("rewrite" in place) {
    const largestLabel = isBookFractionTemplate(template.id) && number !== undefined ? number : template.sides.front.places.length;
    return placeRewrite(place, face, answer, largestLabel) ? null : "needs a rewrite with one numerator blank per given denominator";
  }
  if (face.kind === "column" && answer.parts.length !== 1) return `has ${answer.parts.length} answer parts and a stack has one answer area`;
  if (face.kind === "story" && "flow" in place && !unitFits(place, face.unit)) return `has the unit "${face.unit}", which is too wide to stand right of its answer box`;
  if ("linearWork" in place && place.linearWork) {
    return placeLinearWork(place, { face, answer, number: number ?? template.sides.front.places.length })
      ? null : "does not fit the worked linear equation row";
  }
  if (bookLinePlace(place)) {
    const item = { face, answer, number: template.sides.front.places.length };
    const left = bookEquationRails([place], [item]).get(place.slot.x);
    return left !== undefined && bookEquationOf(place, item, left) ? null : "does not fit the compact equation row";
  }
  if ("guidedFraction" in place) return face.kind === "equation" && (place.bookFraction ? bookGuidedPlace(place, face, answer, undefined, number) : guidedFractionPlace(place, face, answer))
    ? null : "does not fit the guided fraction row";
  if ("forms" in place && place.run) {
    const cells = cellsFor(place, tokensOf(face));
    const line = cells && runCells(cells, tokensOf(face));
    if (line && "problem" in line) return line.problem;
  }
  return hasCells(place, face) && divisionContinuationTokensFit(template.id, face) ? null : `has its blanks where the template "${template.id}" has no answer area`;
}

export function matchesWorkingPlace(place: ItemPlace, face: Face): boolean {
  if (face.kind === "column") return "topCells" in place;
  return rewriteTerms(face)?.length === 3 ? "rewrite" in place : "forms" in place;
}

export function fitProblem(template: PageTemplate, face: Face, answer: Answer, places = [...template.sides.front.places, ...template.sides.back.places]): string | null {
  const candidates = template.id === WORKING_MIXED ? places.filter(place => matchesWorkingPlace(place, face)) : places;
  for (const place of candidates) {
    const problem = placeProblem(template, place, face, answer);
    if (problem) return problem;
  }
  return null;
}
