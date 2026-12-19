import { PRINT_RULES, type BookItem, type Ink, type Rect, type Region } from "../contract";
import {
  DEFAULT_REWRITE_NUMERATOR_DIGITS, numeratorReach, rewriteBox, REWRITE_EQUALS_OFFSET, REWRITE_GAP,
  rewriteEqualsGap, rewriteNumeratorFits, rewriteTermCount, rewriteTerms, type RewriteStyle,
} from "../layout/fraction-rewrite-place";
import { worksheetMathWidth } from "../layout/worksheet-math-ink";
import { REFERENCE_LABEL_GAP, referenceMathTextLeft } from "../layout/reference-label-gap";
import { PRINTED_ROLES, tokenRole } from "../type-roles";
import { bottom, near, right } from "./rects";

type DrawnText = Extract<Ink, { kind: "text" }>;
const isText = (mark: Ink | undefined): mark is DrawnText =>
  mark?.kind === "text" && mark.role === tokenRole(mark.text);
const center = (r: Rect) => r.x + r.w / 2;
const middle = (r: Rect) => r.y + r.h / 2;
const sameRect = (a: Rect, b: Rect) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

export function readStackedRewrites(ink: readonly Ink[], answers: readonly Rect[], sourceLayout = false, levelSixClearance = false): string[] | null {
  if (answers.length === 0 || ink.length !== 5 * answers.length) return null;
  const rows: string[] = [];
  for (const [i, answer] of answers.entries()) {
    const [numerator, rule, denominator, equals, target] = ink.slice(5 * i, 5 * i + 5);
    if (!isText(numerator) || rule.kind !== "fill" || !isText(denominator) || !isText(equals) ||
        equals.text !== "=" || !isText(target) ||
        numerator.align !== "center" || denominator.align !== "center" || target.align !== "center" ||
        ![numerator.text, denominator.text].every((x) => /^[1-9]\d?$/.test(x)) ||
        !/^[1-9]\d{0,3}$/.test(target.text)) return null;
    const level = bottom(answer);
    const targetTop = bottom(numeratorReach(answer, "stack"));
    if (!near(rule.rect.h, PRINT_RULES.line.height) || !near(middle(rule.rect), level) ||
        !near(center(numerator.rect), center(rule.rect)) || !near(center(denominator.rect), center(rule.rect)) ||
        !near(right(rule.rect) + REWRITE_EQUALS_OFFSET, equals.rect.x) || bottom(numerator.rect) > rule.rect.y ||
        !near(denominator.rect.y, targetTop) || !near(equals.rect.w, worksheetMathWidth("=")) ||
        !near(right(equals.rect) + rewriteEqualsGap(sourceLayout, levelSixClearance), answer.x) ||
        !near(middle(equals.rect), level) || !near(center(target.rect), center(answer)) || !near(target.rect.y, targetTop)) return null;
    rows.push(`${numerator.text}/${denominator.text}=□/${target.text}`);
  }
  return rows;
}

function slashRow(ink: readonly Ink[], answer: Rect, sourceLayout: boolean, levelSixClearance: boolean): string | null {
  const [source, equals, slash, target] = ink;
  if (ink.length !== 4 || !isText(source) || !isText(equals) || equals.text !== "=" ||
      !isText(slash) || slash.text !== "/" || !isText(target)) return null;
  if (!near(right(source.rect) + REWRITE_EQUALS_OFFSET, equals.rect.x) || !near(equals.rect.w, worksheetMathWidth("=")) ||
      !near(right(equals.rect) + rewriteEqualsGap(sourceLayout, levelSixClearance), answer.x) ||
      !near(right(answer) + REWRITE_GAP, slash.rect.x) || !near(right(slash.rect), target.rect.x) ||
      ![source, equals, slash, target].every(({ rect }) => near(middle(rect), middle(answer)))) return null;
  return `${source.text}=□/${target.text}`;
}

export function rewritePrintProblems(
  style: RewriteStyle, item: BookItem, label: Region, question: Region, own: readonly Region[],
  maxNumeratorDigits = DEFAULT_REWRITE_NUMERATOR_DIGITS, leftAnchored = false, sourceLayout = false, levelSixClearance = false,
): string[] {
  const terms = rewriteTerms(item.face);
  const box = rewriteBox(style);
  const slots = own.filter(({ role }) => role === "answer" || role === "reach");
  if (!terms || terms.length !== rewriteTermCount(style) || slots.length !== 2 * terms.length || item.answer.parts.length !== terms.length) {
    return ["needs the numerator boxes and given denominators of the rewrite"];
  }
  const answers: Rect[] = [];
  for (const [i, term] of terms.entries()) {
    const key = item.answer.parts[i];
    if (key.name !== term.blank || key.kind !== "whole-number" || !rewriteNumeratorFits(key.value, maxNumeratorDigits)) {
      return [`needs a whole-number numerator of at most ${maxNumeratorDigits} digits for "${term.blank}"`];
    }
    const found = slots.filter(({ part }) => part === term.blank);
    const answer = found.find(({ role }) => role === "answer");
    const reach = found.find(({ role }) => role === "reach");
    const [outline] = answer?.ink ?? [];
    if (found.length !== 2 || !answer || !reach || reach.ink.length !== 0 ||
        !near(answer.rect.w, box.w) || !near(answer.rect.h, box.h) ||
        !sameRect(reach.rect, numeratorReach(answer.rect, style)) ||
        answer.ink.length !== 1 || outline?.kind !== "outline" || !sameRect(outline.rect, answer.rect) ||
        outline.width !== PRINT_RULES.answer.outline || outline.radius !== PRINT_RULES.answer.radius) {
      return [`needs a numerator answer area of ${box.w} by ${box.h} points for "${term.blank}"`];
    }
    answers.push(answer.rect);
  }
  const rows = style === "slash" ? [slashRow(question.ink, answers[0], sourceLayout, levelSixClearance)]
    : readStackedRewrites(question.ink, answers, sourceLayout, levelSixClearance);
  if (!rows || !terms.every((term, i) => rows[i] === `${term.numerator}/${term.denominator}=□/${term.target}`)) {
    return ["must print each numerator box immediately after the equals sign with its denominator attached"];
  }
  const name = label.ink[0];
  const firstAxis = style === "slash" ? middle(answers[0]) : bottom(answers[0]);
  const { stackedRewrite: desired, tolerance } = REFERENCE_LABEL_GAP;
  const textLeft = Math.min(...question.ink.slice(0, 3).filter(isText).map(referenceMathTextLeft));
  const anchorMatches = name?.kind === "text" && (leftAnchored
    ? Math.abs(textLeft - name.rect.x - worksheetMathWidth(name.text) - desired) <= tolerance
    : near(right(name.rect) + REWRITE_GAP, question.rect.x));
  if (label.ink.length !== 1 || name?.kind !== "text" || name.role !== PRINTED_ROLES.tokens || name.align !== "left" ||
      !sameRect(name.rect, label.rect) || !anchorMatches || !near(middle(name.rect), firstAxis)) {
    return ["needs its question label immediately before the first rewrite line"];
  }
  return [];
}
