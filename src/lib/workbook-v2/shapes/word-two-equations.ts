import { answerLine, type Answer, type FieldsFace } from "../contract";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Pair = [number, number];
type Equation = [first: number, second: number, total: number];
interface Story {
  names: [string, string];
  rows: [Equation, Equation];
  grams?: true;
  percent?: true;
}
interface Question { prompt: string }
interface Limits { prompts: string[] }

const label = String.raw`([a-z]+(?: [a-z]+){0,2})`;
const number = String.raw`([1-9]\d{0,2})`;
const mixtures = new RegExp(String.raw`^One bag of ${number} ${label} and ${number} of the ${label} weighs ${number} grams\. Another bag containing ${number} of the \2 and ${number} \4 weighs ${number} grams\. How much does one of each weigh\?$`);
const differences = new RegExp(String.raw`^There are ${number} ${label} and ${label} altogether\. There are ${number} more \2 than \3\. How many are there of each kind\?$`);
const containers = new RegExp(String.raw`^A ${label} and its ${label} weigh ${number} grams\. After one (half|third|quarter) of the \2 is used, the \1 and the rest weigh ${number} grams\. Find the weights of the \1 and all the \2 before any was used\.$`);
const percentages = new RegExp(String.raw`^A club has ${number} ${label} and ${label}\. It donates ${number}% of the \2 and ${number}% of the \3, for ${number} items\. How many of each kind did it have before the donation\?$`);
const changes = new RegExp(String.raw`^A stall sold ${number} ${label} and ${label} last year\. This year its sales of \2 rose by ${number}% and sales of \3 fell by ${number}%\. This year it sold ${number} items\. How many of each kind did it sell last year\?$`);
const denominatorOf = { half: 2, third: 3, quarter: 4 } as const;

function parse(prompt: string): Story | null {
  if (prompt.length > 240) return null;
  const mixed = mixtures.exec(prompt);
  if (mixed) {
    const [, a, first, b, second, total, c, d, other] = mixed;
    if (Math.max(Number(a), Number(b), Number(c), Number(d)) > 9) return null;
    return { names: [first, second], rows: [[Number(a), Number(b), Number(total)], [Number(c), Number(d), Number(other)]], grams: true };
  }
  const difference = differences.exec(prompt);
  if (difference) {
    const [, total, first, second, extra] = difference;
    return { names: [first, second], rows: [[1, 1, Number(total)], [1, -1, Number(extra)]] };
  }
  const container = containers.exec(prompt);
  if (container) {
    const [, first, second, total, used, left] = container;
    const denominator = denominatorOf[used as keyof typeof denominatorOf];
    return { names: [first, second], rows: [[1, 1, Number(total)], [denominator, denominator - 1, denominator * Number(left)]], grams: true };
  }
  const donated = percentages.exec(prompt);
  const sold = changes.exec(prompt);
  const percent = donated ?? sold;
  if (!percent) return null;
  const [, total, first, second, a, b, other] = percent;
  if (Number(a) >= 100 || Number(b) >= 100) return null;
  const [c, d] = donated ? [Number(a), Number(b)] : [100 + Number(a), 100 - Number(b)];
  return { names: [first, second], rows: [[1, 1, Number(total)], [c, d, 100 * Number(other)]], percent: true };
}

function valid(story: Story, values: Pair) {
  return story.names[0] !== story.names[1] &&
    story.names.every(name => name.length + (story.grams ? 4 : 0) <= 24) &&
    values.every(value => Number.isInteger(value) && value > 0 && value <= 999) &&
    (!story.percent || values.every((value, i) => (value * story.rows[1][i]) % 100 === 0));
}

function valuesOf(story: Story): Pair | null {
  const [[a, b, total], [c, d, other]] = story.rows;
  const determinant = a * d - b * c;
  if (!determinant) return null;
  const values: Pair = [(total * d - b * other) / determinant, (a * other - c * total) / determinant];
  return valid(story, values) ? values : null;
}

const nameOf = (i: number) => `blank-${i + 1}`;
const labels = (story: Story) => story.names.map(name => name[0].toUpperCase() + name.slice(1) + (story.grams ? " (g)" : ""));
const key = (story: Story, values: Pair): Answer => ({ parts: story.names.map((unit, i) => ({
  name: nameOf(i), kind: "quantity", value: String(values[i]), unit: story.grams ? "g" : unit,
})) });

function answer({ prompt }: Question): Answer {
  const story = parse(prompt)!;
  return key(story, valuesOf(story)!);
}

function face({ prompt }: Question): FieldsFace {
  return { kind: "fields", prompt, rows: labels(parse(prompt)!).map((label, i) => ({ label, blank: nameOf(i) })) };
}

/** Check the printed totals by enumerating positive whole counts in the
 * printed range. The authored answer uses the determinant instead. */
function solveAgain([prompt = "", ...answerRows]: readonly string[]) {
  const story = parse(prompt);
  if (!story || answerRows.length !== 2 || labels(story).some((label, i) => answerRows[i] !== label + "□")) return null;
  const [[a, b, total], [c, d, other]] = story.rows;
  if (a * d === b * c) return null;
  for (let x = 1; x <= Math.min(999, Math.floor((total - b) / a)); x++) {
    const y = (total - a * x) / b;
    if (c * x + d * y === other && valid(story, [x, y])) return { question: { prompt }, answer: key(story, [x, y]) };
  }
  return null;
}

function equationText([a, b, total]: Equation, percent: boolean) {
  const coefficient = (value: number) => value === 1 ? "" : value;
  return percent ? `${a}% of x + ${b}% of y = ${total / 100}` :
    `${coefficient(a)}x ${b < 0 ? "-" : "+"} ${coefficient(Math.abs(b))}y = ${total}`;
}

export const wordTwoEquations: Shape<Limits, Question> = {
  id: "word.two-equations",
  version: 1,
  answerKind: "quantity",
  readLimits(raw) {
    if (!isRecord(raw) || Object.keys(raw).length !== 1 || !Array.isArray(raw.prompts) ||
        raw.prompts.length < 1 || raw.prompts.length > 100) {
      return { ok: false, problem: "prompts must list 1 to 100 two-equation stories" };
    }
    const prompts = new Set<string>();
    for (const prompt of raw.prompts) {
      const story = typeof prompt === "string" && parse(prompt);
      if (!story || !valuesOf(story) || prompts.has(prompt)) {
        return { ok: false, problem: "use distinct two-quantity stories with one whole-number solution for each quantity" };
      }
      prompts.add(prompt);
    }
    return { ok: true, limits: { prompts: [...prompts] } };
  },
  ...smallSpace<Limits, Question>({
    list: ({ prompts }) => prompts.map(prompt => ({ prompt })),
    item: question => ({ question, answer: answer(question) }),
    width: ({ prompt }) => prompt.length,
    difficulty: ({ prompt }) => Math.abs(parse(prompt)!.rows[1][2]),
  }),
  answer,
  face,
  solveAgain,
  steps(question) {
    const story = parse(question.prompt)!;
    const [x, y] = valuesOf(story)!;
    return [
      `Let x be the first quantity and y the second.`,
      equationText(story.rows[0], false),
      equationText(story.rows[1], Boolean(story.percent)),
      `x = ${x}, y = ${y}`,
      answerLine(answer(question)),
    ].map(text => ({ text, marks: [] }));
  },
};
