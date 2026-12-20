import { rationalizeSteps } from "./rationalize-steps";
import { answerProblem } from "../checks/answer-form";
import { BLANK } from "../checks/printed-answers";
import { answerLine, isPrintable, type Answer, type AnswerProfile, type Face, type Step } from "../contract";
import { canonicalJson } from "../hash";
import { DERIVATIVE_OPERATOR } from "../shapes/polynomial-derivative-read";
import { divisionProblem } from "./division-steps";
import {
  commonBracketStepProblem,
  derivativeTermStepProblem,
  factoringStepProblem,
  identityStepProblem,
  integerFactorStepProblem,
  monomialStepProblem,
  monomialPowerStepProblem,
  distributeMonomialStepProblem,
  monomialDivisionStepProblem,
  literalEquationStepProblem,
  monomialFactorStepProblem,
  polynomialStepProblem,
  productStepProblem,
  quotientStepProblem,
  substitutionFactoringStepProblem,
} from "./polynomial-steps";
import { evaluate, fractionLinesProblem, fractionStepProblem, lowest, type Pair } from "./fraction-facts";
import type { Printed, Rows, ShapeRegistration } from "./shape-registration";
import { linesProblem, marksProblem, placesProblem } from "./step-marks";
import { parseStep, type ParsedStep } from "./steps-evaluator";

export interface WorkedQuestion {
  steps: readonly Step[];
  answer: Answer;
  printed: Printed;
  rows: Rows;
  kind: Face["kind"];
  answerKind: AnswerProfile;
  working: ShapeRegistration["working"];
}

export interface StepProblem { check: "steps-end" | "steps-true" | "steps-marks" | "steps-reader"; detail: string }

export const canPrint = (rows: Rows): boolean => rows.every((row) => isPrintable(row.replaceAll(BLANK, "").replaceAll("⁄", "/").replaceAll("−", "-").replaceAll("√", "sqrt").replaceAll("→", "->").replaceAll("∫", "Integral")));

const polynomialSteps: Partial<Record<ShapeRegistration["working"], typeof polynomialStepProblem>> = {
  polynomial: polynomialStepProblem,
  "polynomial-products": productStepProblem,
  "polynomial-identities": identityStepProblem,
  "common-bracket": commonBracketStepProblem,
  "extended-common-bracket": identityStepProblem,
  "polynomial-substitution-factors": substitutionFactoringStepProblem,
  "integer-quadratic-factors": integerFactorStepProblem,
  "polynomial-quotients": quotientStepProblem,
  "polynomial-derivative": derivativeTermStepProblem,
  "monomial-products": monomialStepProblem,
  "monomial-powers": monomialPowerStepProblem,
  "monomial-distribution": distributeMonomialStepProblem,
  "monomial-division": monomialDivisionStepProblem,
  "literal-equations": literalEquationStepProblem,
  "common-monomial-factor": monomialFactorStepProblem,
};

