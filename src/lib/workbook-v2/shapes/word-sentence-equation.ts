import { mathToken, wordToken, type Answer, type StoryFace } from "../contract";
import { literalEquation } from "./literal-equation";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Linear = [coefficient: number, constant: number];
type Form = { symbolic: string } | { left: Linear; right: Linear };
interface Question { sentence: string }
interface Limits { sentences: string[] }

const evaluate = ([coefficient, constant]: Linear, x: number) => coefficient * x + constant;
const signOf = (direction: string, amount: string) => (direction === "add" || direction === "plus" ? 1 : -1) * Number(amount);
const key = (value: number): Answer => ({ parts: [{ name: "x", kind: "simplified-expression", value: String(value) }] });

function parse(sentence: string): Form | null {
  const symbolic = /^Solve ([2-9]x[+-][abc]=[abc]) for x\. Write the solution as a simplified expression\.$/.exec(sentence);
  if (symbolic) return { symbolic: symbolic[1] };
  const short = /^Multiply a number by ([2-9]) and (add|subtract) ([1-9]\d?)\. The result is (-?[1-9]\d?|0)\. What is the number\?$/.exec(sentence);
  if (short) {
    const [, multiplier, direction, amount, total] = short;
    return { left: [Number(multiplier), signOf(direction, amount)], right: [0, Number(total)] };
  }
  const before = /^(Add ([1-9]\d?) to|Subtract ([1-9]\d?) from) a number, then multiply by ([2-9])\. The result is (-?[1-9]\d?|0)\. What is the number\?$/.exec(sentence);
  if (before) {
    const [, , added, subtracted, multiplier, total] = before;
    const coefficient = Number(multiplier);
    return { left: [coefficient, coefficient * (Number(added || 0) - Number(subtracted || 0))], right: [0, Number(total)] };
  }
  const both = /^([2-9]) times a number (plus|minus) ([1-9]\d?) equals ([2-9]) times the same number (plus|minus) ([1-9]\d?)\. What is the number\?$/.exec(sentence);
  if (!both) return null;
  const [, a, aSign, aOffset, b, bSign, bOffset] = both;
  return { left: [Number(a), signOf(aSign, aOffset)], right: [Number(b), signOf(bSign, bOffset)] };
}

function valueOf({ left: [a, b], right: [c, d] }: Exclude<Form, { symbolic: string }>) {
  const x = (d - b) / (a - c);
  return a !== c && Number.isInteger(x) && Math.abs(x) <= 18 ? x : null;
}

function answer({ sentence }: Question): Answer {
  const form = parse(sentence)!;
  return "symbolic" in form ? literalEquation.answer({ equation: form.symbolic }) : key(valueOf(form)!);
}

function face({ sentence }: Question): StoryFace {
  const tokens = sentence.split(" ").map(word => /[=]|^-?\d+$/.test(word) ? mathToken(word) : wordToken(word));
  return { kind: "story", tokens, blank: "x" };
}

function solveAgain([ink = "", ...rest]: readonly string[]) {
  if (rest.length || !ink.endsWith("□")) return null;
  const sentence = ink.slice(0, -1).replaceAll("−", "-");
  const form = parse(sentence);
  if (!form) return null;
  if ("symbolic" in form) {
    const read = literalEquation.solveAgain([`${form.symbolic}, x=□`]);
    return read ? { question: { sentence }, answer: read.answer } : null;
  }
  if (form.left[0] === form.right[0]) return null;
  for (let x = -18; x <= 18; x++) {
    if (evaluate(form.left, x) === evaluate(form.right, x)) return { question: { sentence }, answer: key(x) };
  }
  return null;
}

const side = ([a, b]: Linear) => a === 0 ? String(b) : `${a}x ${b < 0 ? "-" : "+"} ${Math.abs(b)}`;

export const wordSentenceEquation: Shape<Limits, Question> = {
  id: "word.sentence-equation",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "sentences");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.sentences) ||
        raw.sentences.length < 1 || raw.sentences.length > 100) {
      return { ok: false, problem: "sentences must list 1 to 100 equation problems" };
    }
    const sentences = new Set<string>();
    for (const sentence of raw.sentences) {
      const form = typeof sentence === "string" && parse(sentence);
      if (!form || (!("symbolic" in form) && valueOf(form) === null) || sentences.has(sentence)) {
        return { ok: false, problem: "sentences must be distinct equations with one solution" };
      }
      sentences.add(sentence);
    }
    return { ok: true, limits: { sentences: [...sentences] } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ sentences }) => sentences.map(sentence => ({ sentence })),
    item: question => ({ question, answer: answer(question) }),
    width: question => answer(question).parts[0].value.length,
    difficulty({ sentence }) {
      const form = parse(sentence)!;
      return "symbolic" in form ? 2 : form.right[0] ? 3 : 1;
    },
  }),
  answer,
  face,
  solveAgain,
  workedSteps(question) {
    const form = parse(question.sentence)!;
    if ("symbolic" in form) return literalEquation.steps({ equation: form.symbolic });
    const { left: [a, b], right: [c, d] } = form;
    const value = answer(question).parts[0].value;
    return [
      "Let x be the number.",
      `${side(form.left)} = ${side(form.right)}`,
      ...(c ? [`Subtract ${c}x from both sides: ${side([a - c, b])} = ${d}.`] : []),
      `${b < 0 ? "Add" : "Subtract"} ${Math.abs(b)} ${b < 0 ? "to" : "from"} both sides: ${a - c}x = ${d - b}.`,
      `Divide both sides by ${a - c}: x = ${value}.`,
      `The number is ${value}.`,
    ].map(text => ({ text, marks: [] }));
  },
  steps(question) {
    const form = parse(question.sentence)!;
    if ("symbolic" in form) return literalEquation.steps({ equation: form.symbolic });
    const value = answer(question).parts[0].value;
    return [`${side(form.left).replaceAll(" ", "")}=${side(form.right).replaceAll(" ", "")}, x = ${value}`, value].map(text => ({ text, marks: [] }));
  },
};
