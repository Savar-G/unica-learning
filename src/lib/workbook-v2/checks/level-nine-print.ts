import { levelNinePrintedInk } from "../layout/level-nine-style";
import { checkReviewAlignment, checkReviewSolution, checkReviewSolutionReserve, checkReviewTypography, exceedsReviewAnswerCap, reviewSolution, reviewSpellingHit, unreducedReviewInputs } from "./level-nine-review";
import { checkPinNumbers, type PrintedPin } from "./number-repeats";
import type { BookPlan } from "../build/build-book";
import { pageIdOf, type BookFinding } from "./findings";
import { checkLevel } from "./level-check";
import { checkPage } from "./page-rules";
import { questionRows, regionsByItem } from "./printed-answers";
import { overlaps } from "./rects";
import { AREA_PROOF_TEMPLATE, PROOF_SHAPE, tokenText, type BookItem, type Ink, type Notation, type PageModel, type Region } from "../contract";
import { canonicalJson } from "../hash";
import { practiceInk, practiceKind } from "../layout/practice-ink";
import { notationText } from "../notation";
import { SHAPES } from "../shapes";
import { isRecord, questionKey } from "../shapes/shape";
import { checkSource } from "./source-check";
import { readLevel9Line } from "../level-9-linear";
import { readLevel9Root } from "../level-9-roots";
import type { StoryQuestion } from "../shapes/story";
import type { StoryExpr } from "../themes/fraction-story";

const DRAWING_SHEETS = new Map([
  [11, [3, 4, 6, 8, 9]], [12, [1, 2, 4]], [13, [1, 3, 6, 9]],
  [14, [1, 2, 5]], [15, [1, 4, 7, 9]], [16, [1]], [17, [1, 3, 6]],
]);
const LIST_PAGES = new Set([195, 196, 198, 200]);
const SMALL_PRIMES = [2, 3, 5, 7, 11].map(BigInt);
const ZERO = BigInt(0);
const ONE = BigInt(1);
const SOLUTION_KINDS = new Set([
  "quadratic-solutions", "quadratic-root-set", "finished-quadratic-root-set", "solution-pair", "ordered-coordinates", "exact-range",
  "linear-inequality", "line-equation", "root-value", "finished-root",
]);
const EQUATION_SHAPE = /^(?:eq|system|line|quad|quadratic|inequality)\./;
const LIST_DIRECTION = "Separate them with commas.";