function workingProblem({ steps, answer, rows, kind, working }: WorkedQuestion, read: readonly ParsedStep[]): string | null {
  const decimalStack = kind === "column" && working === "fractions" && answer.parts[0]?.kind === "decimal";
  if (kind === "column" && working !== "columns" && working !== "algebra-columns" && !decimalStack) return "a column stack must be worked in columns";
  if (kind === "bracket" && working === "columns") return "a bracket is not worked in columns";
  if (working === "chained-range") return steps.length === 2 && steps.every(step => step.marks.length === 0)
    ? null : "remove the constant from all three expressions in the inequality";
  if (working === "square-and-roots") return steps.length === 3 && steps.every(step => step.marks.length === 0)
    ? null : "show both squares before writing the two roots";
  if (working === "full-line-equation") return steps.length === 2 && steps.every(step => step.marks.length === 0)
    ? null : "find the intercept or explain why both x-coordinates match before writing the equation";
  if (working === "parabola-crossings") return steps.length === 2 && steps.every(step => step.marks.length === 0)
    ? null : "show the reduced crossing equation before the coordinates";
  if (working === "order-roots") return steps.length === 2 && steps.every(step => step.marks.length === 0)
    ? null : "compare the squares before listing the roots and decimals";
  if (working === "whole-number-range") return steps.length === 2 && steps.every(step => step.marks.length === 0)
    ? null : "show how to check both bounds before listing the whole numbers";
  if (working === "area-proof") return steps.length === 2 && steps.every(step => step.marks.length === 0)
    ? null : "show the area comparison and the completed answers";
  if (working === "log-domain") {
    const shift = /\(x - ([1-9])\)=□$/.exec(rows[0])?.[1];
    return shift && steps.length === 2 && steps.every(step => step.marks.length === 0)
      && steps[0].text === `x - ${shift} > 0` && steps[1].text === `x>${shift}`
      ? null : "require the logarithm's argument to be strictly positive";
  }
  if (working === "log-power") {
    const [, base, argument] = /^log base ([1-9]\d?) of (.+)=□$/.exec(rows[0]) ?? [];
    if (!base) return "read the base and argument of the logarithm";
    const exponent = argument === `sqrt(${base})` ? "1/2" : argument === `(1/${Number(base) ** 2})` ? "-2" : null;
    return exponent && steps.length === 2 && steps.every(step => step.marks.length === 0)
      && steps[0].text === `${argument} = ${base}^(${exponent})` && steps[1].text === exponent
      ? null : "rewrite the argument as the matching power of the logarithm base";
  }
  if (working === "polynomial-derivative") {
    const terms = (DERIVATIVE_OPERATOR.exec(rows[0].replace(`=${BLANK}`, ""))?.[1] ?? "")
      .replaceAll("−", "-").replaceAll(" ", "").match(/[+-]?[^+-]+/g) ?? [];
    const lines = steps.slice(0, -1);
    return lines.length === terms.length && steps.every(step => step.marks.length === 0)
      && lines.every((step, i) => step.text.startsWith(`d/dx(${terms[i].replace(/^\+/, "")}) = `))
      ? null : "differentiate every printed term in order";
  }
  if (working === "line-equation" || working === "point-slope") {
    const problem = "the slope and intercept must give the written equation";
    const [first, intercept] = steps.slice(0, -1).map(step => evaluate(step.text.split(" = ").at(-1) ?? ""));
    if (steps.length !== 3 || !first || !intercept || steps.some(step => step.marks.length !== 0)) return problem;
    const slope = lowest(working === "point-slope" ? [first[0], BigInt(2) * first[1]] : first);
    const exactText = ([top, bottom]: Pair) => bottom === BigInt(1) ? String(top) : `${top}/${bottom}`;
    const [top, bottom] = slope;
    const coefficient = top === BigInt(0) ? "" : top === bottom ? "x" : top === -bottom ? "-x" : exactText(slope) + "x";
    const constant = coefficient && intercept[0] > BigInt(0) ? "+" + exactText(lowest(intercept))
      : intercept[0] !== BigInt(0) || !coefficient ? exactText(lowest(intercept)) : "";
    return coefficient + constant === answer.parts[0].value ? null : problem;
  }
  if (working === "scaled-square") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0) && steps.at(-1)?.text === answer.parts[0].value
      ? null : "show the isolated square and both simplified roots";
  }
  if (working === "line-worksheet") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0) ? null : "show the line rule and its marked values";
  }
  if (working === "parabola-rule") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0) && steps.at(-1)?.text === answer.parts[0].value
      ? null : "show the calculation that leads to the parabola answer";
  }
  if (working === "read-printed-line") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0) && steps[0].text.includes("rise and run")
      ? null : "show the rise and run between two points on the printed line";
  }
  if (working === "root-bounds") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0)
      && steps.at(-1)?.text === answer.parts[0].value ? null : "show the square or the neighbouring squares";
  }
  if (working === "additive-surds") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0)
      && steps.at(-1)?.text === answer.parts[0].value ? null : "show the intermediate products and the simplified result";
  }
  if (working === "radical-arithmetic") {
    return steps.length >= 2 && steps.every(step => step.marks.length === 0)
      && steps.at(-1)?.text === answer.parts[0].value ? null : "show the coefficient or radicand calculation";
  }
  if (working === "intersection") {
    return steps.length >= 2 && steps.every(step => step.marks.length === 0)
      && steps.at(-1)?.text === answer.parts[0].value ? null : "show the bounds and their intersection";
  }
  if (working === "algebra-columns" || working === "factoring-scaffold") {
    return steps.length >= 2 && steps.every(step => step.marks.length === 0) ? null : "show the algebra before the answer";
  }
  if (working === "collect-terms") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0) ? null : "show the expression and its collected terms";
  }
  if (working === "quadratic-factor") {
    return steps.length === 2 && steps.every(step => step.marks.length === 0)
      ? null : "show the factorization and its roots";
  }
  if (working === "common-base") {
    return steps.length === 4 && steps.every(step => step.marks.length === 0)
      ? null : "show the common base, the equal exponents and the solution";
  }
  if (working === "pythagoras") {
    const length = Number(answer.parts[0].value);
    const squared = String(length * length);
    return steps.every(step => step.marks.length === 0) && steps.at(-3)?.text.endsWith(" = " + squared)
      && steps.at(-2)?.text === `${length} × ${length} = ${squared}` ? null : "derive the squared length and take its positive root";
  }
  if (working === "quadratic-surd-square") {
    const arithmetic = fractionStepProblem(steps.at(-3)?.text ?? "");
    const completed = /^\(x[+-][1-9]\d*\)\^2 = [1-9]\d*$/.test(steps.at(-2)?.text ?? "");
    const divided = steps.length === 3 || (steps.length === 4 && steps[0].text.startsWith("Divide by 2 to get "));
    return divided && completed && !arithmetic && steps.every(step => !step.marks.length)
      ? null : "normalize when required and complete the square before taking both roots";
  }
  if (working === "quadratic-surd-formula") {
    const zeros = /^Zeros of y=(.+)=□$/.exec(rows[0] ?? "");
    const formula = zeros ? steps.slice(1) : steps;
    const startsAtZero = !zeros || steps[0]?.text === `${zeros[1]} = 0`;
    const calculation = fractionStepProblem(formula[0]?.text ?? "");
    return startsAtZero && formula.length === 3 && !calculation && steps.every(step => step.marks.length === 0)
      ? null : "calculate the discriminant and show both roots from the quadratic formula";
  }
  if (working === "paired-roots") {
    const roots = steps.slice(-3, -1).map(step => step.text.split(" = ").at(-1));
    return roots.length === 2 && steps.every(step => step.marks.length === 0) && roots.join(", ") === answer.parts[0].value
      ? null : "show the two roots of the completed square";
  }
  if (working === "rationalize") return rationalizeSteps(steps, answer);
  if (working === "complex") {
    const components = steps.slice(0, -1).map(s => s.text.split(" = ").at(-1));
    return components.length === 2 && steps.every(s => s.marks.length === 0) && `${components[0]}+${components[1]}i` === answer.parts[0].value
      ? null : "the working must find both components of the complex number";
  }
  if (working === "inequality") {
    const boundary = /^x[<>]=?(-?\d+)$/.exec(answer.parts[0].value)?.[1];
    return steps.length === 2 && steps.every(s => s.marks.length === 0) && steps[0].text.endsWith(` = ${boundary}`)
      ? null : "the working must find the inequality boundary";
  }
  if (working === "radical") {
    const reduced = /^(\d+)sqrt\((\d+)\)$/.exec(answer.parts[0].value);
    if (!reduced) return "the answer must have a coefficient and a square root";
    const [, factor, base] = reduced;
    const square = Number(factor) ** 2 * Number(base);
    return steps.length === 2 && steps.every(s => s.marks.length === 0) && steps[0].text === `${factor} × ${factor} × ${base} = ${square}`
      ? null : "the squared answer must restore the radicand";
  }
  if (working === "root") {
    const root = answer.parts[0].value;
    const radicand = /^Square root of (\d+)=□$/.exec(rows[0])?.[1];
    return steps.length === 2 && steps.every(s => s.marks.length === 0) && steps[0].text === `${root} × ${root} = ${radicand}` ? null : "the root must square to the given value";
  }
  if (working === "division") return divisionProblem(steps, answer, rows, read);
  if (working === "story-system") {
    return steps.length === 4 && steps[0].text.startsWith("x + y = ") && steps[1].text.includes("x + ") &&
      steps[2].text === `x = ${answer.parts[0].value}, y = ${answer.parts[1].value}` &&
      steps.every(step => step.marks.length === 0) ? null : "show both equations and both quantities";
  }
  if (working === "system-elimination") {
    const solved = answer.parts.map(({ name, value }) => `Substitute: ${name} = ${value}`).reverse();
    return solved.every((line, i) => line === steps[steps.length - solved.length - 1 + i]?.text) &&
      steps.every(step => step.marks.length === 0) ? null : "substitute for every labelled variable";
  }
  if (working === "lines") return linesProblem(steps, answer, read);
  if (working === "places") return placesProblem(steps, answer, rows, read);
  if (working === "place-name") {
    const places = /^Place of last digit in (?:0|[1-9]\d*)\.(\d{1,3})=□$/.exec(rows[0])?.[1].length;
    if (!places || rows.length !== 1 || steps.length !== 2) return "the place-name steps must explain one decimal point";
    const expected = `The last digit is ${places} ${places === 1 ? "place" : "places"} after the decimal point.`;
    return steps[0].text === expected && steps.every(step => !step.marks.length) ? null : "the explanation gives the wrong position";
  }
  if (working === "polynomial-quotients") return steps.every(step => step.marks.length === 0) ? null : "quotient terms should not draw marks";
  if (working === "fractions" || working === "signed-expressions" || working === "fraction-equations" || polynomialSteps[working]) return fractionLinesProblem(steps, answer, rows);
  if (answer.parts.length !== 1) return "an answer with more than one part is not worked in columns";
  return marksProblem(steps, answer.parts[0].value, kind === "column" ? rows : null, read);
}

