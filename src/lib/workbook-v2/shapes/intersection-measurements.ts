import { answerLine, type Answer } from "../contract";
import { expressionFace } from "./fraction";
import { expressionOf } from "./fraction-read";
import { readRadicalExpression } from "./read-radical-expression";
import { readLimitFields, readLimitsThat, within, type Range, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Secant = { mode: "secant"; slope: number; intercept: number };
type Horizontal = { mode: "horizontal"; height: number };
type Origin = { mode: "origin"; rise: number; fall: number; firstIntercept: number; secondIntercept: number };
type Distance = Secant | Horizontal | Origin;
type DistanceLimits = { mode: Distance["mode"] | "any" };
type AreaLimits = { height: Range };

const modes = ["secant", "horizontal", "origin"] as const;
const areaBounds = { min: 1, max: 11 };
const numbersThrough = (end: number) => Array.from({ length: end }, (_, i) => i + 1);
const square = (n: number) => n * n;
const squaredLength = (x: number, y: number) => square(x) + square(y);
const integerRoot = (n: number) => Number.isInteger(Math.sqrt(n));
const term = (n: number) => n === 1 ? "x" : `${n}x`;
const timesSquare = (n: number) => n < 0 ? `(${n}) × (${n})` : `${n} × ${n}`;

function secantPoints({ slope, intercept }: Secant) {
  const separation = Math.sqrt(square(slope) + 4 * intercept);
  const left = (slope - separation) / 2, right = (slope + separation) / 2;
  return { left, right, low: square(left), high: square(right) };
}
function originPoint({ rise, fall, firstIntercept, secondIntercept }: Origin) {
  const x = (secondIntercept - firstIntercept) / (rise + fall);
  return { x, y: rise * x + firstIntercept };
}

const secants: Secant[] = numbersThrough(9).flatMap(slope => numbersThrough(9)
  .filter(intercept => integerRoot(square(slope) + 4 * intercept))
  .map(intercept => ({ mode: "secant", slope, intercept })));
const horizontals: Horizontal[] = numbersThrough(10).filter(integerRoot).map(height => ({ mode: "horizontal", height }));
const origins: Origin[] = [];
for (const rise of numbersThrough(12)) for (const fall of numbersThrough(12)) {
  for (const firstIntercept of numbersThrough(12)) for (const secondIntercept of numbersThrough(12)) {
    const question: Origin = { mode: "origin", rise, fall, firstIntercept, secondIntercept };
    const { x, y } = originPoint(question);
    if (x !== 0 && Number.isInteger(x) && y > 0 && integerRoot(squaredLength(x, y))) origins.push(question);
  }
}
const distances: Distance[] = [...secants, ...horizontals, ...origins];
const distanceList = ({ mode }: DistanceLimits) => distances.filter(q => mode === "any" || q.mode === mode).map(q => ({ ...q }));
const areaList = ({ height }: AreaLimits) => numbersThrough(areaBounds.max).filter(n => within(n, height) && integerRoot(n));

function distancePrompt(q: Distance): string {
  if (q.mode === "secant") return `Crossing distance: x^2, ${term(q.slope)}+${q.intercept}`;
  if (q.mode === "horizontal") return `Crossing distance: x^2, ${q.height}`;
  return `y=${term(q.rise)}+${q.firstIntercept}, y=${q.secondIntercept}-${term(q.fall)}; origin distance`;
}
const areaUnit = "sq units";
const areaPrompt = (height: number) => `Triangle(${areaUnit}) y=x^2=${height},(0,0)`;
const distanceKey = (squared: number): Answer => {
  const value = readRadicalExpression(`sqrt(${squared})`);
  if (value === null) throw new Error("Cannot simplify the intersection distance");
  return { parts: [{ name: "answer", kind: "simplest-radical", value }] };
};
const areaKey = (n: number): Answer => ({ parts: [{ name: "answer", kind: "quantity", value: String(n), unit: areaUnit }] });

function distanceAnswer(q: Distance): Answer {
  if (q.mode === "horizontal") return distanceKey(4 * q.height);
  if (q.mode === "secant") {
    const { left, right, low, high } = secantPoints(q);
    return distanceKey(squaredLength(right - left, high - low));
  }
  const { x, y } = originPoint(q);
  return distanceKey(squaredLength(x, y));
}
const areaAnswer = (height: number) => areaKey(height * Math.sqrt(height));
const steps = (lines: string[], answer: Answer) => [...lines, answerLine(answer)].map(text => ({ text, marks: [] }));

function horizontalWork(height: number): string[] {
  const root = Math.sqrt(height);
  return [`${root} × ${root} = ${height}`, `${root} - (-${root}) = ${2 * root}`];
}

function distanceWork(q: Distance): string[] {
  if (q.mode === "horizontal") return horizontalWork(q.height);
  if (q.mode === "origin") {
    const { x, y } = originPoint(q);
    return [
      `(${q.secondIntercept} - ${q.firstIntercept}) ÷ (${q.rise} + ${q.fall}) = ${x}`,
      `${q.rise} × (${x}) + ${q.firstIntercept} = ${y}`,
      `${timesSquare(x)} + ${timesSquare(y)} = ${squaredLength(x, y)}`,
    ];
  }
  const { left, right, low, high } = secantPoints(q);
  const dx = right - left, dy = high - low;
  return [
    `(${left}) + ${right} = ${q.slope}`, `(${left}) × ${right} = ${-q.intercept}`,
    `${timesSquare(left)} = ${low}`, `${timesSquare(right)} = ${high}`,
    `${right} - (${left}) = ${dx}`, `${high} - ${low} = ${dy}`,
    `${timesSquare(dx)} + ${timesSquare(dy)} = ${squaredLength(dx, dy)}`,
  ];
}

const xValues = Array.from({ length: 25 }, (_, i) => i - 12);

/** Find the intersections by substitution into the printed functions, independently of the generator's formulas. */
function readDistance(text: string): { question: Distance; answer: Answer } | null {
  const question = distances.find(q => distancePrompt(q) === text);
  if (!question) return null;
  if (question.mode === "origin") {
    const { rise, fall, firstIntercept, secondIntercept } = question;
    const x = xValues.find(v => rise * v + firstIntercept === secondIntercept - fall * v);
    return x === undefined ? null : { question, answer: distanceKey(square(x) + square(secondIntercept - fall * x)) };
  }
  const line = (x: number) => question.mode === "secant" ? question.slope * x + question.intercept : question.height;
  const [left, right] = xValues.filter(x => square(x) === line(x));
  return left === undefined || right === undefined ? null
    : { question, answer: distanceKey(square(right - left) + square(line(right) - line(left))) };
}

export const intersectionDistance: Shape<DistanceLimits, Distance> = {
  id: "geometry.intersection-distance", version: 1, answerKind: "simplest-radical",
  readLimits: raw => readLimitsThat<DistanceLimits>(readLimitFields(raw, {}, { mode: [...modes, "any"] }), l => distanceList(l).length),
  ...smallSpace({
    list: distanceList,
    item: question => ({ question, answer: distanceAnswer(question) }),
    width: q => distancePrompt(q).length,
    difficulty: q => q.mode === "secant" ? 20 + q.slope + q.intercept
      : q.mode === "horizontal" ? q.height : 10 + q.rise + q.fall + Math.abs(q.secondIntercept - q.firstIntercept),
  }),
  answer: distanceAnswer,
  face: q => expressionFace(distancePrompt(q)),
  steps: q => steps(distanceWork(q), distanceAnswer(q)),
  solveAgain(rows) {
    const solved = readDistance(expressionOf(rows) ?? "");
    return solved && { question: { ...solved.question }, answer: solved.answer };
  },
};

export const intersectionArea: Shape<AreaLimits, number> = {
  id: "geometry.intersection-area", version: 1, answerKind: "quantity",
  readLimits: raw => readLimitsThat<AreaLimits>(readLimitFields(raw, { height: areaBounds }, {}), l => areaList(l).length),
  ...smallSpace({
    list: areaList,
    item: question => ({ question, answer: areaAnswer(question) }),
    width: height => areaPrompt(height).length,
    difficulty: height => height,
  }),
  answer: areaAnswer,
  face: height => expressionFace(areaPrompt(height)),
  steps: height => steps([...horizontalWork(height), `${2 * Math.sqrt(height)} × ${height} ÷ 2 = ${height * Math.sqrt(height)}`], areaAnswer(height)),
  solveAgain(rows) {
    const height = numbersThrough(areaBounds.max).find(n => areaPrompt(n) === expressionOf(rows));
    if (height === undefined) return null;
    const [left, right] = xValues.filter(x => square(x) === height);
    return left === undefined || right === undefined ? null : { question: height, answer: areaKey((right - left) * height / 2) };
  },
};
