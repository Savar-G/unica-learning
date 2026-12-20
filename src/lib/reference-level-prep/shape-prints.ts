import { computeExprAnswer, type Expr, type ItemForm } from "@/lib/reference-record";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { type Face } from "@/lib/workbook-v2/contract";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { STORY_SHAPE_ID, storyItem, storyShape, type BoundQuestion } from "@/lib/workbook-v2/shapes/story";
import { readExpr, solve } from "@/lib/workbook-v2/themes/solver";
import type { ShapeTry } from "./types";

export const SHAPE_PRINTS: Readonly<Record<string, string>> = {
  "add.column": "two numbers of 1 to 4 digits in columns, the top one not shorter than the other",
  "sub.column": "two numbers of 1 to 4 digits in columns, with a difference of 0 or more",
  "mul.column": "a first number of 2 to 4 digits times 2 to 9, in columns",
  "mul.column-two-digit": "a two- or three-digit number times a two-digit multiplier, in columns",
  "mul.line-ten-pairs": "adjacent multiplication pairs with the same two-digit first factor, times 2 to 9 and then ten times that factor",
  "mul.line-tens-first": "a multiple of ten from 20 to 90 first, followed by a two- or three-digit factor on the same line",
  "mul.column-ladder": "two-digit factors in columns, with a fixed first factor and increasing multipliers across the row",
  "fact.add": "a + b = □ on one line, each number and the sum up to 20",
  "fact.sub": "a - b = □ on one line, numbers up to 20",
  "fact.mul": "a × b = □ on one line, each number up to 10",
  "mul.line-recall": "mental recall of a two- or three-digit number times a one-digit number, with one answer on the line",
  "mul.line": "a two- or three-digit number times a one-digit or whole tens factor, with one answer on the line",
  "add.repeated": "2 to 9 equal numbers from 1 to 10 added on one line",
  "count.skip": "5 to 10 terms down the page (vertical sequence) by a step of 2 to 10, a start up to 100, 1 to 5 blanks and two printed neighbours",
  "lcm.pair": "the least common multiple of two distinct numbers from 2 to 20",
  "missing.factor": "□ × b = c or a × □ = c, the known factor 1 to 10, the missing one 0 to 10 and the product up to 100",
  "missing.addend": "□ + b = c or a + □ = c, numbers up to 20",
  "lcm.three": "find the least common multiple of three positive whole numbers",
  "div.check": "quotient × divisor + remainder = □ for a dividend of 12 to 999 and a divisor of 2 to 9",
  "div.fact": "a ÷ b = □ with nothing left, a divisor of 2 to 10 and a quotient up to 10, in a line or a bracket (0 work lines)",
  "div.remainder": "a dividend up to 89 divided by 2 to 9 with a quotient of one digit, in a line or a bracket (bracket adds written work lines)",
  "div.two-digit-bracket": "a dividend divided by a two-digit divisor in a bracket, with room to work and an optional remainder box",
  "div.long": "a dividend of 10 to 999 divided by 2 to 9, in a line or a bracket (bracket adds written work lines)",
  "div.mental-bracket": "a dividend of 12 to 999 divided by 2 to 9 in a bracket with no written work lines",
  "place.value": "the digit of each place of a number of 2 to 4 digits",
  "figure.bar": "a bar model of 2 to 6 equal groups with a total to find",
  "frac.add-fractions-then-mixed": "alternate a stacked proper-fraction sum and a stacked mixed-number sum, with lesson-specific carrying and reduction",
  "frac.add-largest-denominator-last": "ordered sums of stacked proper fractions and mixed numbers, with the largest denominators last",
  "frac.add-mostly-carrying-review": "ordered unlike-denominator proper and mixed sums, three carrying in each four-question row",
  "frac.add-mixed-addition-pairs": "ordered addition review pairing stacked proper-fraction, mixed-number and whole-number forms",
  "frac.add": "two whole, proper-fraction or mixed operands added with stacked fractions and answered in simplest form",
  "frac.add-guided": "add two fractions with one missing numerator in the equivalent fractions and one finished answer",
  "frac.add-both-guided": "add two fractions with both equivalent numerators missing and one finished answer",
  "frac.add-carry-or-reduce": "stacked fraction sums that carry into another whole or require reduction",
  "frac.add-whole-then-fractions": "a whole number plus a mixed number, followed by two proper fractions with unlike denominators",
  "frac.to-mixed": "a stacked improper fraction, a bottom of 2 to 20 and a whole number of 1 to 12, answered as a mixed or a whole number",
  "frac.to-improper": "a mixed number with a stacked fraction in lowest terms, a bottom of 2 to 20 and a whole number of 1 to 12, answered as an improper fraction",
  "frac.reduce": "a stacked proper fraction that is not in lowest terms, a bottom of 4 to 100, reduced one common prime a step",
  "frac.reduce-once": "a stacked proper fraction that is not in lowest terms, a bottom of 4 to 100, reduced by the greatest common factor at once",
  "frac.rewrite-three": "rename three fractions using their least common denominator",
  "frac.rewrite": "rewrite one fraction over a given multiple or two fractions over their least common denominator",
  "frac.signed-numerator": "fill in the numerator of a fraction equivalent to a fraction with a negative numerator",
  "frac.reduce-selected": "a stacked proper fraction with a selected greatest common factor, reduced one common prime a step",
  "frac.reduce-selected-once": "a stacked proper fraction with a selected greatest common factor, simplified in one step",
  "frac.mul-fraction-whole-mixed": "ordered products of stacked fractions, mixed numbers and whole numbers, with cross-cancellation practice",
  "frac.mul-mixed-products-last": "ordered products of stacked proper fractions and mixed numbers, ending with two mixed factors",
  "frac.mul": "two ordered whole, proper-fraction or mixed operands multiplied with stacked fractions and answered in simplest form",
  "decimal.place-name": "the written name of the last decimal place, from tenths to thousandths",
  "decimal.place": "the value of the last decimal place as a fraction",
  "decimal.to-fraction": "a decimal converted to a fraction or a mixed number",
  "frac.mul-div-review": "multiplication or division of two stacked proper fractions, answered in simplest form",
  "decimal.expression": "an expression with decimals and fractions, answered in simplest form",
  "frac.mixed-alternation": "mixed-number multiplication and division alternating on a row, with stacked fractions",
  "decimal.column": "decimal addition, subtraction or multiplication with an exact decimal answer",
  "decimal.from-fraction": "a fraction converted to a terminating decimal",
  "frac.sub-mixed-then-whole": "subtract two stacked mixed numbers with unlike denominators, reduce, then subtract a whole number from a stacked mixed number",
  "frac.sub-largest-denominator-last": "ordered subtraction of whole numbers and stacked fractions or mixed numbers, with the largest denominators last",
  "frac.sub-with-and-without-borrowing": "ordered subtraction of stacked mixed numbers with unlike denominators, alternating non-borrowing and borrowing",
  "frac.sub": "two ordered whole, proper-fraction or mixed operands with stacked fractions, subtracted to a nonnegative answer in simplest form",
  "frac.expression": "whole and fractional operands in an expression with optional grouping, answered as a whole number, fraction or mixed number",
  "frac.div": "two ordered whole, proper fraction or mixed number operands, with stacked fractions, divided and answered in simplest form",
  "frac.add-sub-review": "addition or subtraction of two stacked proper fractions with unlike denominators",
  "alg.multiply-monomials": "multiply two or three signed monomials and combine powers of the same letter",
  "alg.power-monomials": "raise a signed monomial with an integer or fractional coefficient to a power, optionally multiplying by a number or another monomial",
  "poly.distribute-monomial": "distribute one or two monomials across sums in up to two letters and collect like terms",
  "alg.divide-monomials": "divide exact monomial coefficients and cancel matching letter powers, leaving any remaining denominator factors",
  "poly.monomial-chain": "multiply two monomials, then divide the product by a third",
  "poly.factor-gcf": "take the greatest common monomial factor from two or three unlike terms in x",
  "alg.polynomial": "collect two terms or multiply monomials or two linear factors",
  "word.expression": "translate prose comparisons into a symbolic expression",
  "word.one-equation": "translate a number puzzle into an equation and solve it",
  "word.count-and-total": "use count and price totals to find two labelled quantities from a story",
  "alg.column-binomial": "align binomials and add or subtract their like terms in columns",
  "alg.collect-terms": "expand grouped algebra and collect like terms with signed or fractional coefficients",
  "sys2.solve": "solve a pair of equations and write the ordered pair",
  "sys2.two-variable": "solve a pair of linear equations with exact coefficients and write the ordered pair",
  "system.linear": "solve two to four integer-coefficient equations and write each exact value in its labelled box",
  "root.simplify": "simplify a square root by extracting its square factor",
  "root.product": "multiply square roots and accept equivalent radical forms",
  "ineq.linear": "solve a strict or inclusive linear inequality with a signed coefficient",
  "complex.product": "multiply a complex number by i",
  "graph.line-slope": "draw a line through two points and find its slope",
  "line.equation": "write the equation through two points",
  "line.model": "write a line from fractional slope or parallelism",
  "line.vertical": "find the constant abscissa of a vertical line",
  "graph.parabola-grid": "graph a quadratic and write its vertex",
  "graph.read-slope": "read the slope of a graphed line through two marked grid points",
  "graph.read-y-intercept": "read the y-intercept of a graphed line on a grid",
  "graph.read-x-intercept": "find where the line through two marked grid points crosses the x-axis",
  "graph.read-meet": "read where two graphed lines meet on a grid",
  "graph.read-vertex": "read the vertex of a graphed upward parabola",
  "graph.read-turning-point": "read the vertex of a graphed downward parabola",
  "graph.read-line-parabola": "read where a graphed line meets a parabola, at the point of greater x",
  "parabola.vertex": "find the integer coordinates of a vertex from expanded quadratic coefficients",
  "parabola.zeros": "set a quadratic function to zero and use the quadratic formula to find its exact irrational zeros",
  "parabola.feature": "find an extremum or the axis of symmetry of a parabola",
  "parabola.coefficient": "find the coefficient in y=ax^2 from its given intersection with a line",
  "parabola.vertex-form-values": "find the vertex or y-intercept of a quadratic in vertex form as an ordered pair",
  "graph.vertex-form": "read the vertex of a scaled and translated parabola",
  "line.point-slope": "write a line from its slope and one point",
  "line.intercept": "find the intercept from a slope and a point",
  "line.intersections": "find the meeting point of two lines",
  "line.x-intercept": "find the x-intercept of a line through two given points",
  "line.triangle-area": "find the area bounded by two given lines and the x-axis",
  "poly.remainder": "find the integer remainder of a cubic divided by a linear polynomial",
  "poly.divide-monomial": "divide each term of a polynomial by the same monomial and collect the quotient",
  "poly.divide": "divide each term of a polynomial by the monomial written after the division sign",
  "poly.expand-product": "expand the product of two binomials or trinomials and collect like terms",
  "poly.remainder-linear": "find a linear remainder from the values at two divisor roots",
  "poly.special-product": "expand alternating binomial squares and conjugate products",
  "poly.expand-forms": "expand collected polynomial products by using powers, conjugates, or a repeated expression",
  "poly.expand-identity": "expand a binomial square, a conjugate product, or factors with a shared term",
  "quadratic.formula": "solve a quadratic equation using its discriminant",
  "quadratic.formula-monic-surds": "use the quadratic formula and give both exact irrational roots",
  "quadratic.factor": "solve a quadratic equation by factoring",
  "poly.factoring-coefficients": "find the missing coefficients or write a complete factorization",
  "poly.factor-bracket-extended": "factor a common bracket and monomial powers or a further difference of squares",
  "poly.factor-common-bracket": "factor a shared binomial from two terms, including a common number or letter",
  "geometry.area-proof": "complete a right-triangle area proof with written algebra and printed reason choices",
  "geometry.intersection-distance": "find an exact distance using intersections of printed equations",
  "geometry.intersection-area": "find the area of a triangle with the origin and the crossings of a parabola",
  "geometry.solid-distance": "find a length of a cuboid or right square pyramid",
  "geometry.solid-radical-distance": "find the exact cuboid diagonal or right square pyramid slant height in simplest radical form",
  "geometry.special-triangle": "find the short or long leg of a 30°–60°–90° triangle from its hypotenuse",
  "geometry.right-triangle": "find a missing leg or hypotenuse using right or similar triangles",
  "geometry.triangle-distance": "find a distance using perpendicular lengths, coordinates or a line intersection",
  "inequality.linear": "solve a linear inequality",
  "inequality.intersection": "find the values satisfying both bounds",
  "inequality.whole-number-range": "list the whole numbers within two bounds, or write none when they have no overlap",
  "inequality.chained-range": "solve a chained linear inequality and show the endpoints on a blank number line",
  "root.combine": "combine products and sums of square roots",
  "quadratic.square-term": "find the constant that completes a perfect square",
  "quadratic.complete-square-surds": "complete the square and write the two exact irrational roots",
  "quadratic.complete-square": "find both roots by completing the square",
  "poly.factor-substitution": "factor a quadratic in a repeated linear bracket and put the bracket back in each factor",
  "root.rationalize": "write a radical quotient with a rational denominator",
  "root.product-steps": "simplify a scaled square root or multiply two reducible square roots",
  "root.distribute-surd": "distribute a square root over a sum of square roots",
  "root.expand-collect": "expand a radical product and combine it with a separate like root",
  "root.expand-binomial": "expand two binomials containing square roots and combine like terms",
  "root.bounds": "identify a whole-number square root or write its consecutive whole-number bounds",
  "root.order-mixed": "order two exact roots and two decimals in four separately marked fields",
  "root.square-and-roots": "write the square of a whole number and both square roots of the result",
  "parabola.crossings": "plot the given curves and write the greater-x intersection or both ordered intersections",
  "geometry.worksheet": "name a labelled hypotenuse and its equation or find both equilateral measures",
  "geometry.right-triangle-test": "test whether three lengths form a right triangle",
  "geometry.isosceles-height": "find the height of an isosceles triangle from the base and equal sides",
  "parabola.details": "read or calculate multiple features of a parabola and plot it when requested",
  "parabola.complete-square": "complete the square and give the exact equation in vertex form",
  "line.responses": "read slope and intercepts or give a point on a horizontal or vertical line",
  "line.restricted-range": "find the exact output range of a linear rule on a closed interval",
  "inequality.test-condition": "write a described inequality and test the stated value",
  "parabola.from-vertex": "form an expanded parabola equation from its vertex and another point",
  "parabola.restricted-range": "find the exact output range of a parabola on a closed interval",
  "line.rule-values": "fill a line table or read the slope and intercept of a supplied rule",
  "line.plot-points": "calculate an intercept and another point before drawing a line",
  "quadratic.scaled-square": "isolate or complete a square and give both roots in finished form",
  "inequality.integer-endpoint": "find the least or greatest whole number satisfying a strict inequality",
  "line.read-equation": "write the equation of a line drawn on a labelled grid",
  "line.read-features": "read a line’s slope and y-intercept on a labelled grid",
  "line.full-equation": "write the full slope-intercept or vertical-line equation from given points or a point and slope",
  "graph.line-grid": "graph two lines and write their intersection",
  "eq.rational-roots": "solve a scaled square equation with opposite unit-fraction roots",
  "poly.factor-completely": "take out a common integer factor and factor the remaining difference of squares",
  "poly.factor-power-difference": "factor a difference of higher powers until every factor is complete",
  "poly.factor-quadratic": "factor a quadratic into primitive integer binomials, with a common number or letter when present",
  "poly.factor-monic": "factor a monic trinomial by sum and product, or rewrite a difference of two squares and factor it",
  "eq.quadratic": "solve a monic quadratic with one repeated or two distinct integer roots",
  "integral.linear-definite": "evaluate a definite integral of a linear term by substituting its bounds",
  "limit.quotient-substitution": "evaluate a quotient limit by substituting into its nonzero denominator",
  "log.domain": "find the domain of a shifted logarithm by requiring a positive argument",
  "log.evaluate": "evaluate logarithms of reciprocal squares and square roots",
  "derivative.polynomial": "differentiate a polynomial term by term",
  "limit.polynomial-substitution": "find the limit of a quadratic by substituting the value x approaches",
  "function.value": "calculate function values, slopes, minima, remainders, limits, derivatives, integrals, logarithms and right-triangle lengths",
  "root.square": "the nonnegative square root of a perfect square",
  "root.fraction": "find the square root of a fraction",
  "root.negative-square": "find the principal root after squaring a negative number",
  "root.decimal": "find the exact square root of a decimal",
  "eq.literal": "solve for x with other letters given, using an offset, a divisor, or a multiplier with an offset",
  "eq.brackets": "divide out the factor of a bracket, then solve for x",
  "eq.linear": "solve a linear equation for x",
  "eq.fraction": "clear two denominators, then solve for x",
  "eq.fraction-inverse": "undo fraction operations to find one missing value, or substitute a given value",
  "decimal.stack": "add, subtract or multiply exact decimals using written columns",
  "eq.linear-exact": "solve a linear equation for x, including grouped terms and exact fractional coefficients",
  "quad.rational-solve": "solve a quadratic with whole or fractional solutions by factoring: a monic equation written out of order, a leading number of 2 to 5, or fraction and decimal coefficients to clear",
  "eq.common-base": "solve an exponential equation by writing both sides as powers of 2 or 3, including a square or cube root on the right",
  "alg.substitute": "given a signed value for x, evaluate a linear expression in x",
  "alg.substitute-exact": "replace the variable with the given value and evaluate the expression exactly",
  "int.expression": "evaluate an expression of signed numbers",
  "int.signed-rewrite": "write a signed whole number after removing a leading sign or a pair of signs",
  "int.signed": "signed whole numbers on one line, with negatives in brackets, e.g. (-3) + 5 = □. For +, - and × both operands have magnitude 1 to 20. For exact division the divisor and quotient have magnitude 1 to 20, e.g. (-24) ÷ (-6) = □",
  "int.number-line-move": "use a signed start and move on a number line to find the landing number",
  [STORY_SHAPE_ID]: "a word problem with flow text, a work area, and one unit answer blank whose formula has whole numbers up to 1,000 and at most 4 operations; requires a bound same-topic defined question in the bank",
};

