import { answerLine, type Answer, type FieldsFace } from "../contract";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Story {
  setting: string;
  first: string;
  second: string;
  count: number;
  total: number;
  firstPrice: number;
  secondPrice: number;
}
interface Limits { stories: Story[] }

const names = ["blank-1", "blank-2"];
const itemName = /^[a-z]+(?: [a-z]+){0,2}$/;
const location = /^[a-z]+(?: [a-z]+){0,4}$/;
const countValue = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 2 && n <= 99;
const totalValue = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 9801;

function counts({ count, total, firstPrice, secondPrice }: Story): [number, number] | null {
  if (firstPrice === secondPrice) return null;
  const first = (total - count * secondPrice) / (firstPrice - secondPrice);
  if (!Number.isInteger(first) || first < 1 || first >= count) return null;
  return [first, count - first];
}

function readStory(raw: unknown): Story | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 7) return null;
  const { setting, first, second, count, total, firstPrice, secondPrice } = raw;
  if (typeof setting !== "string" || !location.test(setting) || setting.length > 32 ||
      typeof first !== "string" || !itemName.test(first) || first.length > 24 ||
      typeof second !== "string" || !itemName.test(second) || second.length > 24 || first === second ||
      !countValue(count) || !totalValue(total) || !totalValue(firstPrice) || !totalValue(secondPrice) ||
      firstPrice > 99 || secondPrice > 99) return null;
  const story = { setting, first, second, count, total, firstPrice, secondPrice };
  return counts(story) ? story : null;
}

function key({ first, second }: Story, values: readonly number[]): Answer {
  return { parts: [first, second].map((unit, i) => ({ name: names[i], kind: "quantity", value: String(values[i]), unit })) };
}

const answer = (question: Story) => key(question, counts(question)!);
const capitalized = (value: string) => value[0].toUpperCase() + value.slice(1);

function face({ setting, first, second, count, total, firstPrice, secondPrice }: Story): FieldsFace {
  const prompt = `At the ${setting}, ${count} items were sold for $${total} altogether. ${capitalized(first)} cost $${firstPrice} each and ${second} cost $${secondPrice} each. How many of each were sold?`;
  return { kind: "fields", prompt, rows: [first, second].map((label, i) => ({ label: capitalized(label), blank: names[i] })) };
}

/** Read the story's stated totals and prices, then count exact possibilities in the printed ranges. */
function solveAgain([prompt, ...answers]: readonly string[]) {
  const match = /^At the ([a-z ]+), ([1-9]\d?) items were sold for \$([1-9]\d{0,3}) altogether\. ([A-Z][a-z ]+) cost \$([1-9]\d?) each and ([a-z ]+) cost \$([1-9]\d?) each\. How many of each were sold\?$/.exec(prompt ?? "");
  if (!match) return null;
  const [, setting, count, total, printedFirst, firstPrice, second, secondPrice] = match;
  const first = printedFirst.toLowerCase();
  if (answers.length !== 2 || answers[0] !== printedFirst + "□" || answers[1] !== capitalized(second) + "□" ||
      !location.test(setting) || setting.length > 32 || !itemName.test(first) || !itemName.test(second) ||
      first.length > 24 || second.length > 24 || first === second) return null;
  const question = { setting, count: Number(count), total: Number(total), first, firstPrice: Number(firstPrice), second, secondPrice: Number(secondPrice) };
  if (question.firstPrice === question.secondPrice) return null;
  for (let a = 1; a < question.count; a++) {
    const b = question.count - a;
    if (a * question.firstPrice + b * question.secondPrice === question.total) {
      return { question, answer: key(question, [a, b]) };
    }
  }
  return null;
}

export const wordCountAndTotal: Shape<Limits, Story> = {
  id: "word.count-and-total",
  version: 1,
  answerKind: "quantity",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "stories must be supplied in an object" };
    const extra = Object.keys(raw).find(name => name !== "stories");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.stories) || raw.stories.length < 1 || raw.stories.length > 100) {
      return { ok: false, problem: "stories must list 1 to 100 count and price situations" };
    }
    const stories: Story[] = [];
    const used = new Set<string>();
    for (const entry of raw.stories) {
      const story = readStory(entry);
      if (!story) return { ok: false, problem: "stories must name the setting and items, with two prices and a unique positive count for each item" };
      const identity = story.setting + ":" + [story.first, story.second].sort().join(",");
      if (used.has(identity)) return { ok: false, problem: "stories must name different situations" };
      used.add(identity);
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
  identity: story => [story.setting, ...[story.first, story.second].sort()],
  answer,
  face,
  solveAgain,
  steps(question) {
    const { count, total, firstPrice, secondPrice } = question;
    const [first, second] = counts(question)!;
    return [
      `x + y = ${count}`,
      `${firstPrice}x + ${secondPrice}y = ${total}`,
      `x = ${first}, y = ${second}`,
      answerLine(answer(question)),
    ].map(text => ({ text, marks: [] }));
  },
};
