import type { AuthoredExample } from "../bank/authored-example";
import type { SnapshotRow, SnapshotSide, TemplateLibrary } from "../bank/snapshot";
import { exerciseProblem, printedExerciseKeys } from "../checks/content-rules";
import { solutionRequirementFor, type SolutionRequirement } from "../checks/solution-coverage";
import { authoredAnswerOverlap, authoredOperandOverlap, faceOperandKeys, pageOperands, solutionOverlapProblem } from "../checks/solution-operands";
import { formMethod, formsForQuestion } from "../checks/solution-forms";
import { expressionText, fractionSumCaptions } from "../checks/solution-captions";
import { isLongCalculation, isMixedProductForm, solutionMethodFor, solutionProblem, solutionResultProblem, solutionTransitionProblem, statesSolutionMethod } from "../checks/solution-rules";
import { DIVISION_REVIEW, faceTokenText, pairedDivisionTemplate, PRINT_RULES, tokenText, wordToken, type Answer, type BookItem, type Face, type PageModel, type Rect, type Side, type Step } from "../contract";
import type { StoryQuestion } from "../shapes/story";
import type { DivFactLimits } from "../shapes/div-fact";
import type { Range } from "../shapes/shape";
import { expressionFace } from "../shapes/fraction";
import type { PlannedSheet } from "../layout/build-pages";
import { PRINTED_ROLES } from "../type-roles";
import { roleTextWidth } from "../layout/text-width";
import { DENSE_FRACTION_PANEL_HEIGHT, exampleBox, movedDown } from "../layout/variants";
import { authoredEquationFits, companionExamplesFit, denseMethodWidth, workedExample } from "../layout/example";
import { divisionStepsFit } from "../layout/division-example-ink";
import { EXAMPLE_SHEET_OF, fitProblem, fractionSidePlaces, placesForPage, WORKING_EXAMPLE_SHEET_OF } from "../layout/templates";
import { ROWS_BOTTOM } from "../layout/beside-frame";
import { uniqueWorkedExamples } from "./content-examples";
import { WIDE_FACTS_ID } from "../layout/wide-facts";
import { bracketSolution } from "./division-solution";
import { fractionAdditionMethod } from "./fraction-story-method";
import { firstCandidates, widerCandidates, type SolutionCandidates } from "./wider-solution-search";

type Panel = NonNullable<PageModel["solutionPanel"]>;
export type SolutionSheet = PlannedSheet & {
  solutionPanels?: Partial<Record<Side, Panel>>;
  workedSolutionForms?: Partial<Record<Side, readonly string[]>>;
};
type FormExample = { example: AuthoredExample; forms: readonly string[] };
type Presented = { ok: true; sheets: SolutionSheet[] } | { ok: false; problems: string[] };
const sides: readonly Side[] = ["front", "back"];

const normalized = (value: string) => value.replaceAll("⁄", "/").replaceAll("−", "-").replace(/\s/g, "");

function completedCalculation(start: string, steps: readonly Step[]): string | undefined {
  const lines = steps.map(step => step.text.split(" = ")).filter(parts => parts.length >= 2);
  const first = lines.findIndex(([left]) => normalized(left) === normalized(start));
  if (first < 0) return undefined;
  const combined = [...lines[first]];
  for (const [left, ...right] of lines.slice(first + 1)) {
    if (normalized(left) !== normalized(combined.at(-1) ?? "")) return undefined;
    combined.push(...right);
  }
  return combined.join(" = ").replace(/\((\d+) - (\d+)\) \+ \((\d+\/\d+) - (\d+\/\d+)\)/g,
    (_, leftWhole, rightWhole, left, right) =>
      `${leftWhole === "0" ? "" : leftWhole + " "}${left} − ${rightWhole === "0" ? "" : rightWhole + " "}${right}`);
}

function matchingForms(face: Face, shape: string, want: SolutionRequirement): string[] {
  const forms = formsForQuestion({ face, shape }, want.hooks);
  return want.forms.flatMap(required => forms.some(form => form.id === required.id && (!required.preferred || form.preferred))
    ? [required.id] : []);
}

/** Write each step of a longer calculation back into the expression, so the whole method stays in one chain. */
function longCalculation(start: string, steps: readonly Step[]): string | undefined {
  const terms = [start.replaceAll("−", "-")];
  for (const { text } of steps.slice(0, -1)) {
    const [left, value, extra] = text.replaceAll("−", "-").split(" = ");
    const expression = terms[terms.length - 1];
    const written = expression.includes(`(${left})`) ? `(${left})` : left;
    if (!value || extra !== undefined || !expression.includes(written)) return undefined;
    terms.push(expression.replace(written, value));
  }
  return terms.length > 1 ? terms.join(" = ") : undefined;
}