const SIGN = { add: "+", sub: "-", mul: "×", div: "÷" } as const;
type Op = keyof typeof SIGN;

export interface SourceResponseInfo {
  parts: 1 | 2;
  hasWorkArea: boolean;
  nonWorkResponses: number;
  responseUnit: string | null;
}

export function responseInfoOf(expr: Expr, responses: unknown): SourceResponseInfo {
  const list = Array.isArray(responses) ? responses.filter(isPlainObject) : [];
  const answer = computeExprAnswer(expr);
  const answerHasR = list.some((r) => typeof r.answer === "string" && /\bR\s*\d+/i.test(r.answer));
  const computedHasR = answer?.kind === "single" && (answer.remainder ?? 0) > 0;
  const parts: 1 | 2 = answerHasR || computedHasR ? 2 : 1;
  const hasWorkArea = list.some((r) => r.position === "work_area");
  const nonWork = list.filter((r) => r.position !== "work_area");
  const withUnit = nonWork.find((r) => typeof r.unit === "string" && r.unit.trim() !== "");
  return {
    parts,
    hasWorkArea,
    nonWorkResponses: nonWork.length,
    responseUnit: withUnit ? String(withUnit.unit).trim() : null,
  };
}

interface Print { shape: string; rows: string[] }

const isWhole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isOp = (v: unknown): v is Op => typeof v === "string" && Object.hasOwn(SIGN, v);

