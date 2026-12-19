import { answerLine, type Answer, type FieldsFace } from "../contract";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface CountStory {
  setting: string;
  first: string;
  second: string;
  count: number;
  total: number;
}

type Story = CountStory & (
  { firstPrice: number; secondPrice: number } |
  { firstWeight: number; secondWeight: number }
);
interface Limits { stories: Story[] }

const names = ["blank-1", "blank-2"];
const itemName = /^[a-z]+(?: [a-z]+){0,2}$/;
const location = /^[a-z]+(?: [a-z]+){0,4}$/;
const countValue = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 2 && n <= 99;
const totalValue = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 9801;

function rates(story: Story): [number, number] {
  return "firstWeight" in story ? [story.firstWeight, story.secondWeight] : [story.firstPrice, story.secondPrice];
}

function counts(story: Story): [number, number] | null {
  const { count, total } = story;
  const [a, b] = rates(story);
  if (a === b) return null;
  const first = (total - count * b) / (a - b);
  if (!Number.isInteger(first) || first < 1 || first >= count) return null;
  return [first, count - first];
}

function readStory(raw: unknown): Story | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 7) return null;
  const { setting, first, second, count, total, firstPrice, secondPrice, firstWeight, secondWeight } = raw;
  if (typeof setting !== "string" || !location.test(setting) || setting.length > 32 ||
      typeof first !== "string" || !itemName.test(first) || first.length > 24 ||
      typeof second !== "string" || !itemName.test(second) || second.length > 24 || first === second ||
      !countValue(count) || !totalValue(total)) return null;
  const each = (n: unknown): n is number => totalValue(n) && n <= 99;
  const measures = each(firstPrice) && each(secondPrice) ? { firstPrice, secondPrice } :
    each(firstWeight) && each(secondWeight) ? { firstWeight, secondWeight } : null;
  if (!measures) return null;
  const story = { setting, first, second, count, total, ...measures };
  return counts(story) ? story : null;
}

function key({ first, second }: Story, values: readonly number[]): Answer {
  return { parts: [first, second].map((unit, i) => ({ name: names[i], kind: "quantity", value: String(values[i]), unit })) };
}

const answer = (question: Story) => key(question, counts(question)!);
const capitalized = (value: string) => value[0].toUpperCase() + value.slice(1);

const weightOpenings = new Map([
  ["riveting kit", "In the riveting kit"],
  ["coat rack tray", "In the tray by the coat rack"],
  ["supply bin", "In the supply bin"],
]);
const weightSettings = new Map([...weightOpenings].map(([setting, opening]) => [opening, setting]));

function face(story: Story): FieldsFace {
  const { setting, first, second, count, total } = story;
  const shownFirst = capitalized(first);
  const prompt = "firstWeight" in story
    ? `${weightOpenings.get(setting) ?? `At the ${setting}`}, ${count} items weigh ${total} g altogether. ${shownFirst} weigh ${story.firstWeight} g each and ${second} weigh ${story.secondWeight} g each. How many of each are there?`
    : `At the ${setting}, ${count} items were sold for $${total} altogether. ${shownFirst} cost $${story.firstPrice} each and ${second} cost $${story.secondPrice} each. How many of each were sold?`;
  return { kind: "fields", prompt, rows: [first, second].map((label, i) => ({ label: capitalized(label), blank: names[i] })) };
}

const prices = /^At the ([a-z ]+), ([1-9]\d?) items were sold for \$([1-9]\d{0,3}) altogether\. ([A-Z][a-z ]+) cost \$([1-9]\d?) each and ([a-z ]+) cost \$([1-9]\d?) each\. How many of each were sold\?$/;
const weights = /^((?:At|In) the [a-z ]+), ([1-9]\d?) items weigh ([1-9]\d{0,3}) g altogether\. ([A-Z][a-z ]+) weigh ([1-9]\d?) g each and ([a-z ]+) weigh ([1-9]\d?) g each\. How many of each are there\?$/;

function solveAgain([prompt = "", ...answers]: readonly string[]) {
  const weight = weights.exec(prompt);
  const match = weight ?? prices.exec(prompt);
  if (!match) return null;
  const [, opening, countText, totalText, printedFirst, a, second, b] = match;
  const setting = weight
    ? weightSettings.get(opening) ?? (opening.startsWith("At the ") ? opening.slice(7) : "")
    : opening;
  const first = printedFirst.toLowerCase();
  if (answers.length !== 2 || answers[0] !== printedFirst + "□" || answers[1] !== capitalized(second) + "□" ||
      !location.test(setting) || setting.length > 32 || !itemName.test(first) || first.length > 24 ||
      !itemName.test(second) || second.length > 24 || first === second) return null;
  const count = Number(countText), total = Number(totalText);
  const firstRate = Number(a), secondRate = Number(b);
  if (firstRate === secondRate || count < 2 || total > 9801) return null;
  const measures = weight ? { firstWeight: firstRate, secondWeight: secondRate } : { firstPrice: firstRate, secondPrice: secondRate };
  const question = { setting, count, total, first, second, ...measures };
  for (let x = 1; x < count; x++) {
    const y = count - x;
    if (x * firstRate + y * secondRate === total) return { question, answer: key(question, [x, y]) };
  }
  return null;
}

const identity = (story: Story) => [...("firstWeight" in story ? ["weight"] : []), story.setting, ...[story.first, story.second].sort()];

export const wordCountAndTotal: Shape<Limits, Story> = {
  id: "word.count-and-total",
  version: 1,
  answerKind: "quantity",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "stories must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "stories");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.stories) || raw.stories.length < 1 || raw.stories.length > 100) {
      return { ok: false, problem: "stories must list 1 to 100 count and price or weight situations" };
    }
    const stories: Story[] = [];
    const used = new Set<string>();
    for (const entry of raw.stories) {
      const story = readStory(entry);
      if (!story) return { ok: false, problem: "stories must name the setting and items, with two prices or weights and a unique positive count for each item" };
      const name = identity(story).join(":");
      if (used.has(name)) return { ok: false, problem: "stories must name different situations" };
      used.add(name);
      stories.push(story);
    }
    return { ok: true, limits: { stories } };
  },
  ...smallSpace<Limits, Story>({
    list: ({ stories }) => stories.map(story => ({ ...story })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ count, total }) => count + total,
    width: question => face(question).prompt.length,
  }),
  identity,
  answer,
  face,
  solveAgain,
  steps(question) {
    const { count, total } = question;
    const [a, b] = rates(question);
    const [first, second] = counts(question)!;
    return [
      `x + y = ${count}`,
      `${a}x + ${b}y = ${total}`,
      `x = ${first}, y = ${second}`,
      answerLine(answer(question)),
    ].map(text => ({ text, marks: [] }));
  },
};