const needsIntermediate = (id: string) => /^(?:rewrite-.*-(?:add|subtract)|borrow-|product-|quotient-)/.test(id)
  || id === "add-with-two-rewrite-boxes" || id.endsWith("-carry-with-fraction");

function placedForms(side: SnapshotSide, entry: PlannedSheet, want: SolutionRequirement): string[] | undefined {
  if (!side.template.sides[want.side].example) return undefined;
  const { authoredExample, rows } = side;
  if (want.story && !authoredExample?.storyPrompt) return undefined;
  const shape = authoredExample ? want.example.shape : rows[0]?.shape.id;
  if (!shape) return undefined;
  if (authoredExample) {
    if (solutionProblem(authoredExample, shape)) return undefined;
    if (want.forms.some(form => form.id === "long-division") && !authoredExample.bracketDivision) return undefined;
    if (want.forms.some(form => form.id === "figure.bar") && !authoredExample.barModel) return undefined;
    const expression = authoredExample.equation.split(" = ", 1)[0].trim();
    if ((shape === "lcm.pair" && !/^LCM\([\d, ]+\)$/.test(expression))
      || (shape === "div.fact" && !expression.includes("÷"))
      || (shape === "div.check" && (!expression.includes("×") || !expression.includes("+")))) return undefined;
    const face = authoredExample.storyPrompt
      ? { kind: "story" as const, tokens: [...authoredExample.storyPrompt], blank: "answer" }
      : expressionFace(expression);
    const forms = matchingForms(face, shape, want);
    // An unlike-denominator example must actually show the renamed addends before the answer.
    if (solutionTransitionProblem(authoredExample.equation, forms)) return undefined;
    return forms;
  }
  if (want.forms.some(form => form.id.startsWith("rewrite-both-") || isMixedProductForm(form.id))) return undefined;
  const asked = entry.items.filter(item => item.side === want.side);
  const worked = workedExample(entry.sheet, want.side, asked);
  if (!worked || solutionResultProblem(worked.answer.parts.at(-1)?.value ?? "", shape)) return undefined;
  if (!statesSolutionMethod(worked.steps.map(step => step.text).join(" "))) return undefined;
  if (worked.face.kind === "bracket") return undefined;
  return matchingForms(worked.face, shape, want);
}

function printedEquation(face: Face, answer: Answer, steps: readonly Step[], showSteps: boolean): string | undefined {
  const final = answer.parts.at(-1)?.value;
  if (!final) return undefined;
  if (face.kind === "column") return face.top + " " + face.sign + " " + face.bottom + " = " + final;
  if (face.kind !== "equation") return steps.at(-2)?.text;
  const text = face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" ")
    .replace(/\s*[/⁄]\s*/g, "/").replace(/\s+/g, " ");
  const lcm = /^LCM\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(text);
  if (lcm) return `LCM(${lcm[1]}, ${lcm[2]}) = ${final}`;
  const start = text.split("=", 1)[0].trim();
  if (start.includes("/") && isLongCalculation(start)) return longCalculation(start, steps);
  if (showSteps) {
    const chain = completedCalculation(start, steps);
    if (chain) return chain;
  }
  if (!text.includes("□")) return steps.at(-2)?.text;
  const filled = new Map(answer.parts.map(part => [part.name, part.value]));
  const equation = face.tokens.map(token => "blank" in token ? filled.get(token.blank) ?? final : faceTokenText(token)).join(" ")
    .replace(/\s*[/⁄]\s*/g, "/").replace(/\s+/g, " ");
  return equation.trim();
}

function arithmeticMethod(face: Face, shape: string, steps: readonly Step[]): string | undefined {
  const known = solutionMethodFor(face, shape);
  if (known) return known;
  const method = steps.find(step => statesSolutionMethod(step.text));
  if (method) return method.text.split("\n")[0];
  // The captions below describe positive whole numbers. Every other question states its own method or gets no Solution.
  const expression = expressionText(face).split("=")[0];
  if (!/^[\d\s+×÷-]+$/.test(expression)) return undefined;
  if (face.kind === "column") return "Start with the ones column and work left one place at a time.";
  if (expression.includes("×")) return "Multiply the ones first. Regroup if a product reaches ten.";
  if (expression.includes("÷")) return "Use the divisor to count equal groups. Check by multiplying the quotient.";
  if (expression.includes("+")) return "Add the ones first. Regroup if the sum reaches ten.";
  return expression.includes("-") ? "Subtract the ones first. Regroup from the next place if needed." : undefined;
}

