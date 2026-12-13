import { mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const FORMS = ["rectangle", "box", "square", "difference"] as const;
type Form = (typeof FORMS)[number];
interface Figure { object: string; form: Form; sides: string[] }
interface Limits { figures: Figure[] }

const objectName = /^[a-z]+(?: [a-z]+){0,2}$/;
const binomial = /^([2-9]?)x\+([1-9])$/;
const factorCount: Record<Form, number> = { rectangle: 2, box: 3, square: 1, difference: 2 };

function coefficients(side: string): [constant: number, linear: number] {
  const [, linear, constant] = binomial.exec(side)!;
  return [Number(constant), Number(linear || 1)];
}

function readFigure(raw: unknown): Figure | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3 || typeof raw.object !== "string" ||
      raw.object.length > 24 || !objectName.test(raw.object)) return null;
  const form = FORMS.find(candidate => candidate === raw.form);
  if (!form || !Array.isArray(raw.sides) || raw.sides.length !== factorCount[form] ||
      !raw.sides.every((side): side is string => typeof side === "string" && binomial.test(side))) return null;
  const { object, sides } = raw;
  if (form === "difference") {
    const [a, b] = sides.map(coefficients);
    if (a[0] < b[0] || a[1] < b[1] || sides[0] === sides[1]) return null;
  }
  return { object, form, sides: [...sides] };
}

function product(sides: readonly string[]): number[] {
  return sides.reduce((total, side) => {
    const [a, b] = coefficients(side);
    return Array.from({ length: total.length + 1 }, (_, i) => (total[i] ?? 0) * a + (total[i - 1] ?? 0) * b);
  }, [1]);
}

const square = (side: string) => product([side, side]);

function key(terms: number[]): Answer {
  const value = terms.map((c, i) => {
    if (!c) return "";
    const power = i === 0 ? "" : i === 1 ? "x" : `x^${i}`;
    return (c === 1 && power ? "" : String(c)) + power;
  }).reverse().filter(Boolean).join("+");
  return { parts: [{ name: "answer", kind: "simplified-expression", value }] };
}

function answer({ form, sides }: Figure): Answer {
  if (form === "difference") {
    const smaller = square(sides[1]);
    return key(square(sides[0]).map((c, i) => c - smaller[i]));
  }
  return key(form === "square" ? square(sides[0]) : product(sides));
}

function promptOf({ form, object, sides: [a, b, c] }: Figure): string {
  switch (form) {
    case "rectangle": return `A rectangular ${object} is ${a} cm long and ${b} cm wide. Expand its area in square centimetres.`;
    case "box": return `A ${object} box has edges ${a} cm, ${b} cm and ${c} cm. Expand its volume in cubic centimetres in descending powers.`;
    case "square": return `A square ${object} has side ${a} cm. Use the square formula to expand its area in square centimetres.`;
    case "difference": return `Two square ${object} samples have sides ${a} cm and ${b} cm. Use a formula to expand the difference in their areas in square centimetres.`;
  }
}

function face(figure: Figure): StoryFace {
  return { kind: "story", tokens: promptOf(figure).split(" ").map(word => binomial.test(word) ? mathToken(word) : wordToken(word)), blank: "answer" };
}

const dimension = String.raw`([2-9]?x\+[1-9])`;
const noun = String.raw`([a-z ]+)`;
const printed: ReadonlyArray<[Form, RegExp]> = [
  ["rectangle", new RegExp(String.raw`^A rectangular ${noun} is ${dimension} cm long and ${dimension} cm wide\. Expand its area in square centimetres\.□$`)],
  ["box", new RegExp(String.raw`^A ${noun} box has edges ${dimension} cm, ${dimension} cm and ${dimension} cm\. Expand its volume in cubic centimetres in descending powers\.□$`)],
  ["square", new RegExp(String.raw`^A square ${noun} has side ${dimension} cm\. Use the square formula to expand its area in square centimetres\.□$`)],
  ["difference", new RegExp(String.raw`^Two square ${noun} samples have sides ${dimension} cm and ${dimension} cm\. Use a formula to expand the difference in their areas in square centimetres\.□$`)],
];

/** At x = 10,000 the coefficients fit in individual base-10,000 digits without carrying. */
function solveAgain(rows: readonly string[]) {
  if (rows.length !== 1) return null;
  for (const [form, pattern] of printed) {
    const match = pattern.exec(rows[0]);
    if (!match) continue;
    const [, object, ...sides] = match;
    const question = readFigure({ object, form, sides });
    if (!question) return null;
    const base = BigInt(10000);
    const edges = sides.map(side => {
      const [constant, linear] = coefficients(side);
      return BigInt(linear) * base + BigInt(constant);
    });
    let measurement = form === "difference" ? edges[0] ** BigInt(2) - edges[1] ** BigInt(2) :
      form === "square" ? edges[0] ** BigInt(2) : edges.reduce((value, edge) => value * edge, BigInt(1));
    const terms: number[] = [];
    while (measurement > BigInt(0)) {
      terms.push(Number(measurement % base));
      measurement /= base;
    }
    return { question, answer: key(terms) };
  }
  return null;
}

const identity = ({ form, sides }: Figure) => [form, [...sides].sort()];

export const wordPolynomialMeasure: Shape<Limits, Figure> = {
  id: "word.polynomial-measure",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "figures must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "figures");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.figures) || raw.figures.length < 1 || raw.figures.length > 100) {
      return { ok: false, problem: "figures must list 1 to 100 named shapes" };
    }
    const figures: Figure[] = [];
    const seen = new Set<string>();
    for (const rawFigure of raw.figures) {
      const figure = readFigure(rawFigure);
      if (!figure) return { ok: false, problem: "figures need positive binomial dimensions and, for a comparison, the larger square first" };
      const name = JSON.stringify(identity(figure));
      if (seen.has(name)) return { ok: false, problem: "figures must have different measurements" };
      seen.add(name);
      figures.push(figure);
    }
    return { ok: true, limits: { figures } };
  },
  ...smallSpace<Limits, Figure>({
    list: ({ figures }) => figures,
    item: question => ({ question: { ...question, sides: [...question.sides] }, answer: answer(question) }),
    difficulty: ({ form }) => FORMS.indexOf(form),
    width: question => answer(question).parts[0].value.length,
  }),
  identity,
  answer,
  face,
  solveAgain,
  steps(question) {
    const [a, b] = question.sides;
    const expression = question.form === "square" ? `(${a})^2` :
      question.form === "difference" ? `(${a})^2-(${b})^2` : question.sides.map(side => `(${side})`).join("");
    const value = answer(question).parts[0].value;
    return [{ text: `${expression} = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
};
