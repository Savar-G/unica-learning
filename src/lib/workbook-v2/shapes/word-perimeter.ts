import { mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { collectedFromPrint } from "./collect-expression-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Rectangle { object: string; length: string; width: string }
const sideCounts = { square: 1, triangle: 3, quadrilateral: 4 } as const;
type PolygonForm = keyof typeof sideCounts;
interface Polygon { object: string; form: PolygonForm; sides: string[] }
type Perimeter = Rectangle | Polygon;
interface Limits { rectangles: Rectangle[]; polygons?: Polygon[] }

const name = /^[a-z]+(?: [a-z]+){0,2}$/;
const edge = /^([2-9]?)([xy])\+([1-9])$/;

function readRectangle(raw: unknown): Rectangle | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3) return null;
  const { object, length, width } = raw;
  return typeof object === "string" && object.length <= 24 && name.test(object) &&
    typeof length === "string" && edge.test(length) && typeof width === "string" && edge.test(width)
    ? { object, length, width } : null;
}

function readPolygon(raw: unknown): Polygon | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3 || typeof raw.object !== "string" ||
      raw.object.length > 24 || !name.test(raw.object) || !Array.isArray(raw.sides)) return null;
  const form = (Object.keys(sideCounts) as PolygonForm[]).find(candidate => candidate === raw.form);
  if (!form || raw.sides.length !== sideCounts[form] || !raw.sides.every((side): side is string =>
    typeof side === "string" && edge.test(side))) return null;
  if (form !== "square" && !satisfiesPolygonInequality(raw.sides)) return null;
  return { form, object: raw.object, sides: [...raw.sides] };
}

function satisfiesPolygonInequality(sides: readonly string[]): boolean {
  const terms = sides.map(side => {
    const [, magnitude, letter, constant] = edge.exec(side)!;
    const coefficient = Number(magnitude || 1);
    return [letter === "x" ? coefficient : 0, letter === "y" ? coefficient : 0, Number(constant)];
  });
  const totals = [0, 1, 2].map(index => terms.reduce((sum, side) => sum + side[index], 0));
  return terms.every(side => side.every((value, index) => 2 * value <= totals[index]) &&
    side.some((value, index) => 2 * value < totals[index]));
}

const sidesOf = (question: Perimeter): string[] => "length" in question
  ? [question.length, question.width, question.length, question.width]
  : question.form === "square" ? Array<string>(4).fill(question.sides[0]) : question.sides;

const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const term = (coefficient: number, letter: string) => coefficient === 1 ? letter : coefficient ? `${coefficient}${letter}` : "";

function answer(question: Perimeter): Answer {
  const coefficients = { x: 0, y: 0 };
  let constant = 0;
  for (const side of sidesOf(question)) {
    const [, magnitude, letter, extra] = edge.exec(side)!;
    if (letter === "x" || letter === "y") coefficients[letter] += Number(magnitude || 1);
    constant += Number(extra);
  }
  return key([term(coefficients.x, "x"), term(coefficients.y, "y"), String(constant)].filter(Boolean).join("+"));
}

const edgesOf = (question: Perimeter) => sidesOf(question).map(edge => `(${edge})`).join(" + ");
const identity = (question: Perimeter) => "length" in question ? [question.length, question.width].sort()
  : [question.form, ...question.sides.slice().sort()];

function face(question: Perimeter): StoryFace {
  const { object } = question;
  let dimensions: string;
  if ("length" in question) {
    dimensions = `A rectangular ${object} is ${question.length} cm long and ${question.width} cm wide.`;
  } else {
    const [a, b, c, d] = question.sides;
    dimensions = question.form === "square" ? `A square ${object} has sides ${a} cm long.`
      : question.form === "triangle" ? `A triangular ${object} has sides measuring ${a} cm, ${b} cm and ${c} cm.`
      : `The four sides of a ${object} measure ${a} cm, ${b} cm, ${c} cm and ${d} cm.`;
  }
  const direction = "length" in question ? "Simplify its perimeter in centimetres."
    : "Write a simplified expression for its perimeter in centimetres.";
  const prompt = `${dimensions} ${direction}`;
  const tokens = prompt.split(" ").map(word => edge.test(word) ? mathToken(word) : wordToken(word));
  return { kind: "story", tokens, blank: "answer" };
}