const singleNumber = /^(?:\d+ )?\d+\/(\d+)$/;
const productTerm = /^(\d+)\/(\d+) × (\d+)\/(\d+)$/;

/** A product or quotient also names the reducing that its last steps print. */
function reducingCaptions(method: string, equation: string): string[] {
  const terms = equation.replaceAll("⁄", "/").split(" = ");
  const products = terms.flatMap(term => productTerm.exec(term) ?? []).filter((_, index) => index % 5 > 0).map(Number);
  const cancels = products.length >= 8 && products.slice(-4).some((value, index) => value < products[products.length - 8 + index]);
  const [from, to] = terms.slice(-2);
  const before = singleNumber.exec(from), after = singleNumber.exec(to);
  const reduces = before !== null && (after ? after[1] !== before[1] : /^\d+$/.test(to) && !/Divide/.test(method));
  const full = !cancels ? method : method.includes("reciprocal") ? method + " Cancel common factors."
    : method.replace("Multiply", "Cancel common factors. Multiply");
  return [...new Set([reduces ? full + " Simplify." : full, full])];
}

export function workedStory(face: Extract<Face, { kind: "story" }>, shape: string,
  question: unknown, steps: readonly Step[]): AuthoredExample | undefined {
  const lines = steps.slice(0, -1).map(step => step.text);
  if (!lines.length) return undefined;
  const calculation: string[] = [];
  const solver = shape === "story" ? (question as StoryQuestion).solver : undefined;
  const addends = solver && "fractionSum" in solver ? solver.fractionSum : undefined;
  const sum = addends?.join(" + ");
  for (const line of lines) {
    if (sum && !calculation.length && !line.split(" = ")[0].includes("+")) continue;
    const [left, ...right] = line.split(" = ");
    const prior = calculation.at(-1);
    if (!prior) calculation.push(sum && sum !== left ? sum + " = " + line : line);
    else if (prior.split(" = ").at(-1) === left) calculation[calculation.length - 1] = prior + " = " + right.join(" = ");
    else calculation.push(line);
  }
  if (!calculation.length) return undefined;
  const storyAddends = addends ?? (solver && "rational" in solver && /^[a-d](?:\s*\+\s*[a-d])+$/.test(solver.rational.formula)
    ? solver.rational.operands : []);
  if (shape === "word.one-equation") calculation.push("x = " + steps.at(-1)!.text);
  const explanation = shape === "word.expression" ? "Use the signs in the story to combine the changes."
    : shape === "word.one-equation" ? "Undo the changes in reverse order. Use the opposite operations."
    : fractionAdditionMethod(storyAddends, lines) ?? (
    lines.some(line => line.includes("×")) ? "Multiply the number of groups by the amount in each group."
    : lines.some(line => line.includes("÷")) ? "Divide the whole amount into equal groups."
    : lines.some(line => line.includes("−") || line.includes(" - ")) ? "Subtract the amount that was taken away."
    : "Add the amounts to find the whole total.");
  // Compact Solution panels print the story in one line, with inline fractions in the same type size as the method.
  const originalPrompt = face.tokens.map(tokenText).join(" ");
  const prompt = shape === "word.expression"
    ? originalPrompt.replace(/^The red box holds x cards\./, "Red: x cards.")
      .replace(/The (\w+) box holds (\d+) (more|fewer) cards than the (\w+) box\./g, "$1: $2 $3 than $4.")
      .replace(/Write the number of cards in the (\w+) box as an expression in x\./, "Write $1 in x.")
    : originalPrompt.replace(/How much [^?]+ (now|in all)\?$/, "How much is there $1?");
  if (roleTextWidth(prompt, PRINTED_ROLES.exampleStep) > 490) return undefined;
  return { equation: calculation.join("  ·  ") + (face.unit ? " " + face.unit : ""), explanation,
    storyPrompt: prompt.split(/\s+/).map(word => wordToken(word)) };
}

function fitTwoRenameEquation(equation: string, forms: readonly string[], room: Rect): string | undefined {
  const terms = equation.split(" = ");
  for (let index = terms.length - 2; index > 0; index--) {
    const shorter = terms.filter((_, position) => position !== index).join(" = ");
    if (!solutionTransitionProblem(shorter, forms)) terms.splice(index, 1);
    const shortened = terms.join(" = ");
    if (authoredEquationFits(shortened, room)) return shortened;
  }
  return undefined;
}