export function levelNineDenominators(text: string): bigint[] {
  return [...text.matchAll(/[/⁄∕]\s*\(?\s*[+−-]?([0-9]+)(?![0-9.])/g)]
    .map(match => BigInt(match[1]));
}

export function hasLargeDenominatorPrime(denominator: bigint): boolean {
  if (denominator <= ZERO) return true;
  for (const prime of SMALL_PRIMES) {
    while (denominator % prime === ZERO) denominator /= prime;
  }
  return denominator !== ONE;
}

function structuredDenominators(notation: Notation): bigint[] {
  switch (notation.kind) {
    case "mixed": return /^\d+$/.test(notation.den.text) ? [BigInt(notation.den.text)] : [];
    case "frac": {
      const denominator = notationText(notation.den);
      const integer = /^[+−-]?(\d+)$/.exec(denominator);
      const factors = integer ? [BigInt(integer[1])] : exactProductFactors(denominator);
      return [...factors, ...structuredDenominators(notation.num), ...structuredDenominators(notation.den)];
    }
    case "group":
    case "abs": return structuredDenominators(notation.body);
    case "row": return notation.items.flatMap(structuredDenominators);
    case "power": return [notation.base, notation.exponent].flatMap(structuredDenominators);
    case "root": return [notation.radicand, ...(notation.index ? [notation.index] : [])].flatMap(structuredDenominators);
    case "apply": return notation.args.flatMap(structuredDenominators);
    case "limit": return [notation.to, notation.body].flatMap(structuredDenominators);
    case "integral": return [notation.body, ...(notation.lower && notation.upper ? [notation.lower, notation.upper] : [])].flatMap(structuredDenominators);
    default: return [];
  }
}

function exactProductFactors(text: string): bigint[] {
  const factors = text.replace(/[()\s]/g, "").split(/[×·]/);
  return factors.every(factor => /^[+−-]?\d+$/.test(factor))
    ? factors.map(factor => BigInt(factor.replace(/^[+−-]/, ""))) : [];
}

function inkDenominators(ink: Ink): bigint[] {
  if (ink.kind === "math") return structuredDenominators(ink.notation);
  if (ink.kind === "flow") return ink.tokens.flatMap(token => token.notation
    ? structuredDenominators(token.notation) : levelNineDenominators(tokenText(token)));
  return ink.kind === "text" ? levelNineDenominators(ink.text) : [];
}

function printedText(ink: Ink): string[] {
  if (ink.kind === "text") return [ink.text];
  if (ink.kind === "math") return [notationText(ink.notation)];
  return ink.kind === "flow" ? [ink.tokens.map(tokenText).join(" ")] : [];
}

export function levelNineStoryStructure(solver: StoryExpr): string {
  if ("rational" in solver) return solver.rational.formula.replace(/\s/g, "").replace(/[a-d]/g, "_");
  if ("fractionSum" in solver) return solver.fractionSum.map(() => "_").join("+");
  if ("affine" in solver) {
    const { starting, rate, at } = solver.affine;
    const structure = `rule(${levelNineStoryStructure(rate)},${levelNineStoryStructure(starting)})`;
    return at ? `${structure} at ${levelNineStoryStructure(at)}` : structure;
  }
  if ("bounded" in solver) {
    const { lower, upper, answer } = solver.bounded;
    return `${levelNineStoryStructure(lower.expression)}${lower.inclusive ? "<=" : "<"}${answer}${upper.inclusive ? "<=" : "<"}${levelNineStoryStructure(upper.expression)}`;
  }
  if ("composed" in solver) {
    const task = solver.composed;
    if (task.type === "area") return `area(${task.terms.map(term => [term.sign, term.left[0], term.right[0]].join(",")).join(";")})`;
    return task.type + task.formulas.map(text => text.replace(/\$[a-z][a-z0-9-]*/g, "_").replace(/\d+/g, "_")).join(";");
  }
  if ("exactRoot" in solver) return levelNineStoryStructure(solver.exactRoot);
  if ("squareRoot" in solver) return `sqrt(${levelNineStoryStructure(solver.squareRoot)})`;
  if (!("op" in solver)) return "_";
  const children = [levelNineStoryStructure(solver.left), levelNineStoryStructure(solver.right)];
  if (solver.op === "+" || solver.op === "×") children.sort();
  return `(${children.join(solver.op)})`;
}

function drawingProblem(page: PageModel, item: BookItem, regions: readonly Region[]): string | null {
  const kind = practiceKind(page.template);
  if (!kind) return null;
  const drawings = regions.filter(region => region.role === "graph");
  const source = drawings[0]?.rect ?? { x: 0, y: 0, w: 0, h: 0 };
  const expected = practiceInk(kind, source, item, page.printSymbols);
  if (drawings.length !== (expected ? 1 : 0) || (expected && canonicalJson(drawings[0].ink) !== canonicalJson(expected.map(levelNinePrintedInk)) && canonicalJson(drawings[0].ink) !== canonicalJson(expected))) {
    return "the drawing area differs from the blank grid, ticks, or labelled figure required by the item";
  }
  return drawings.some(drawing => regions.some(region => region.role === "answer" && overlaps(drawing.rect, region.rect)))
    ? "the drawing overlaps a marked answer box" : null;
}

function storySignature(item: BookItem): string | null {
  if (item.shape === "story") {
    const question = item.question as StoryQuestion;
    const structure = levelNineStoryStructure(question.solver);
    const asksForRate = "rational" in question.solver && /\bper\b/.test(question.unit);
    if (("exactRoot" in question.solver || "composed" in question.solver) && item.answer.parts[0].value.includes("sqrt")) return `${structure} irrational`;
    return asksForRate ? `${structure} rate` : structure;
  }
  return item.shape.startsWith("word.") ? item.shape : null;
}

function teachingForm(item: BookItem): string {
  if (!isRecord(item.question)) return item.shape;
  const question = item.question;
  if (item.shape === "inequality.whole-number-range" && question.mode !== "empty") return item.shape;
  const form = ["mode", "form", "target", "task"].flatMap(key => {
    const value = question[key];
    if (typeof value !== "string") return [];
    return [[key, value.replace(/^intersection-(?:double|offset)-alternate$/, "intersection").replace(/-alternate$/, "")]];
  });
  return canonicalJson([item.shape, form]);
}

export function isInverseByDesignPin(shape: string): boolean {
  return shape === "root.square-and-roots" || shape === "root.negative-square";
}

function printedPin(item: BookItem, page: PageModel, regions: readonly Region[]): PrintedPin {
  const rows = questionRows(regions, item.face, page.template, item.answer);
  const prompt = item.face.kind === "column"
    ? `${item.face.top} ${item.face.sign} ${item.face.bottom}`
    : rows.length
    ? rows.join(" | ")
    : regions.filter(region => region.role === "question").flatMap(region => region.ink.flatMap(printedText)).join(" ");
  const diagram = item.face.kind === "fields" && item.face.labelledDiagram
    ? regions.filter(region => region.role === "graph").flatMap(region => region.ink.flatMap(printedText))
    : [];
  return {
    slot: `slot-${item.number}`,
    shape: item.shape,
    story: item.face.kind === "story",
    answerParts: item.answer.parts,
    inverseByDesign: isInverseByDesignPin(item.shape),
    prompt: [prompt, ...diagram].join(" | "),
    answers: item.answer.parts.filter(part => part.kind !== "proof-reason").map(part => part.value),
  };
}

export function checkLevelNinePrint(plan: BookPlan, region: "CA" | "US"): BookFinding[] {
  if (!plan.pages[0]?.topicCode.startsWith("9-")) return [];
  const model = { ...plan.source, pages: plan.pages, items: plan.items, shapes: SHAPES };
  const findings = [...checkLevel({ ...model, book: "part" }), ...checkSource(model)];
  const byItem = regionsByItem(plan.pages);
  const itemsByPage = new Map<string, BookItem[]>();
  for (const item of plan.items) {
    const id = pageIdOf(item);
    const items = itemsByPage.get(id) ?? [];
    items.push(item);
    itemsByPage.set(id, items);
  }
  const sourceSheets = new Map(plan.source.sheets.map(({ sheet }) => [sheet.id, sheet]));
  const byPage = new Map(plan.pages.map(page => [page.page, page.id]));
  const itemsOn = (page: number) => itemsByPage.get(byPage.get(page) ?? "") ?? [];
  const seenQuestions = new Map<string, string>();
  const seenStories = new Map<string, string>();
  const packs = plan.source.snapshot.stories?.packs;
  const ownSpelling = packs?.get(region)?.spelling ?? {};
  const otherSpelling = packs?.get(region === "CA" ? "US" : "CA")?.spelling ?? {};
  const forbiddenWords = new Set(Object.entries(otherSpelling).flatMap(([key, word]) => ownSpelling[key] && ownSpelling[key] !== word
    ? [word.toLowerCase(), word.toLowerCase() + "s"] : []));

  const pagesById = new Map(plan.pages.map(page => [page.id, page]));
  for (const page of plan.pages) {
    const report = (rule: string, message: string, slot = "page") =>
      findings.push({ check: "level", rule, page: page.page, sheet: page.sheetId, slot, message });
    const topic = Number(page.topicCode.split("-")[1]);
    const sheet = Math.floor(((page.page - 1) % 20) / 2) + 1;
    const items = itemsByPage.get(page.id) ?? [];
    const example = sourceSheets.get(page.sheetId)?.[page.side].authoredExample;
    const pins = items.map(item => printedPin(item, page, byItem.get(item.id) ?? []));
    const solution = reviewSolution(page);
    const facing = pagesById.get(byPage.get(page.page + (page.side === "front" ? 1 : -1)) ?? "");
    const facingPins = facing?.sheetId === page.sheetId
      ? itemsOn(facing.page).map(item => printedPin(item, facing, byItem.get(item.id) ?? []))
      : [];
    const teaching = page.side === "front" ? page : facing?.sheetId === page.sheetId ? facing : undefined;
    const teachingExample = teaching && sourceSheets.get(teaching.sheetId)?.[teaching.side].authoredExample;
    const teachingLine = teachingExample?.equation ?? (teaching ? reviewSolution(teaching)[0] : undefined);
    const answer = teachingLine?.split(/\s*=\s*/).at(-1);
    checkPinNumbers(pins, example?.equation ?? solution[0]?.replace(/,\s*[a-z]\s*=.*$/i, ""), report,
      page.side === "back" ? facingPins.filter(pin => pin.story) : [],
      answer === undefined || answer === teachingLine ? [] : [answer]);
    checkReviewSolution(solution, [...pins, ...facingPins].map(pin => pin.prompt), report);
    checkReviewSolutionReserve(page, report);
    checkReviewTypography(page, report);
    checkReviewAlignment(page, items, report);
    const kind = practiceKind(page.template);
    const words = page.regions.flatMap(area => area.ink.flatMap(printedText)).join(" ");
    const denominators = new Set(page.regions.flatMap(area => area.ink.flatMap(inkDenominators)));
    for (const problem of checkPage(page, items)) report("R6-model", problem);
    if (items.length === 0) report("R2-empty-face", "the face has no scored questions");
    if (page.side === "front" && (sheet === 1 || sheet === 10) &&
        !page.regions.some(area => area.role === "example" && area.ink.length > 2)) {
      report("R2-solution", "the opener or story introduction needs a worked Solution");
    }
    if (page.side === "back") {
      const recallOf = page.page - (sheet === 1 || sheet === 10 ? 1 : 3);
      const earlier = itemsOn(recallOf);
      if (earlier.length && items[0] && !earlier.some(item => sheet === 10 ? storySignature(item) && storySignature(items[0]) :
        teachingForm(item) === teachingForm(items[0]) || (page.page === 196 && item.answer.parts[0]?.value === "empty set" &&
          items[0].answer.parts[0]?.kind === "whole-number-set" && items[0].answer.parts[0].value === "none"))) {
        report("R2-recall", `the first item must recall a form taught on page ${recallOf}`, "slot-1");
      }
      const current = itemsOn(page.page - 1);
      if (sheet !== 10 && current.length && !items.slice(1).some(item => current.some(front => teachingForm(front) === teachingForm(item)))) {
        report("R2-continuation", "the back needs independent practice in a form taught on the front");
      }
    }
    const hasDrawingGrid = (kind === "grid" || kind === "fields-grid" || kind === "side-grid") && page.regions.some(region => region.role === "graph");
    if (DRAWING_SHEETS.get(topic)?.includes(sheet) && !hasDrawingGrid) {
      report("R6-graph", "this sheet requires a box-only graph");
    }
    if ([369, 370, 372].includes(page.page)) {
      const proof = items.find(item => item.shape === PROOF_SHAPE);
      const writtenAreas = page.page === 372 ? 1 : 3;
      if (page.template !== AREA_PROOF_TEMPLATE || !proof ||
          proof.answer.parts.filter(part => part.kind === "proof-expression").length !== writtenAreas ||
          proof.answer.parts.filter(part => part.kind === "proof-reason").length !== 1 ||
          (page.page === 372 && proof.number !== 1) ||
          items.some(item => item.shape !== PROOF_SHAPE && (page.page === 369 || page.page === 370 && item.number !== 1))) {
        report("R2-proof", "the proof must use the assigned guided or recall boxes and a selectable reason");
      }
    }
    if (LIST_PAGES.has(page.page) && !items.some(item => item.answer.parts.some(part => part.kind === "whole-number-set" || part.quantityFormat === "whole-number-set"))) {
      report("R7-list", "this face needs a comma-separated whole-number list");
    }
    for (const word of new Set(words.toLowerCase().match(/[a-z]+/g) ?? [])) {
      if (forbiddenWords.has(word) || reviewSpellingHit(word, region)) report("R8-spelling", `"${word}" belongs to the other region's spelling pack`);
    }
    for (const item of items) {
      const slot = `slot-${item.number}`;
      const regions = byItem.get(item.id) ?? [];
      const printed = regions.filter(area => area.role === "question").flatMap(area => area.ink.flatMap(printedText)).join(" ");
      const originalPlace = `${page.page}/${item.number}`;
      for (const fraction of new Set(unreducedReviewInputs(pins.find(pin => pin.slot === slot)?.prompt ?? printed, item.shape))) {
        report("R3-reduced-inputs", `the given fraction ${fraction} is not reduced`, slot);
      }
      if (item.face.kind === "equation" && regions.some(area => area.role === "question" &&
          area.ink.some(ink => ink.kind === "fill"))) {
        for (const row of questionRows(regions, item.face, page.template)) {
          levelNineDenominators(row).forEach(denominator => denominators.add(denominator));
        }
      }
      const drawing = drawingProblem(page, item, regions);
      if (drawing) report("R6-drawing", drawing, slot);
      if (topic === 10 && item.face.kind === "equation" && item.answer.parts.some(part =>
        (part.kind === "exact-range" || part.kind === "linear-inequality") && /[<>=≤≥]/.test(part.value)) &&
        (printed.match(/<=|>=|[<>≤≥]/g)?.length ?? 0) === 2 && kind !== "number-line") {
        report("R6-number-line", "the paired range needs a blank ticked number line", slot);
      }
      if (item.answer.parts.some(part => part.kind === "whole-number-set") &&
          !`${page.instruction} ${printed}`.includes(LIST_DIRECTION)) {
        report("R7-list-direction", "tell the child to separate the whole numbers with commas", slot);
      }
      if (topic === 17 && (item.shape === "graph.read-line-parabola" ||
          (item.shape === "parabola.crossings" && item.answer.parts.length === 1)) &&
          !/\bgreater\s+x-coordinate\b/i.test(printed)) {
        report("R7-branch", "name the requested intersection when giving one ordered pair", slot);
      }
      const shape = SHAPES.get(item.shape);
      if (shape || item.shape === "story") {
        const identity = shape ? `${shape.id}/${questionKey(shape, item.question)}` : `story/${printed}`;
        const previous = seenQuestions.get(identity);
        if (previous && previous !== originalPlace) report("R1-repeat", `question repeats the fixed question at ${previous}`, slot);
        seenQuestions.set(identity, previous ?? originalPlace);
      }
      const signature = storySignature(item);
      if (sheet === 10 && !signature && !(page.side === "back" && item.number === 1)) {
        report("R5-story-sheet", "the final sheet needs story practice after any opening recall", slot);
      }
      if (signature) {
        const key = `${topic}/${signature}`;
        const prior = seenStories.get(key);
        if (prior && prior !== originalPlace) report("R5-story-structure", `story structure repeats the one at ${prior}`, slot);
        seenStories.set(key, prior ?? originalPlace);
        for (const [, whole, numerator, denominator] of printed.matchAll(/(?:^|\s)([1-9]\d*)\s+(\d+)[/⁄∕](\d+)/g)) {
          if (BigInt(numerator) === ZERO || BigInt(numerator) >= BigInt(denominator)) {
            report("R5-mixed-number", `the story prints an invalid mixed number ${whole} ${numerator}/${denominator}`, slot);
          }
        }
      }
      for (const part of item.answer.parts) {
        if (part.kind === "proof-reason") continue;
        if (part.kind === "line-equation" && !readLevel9Line(part.value)?.standard) {
          report("R7-line-key", "the line key must be in its standard printed form", slot);
        }
        if ((part.kind === "root-value" || part.kind === "finished-root" || part.quantityFormat === "finished-root") && !readLevel9Root(part.value)?.finished) {
          report("R7-root-key", "the exact root key must be in simplest rationalized form", slot);
        }
        for (const denominator of levelNineDenominators(part.value)) {
          if (exceedsReviewAnswerCap(denominator)) report("R3-answer-cap", `answer denominator ${denominator} exceeds 60`, slot);
          if (hasLargeDenominatorPrime(denominator)) report("R3-answer-prime", `answer denominator ${denominator} has a prime factor above 12 or is zero`, slot);
          if ((SOLUTION_KINDS.has(part.kind) || EQUATION_SHAPE.test(item.shape)) && denominator > BigInt(12)) {
            report("R3-equation-denominator", `solution denominator ${denominator} exceeds 12`, slot);
          }
        }
      }
    }
    for (const denominator of denominators) {
      if (hasLargeDenominatorPrime(denominator)) report("R3-written-prime", `written denominator ${denominator} has a prime factor above 12 or is zero`);
    }
  }
  return findings;
}