function arithPrints(op: Op, nums: number[], form: ItemForm, parts: 1 | 2): Print[] {
  const [a, b] = nums;
  const sign = SIGN[op];
  const line = (shape: string): Print => ({ shape, rows: [`${nums.join(sign)}=□`] });
  const column = (shape: string): Print => ({ shape, rows: [String(a), `${sign}${b}`] });
  if (op === "div") {
    if (nums.length !== 2) return [];
    const blanks = parts === 2 ? "□R□" : "□";
    const rows = form === "bracket" ? [blanks, `${b})${a}`] : [`${a}÷${b}=${blanks}`];
    const order = form === "bracket" ? ["div.fact", "div.long", "div.remainder", "div.two-digit-bracket", "div.mental-bracket"] : ["div.fact", "div.remainder", "div.long"];
    return order.map((shape) => ({ shape, rows }));
  }
  const columnShape = op === "mul" && b >= 10
    ? "mul.column-two-digit"
    : { add: "add.column", sub: "sub.column", mul: "mul.column" }[op];
  const factShape = { add: "fact.add", sub: "fact.sub", mul: "fact.mul" }[op];
  if (nums.length > 2) return op === "add" && form === "horizontal" ? [line("add.repeated")] : [];
  if (form === "vertical") return [column(columnShape), line(factShape)];
  if (form === "horizontal") {
    if (op === "mul") return [line(factShape), line("mul.line"), column(columnShape)];
    return [line(factShape), ...(op === "add" ? [line("add.repeated")] : []), column(columnShape)];
  }
  return [];
}