/** The equation keeps its first term, its result and the step that shows the new method. */
function fitEquation(equation: string, room: Rect, forms: readonly string[], product: boolean, borrows: boolean, quotient: boolean): string | undefined {
  if (authoredEquationFits(equation, room)) return equation;
  if (forms.some(id => id.startsWith("rewrite-both-"))) return fitTwoRenameEquation(equation, forms, room);
  if (product) {
    const short = directProduct(equation);
    return authoredEquationFits(short, room) ? short : undefined;
  }
  const terms = equation.split(" = ");
  // Two terms between the question and its result can lose one. A single step can go when no form of the sheet needs it.
  const intermediates = terms.slice(1, -1);
  const middle = terms.length < 4 ? undefined : borrows ? intermediates.findLast(term => /\b\d+\/\d+ − /.test(term))
    : quotient ? intermediates.find(term => term.includes("×")) : terms[1];
  if (terms.length >= 4 && !middle || terms.length < 3) return undefined;
  const short = [terms[0], ...(middle ? [middle] : []), terms[terms.length - 1]].join(" = ");
  return authoredEquationFits(short, room) ? short : undefined;
}

function directProduct(equation: string): string {
  const [prompt, conversion, ...rest] = equation.split(" = ");
  const converted = /^(\d+)\/(\d+) × (\d+)\/(\d+)$/.exec(conversion);
  if (!converted) return equation;
  const [, a, b, c, d] = converted.map(Number);
  return [prompt, conversion, (a * c) + "/" + (b * d), rest.at(-1)].join(" = ");
}

