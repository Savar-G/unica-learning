import { mathToken, notationToken, wordToken, type Answer, type Notation, type StoryFace } from "../contract";
import { commonBracket } from "./common-bracket";
import { factorQuadratic } from "./factor-quadratic";
import { factorSubstitution } from "./factor-substitution";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const FORMS = ["square-side", "rectangle-width", "factor-area", "bracket-area", "bracket-volume", "substitution-area", "fourth-area"] as const;
type Form = (typeof FORMS)[number];
interface Figure { object: string; form: Form; expression: string; length?: string }
interface Limits { figures: Figure[] }

const name = /^[a-z]+(?: [a-z]+){0,2}$/;
const dimension = /^[2-9]?x\+[1-9]$/;
const positiveBinomial = /^(?:[1-9]\d*)?x\+[1-9]\d*$/;
const isBracket = (form: Form) => form === "bracket-area" || form === "bracket-volume";
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const identity = ({ form, expression, length }: Figure) => [form, expression, length ?? ""];

function fourthPower(expression: string): { square: number; fourth: string } | null {
  const matched = /^x\^4-([1-9]\d{0,3})$/.exec(expression);
  if (!matched) return null;
  const square = Math.sqrt(Number(matched[1]));
  return Number.isInteger(Math.sqrt(square)) && square >= 4 ? { square, fourth: matched[1] } : null;
}

function factored({ form, expression }: Figure) {
  if (form === "fourth-area") {
    const { square } = fourthPower(expression)!;
    const lower = factorQuadratic.answer({ polynomial: `x^2-${square}` }).parts[0].value;
    return lower + `(x^2+${square})`;
  }
  const answer = isBracket(form) ? commonBracket.answer({ expression }) :
    form === "substitution-area" ? factorSubstitution.answer({ expression }) : factorQuadratic.answer({ polynomial: expression });
  return answer.parts[0].value;
}

function result({ form, length }: Figure, product: string): string | null {
  if (form === "square-side") {
    const found = /^(\d*)\(([^()]+)\)\^2$/.exec(product);
    if (!found || !positiveBinomial.test(found[2])) return null;
    const outside = Math.sqrt(Number(found[1] || 1));
    return Number.isInteger(outside) ? outside === 1 ? found[2] : `${outside}(${found[2]})` : null;
  }
  if (form === "rectangle-width") {
    const same = /^\(([^()]+)\)\^2$/.exec(product);
    if (same?.[1] === length) return length ?? null;
    const pair = /^\(([^()]+)\)\(([^()]+)\)$/.exec(product);
    const width = pair && pair[1] === length ? pair[2] : pair && pair[2] === length ? pair[1] : null;
    return width && positiveBinomial.test(width) ? width : null;
  }
  return product;
}

function readFigure(raw: unknown): Figure | null {
  if (!isRecord(raw)) return null;
  const form = FORMS.find(option => option === raw.form);
  const { object, expression, length } = raw;
  if (!form || typeof object !== "string" || object.length > 24 || !name.test(object) ||
      typeof expression !== "string" || Object.keys(raw).length !== (form === "rectangle-width" ? 4 : 3) ||
      (form === "rectangle-width" ? typeof length !== "string" || !dimension.test(length) : length !== undefined)) return null;
  const admitted = form === "fourth-area" ? fourthPower(expression) :
    isBracket(form) ? commonBracket.readLimits({ expressions: [expression] }).ok :
      form === "substitution-area" ? factorSubstitution.readLimits({ expressions: [expression] }).ok :
        factorQuadratic.readLimits({ polynomials: [expression] }).ok;
  if (!admitted) return null;
  const figure: Figure = { form, object, expression, ...(typeof length === "string" && { length }) };
  return result(figure, factored(figure)) ? figure : null;
}

function notationOf({ form, expression }: Figure): Notation {
  if (form === "fourth-area") {
    return { kind: "row", items: [
      { kind: "power", base: { kind: "var", name: "x" }, exponent: { kind: "num", text: "4" } },
      { kind: "sign", sign: "−" }, { kind: "num", text: fourthPower(expression)!.fourth },
    ] };
  }
  const figure = isBracket(form) ? commonBracket.face({ expression }) :
    form === "substitution-area" ? factorSubstitution.face({ expression }) : factorQuadratic.face({ polynomial: expression });
  const token = figure.kind === "equation" ? figure.tokens[0] : null;
  if (!token || !("notation" in token)) throw new Error("Factoring stories need a printed polynomial");
  return token.notation;
}

