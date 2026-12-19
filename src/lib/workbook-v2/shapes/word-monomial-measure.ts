import { mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { canonicalJson } from "../hash";
import { writtenMonomial } from "./monomial";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Figure = { object: string } & ({ length: number; width: number } | { side: number } | { edge: number });
interface Limits { figures: Figure[] }

const objectName = /^[a-z]+(?: [a-z]+){0,2}$/;
const coefficient = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 2 && n <= 9;
const nameFits = (name: unknown): name is string => typeof name === "string" && name.length <= 24 && objectName.test(name);

const key = (coefficient: number, exponent: number): Answer => ({
  parts: [{ name: "answer", kind: "simplified-expression", value: writtenMonomial({ coefficient, powers: [["x", exponent]] }) }],
});

const answer = (figure: Figure) => "edge" in figure
  ? key(figure.edge ** 3, 3) : "side" in figure ? key(figure.side ** 2, 2) : key(figure.length * figure.width, 2);

function readFigure(raw: unknown): Figure | null {
  if (!isRecord(raw) || !nameFits(raw.object)) return null;
  const { object, edge, side, length, width } = raw;
  if (Object.keys(raw).length === 2 && coefficient(edge)) return { object, edge };
  if (Object.keys(raw).length === 2 && coefficient(side)) return { object, side };
  if (Object.keys(raw).length === 3 && coefficient(length) && coefficient(width)) return { object, length, width };
  return null;
}

function face(figure: Figure): StoryFace {
  const prompt = "edge" in figure
    ? `A cube-shaped ${figure.object} has edges ${figure.edge}x cm long. Write its volume in cubic centimetres as one monomial.`
    : "side" in figure
      ? `A square ${figure.object} has sides ${figure.side}x cm long. Write its area in square centimetres as one monomial.`
    : `A rectangular ${figure.object} is ${figure.length}x cm long and ${figure.width}x cm wide. Write its area in square centimetres as one monomial.`;
  return { kind: "story", tokens: prompt.split(" ").map(word => /^[2-9]x$/.test(word) ? mathToken(word) : wordToken(word)), blank: "answer" };
}

const rectangle = /^A rectangular ([a-z ]+) is ([2-9])x cm long and ([2-9])x cm wide\. Write its area in square centimetres as one monomial\.□$/;
const square = /^A square ([a-z ]+) has sides ([2-9])x cm long\. Write its area in square centimetres as one monomial\.□$/;
const cube = /^A cube-shaped ([a-z ]+) has edges ([2-9])x cm long\. Write its volume in cubic centimetres as one monomial\.□$/;

function solveAgain([printed = "", ...rest]: readonly string[]) {
  if (rest.length) return null;
  const area = rectangle.exec(printed);
  if (area && nameFits(area[1])) {
    const [, object, a, b] = area;
    const length = Number(a), width = Number(b);
    const squareCentimetres = Array.from({ length }, () => width).reduce((sum, row) => sum + row, 0);
    return { question: { object, length, width }, answer: key(squareCentimetres, 2) };
  }
  const squareArea = square.exec(printed);
  if (squareArea && nameFits(squareArea[1])) {
    const side = Number(squareArea[2]);
    const squareCentimetres = Array.from({ length: side }, () => side).reduce((sum, row) => sum + row, 0);
    return { question: { object: squareArea[1], side }, answer: key(squareCentimetres, 2) };
  }
  const volume = cube.exec(printed);
  if (!volume || !nameFits(volume[1])) return null;
  const edge = Number(volume[2]);
  const cubicCentimetres = Array.from({ length: edge }, () => edge * edge).reduce((sum, layer) => sum + layer, 0);
  return { question: { object: volume[1], edge }, answer: key(cubicCentimetres, 3) };
}

export const wordMonomialMeasure: Shape<Limits, Figure> = {
  id: "word.monomial-measure",
  version: 2,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "figures must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "figures");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.figures) || raw.figures.length < 1 || raw.figures.length > 100) {
      return { ok: false, problem: "figures must list 1 to 100 named rectangles, squares or cubes" };
    }
    const figures: Figure[] = [];
    const used = new Set<string>();
    for (const entry of raw.figures) {
      const figure = readFigure(entry);
      if (!figure) return { ok: false, problem: "figures need an object name and whole coefficients from 2 to 9" };
      const name = canonicalJson(figure);
      if (used.has(name)) return { ok: false, problem: "figures must be distinct" };
      used.add(name);
      figures.push(figure);
    }
    return { ok: true, limits: { figures } };
  },
  ...smallSpace<Limits, Figure>({
    list: ({ figures }) => figures,
    item: question => ({ question: { ...question }, answer: answer(question) }),
    difficulty: figure => "edge" in figure ? 1 : 0,
    width: figure => answer(figure).parts[0].value.length,
  }),
  answer,
  face,
  solveAgain,
  steps(figure) {
    const wanted = answer(figure).parts[0].value;
    const expression = "edge" in figure
      ? `${figure.edge}x × ${figure.edge}x × ${figure.edge}x`
      : "side" in figure ? `${figure.side}x × ${figure.side}x`
      : `${figure.length}x × ${figure.width}x`;
    return [{ text: `${expression} = ${wanted}`, marks: [] }, { text: wanted, marks: [] }];
  },
};