function exampleInRow(row: SnapshotRow, side: SnapshotSide, parent: PlannedSheet,
  want: SolutionRequirement, used: Set<string>, practice: ReadonlySet<string>, candidates: SolutionCandidates, box?: Rect): FormExample | undefined {
  let carryExample: (FormExample & { keys: readonly string[] }) | undefined;
  const questions = parent.items.filter(item => item.side === want.side);
  const teachesFactCarry = /\bCarry \d+ ten/.test(parent.sheet[want.side].authoredExample?.explanation ?? "");
  for (const item of candidates(row, parent.sheet.id, want.side)) {
    const face = row.shape.face(item.question);
    if (want.story && face.kind !== "story") continue;
    // One authored line cannot print these forms. Their Solution is the worked question of an example sheet.
    if (face.kind === "fields" || face.kind === "sequence") continue;
    const forms = matchingForms(face, row.shape.id, want);
    if (forms.length !== want.forms.length) continue;
    const keys = printedExerciseKeys(face, row.shape.id, item.question);
    if (faceOperandKeys(face).some(key => practice.has(key)) || keys.some(key => used.has(key)) || exerciseProblem(parent.sheet, side, row.shape.id, face, item.question)) continue;
    const final = item.answer.parts.at(-1)?.value ?? "";
    if (solutionResultProblem(final, row.shape.id)) continue;
    const steps = row.shape.steps(item.question);
    const illustrated = formsForQuestion({ face, shape: row.shape.id }, want.hooks);
    const carries = illustrated.some(form => form.id === "fraction-carry");
    const borrows = illustrated.some(form => form.id === "fraction-borrow" || form.id.startsWith("borrow-"));
    const product = illustrated.find(form => form.id.startsWith("product-"));
    const mixedProduct = forms.some(isMixedProductForm);
    const quotient = illustrated.find(form => form.id.startsWith("quotient-"));
    const simplifies = fractionSumCaptions(expressionText(face).split("=")[0])[0]?.endsWith("Simplify.") ?? false;
    const showSteps = carries || borrows || simplifies || illustrated.some(({ id }) => needsIntermediate(id))
      || forms.some(id => id === "frac.to-improper" || id === "frac.to-mixed");
    const written = printedEquation(face, item.answer, steps, showSteps);
    const equation = row.shape.id === "decimal.from-fraction" ? written?.replace(/^(\d+)\/(\d+) = /, "$1/$2 = $1 ÷ $2 = ")
      : row.shape.id === "div.check" ? written?.replace(/^(\d+ × \d+) ?\+ ?(\d+) = /, "($1) + $2 = ") : written;
    const fact = teachesFactCarry && /^(\d)(\d)\s*×\s*(\d)\s*=/.exec(equation ?? "");
    const [tens, ones, factor] = fact ? fact.slice(1).map(Number) : [0, 0, 0];
    const carry = Math.floor(ones * factor / 10);
    if (teachesFactCarry && !carry) continue;
    const sums = fractionSumCaptions(expressionText(face).split("=")[0], forms.includes("add-with-two-rewrite-boxes"));
    const method = carry ? `Multiply the ones: ${ones} × ${factor} = ${ones * factor}. Carry ${carry} ten${carry === 1 ? "" : "s"}. Then ${tens} × ${factor} + ${carry} = ${tens * factor + carry} tens.`
      : sums[0] ? sums[0]
      : quotient && !quotient.id.endsWith("fraction-fraction") ? "Convert. Multiply by the reciprocal."
      : mixedProduct ? product?.id.includes("mixed") ? "Convert mixed. Multiply. Divide the top."
        : "Whole over 1. Multiply. Divide top."
      : product?.id.includes("mixed") ? "Convert mixed numbers. Multiply."
      : product?.id.includes("whole") ? "Multiply the top by the whole."
      : forms.map(formMethod).find(Boolean) ?? arithmeticMethod(face, row.shape.id, steps);
    const captions = sums.length ? sums : method && equation && (product || quotient) ? reducingCaptions(method, equation) : method ? [method] : [];
    let candidate: AuthoredExample | undefined = face.kind === "bracket" ? bracketSolution(face)
      : face.kind === "figure" ? {
        equation: face.figure.parts.join(" + ") + " = " + final,
        explanation: "Add the equal groups to find the total.",
        barModel: { parts: face.figure.parts, total: final },
      }
      : face.kind === "story" ? workedStory(face, row.shape.id, item.question, steps)
      : equation && captions[0] ? { equation, explanation: captions[0] } : undefined;
    if (!candidate || authoredAnswerOverlap(candidate, questions) || solutionProblem(candidate, row.shape.id) ||
      (candidate.bracketDivision ? box !== undefined && !divisionStepsFit(box, candidate.bracketDivision)
        : roleTextWidth(candidate.explanation, PRINTED_ROLES.exampleStep) > 490) ||
      (face.kind === "story" && roleTextWidth(candidate.equation, PRINTED_ROLES.exampleStep) > 490)) continue;
    if (box && !candidate.storyPrompt && !candidate.bracketDivision) {
      const { equation: whole, barModel } = candidate;
      const dense = box.h === DENSE_FRACTION_PANEL_HEIGHT;
      const fitted = (dense && !barModel ? captions : [candidate.explanation]).flatMap(explanation => {
        const captionWidth = dense ? denseMethodWidth(explanation) : 0;
        const room = { ...box, w: box.w - captionWidth - (barModel ? 182 : 0) };
        const written = fitEquation(whole, room, forms, mixedProduct, borrows, Boolean(quotient));
        return written && !solutionTransitionProblem(written, forms) ? [{ equation: written, explanation, ...(dense && !barModel && { splitMethod: true as const }) }] : [];
      })[0];
      if (!fitted) continue;
      candidate = { ...candidate, ...fitted };
    }
    if (solutionTransitionProblem(candidate.equation, forms)) continue;
    if (carries && forms.includes("add-mixed-numbers")
      && !forms.some(id => id === "fraction-carry" || id.endsWith("-carry-with-fraction"))) {
      // Introduce the two new operands without also revisiting the earlier carrying method when possible.
      carryExample ??= { example: candidate, forms, keys };
      continue;
    }
    for (const key of keys) used.add(key);
    return { example: candidate, forms };
  }
  for (const key of carryExample?.keys ?? []) used.add(key);
  return carryExample;
}