function face(figure: Figure): StoryFace {
  const { form, object, length } = figure;
  const prefix = form === "square-side" ? `A square ${object} has area` : form === "bracket-volume" ?
    `A solid ${object} has volume` : `A rectangular ${object} has area`;
  const suffix = form === "square-side" ? "square centimetres. Assume x is positive. Find its side length in centimetres." :
    form === "rectangle-width" ? "square centimetres and length @length cm. Assume x is positive. Factor the area to find its width in centimetres." :
    form === "bracket-volume" ? "cubic centimetres. Factor its volume completely." : "square centimetres. Factor its area completely.";
  const notation = notationOf(figure);
  return {
    kind: "story", blank: "answer",
    tokens: `${prefix} @expression ${suffix}`.split(" ").map(word => word === "@expression" ? notationToken(notation) :
      word === "@length" ? mathToken(length!) : wordToken(word)),
  };
}

const patterns: ReadonlyArray<readonly [Form, RegExp]> = [
  ["square-side", /^A square ([a-z ]+) has area (.+) square centimetres\. Assume x is positive\. Find its side length in centimetres\.□$/],
  ["rectangle-width", /^A rectangular ([a-z ]+) has area (.+) square centimetres and length ([2-9]?x\+[1-9]) cm\. Assume x is positive\. Factor the area to find its width in centimetres\.□$/],
  ["fourth-area", /^A rectangular ([a-z ]+) has area (x\^4 [−-] [1-9]\d{0,3}) square centimetres\. Factor its area completely\.□$/],
  ["substitution-area", /^A rectangular ([a-z ]+) has area (.+) square centimetres\. Factor its area completely\.□$/],
  ["factor-area", /^A rectangular ([a-z ]+) has area ([^()]+) square centimetres\. Factor its area completely\.□$/],
  ["bracket-area", /^A rectangular ([a-z ]+) has area (.+) square centimetres\. Factor its area completely\.□$/],
  ["bracket-volume", /^A solid ([a-z ]+) has volume (.+) cubic centimetres\. Factor its volume completely\.□$/],
];

function readFactors(form: Form, ink: string): { expression: string; factors: string } | null {
  if (form === "fourth-area") {
    const expression = ink.replaceAll("−", "-").replaceAll(" ", "");
    const power = fourthPower(expression);
    if (!power) return null;
    const lower = factorQuadratic.solveAgain([`x^2 − ${power.square}=□`]);
    return lower ? { expression, factors: lower.answer.parts[0].value + `(x^2+${power.square})` } : null;
  }
  if (isBracket(form)) {
    const read = commonBracket.solveAgain([`${ink}=□`]);
    return read ? { expression: read.question.expression, factors: read.answer.parts[0].value } : null;
  }
  if (form === "substitution-area") {
    const read = factorSubstitution.solveAgain([`${ink}=□`]);
    return read ? { expression: read.question.expression, factors: read.answer.parts[0].value } : null;
  }
  const read = factorQuadratic.solveAgain([`${ink}=□`]);
  return read ? { expression: read.question.polynomial, factors: read.answer.parts[0].value } : null;
}

function solveAgain([printed = "", ...rest]: readonly string[]) {
  if (rest.length) return null;
  for (const [form, pattern] of patterns) {
    const match = pattern.exec(printed);
    if (!match) continue;
    const [, object, ink, length] = match;
    const read = readFactors(form, ink);
    if (!read) continue;
    const question = readFigure({ form, object, expression: read.expression, ...(length && { length }) });
    const value = question && result(question, read.factors);
    if (question && value) return { question, answer: key(value) };
  }
  return null;
}

const answer = (figure: Figure) => key(result(figure, factored(figure))!);

export const wordFactoredMeasure: Shape<Limits, Figure> = {
  id: "word.factored-measure",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "figures");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.figures) ||
        raw.figures.length < 1 || raw.figures.length > 100) {
      return { ok: false, problem: "figures must list 1 to 100 factoring stories" };
    }
    const figures: Figure[] = [];
    const seen = new Set<string>();
    for (const entry of raw.figures) {
      const figure = readFigure(entry);
      const id = figure && identity(figure).join(":");
      if (!figure || !id || seen.has(id)) return { ok: false, problem: "figures must contain distinct factorable measurements and matching given sides" };
      seen.add(id);
      figures.push(figure);
    }
    return { ok: true, limits: { figures } };
  },
  ...smallSpace<Limits, Figure>({
    list: ({ figures }) => figures,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty: ({ form }) => FORMS.indexOf(form),
  }),
  identity,
  face,
  answer,
  solveAgain,
  steps(figure) {
    const { expression, length, form } = figure;
    const product = factored(figure);
    const value = answer(figure).parts[0].value;
    const work = [`${expression} = ${product}`];
    if (form === "square-side") work.push(`(${value}) × (${value}) = ${product}`);
    if (form === "rectangle-width") work.push(`${product} ÷ (${length}) = ${value}`);
    return [...work, value].map(text => ({ text, marks: [] }));
  },
};
