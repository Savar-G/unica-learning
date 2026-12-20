import { mathToken, notationToken, wordToken, type Answer, type Notation, type StoryFace } from "../contract";
import { commonBracket } from "./common-bracket";
import { factorQuadratic } from "./factor-quadratic";
import { factorSubstitution } from "./factor-substitution";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const FORMS = ["square-side", "rectangle-width", "factor-area", "bracket-area", "bracket-volume", "substitution-area", "fourth-area"] as const;
type Form = (typeof FORMS)[number];
type Presentation = "known-width" | "square-cutout" | "square-area-difference" | "trinomial-sections" |
  "area-sections" | "area-removal" | "square-border" | "square-pieces";
interface Figure { object: string; form: Form; expression: string; length?: string; presentation?: Presentation }
interface Limits { figures: Figure[] }

const name = /^[a-z]+(?: [a-z]+){0,2}$/;
const dimension = /^[2-9]?x\+[1-9]$/;
const positiveBinomial = /^(?:[1-9]\d*)?x\+[1-9]\d*$/;
const isBracket = (form: Form) => form === "bracket-area" || form === "bracket-volume";
const key = (value: string): Answer => ({ parts: [{ name: "answer", kind: "simplified-expression", value }] });
const identity = ({ form, expression, length }: Figure) => [form, expression, length ?? ""];

function cutoutSide(expression: string) {
  const n = Math.sqrt(Number(/^x\^2-(\d+)$/.exec(expression)?.[1]));
  return Number.isInteger(n) && n >= 2 && n < 10 ? n : null;
}

function readPresentation(form: Form, expression: string, raw: unknown): Presentation | null {
  if (raw === "known-width") return form === "rectangle-width" ? raw : null;
  if (raw === "square-cutout" || raw === "square-area-difference") return form === "factor-area" && cutoutSide(expression) ? raw : null;
  if (raw === "trinomial-sections") return form === "factor-area" && /^[2-9]x\^2\+[1-9]\d?x\+[1-9]\d?$/.test(expression) ? raw : null;
  if (raw === "area-sections" || raw === "area-removal") {
    const terms = /^(\d*)\(x\+([1-9])\)\^2([+-])(\d*)\(x\+\2\)$/.exec(expression);
    if (form !== "bracket-area" || !terms) return null;
    const [, first, offset, sign, second] = terms;
    if (raw === "area-sections" && sign === "+") return raw;
    return raw === "area-removal" && sign === "-" && Number(first || 1) * Number(offset) >= Number(second || 1) ? raw : null;
  }
  if (raw === "square-border" || raw === "square-pieces") {
    const terms = /^\(x\+([1-9])\)\^2\+([1-9]\d*)\(x\+\1\)\+([1-9]\d*)$/.exec(expression);
    return form === "substitution-area" && terms && (Number(terms[2]) / 2) ** 2 === Number(terms[3]) ? raw : null;
  }
  return null;
}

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
      typeof expression !== "string" ||
      Object.keys(raw).length !== (form === "rectangle-width" ? 4 : 3) + Number(raw.presentation !== undefined) ||
      (form === "rectangle-width" ? typeof length !== "string" || !dimension.test(length) : length !== undefined)) return null;
  const admitted = form === "fourth-area" ? fourthPower(expression) :
    isBracket(form) ? commonBracket.readLimits({ expressions: [expression] }).ok :
      form === "substitution-area" ? factorSubstitution.readLimits({ expressions: [expression] }).ok :
        factorQuadratic.readLimits({ polynomials: [expression] }).ok;
  if (!admitted) return null;
  const presentation = readPresentation(form, expression, raw.presentation);
  if (raw.presentation !== undefined && !presentation) return null;
  const figure: Figure = { form, object, expression, ...(typeof length === "string" && { length }),
    ...(presentation && { presentation }) };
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

function storyFace(text: string, math: Record<string, ReturnType<typeof notationToken> | ReturnType<typeof mathToken>>): StoryFace {
  return { kind: "story", blank: "answer", tokens: text.split(" ").map(word => math[word] ?? wordToken(word)) };
}