export function printsOf(expr: Expr, form: ItemForm, parts: 1 | 2): Print[] {
  switch (expr.kind) {
    case "arith":
      return isOp(expr.op) && expr.operands.every(isWhole) ? arithPrints(expr.op, expr.operands as number[], form, parts) : [];
    case "missing": {
      if (!isOp(expr.op) || (expr.op !== "mul" && expr.op !== "add") || form !== "horizontal") return [];
      const cells = expr.operands.map((v) => (v === null ? "□" : isWhole(v) ? String(v) : "?"));
      const shape = expr.op === "mul" ? "missing.factor" : "missing.addend";
      return cells.length === 2 && isWhole(expr.result) ? [{ shape, rows: [`${cells.join(SIGN[expr.op])}=${expr.result}`] }] : [];
    }
    case "chain":
      return expr.terms.every((t) => t === null || isWhole(t)) ? [{ shape: "count.skip", rows: expr.terms.map((t) => (t === null ? "□" : String(t))) }] : [];
    default:
      return [];
  }
}

export function expectedParts(expr: Expr, parts: 1 | 2): string[] | null {
  const answer = computeExprAnswer(expr);
  if (!answer) return null;
  if (answer.kind === "multi") return answer.values.every((v) => v !== null) ? (answer.values as string[]) : null;
  if (answer.quotient !== undefined) return parts === 2 ? [String(answer.quotient), String(answer.remainder ?? 0)] : answer.remainder ? null : [String(answer.quotient)];
  return [answer.value];
}