export function stepProblems(question: WorkedQuestion): StepProblem[] {
  const { steps, answer, printed, rows, answerKind } = question;
  const found: StepProblem[] = [];
  const tell = (check: StepProblem["check"], detail: string) => void found.push({ check, detail });

  const surdWorking = question.working === "quadratic-surd-formula" || question.working === "quadratic-surd-square" || question.working === "scaled-square";
  const bad = steps.find(({ text }) => typeof text !== "string" || text === "" ||
    !isPrintable(surdWorking ? text.replaceAll("±", "+/-").replaceAll("√", "sqrt") : text));
  if (bad !== undefined) tell("steps-end", `the step ${JSON.stringify(bad.text)} cannot be printed`);
  const end = steps.at(-1)?.text;
  const line = Array.isArray(answer.parts) ? answerLine(answer) : null;
  if (end !== line) tell("steps-end", `the steps end in ${JSON.stringify(end)} and not in "${line}"`);
  const before = steps.slice(0, -1).filter(({ text }) => typeof text === "string");
  const checkPolynomialStep = polynomialSteps[question.working];
  const substitutesSolution = question.working === "fraction-equations";
  const exact = substitutesSolution || question.working === "quadratic-factor" || question.working === "radical-arithmetic" || question.working === "intersection" || question.working === "pythagoras" || question.working === "paired-roots" || question.working === "point-slope" || question.working === "line-equation" || question.working === "fractions" || question.working === "signed-expressions" || checkPolynomialStep !== undefined || question.working === "root" || question.working === "radical" || question.working === "inequality" || question.working === "complex" || question.working === "polynomial";
  const directedAlgebra = question.working === "factoring-scaffold" || question.working === "algebra-columns";
  if (directedAlgebra) for (const { text } of before) {
    const problem = /[a-z]/.test(text) ? identityStepProblem(text) : fractionStepProblem(text, true);
    if (problem) tell("steps-true", `the step "${text}" must be a true equality`);
  }
  const read = exact || (["scaled-square", "line-worksheet", "parabola-rule", "read-printed-line", "root-bounds", "additive-surds", "area-proof", "whole-number-range", "order-roots", "parabola-crossings", "full-line-equation", "square-and-roots", "chained-range"].includes(question.working)) || directedAlgebra || question.working === "story-system" || question.working === "system-elimination" || surdWorking || question.working === "collect-terms" || question.working === "rationalize" || question.working === "place-name" || question.working === "common-base" || question.working === "log-domain" || question.working === "log-power" ? [] : before.map(({ text }) => parseStep(text));
  if (exact) {
    for (const { text } of before) {
      const equation = substitutesSolution ? text.replace(/(\d+)?x/g, (_, coefficient?: string) =>
        `${coefficient ? coefficient + " × " : ""}(${answer.parts[0].value})`) : text;
      const problem = question.working === "quadratic-factor" ? factoringStepProblem(text)
        : checkPolynomialStep ? checkPolynomialStep(text) : fractionStepProblem(equation, question.working === "signed-expressions");
      if (problem && "unread" in problem) tell("steps-true", `cannot read "${problem.unread}" in the step "${text}"`);
      else if (problem) tell("steps-true", `the step "${text}" holds "${problem.wrong}"`);
    }
  }
  for (const [i, { wrong, unread }] of read.entries()) {
    const { text } = before[i];
    if (unread.length > 0) tell("steps-true", `cannot read "${unread[0]}" in the step "${text}"`);
    if (wrong.length > 0) tell("steps-true", `the step "${text}" holds "${wrong[0]}"`);
  }
  const isGood = found.length === 0 && canPrint(rows) && !answerProblem(answer, answerKind) && canonicalJson(answer) === canonicalJson(printed.answer);
  const marks = isGood ? workingProblem(question, read) : null;
  if (marks) tell("steps-marks", marks);
  const [said, wanted] = [canonicalJson(steps), canonicalJson(printed.steps)];
  if (said !== wanted) tell("steps-reader", `the steps are ${said} and must be ${wanted}`);
  return found;
}