const printedEdge = String.raw`([2-9]?[xy]\+[1-9])`;
const perimeter = String.raw` Write a simplified expression for its perimeter in centimetres\.□$`;
const polygonPatterns: ReadonlyArray<[PolygonForm, RegExp]> = [
  ["square", new RegExp(String.raw`^A square ([a-z ]+) has sides ${printedEdge} cm long\.${perimeter}`)],
  ["triangle", new RegExp(String.raw`^A triangular ([a-z ]+) has sides measuring ${printedEdge} cm, ${printedEdge} cm and ${printedEdge} cm\.${perimeter}`)],
  ["quadrilateral", new RegExp(String.raw`^The four sides of a ([a-z ]+) measure ${printedEdge} cm, ${printedEdge} cm, ${printedEdge} cm and ${printedEdge} cm\.${perimeter}`)],
];

function solveAgain([printed = "", ...rest]: readonly string[]) {
  if (rest.length) return null;
  const match = /^A rectangular ([a-z ]+) is ([2-9]?[xy]\+[1-9]) cm long and ([2-9]?[xy]\+[1-9]) cm wide\. Simplify its perimeter in centimetres\.□$/.exec(printed);
  let question: Perimeter | null = match ? readRectangle({ object: match[1], length: match[2], width: match[3] }) : null;
  for (const [form, pattern] of polygonPatterns) {
    const found = pattern.exec(printed);
    if (found) question = readPolygon({ object: found[1], form, sides: found.slice(2) });
  }
  const value = question && collectedFromPrint(edgesOf(question));
  return value && question ? { question, answer: key(value) } : null;
}

export const wordPerimeter: Shape<Limits, Perimeter> = {
  id: "word.perimeter",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "rectangles" && field !== "polygons");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    const rectangles = Object.hasOwn(raw, "rectangles") ? raw.rectangles : [];
    const polygons = Object.hasOwn(raw, "polygons") ? raw.polygons : [];
    if (!Array.isArray(rectangles) || !Array.isArray(polygons) || rectangles.length + polygons.length < 1 ||
        rectangles.length + polygons.length > 100) {
      return { ok: false, problem: Object.hasOwn(raw, "polygons") ? "list 1 to 100 perimeter problems"
        : "rectangles must list 1 to 100 perimeter problems" };
    }
    const readRectangles = rectangles.map(readRectangle);
    const readPolygons = polygons.map(readPolygon);
    const figures = [...readRectangles, ...readPolygons].filter((figure): figure is Perimeter => figure !== null);
    if (figures.length !== rectangles.length + polygons.length ||
        new Set(figures.map(figure => identity(figure).join(":"))).size !== figures.length) {
      return { ok: false, problem: Object.hasOwn(raw, "polygons")
        ? "perimeter problems need distinct positive linear dimensions that enclose a figure"
        : "rectangles need distinct pairs of positive linear dimensions" };
    }
    return { ok: true, limits: { rectangles: readRectangles.filter((figure): figure is Rectangle => figure !== null),
      ...(polygons.length && { polygons: readPolygons.filter((figure): figure is Polygon => figure !== null) }) } };
  },
  ...smallSpace<Limits, Perimeter>({
    list: ({ rectangles, polygons = [] }) => [...rectangles, ...polygons],
    item: question => ({ question: { ...question }, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty: question => Number(sidesOf(question).some(side => side.includes("x")) &&
      sidesOf(question).some(side => side.includes("y"))),
  }),
  identity,
  face,
  answer,
  solveAgain,
  steps(question) {
    const perimeter = answer(question).parts[0].value;
    return [{ text: `${edgesOf(question)} = ${perimeter}`, marks: [] }, { text: perimeter, marks: [] }];
  },
  workedSteps(question) {
    const perimeter = answer(question).parts[0].value;
    return [{ text: `${edgesOf(question)} = ${perimeter}`, marks: [] }, { text: `The perimeter is ${perimeter} cm.`, marks: [] }];
  },
};