function faceMismatch(face: Face, expr: Expr, form: ItemForm, info: SourceResponseInfo, wantParts: number): string | null {
  if (expr.kind === "chain") {
    if (face.kind !== "sequence") return `its face is ${face.kind}, not sequence`;
    const blanks = face.tokens.filter((t) => "blank" in t).length;
    if (blanks !== wantParts) return `its face prints ${blanks} blank(s), while the reference asks for ${wantParts}`;
    if (info.nonWorkResponses > wantParts) {
      return `its sequence face prints ${blanks} blank(s), while the reference asks for ${info.nonWorkResponses} answer areas`;
    }
    if (form === "horizontal") return "its sequence face prints vertically down the page, while the reference prints a horizontal chain";
    if (form !== "vertical") return `its sequence face prints vertically down the page, while the reference prints in ${form} layout`;
    return null;
  }
  if (form === "vertical") {
    if (face.kind !== "column") return `its face is ${face.kind}, while the reference prints in columns`;
    if (info.nonWorkResponses > wantParts) {
      return `its column face prints ${wantParts} answer area(s), while the reference asks for ${info.nonWorkResponses} answer areas`;
    }
    return null;
  }
  if (form === "horizontal") {
    if (face.kind !== "equation") return `its face is ${face.kind}, while the reference prints on one line`;
    const blanks = face.tokens.filter((t) => "blank" in t).length;
    if (blanks !== wantParts) return `its equation face prints ${blanks} blank(s), while the reference asks for ${wantParts}`;
    if (info.nonWorkResponses > wantParts) {
      return `its equation face prints ${blanks} blank(s), while the reference asks for ${info.nonWorkResponses} answer areas`;
    }
    return null;
  }
  if (form === "bracket") {
    if (face.kind !== "bracket") return `its face is ${face.kind}, while the reference prints in a bracket`;
    const blanks = face.above.filter((t) => "blank" in t).length;
    if (blanks !== wantParts) return `its bracket face prints ${blanks} blank(s), while the reference asks for ${wantParts}`;
    if (info.nonWorkResponses > wantParts) {
      return `its bracket face prints ${blanks} blank(s), while the reference asks for ${info.nonWorkResponses} answer areas`;
    }
    if (face.workLines > 0 && !info.hasWorkArea) {
      return `its bracket face reserves ${face.workLines} written subtraction work lines, while the reference uses mental steps with no written work area`;
    }
    return null;
  }
  return `unsupported reference layout "${form}"`;
}