function exampleOn(side: SnapshotSide, parent: PlannedSheet, want: SolutionRequirement, used: Set<string>, candidates: SolutionCandidates, box?: Rect): FormExample | undefined {
  const primary = side.rows.find(row => row.id === want.example.rowId);
  const rows = primary ? [primary, ...side.rows.filter(row => row !== primary)] : side.rows;
  const practice = pageOperands(parent, want.side);
  for (const row of rows) {
    const candidate = exampleInRow(row, side, parent, want, used, practice, candidates, box);
    if (candidate) return candidate;
  }
  // A division review can print every quotient from 2 through 9. The ten fact still uses the same method.
  if (primary?.shape.id === "div.fact" && parent.sheet.topic.code === "5-1") {
    const limits = { ...(primary.limits as DivFactLimits), quotient: { min: 10, max: 10 } };
    return exampleInRow({ ...primary, limits }, side, parent, want, used, practice, candidates, box);
  }
  if (parent.sheet.topic.code === "5-19" && want.forms.some(form => form.id === "rewrite-both-two-mixed-then-subtract-and-borrow")) {
    // One more whole keeps the same denominators and borrowing method when practice uses every result in the row.
    for (const row of rows) {
      if (row.shape.id !== "frac.sub") continue;
      const limits = row.limits as { whole: Range };
      const exampleLimits = row.shape.readLimits({ ...limits, whole: { ...limits.whole, max: limits.whole.max + 1 } });
      if (!exampleLimits.ok) continue;
      const candidate = exampleInRow({ ...row, limits: exampleLimits.limits }, side, parent, want, used, practice, candidates, box);
      if (candidate) return candidate;
    }
  }
  return undefined;
}

function wholeAdditionExamples(side: SnapshotSide, parent: PlannedSheet, want: SolutionRequirement,
  used: Set<string>, candidates: SolutionCandidates, box: Rect): FormExample | undefined {
  const mixed = want.forms.find(form => form.id === "add-whole-and-mixed");
  const proper = want.forms.find(form => form.id === "add-whole-and-fraction");
  if (want.forms.length !== 2 || !mixed || !proper || want.story) return undefined;
  const first = exampleOn(side, parent, { ...want, forms: [mixed], example: mixed.item }, used, candidates, box);
  const second = exampleOn(side, parent, { ...want, forms: [proper], example: proper.item }, used, candidates, box);
  if (!first || !second) return undefined;
  const example = { ...first.example, explanation: "Add the whole numbers.", companion: second.example };
  if (!companionExamplesFit(box, [example, second.example])) return undefined;
  return { example, forms: [...first.forms, ...second.forms] };
}

/** Every way to share the forms of a side between two examples. The most even sharing comes last. */
function formPairs(forms: SolutionRequirement["forms"]): [SolutionRequirement["forms"], SolutionRequirement["forms"]][] {
  return Array.from({ length: 2 ** (forms.length - 1) - 1 }, (_, i) => i + 1)
    .map((mask): [SolutionRequirement["forms"], SolutionRequirement["forms"]] =>
      [forms.filter((_, at) => !(mask >> (at - 1) & 1) || at === 0), forms.filter((_, at) => at > 0 && mask >> (at - 1) & 1)])
    .sort(([a], [b]) => Math.max(b.length, forms.length - b.length) - Math.max(a.length, forms.length - a.length));
}

/** Two examples, one under the other, when no single question can show every new form of the side. */
function stackedExamples(side: SnapshotSide, parent: PlannedSheet, want: SolutionRequirement, used: Set<string>, box: Rect): FormExample | undefined {
  if (want.story || want.forms.length < 2 || want.forms.length > 8) return undefined;
  const row = { ...box, h: DENSE_FRACTION_PANEL_HEIGHT };
  for (const candidates of [firstCandidates, widerCandidates]) for (const pair of formPairs(want.forms)) {
    const trial = new Set(used), found: FormExample[] = [];
    for (const forms of pair) {
      const example = exampleOn(side, parent, { ...want, forms, example: (forms.find(form => form.preferred) ?? forms[0]).item }, trial, candidates, row);
      if (!example) break;
      found.push(example);
    }
    const [first, second] = found;
    if (!first || !second) continue;
    for (const key of trial) used.add(key);
    return { example: { ...first.example, companion: second.example, stacked: true }, forms: want.forms.map(({ id }) => id) };
  }
  return undefined;
}

