import type { Ink, Rect } from "../contract";
import { NUMERATOR_RIGHT_REACH } from "../layout/guided-fraction";
import { FRACTION_BOX, FRACTION_GLYPH_ROLE, FRACTION_RULE_HEIGHT, NUMERATOR_BOX, fractionBaseline, isFractionNumber } from "../layout/stacked-fraction-geometry";
import { BOOK_REWRITE_ASIDE_LABEL } from "../layout/stacked-fraction-line";
import { bottom, near, right } from "./rects";

type Text = Extract<Ink, { kind: "text" }>;
type Term = { axis: number; rect: Rect; text: string };

const center = (rect: Rect) => rect.x + rect.w / 2;
const printedText = (ink: Ink | undefined): ink is Text => ink?.kind === "text" && ink.role === FRACTION_GLYPH_ROLE;
const numeral = (ink: Ink | undefined): ink is Text => printedText(ink) && isFractionNumber(ink.text);
const sizeIs = (rect: Rect, size: Pick<Rect, "w" | "h">) => near(rect.w, size.w) && near(rect.h, size.h);

/** Generated guided rows print each denominator guide just beyond its numerator box. */
export function guidedDenominatorsAlign(ink: readonly Ink[], blanks: readonly Rect[]): boolean {
  return ink.every((mark) => {
    if (mark.kind !== "text") return mark.kind === "math";
    if (!/^\/\d+$/.test(mark.text)) return true;
    return mark.align === "left" && blanks.some((blank) =>
      near(mark.rect.x, right(blank) + NUMERATOR_RIGHT_REACH)
      && near(mark.rect.y + mark.rect.h / 2, blank.y + blank.h / 2));
  });
}

function lineText(row: Term[]): string | null {
  const leftToRight = row.sort((a, b) => a.rect.x - b.rect.x);
  if (leftToRight.some((term, i) => i > 0 && right(leftToRight[i - 1].rect) > term.rect.x && !near(right(leftToRight[i - 1].rect), term.rect.x))) return null;
  return leftToRight.map((term, i) =>
    /^\d+\/\d+$/.test(term.text) && isFractionNumber(leftToRight[i - 1]?.text ?? "") ? " " + term.text : term.text,
  ).join("");
}

/** Read the actual ink, fraction bars and blank rectangles before the shape's independent solve. */
export function readStackedFractionLine(ink: readonly Ink[], blanks: readonly Rect[]): string[] | null {
  const aside = ink.findIndex(mark => printedText(mark) && mark.text === BOOK_REWRITE_ASIDE_LABEL);
  if (aside >= 0) {
    const boundary = ink[aside].rect.x;
    const main = readFractionTerms(ink.slice(0, aside), blanks.filter(rect => right(rect) <= boundary));
    const rewrite = readFractionTerms(ink.slice(aside + 1), blanks.filter(rect => rect.x >= right(ink[aside].rect)));
    if (main?.length !== 1 || rewrite?.length !== 1 || !main[0].endsWith("=□") || !rewrite[0].includes("□/") ||
        blanks.length !== 1 + (rewrite[0].match(/□/g)?.length ?? 0)) return null;
    // The printed guide is beside the result. The independent solver reads the same
    // equivalence as original expression, rewritten expression, then final answer.
    return [main[0].slice(0, -1), rewrite[0] + "=□"];
  }
  return readFractionTerms(ink, blanks);
}

function readFractionTerms(ink: readonly Ink[], blanks: readonly Rect[]): string[] | null {
  const terms: Term[] = [];
  const guided = new Set<Rect>();
  for (let i = 0; i < ink.length; i++) {
    const first = ink[i], rule = ink[i + 1], end = ink[i + 2];
    if (numeral(first) && rule?.kind === "fill" && numeral(end)) {
      const axis = rule.rect.y + rule.rect.h / 2;
      if (rule.color !== "black" || !near(rule.rect.h, FRACTION_RULE_HEIGHT) ||
          !near(first.rect.x, rule.rect.x) || !near(first.rect.w, rule.rect.w) ||
          !near(end.rect.x, rule.rect.x) || !near(end.rect.w, rule.rect.w) ||
          !(near(fractionBaseline(first.rect), axis - 5) || near(fractionBaseline(first.rect), axis - 10)) ||
          !near(fractionBaseline(end.rect), axis + 15)) return null;
      terms.push({ rect: rule.rect, axis, text: first.text + "/" + end.text });
      i += 2;
      continue;
    }
    if (!printedText(first)) return null;
    const boxes = numeral(first) ? blanks.filter(r => sizeIs(r, NUMERATOR_BOX) && near(center(first.rect), center(r)) &&
      near(first.rect.w, r.w) && near(fractionBaseline(first.rect), bottom(r) + 15)) : [];
    if (boxes.length > 1 || (boxes.length === 1 && guided.has(boxes[0]))) return null;
    const blank = boxes[0];
    if (blank) guided.add(blank);
    else if (!isFractionNumber(first.text) && !["+", "-", "−", "×", "÷", "="].includes(first.text)) return null;
    terms.push({ rect: blank ?? first.rect, axis: blank ? bottom(blank) : fractionBaseline(first.rect) - 5,
      text: blank ? "□/" + first.text : first.text });
  }
  for (const rect of blanks) {
    if (guided.has(rect)) continue;
    if (!sizeIs(rect, FRACTION_BOX)) return null;
    terms.push({ rect, axis: rect.y + rect.h / 2, text: "□" });
  }
  const rows: Term[][] = [];
  for (const term of terms.sort((a, b) => a.axis - b.axis)) {
    const row = rows.at(-1);
    if (row && near(row[0].axis, term.axis)) row.push(term);
    else rows.push([term]);
  }
  const result: string[] = [];
  for (const row of rows) {
    const line = lineText(row);
    if (line === null) return null;
    result.push(line);
  }
  if (result.length === 1 && guided.size === 2) {
    // The compact worksheet puts the original and rewritten equations on one line.
    // Present the two independently decoded segments to the existing two-guide solver.
    const split = result[0].indexOf("=") + 1;
    if (split > 0) return [result[0].slice(0, split), result[0].slice(split)];
  }
  return result;
}
