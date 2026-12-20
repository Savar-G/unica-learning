import { AREA_PROOF_TEMPLATE, PRINT_RULES, PROOF_SHAPE, tokenText, type BookItem, type Ink, type Notation, type PageModel } from "../contract";
import { notationText } from "../notation";
import { roleStyle, PRINTED_ROLES as ROLE } from "../type-roles";
import { roleTextWidth } from "../layout/text-width";
import { normalizeMath, normalizeRationalLiterals } from "./printed-pin-text";

type Report = (rule: string, message: string, slot?: string) => void;
type PrintedMark = Extract<Ink, { kind: "text" | "flow" | "math" }>;

const RAW_MATH = /\^|\bsqrt\s*\(|<=|>=|<-|(?:[\d.)a-z]\s*[/⁄∕]\s*[+−-]?(?:\d|\()|\)\s*[/⁄∕]\s*√)/i;
const HYPHEN_MINUS = /(?:^|[=(<>,;[+×÷±:]\s*|\b[a-z]{2,}\s+)-\s*(?:\d|[a-z](?=\b))|[\d)x-z²³]\s*-\s*(?:[\d(x-z√]|sqrt\()/i;
const NAMED_TRIANGLE = /\b(?:30°?[–-]60°?[–-]90°?|45°?[–-]45°?[–-]90°?)\b/g;
const DIMENSION_WORD = /\b\d+(?:-by-\d+)?-(?=[a-z]{2,})/gi;

function notationLeaves(notation: Notation): string[] {
  switch (notation.kind) {
    case "row": return notation.items.flatMap(notationLeaves);
    case "frac": return [notation.num, notation.den].flatMap(notationLeaves);
    case "mixed": return [notation.whole, notation.num, notation.den].flatMap(notationLeaves);
    case "group":
    case "abs": return notationLeaves(notation.body);
    case "power": return [notation.base, notation.exponent].flatMap(notationLeaves);
    case "root": return [notation.radicand, ...(notation.index ? [notation.index] : [])].flatMap(notationLeaves);
    case "apply": return notation.args.flatMap(notationLeaves);
    case "limit": return [notation.to, notation.body].flatMap(notationLeaves);
    case "integral": return [notation.body, ...(notation.lower && notation.upper ? [notation.lower, notation.upper] : [])].flatMap(notationLeaves);
    default: return [notationText(notation)];
  }
}

function rawText(ink: PrintedMark): string[] {
  if (ink.kind === "math") return notationLeaves(ink.notation);
  if (ink.kind === "flow") return ink.tokens.flatMap(token => token.displayNotation ? notationLeaves(token.displayNotation) : token.notation ? notationLeaves(token.notation) : [token.displayPieces?.join("") ?? tokenText(token)]);
  return ink.displayNotation ? notationLeaves(ink.displayNotation) : ink.displayLines ? [...ink.displayLines] : [ink.displayText ?? ink.text];
}

export function isMathRun(text: string): boolean {
  return /^[()+−-]$/.test(text) || /^\([−-]?\d+, *[−-]?\d+\)$/.test(text) || !/[a-z]{2,}/i.test(text.replace(/sqrt|(?<=[A-Z])[A-Z](?=\s*=)/g, ""))
    && /[=√<>≤≥^×÷²³±]|^\s*[+−-]?(?:\d|[a-z]\s*$)|\d\s*[/⁄∕]\s*\d/i.test(text);
}


function families(ink: PrintedMark): { text: string[]; math: string[] } {
  const family = roleStyle(ink.kind === "text" ? ink.displayRole ?? ink.role : ink.role).family;
  if (ink.kind === "math" || ink.kind === "text" && ink.displayNotation) return { text: [], math: ["STIX Two Math"] };
  if (ink.kind === "text") return isMathRun(ink.displayText ?? ink.text) ? { text: [], math: [family] } : { text: [family], math: [] };
  return {
    text: ink.tokens.some(token => token.kind !== "math" && !token.notation) ? [family] : [],
    math: ink.tokens.flatMap(token => token.notation || token.displayNotation ? ["STIX Two Math"] : token.kind === "math" && !/^[−-]?\d+[),]$/.test(tokenText(token)) ? [token.displayRole ? roleStyle(token.displayRole).family : token.role ? roleStyle(token.role).family : family] : []),
  };
}

const isMark = (ink: Ink): ink is PrintedMark => ink.kind === "text" || ink.kind === "math" || ink.kind === "flow";

export function checkReviewTypography(page: PageModel, report: Report): void {
  const marks = page.regions.filter(region => ["instruction", "question", "graph", "example", "answer"].includes(region.role))
    .flatMap(region => region.ink.filter(isMark))
    .filter(ink => ink.role !== ROLE.exampleLabel && ink.role !== ROLE.exampleStepLead);
  const raw = marks.flatMap(rawText);
  const ascii = raw.find(text => RAW_MATH.test(text.replace(/\)⁄\(/g, ")÷(").replace(/\(\d+⁄\d+\)/g, "(fraction)")) || text.includes("←"));
  if (ascii) report("R6-ascii-notation", `raw math notation in "${ascii}"`);
  const minus = raw.find(text => text === "-" || HYPHEN_MINUS.test(text
    .replace(NAMED_TRIANGLE, "").replace(DIMENSION_WORD, "")));
  if (minus) report("R6-hyphen-minus", `a hyphen is used for subtraction or a negative value in "${minus}"`);
  const fonts = marks.map(families);
  const math = new Set(fonts.flatMap(font => font.math));
  const text = new Set(fonts.flatMap(font => font.text));
  if (math.size > 1 || text.size > 1) {
    report("R6-font-family", `math: ${[...math].join(", ") || "none"}. Text: ${[...text].join(", ") || "none"}.`);
  }
}

const FIT_TOLERANCE = 0.5;

export function checkReviewAlignment(page: PageModel, items: readonly BookItem[], report: Report): void {
  const rows = items.flatMap(item => {
    if (item.face.kind === "column" || (page.template === AREA_PROOF_TEMPLATE && item.shape === PROOF_SHAPE)) return [];
    const regions = page.regions.filter(region => region.item === item.id);
    const question = regions.find(region => region.role === "question");
    const label = regions.find(region => region.role === "label");
    const answer = regions.find(region => region.role === "answer");
    const stem = question?.ink.find(isMark);
    if (!question || !label || !stem || !answer) return [];
    return [{ item, label, question, answer, stem }];
  });

  for (const { item, label, question, stem } of rows) {
    const gap = stem.rect.x - label.rect.x;
    if ((stem.kind !== "flow" && (stem.displayAlign ?? stem.align) !== "left") ||
        Math.abs(stem.rect.x - question.rect.x) > FIT_TOLERANCE || gap > 36 + FIT_TOLERANCE || gap < 20) {
      report(page.template === AREA_PROOF_TEMPLATE ? "R6-proof-row-alignment" : "R6-question-start",
        "the question must start on the left beside its number", `slot-${item.number}`);
    }
  }
  const equations = rows.filter(({ item, stem, answer }) => (item.face.kind === "equation" || item.face.kind === "fields") &&
    Math.abs(stem.rect.y + stem.rect.h / 2 - (answer.rect.y + answer.rect.h / 2)) <= 14);
  const folded = rows.some(({ question, answer }) => {
    const marks = question.ink.filter(isMark);
    const last = marks.at(-1);
    return marks.length > 1 && last?.kind === "text" && last.text === "=" &&
      answer.rect.y > marks[0].rect.y + marks[0].rect.h;
  });
  if (folded || !equations.length) return;
  const byColumn = new Map<number, typeof equations>();
  for (const row of equations) {
    const column = byColumn.get(row.label.rect.x) ?? [];
    column.push(row);
    byColumn.set(row.label.rect.x, column);
  }
  for (const column of byColumn.values()) {
    const x = column[0].answer.rect.x;
    if (column.some(({ answer }) => Math.abs(answer.rect.x - x) > FIT_TOLERANCE)) {
      report("R6-box-rail", "the inline answer boxes must share a left edge");
    }
    const widest = Math.max(...column.map(({ stem }) => stem.rect.x +
      (stem.kind === "text" ? Math.max(...(stem.displayLines ?? [stem.displayText ?? stem.text]).map(line => stem.displayNotation ? stem.rect.w : roleTextWidth(line, stem.displayRole ?? stem.role))) : stem.kind === "math"
        ? stem.rect.w : stem.rect.w)));
    if (x < widest - FIT_TOLERANCE) report("R6-box-rail", "the answer rail must follow the widest question");
  }
}

const REDUCTION_SKILL = /^(?:reduce|rename|simplify)\b/i;

export function unreducedReviewInputs(prompt: string, shape: string): string[] {
  if (/(?:^|\.)(?:reduce(?:-once)?|rename|simplify)$/i.test(shape) || REDUCTION_SKILL.test(prompt.trim())) return [];
  const written = normalizeMath(prompt).matchAll(/(?<![\w.^])(\d+)\/(\d+)(?![\d.])/g);
  return [...written].flatMap(([fraction, top, bottom]) => {
    let a = BigInt(top), b = BigInt(bottom);
    if (b === BigInt(0)) return [fraction];
    while (b) [a, b] = [b, a % b];
    return a === BigInt(1) ? [] : [fraction];
  });
}

export function reviewSpellingHit(word: string, region: "CA" | "US"): boolean {
  return word.toLowerCase() === (region === "US" ? "practising" : "practicing");
}

export function exceedsReviewAnswerCap(denominator: bigint): boolean {
  return denominator > BigInt(60);
}

export function checkReviewSolutionReserve(page: PageModel, report: Report): void {
  const minimum = PRINT_RULES.example.bottomReserve;
  for (const panel of page.regions.filter(region => region.role === "example")) {
    const lines = panel.ink.filter(isMark);
    if (!lines.length) continue;
    const panelBottom = panel.rect.y + panel.rect.h;
    const clearance = panelBottom - Math.max(...lines.map(({ rect }) => rect.y + rect.h));
    if (clearance < minimum) {
      report("R6-solution-reserve", `the Solution has ${clearance.toFixed(2)} pt below its last line and requires at least ${minimum} pt`, "example");
    }
  }
}

const SOLUTION_LABEL = /^(?:solution|\d+\.)$/i;

export function reviewSolution(page: PageModel): string[] {
  return page.regions.filter(region => region.role === "example")
    .flatMap(region => region.ink.filter(isMark))
    .flatMap(ink => ink.kind === "text" ? [ink.text] : ink.kind === "math" ? [notationText(ink.notation)] : [ink.tokens.map(tokenText).join(" ")])
    .filter(line => !SOLUTION_LABEL.test(line.trim()));
}

function exerciseIdentity(text: string): string {
  return normalizeRationalLiterals(normalizeMath(text)).toLowerCase()
    .replace(/\b(?:find|solve|evaluate|simplify|work out)\b/g, "")
    .replace(/,\s*[a-z]\s*(?:=\s*□?)?\s*$/, "")
    .replace(/\s*=\s*□\s*$/, "")
    .replace(/√/g, "sqrt")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, raw => "^" + [...raw].map(digit => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(digit)).join(""))
    .replace(/[.?!]$/, "")
    .replace(/\s+/g, "");
}

export function checkReviewSolution(lines: readonly string[], prompts: readonly string[], report: Report): void {
  const [headline, ...steps] = lines;
  if (!headline) return;
  const written = normalizeMath(headline);
  const problem = exerciseIdentity(written);
  const practice = prompts.map(exerciseIdentity).filter(prompt => prompt.length > 3);
  if (practice.some(prompt => problem === prompt || problem.startsWith(prompt + "=") || problem.startsWith(prompt + ","))) {
    report("R2-solution-echo", `the Solution repeats a question on this face or its facing face: "${headline}"`);
  }
  const variables = [...new Set(written.match(/\b[xytnbVChdw](?=[=^²³+−*/<> -]|\b)/g) ?? [])];
  const method = steps.filter(step => exerciseIdentity(step) !== problem);
  const showsWork = method.some(step => /(?:\d|\b[a-z])\s*(?:[=×÷<>≤≥→]|\s[+−-])/.test(step)
    || /\b(?:substitut\w*|divid\w*|multipl\w*|subtract\w*|add\w*|square|factor\w*)\b.*\d/i.test(step));
  const namesVariables = variables.every(variable => method.some(step => new RegExp(`\\b${variable}\\b`).test(step)));
  if (!showsWork || !namesVariables) {
    report("R2-solution-method", "the Solution must name its variables and show a worked step beyond the headline");
  }
}