function panelOn(side: SnapshotSide, sideName: Side, items: readonly BookItem[], story: boolean,
  templates: TemplateLibrary, two = false): { side: SnapshotSide; panel?: Panel } {
  const workedFacts = side.template.id === "book-facts-2x8" && templates.get("example-book-facts-2x8");
  if (workedFacts) return { side: { ...side, template: { ...workedFacts, ...(side.template.leftAnchored && { leftAnchored: true }) } } };
  const questions = items.length;
  const template = side.template;
  const workingSheet = templates.get(WORKING_EXAMPLE_SHEET_OF.get(template.id) ?? "");
  if (workingSheet && workingSheet.sides[sideName].places.length >= questions
    && items.every(item => fitProblem(workingSheet, item.face, item.answer) === null)) {
    return { side: { ...side, template: { ...workingSheet, ...(template.leftAnchored && { leftAnchored: true }) } } };
  }
  const original = template.sides[sideName];
  const panel = two ? "two-fraction" : !story && (questions >= 8 || original.places.some(place => "above" in place)) ? "dense-fraction" : "fraction";
  const example = exampleBox(sideName, panel);
  const top = example.y + example.h + PRINT_RULES.frame.gap;
  const places = template.id === WIDE_FACTS_ID ? placesForPage(template, sideName, questions) : original.places;
  const used = places.slice(0, questions);
  const first = Math.min(...used.map(place => place.slot.y));
  const last = Math.max(...used.map(place => place.slot.y));
  const gap = Math.max(0, top - first);
  const shifted = places.map(place => {
    const remaining = first === last ? 1 : Math.max(0, (last - place.slot.y) / (last - first));
    return movedDown(place, gap * remaining);
  });
  // A full side of fraction rows shares the room under the panel, as a short side of the same template does.
  const rowsFoot = Math.max(...places.map(place => place.slot.y + place.slot.h));
  const placed = template.fractionLayout && questions === places.length && gap > 0
    ? fractionSidePlaces(sideName, questions, top, rowsFoot) : shifted.map(place => withinRows(place));
  const positions = placed.map((place, index) => {
    // The bar, bracket and answer keep their sizes. Only the spare space at the foot of the row yields to the panel.
    if ("totalLabel" in place) {
      const next = shifted[index + 1];
      if (!next) return place;
      const h = Math.min(place.slot.h, next.slot.y - place.slot.y);
      if (place.reach.y + place.reach.h > place.slot.y + h) return place;
      return { ...place, slot: { ...place.slot, h }, question: { ...place.question, h } };
    }
    if (!("rewrite" in place) && !("above" in place) && template.id !== WIDE_FACTS_ID) return place;
    const next = shifted.find(other => other.slot.x === place.slot.x && other.slot.y > place.slot.y);
    if (!next) return place;
    const slot = { ...place.slot, h: Math.min(place.slot.h, next.slot.y - place.slot.y) };
    if (!("above" in place) || !place.work) return { ...place, slot };
    const face = items[index]?.face;
    const lines = Math.max(face?.kind === "bracket" ? face.workLines : 0, pairedDivisionTemplate(template.id) ? DIVISION_REVIEW.workLines : 0);
    // Keep the writing lines and leave the marking clearance available to the measured row fitter.
    const height = Math.max(lines * PRINT_RULES.workLine, next.slot.y - place.work.y - 14);
    const work = { ...place.work, h: Math.min(place.work.h, height) };
    return { ...place, slot, work };
  });
  // Moving tall rows (column stacks) under the panel can leave less room than a slot needs. Those layouts have an approved
  // example sheet with fewer rows under its worked example; use it when it holds the side, as the page rules refuse overlaps.
  const crowded = positions.slice(0, questions).some((place, i) => positions.slice(i + 1, questions).some(other => rectsMeet(place.slot, other.slot)));
  const sheetId = crowded ? EXAMPLE_SHEET_OF.get(template.id) : undefined;
  const exampleSheet = sheetId && templates.get(sheetId);
  if (exampleSheet && exampleSheet.sides[sideName].places.length >= questions) {
    return { side: { ...side, template: { ...exampleSheet, ...(template.leftAnchored && { leftAnchored: true }) } } };
  }
  return { side: { ...side, template: { ...template, sides: {
    ...template.sides, [sideName]: { ...original, places: positions, example },
  } } }, panel };
}

/** The only row of a side moves down whole. The empty foot of its slot then ends with the rows of the page. */
function withinRows<P extends { slot: Rect; question: Rect; label: Rect }>(place: P): P {
  const h = ROWS_BOTTOM - place.slot.y;
  const { slot, ...printed } = place;
  // A slot that only misses by rounding keeps its exact saved size.
  if (slot.h - h < 0.01 || lowestOf(printed) > ROWS_BOTTOM) return place;
  return { ...place, slot: { ...slot, h } };
}

function lowestOf(value: unknown): number {
  if (value === null || typeof value !== "object") return -Infinity;
  if (Array.isArray(value)) return Math.max(-Infinity, ...value.map(lowestOf));
  const { y, h } = value as Partial<Rect>;
  return typeof y === "number" && typeof h === "number" ? y + h : Math.max(-Infinity, ...Object.values(value).map(lowestOf));
}