export interface Tried {
  shape: string | null;
  faceGap: string | null;
  tries: ShapeTry[];
}

export function tryShapes(expr: Expr, form: ItemForm, info: SourceResponseInfo): Tried {
  const want = expectedParts(expr, info.parts);
  const tries: ShapeTry[] = [];
  let exact: string | null = null;
  let fallback: { shape: string; faceGap: string } | null = null;
  for (const print of printsOf(expr, form, info.parts)) {
    const shape = SHAPES.get(print.shape);
    if (!shape) throw new Error(`there is no B2 shape "${print.shape}"`);
    const read = shape.solveAgain(print.rows);
    const got = read?.answer.parts.map((p) => p.value) ?? null;
    const result = got === null ? "refuses" : want !== null && got.join() === want.join() ? "prints" : "wrong_answer";
    tries.push({ shape: print.shape, result });
    if (result === "prints" && read && want) {
      const face = shape.face(read.question as never);
      const mismatch = faceMismatch(face, expr, form, info, want.length);
      if (mismatch === null && exact === null) exact = print.shape;
      else if (mismatch !== null && fallback === null) fallback = { shape: print.shape, faceGap: mismatch };
    }
  }
  if (exact !== null) return { shape: exact, faceGap: null, tries };
  return { shape: fallback?.shape ?? null, faceGap: fallback?.faceGap ?? null, tries };
}