function splitMeasurement(notation: Notation, splitAt: number): [Notation, Notation] {
  if (notation.kind !== "row") throw new Error("Measurement must have multiple terms");
  const division = notation.items.findIndex((item, i) => i >= splitAt && item.kind === "sign");
  if (division < 0) throw new Error("Measurement terms must be separated by a sign");
  const segment = (items: Notation[]): Notation => items.length === 1 ? items[0] : { kind: "row", items };
  return [segment(notation.items.slice(0, division)), segment(notation.items.slice(division + 1))];
}

function face(figure: Figure): StoryFace {
  const { form, object, length, expression, presentation } = figure;
  if (presentation === "square-cutout") {
    return storyFace(`A square ${object} has side x cm. A square of side ${cutoutSide(expression)} cm is cut out. Assume x is at least 10. Factor the remaining area in square centimetres.`, { x: mathToken("x") });
  }
  const notation = notationOf(figure);
  if (presentation === "known-width") {
    return storyFace(`A rectangular ${object} has width @length cm and area @expression square centimetres. Assume x is positive. Factor the area to find its length in centimetres.`,
      { "@length": mathToken(length!), "@expression": notationToken(notation) });
  }
  if (presentation === "square-area-difference") {
    const [first, second] = splitMeasurement(notation, 1);
    return storyFace(`Two square ${object} samples have areas @one and @two square centimetres. Assume x is at least 10. Factor the difference in area completely.`,
      { "@one": notationToken(first), "@two": notationToken(second) });
  }
  if (presentation === "trinomial-sections") {
    const [first, rest] = splitMeasurement(notation, 1);
    const [second, third] = splitMeasurement(rest, 1);
    return storyFace(`Three pieces form a rectangular ${object}. Their areas in square centimetres are @one for the bottom, @two for the middle and @three for the top. Factor the total area completely.`,
      { "@one": notationToken(first), "@two": notationToken(second), "@three": notationToken(third) });
  }
  if (presentation === "area-sections" || presentation === "area-removal") {
    const [first, second] = splitMeasurement(notation, 1);
    const prompt = presentation === "area-sections" ?
      `A ${object} has two sections of @one and @two square centimetres. Factor the total area completely.` :
      `A ${object} has area @one square centimetres. A section of @two square centimetres is removed. Factor the remaining area completely.`;
    return storyFace(prompt, { "@one": notationToken(first), "@two": notationToken(second) });
  }
  if (presentation === "square-border" || presentation === "square-pieces") {
    const [center, border] = splitMeasurement(notation, 1);
    const math = { "@one": notationToken(center), "@two": notationToken(border) };
    if (presentation === "square-border") {
      return storyFace(`A square ${object} has a centre of @one square centimetres and a border of @two square centimetres. Factor the total area completely.`, math);
    }
    const [sides, corner] = splitMeasurement(border, 1);
    return storyFace(`A square ${object} has areas of @one for its centre, @two for both strips and @three for its corner, in square centimetres. Factor the total area completely.`,
      { "@one": math["@one"], "@two": notationToken(sides), "@three": notationToken(corner) });
  }
  const prefix = form === "square-side" ? `A square ${object} has area` : form === "bracket-volume" ?
    `A solid ${object} has volume` : `A rectangular ${object} has area`;
  const suffix = form === "square-side" ? "square centimetres. Assume x is positive. Find its side length in centimetres." :
    form === "rectangle-width" ? "square centimetres and length @length cm. Assume x is positive. Factor the area to find its width in centimetres." :
    form === "bracket-volume" ? "cubic centimetres. Factor its volume completely." : "square centimetres. Factor its area completely.";
  return storyFace(`${prefix} @expression ${suffix}`, {
    "@expression": notationToken(notation), ...(length && { "@length": mathToken(length) }),
  });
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
  const alternative = readAlternative(printed);
  if (alternative) return alternative;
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

function readAlternative(printed: string) {
  const cutout = /^A square ([a-z ]+) has side x cm\. A square of side ([2-9]) cm is cut out\. Assume x is at least 10\. Factor the remaining area in square centimetres\.□$/.exec(printed);
  const knownWidth = /^A rectangular ([a-z ]+) has width ([2-9]?x\+[1-9]) cm and area (.+) square centimetres\. Assume x is positive\. Factor the area to find its length in centimetres\.□$/.exec(printed);
  const difference = /^Two square ([a-z ]+) samples have areas (.+) and (.+) square centimetres\. Assume x is at least 10\. Factor the difference in area completely\.□$/.exec(printed);
  const trinomial = /^Three pieces form a rectangular ([a-z ]+)\. Their areas in square centimetres are (.+) for the bottom, (.+) for the middle and (.+) for the top\. Factor the total area completely\.□$/.exec(printed);
  const sections = /^A ([a-z ]+) has two sections of (.+) and (.+) square centimetres\. Factor the total area completely\.□$/.exec(printed);
  const removal = /^A ([a-z ]+) has area (.+) square centimetres\. A section of (.+) square centimetres is removed\. Factor the remaining area completely\.□$/.exec(printed);
  const border = /^A square ([a-z ]+) has a centre of (.+) square centimetres and a border of (.+) square centimetres\. Factor the total area completely\.□$/.exec(printed);
  const pieces = /^A square ([a-z ]+) has areas of (.+) for its centre, (.+) for both strips and (.+) for its corner, in square centimetres\. Factor the total area completely\.□$/.exec(printed);
  const raw: (Omit<Figure, "expression"> & { ink: string }) | null =
    cutout ? { form: "factor-area", object: cutout[1], ink: `x^2 − ${Number(cutout[2]) ** 2}`, presentation: "square-cutout" }
    : knownWidth ? { form: "rectangle-width", object: knownWidth[1], ink: knownWidth[3], length: knownWidth[2], presentation: "known-width" }
    : difference ? { form: "factor-area", object: difference[1], ink: `${difference[2]} − ${difference[3]}`, presentation: "square-area-difference" }
    : trinomial ? { form: "factor-area", object: trinomial[1], ink: `${trinomial[2]} + ${trinomial[3]} + ${trinomial[4]}`, presentation: "trinomial-sections" }
    : sections ? { form: "bracket-area", object: sections[1], ink: `${sections[2]} + ${sections[3]}`, presentation: "area-sections" }
    : removal ? { form: "bracket-area", object: removal[1], ink: `${removal[2]} − ${removal[3]}`, presentation: "area-removal" }
    : border ? { form: "substitution-area", object: border[1], ink: `${border[2]} + ${border[3]}`, presentation: "square-border" }
    : pieces ? { form: "substitution-area", object: pieces[1], ink: `${pieces[2]} + ${pieces[3]} + ${pieces[4]}`, presentation: "square-pieces" }
    : null;
  if (!raw) return null;
  const { form, ink, ...fields } = raw;
  const read = readFactors(form, ink);
  const question = read && readFigure({ form, ...fields, expression: read.expression });
  const value = question && result(question, read.factors);
  return question && value ? { question, answer: key(value) } : null;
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
  workedSteps(figure) {
    const { expression, length, form } = figure;
    const product = factored(figure);
    const value = answer(figure).parts[0].value;
    const lesson = isBracket(form) ? commonBracket.workedSteps?.({ expression }, { expressions: [expression] }) :
      form === "substitution-area" ? factorSubstitution.workedSteps?.({ expression }, { expressions: [expression] }) : null;
    const work = lesson ? lesson.slice(0, -1).map(step => step.text) : [`Factor the area: ${expression} = ${product}`];
    const shared = /^([1-9]?)\((x\+[1-9])\)\^2([+-])([1-9]?)\(\2\)$/.exec(expression);
    if (form === "bracket-area" && shared) {
      const [, first, group, sign, second] = shared;
      const scalar = Number(first || 1);
      work.splice(0, work.length,
        `Take out (${group}): (${group})(${first}(${group}) ${sign} ${second || 1}).`,
        `Simplify the second factor: ${scalar === 1 ? "" : scalar}x + ${scalar * Number(group.slice(2))} ${sign} ${second || 1} = ${/\(([^()]+)\)$/.exec(product)?.[1] ?? product}.`);
    }
    if (form === "square-side") work.push(`(${value}) × (${value}) = ${product}`);
    if (form === "rectangle-width") work.push(`${product} ÷ (${length}) = ${value}`);
    const ending = form === "square-side" ? `The side length is ${value} cm.` :
      form === "rectangle-width" ? `The ${figure.presentation === "known-width" ? "length" : "width"} is ${value} cm.` :
      form === "bracket-volume" ? `The volume is ${value} cubic centimetres.` :
        `The area is ${value} square centimetres.`;
    return [...work, ending].map(text => ({ text, marks: [] }));
  },
};