const rectsMeet = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Reserve the example prompts across the book, then fill each newly required panel. */
export function presentRequiredSolutions(presented: readonly PlannedSheet[], source: readonly PlannedSheet[],
  requirements: ReadonlyMap<string, SolutionRequirement>, used: Set<string>, templates: TemplateLibrary): Presented {
  const problems: string[] = [];
  const sheets = presented.map((entry, index): SolutionSheet => {
    const solutionPanels: Partial<Record<Side, Panel>> = {};
    const workedSolutionForms: Partial<Record<Side, readonly string[]>> = {};
    const side = (name: Side): SnapshotSide => {
      let want = solutionRequirementFor(requirements, entry.sheet.id, entry.attempt, name);
      const current = entry.sheet[name];
      const existingPanel = current.template.sides[name].example;
      const questions = entry.items.filter(item => item.side === name);
      const authored = current.authoredExample;
      const shared = authored && (authoredAnswerOverlap(authored, questions) ?? authoredOperandOverlap(authored, questions));
      if (!want && existingPanel && authored && shared) {
        const example = shared;
        const face = expressionFace(authored.equation.split(" = ", 1)[0]);
        const forms = formsForQuestion({ face, shape: example.shape }).map(form => ({ ...form, item: example }));
        want = { sheetId: entry.sheet.id, attempt: entry.attempt, side: name, reasons: ["the existing Solution"],
          forms, hooks: [], example, story: Boolean(authored.storyPrompt) };
      }
      if (!want) return current;
      const existingForms = placedForms(current, entry, want);
      if (existingForms?.length === want.forms.length && !solutionOverlapProblem(entry, name)) {
        workedSolutionForms[name] = existingForms;
        return current;
      }
      const panel: ReturnType<typeof panelOn> = existingPanel ? { side: current } :
        panelOn(current, name, questions, want.story, templates);
      const box = panel.side.template.sides[name].example;
      // A working sheet prints the worked question with its givens and numbered steps, as its own openers do.
      const swapped = !existingPanel && !authored && box && box.h >= PRINT_RULES.example.h;
      if (swapped && (WORKING_EXAMPLE_SHEET_OF.has(current.template.id) || questions.some(({ face }) => face.kind === "fields" || face.kind === "sequence"))) {
        const [prepared] = uniqueWorkedExamples([{ ...entry, sheet: { ...entry.sheet, [name]: panel.side } }], used);
        const forms = placedForms(prepared.sheet[name], prepared, want);
        if (forms?.length === want.forms.length && !solutionOverlapProblem(prepared, name)) {
          workedSolutionForms[name] = forms;
          return prepared.sheet[name];
        }
      }
      const sourceSide = source[index].sheet[name];
      const search = (candidates: SolutionCandidates) => box && wholeAdditionExamples(sourceSide, entry, want, used, candidates, box)
        || exampleOn(sourceSide, entry, want, used, candidates, box);
      let generated = search(firstCandidates);
      if (!generated) {
        if (current.template.id === "example-book-lcm-1x8" && existingForms?.length === want.forms.length && authored && shared
          && authored.equation.startsWith("LCM(") && questions.every(question => question.shape === "lcm.pair")) {
          // Keep the reserved, distinct LCM pair once the row has no available distinct result.
          const exempt = { ...current, authoredExample: { ...authored, allowSharedLcmAnswer: true as const } };
          if (!solutionOverlapProblem({ ...entry, sheet: { ...entry.sheet, [name]: exempt } }, name)) {
            workedSolutionForms[name] = existingForms;
            return exempt;
          }
        }
        generated = search(widerCandidates);
      }
      if (!generated) {
        const two = panelOn(current, name, questions, want.story, templates, true);
        const room = two.panel && two.side.template.sides[name].example;
        const pair = room && stackedExamples(sourceSide, entry, want, used, room);
        if (pair) {
          workedSolutionForms[name] = pair.forms;
          solutionPanels[name] = two.panel;
          return { ...two.side, authoredExample: pair.example };
        }
      }
      if (!generated) {
        problems.push("Sheet " + JSON.stringify(entry.sheet.id) + ", " + name + ", cannot provide an unused worked Solution for " + want.reasons.join(" and ") + ".");
        return current;
      }
      const { example, forms } = generated;
      workedSolutionForms[name] = forms;
      if (panel.panel) solutionPanels[name] = panel.panel;
      return { ...panel.side, authoredExample: example };
    };
    return { ...entry, sheet: { ...entry.sheet, front: side("front"), back: side("back") }, solutionPanels, workedSolutionForms };
  });
  return problems.length ? { ok: false, problems } : { ok: true, sheets };
}