export interface StoryVerdict {
  try: ShapeTry;
  faceGap: string | null;
}

export function tryStory(expr: Expr, info: SourceResponseInfo): StoryVerdict {
  if (expr.kind !== "word" || typeof expr.expr !== "object" || expr.expr === null || expr.expr.kind !== "arith") {
    return { try: { shape: STORY_SHAPE_ID, result: "refuses" }, faceGap: null };
  }
  const inner = expr.expr;
  if (!isOp(inner.op) || inner.operands.length < 2 || !inner.operands.every(isWhole)) {
    return { try: { shape: STORY_SHAPE_ID, result: "refuses" }, faceGap: null };
  }
  const sign = SIGN[inner.op];
  const [first, ...rest] = inner.operands as number[];
  const raw = rest.reduce<unknown>((left, n) => ({ op: sign, left, right: { number: n } }), { number: first });
  const formula = readExpr(raw, []);
  if (!formula.ok) return { try: { shape: STORY_SHAPE_ID, result: "refuses" }, faceGap: null };
  const solved = solve(formula.expr, {});
  const want = computeExprAnswer(inner);
  if (!solved.ok) return { try: { shape: STORY_SHAPE_ID, result: "refuses" }, faceGap: null };
  if (want?.kind !== "single" || want.value !== String(solved.value)) {
    return { try: { shape: STORY_SHAPE_ID, result: "wrong_answer" }, faceGap: null };
  }
  const unit = (typeof expr.unit === "string" && expr.unit.trim() !== "" ? expr.unit.trim() : info.responseUnit) ?? "";
  if (unit === "") {
    return {
      try: { shape: STORY_SHAPE_ID, result: "prints" },
      faceGap: "story requires a non-empty quantity unit on its face, and this source item has no unit",
    };
  }
  if (info.responseUnit !== null && info.responseUnit !== unit) {
    return {
      try: { shape: STORY_SHAPE_ID, result: "prints" },
      faceGap: `the source expression unit "${unit}" differs from its printed response unit "${info.responseUnit}"`,
    };
  }
  const bound: BoundQuestion = {
    question: {
      id: "probe",
      scenarioKind: "equal-groups",
      regions: null,
      difficulty: 1,
      unit: "[unit]",
      slots: {},
      solver: formula.expr,
      phrasings: [{ id: "p1", tokens: [{ kind: "word", text: "Solve" }] }],
    },
    scenario: {
      id: "s1",
      interest: "default",
      kind: "equal-groups",
      place: "room",
      container: { one: "box", many: "boxes" },
      thing: { one: unit, many: unit },
      verb: "holds",
      unit: { one: unit, many: unit },
      quantityLimits: {},
    },
    pack: { id: "r1", units: {}, coins: { rounding: "nearest", list: [] }, spelling: {} },
    ranges: {},
  };
  const rendered = storyItem(bound, 0, {});
  const face = storyShape.face(rendered.question);
  const part = rendered.answer.parts[0];
  if (face.kind !== "story" || face.unit !== unit || part?.value !== want.value || part?.unit !== unit) {
    return { try: { shape: STORY_SHAPE_ID, result: "wrong_answer" }, faceGap: "rendered story face or quantity answer did not match" };
  }
  if (info.nonWorkResponses > 1) {
    return {
      try: { shape: STORY_SHAPE_ID, result: "prints" },
      faceGap: `story prints one unit answer blank and a work area, while this source item asks for ${info.nonWorkResponses} separate answer areas (for example an equation frame plus the final unit line)`,
    };
  }
  return { try: { shape: STORY_SHAPE_ID, result: "prints" }, faceGap: null };
}
