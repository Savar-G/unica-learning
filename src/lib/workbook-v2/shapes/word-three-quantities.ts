import { answerLine, type Answer, type FieldsFace } from "../contract";
import { describeMixtureTotal, MIXTURE_TOTAL_FORMS, recoverMixtureTotal, type MixtureTotalForm } from "./mixture-story";
import { fieldForms } from "./field-forms";
import { threeEquationElimination } from "./linear-system-lessons";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

type Triple<T> = [T, T, T];
interface Trial { amounts: Triple<number>; weight: number }
interface Story { items: Triple<string>; trials: Triple<Trial>; form?: MixtureTotalForm }
interface Limits { stories: Story[] }

const noun = /^[a-z]+(?: [a-z]+)?$/;
const MAX_MASS = 30;
const whole = (value: unknown, low: number, high: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= low && value <= high;
const triple = <T>(values: readonly T[]): Triple<T> => [values[0], values[1], values[2]];
const labels = ({ items }: Story) => items.map(item => item[0].toUpperCase() + item.slice(1) + " (g)");
const part = (i: number) => `blank-${i + 1}`;

function determinant([[a,b,c],[d,e,f],[g,h,i]]: Triple<Triple<number>>) {
  return a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
}

function weightsOf({ trials }: Story): Triple<number> | null {
  const coefficients = triple(trials.map(trial => trial.amounts));
  const divisor = determinant(coefficients);
  if (!divisor) return null;
  const weights = triple(coefficients[0].map((_, i) => determinant(triple(trials.map(({ amounts, weight }) =>
    triple(amounts.map((value, column) => column === i ? weight : value))))) / divisor));
  return weights.every(value => whole(value, 1, MAX_MASS)) ? weights : null;
}

function readTrial(raw: unknown): Trial | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 2) return null;
  const { amounts, weight } = raw;
  if (!Array.isArray(amounts) || amounts.length !== 3 || !amounts.every(n => whole(n, 0, 9)) ||
      amounts.filter(n => n > 0).length < 2 || !whole(weight, 1, 810)) return null;
  return { amounts: triple(amounts), weight };
}

function readStory(raw: unknown): Story | null {
  if (!isRecord(raw) || Object.keys(raw).some(key => key !== "items" && key !== "trials" && key !== "form")) return null;
  const { items, trials } = raw;
  const form = MIXTURE_TOTAL_FORMS.find(option => option === raw.form);
  if (Object.hasOwn(raw, "form") && !form) return null;
  if (!Array.isArray(items) || items.length !== 3 || new Set(items).size !== 3 ||
      !items.every(item => typeof item === "string" && item.length <= 16 && noun.test(item)) ||
      !Array.isArray(trials) || trials.length !== 3) return null;
  const parsed = trials.map(readTrial);
  if (!parsed.every(trial => trial !== null) || parsed[0].amounts.includes(0) || parsed[1].amounts.includes(0)) return null;
  const [first,, last] = parsed;
  if (form && !describeMixtureTotal(form, "C", first.weight, last.weight)) return null;
  if (form === "comparison" && first.amounts.filter((amount, i) => amount !== last.amounts[i]).length < 2) return null;
  if (form === "copies" && last.amounts.some(amount => amount > 6)) return null;
  return { items: triple(items), trials: triple(parsed), ...(form && { form }) };
}

const key = (weights: Triple<number>): Answer => ({ parts: weights.map((weight, i) => ({
  name: part(i), kind: "quantity", value: String(weight), unit: "g",
})) });
const answer = (story: Story) => key(weightsOf(story)!);
const identity = ({ items, trials }: Story) => [items, trials];

function face(story: Story): FieldsFace {
  const [first, second, third] = story.items;
  const [u,v,w] = story.trials.map(({ amounts }) => `(${amounts.join(",")})`);
  const [a,b,c] = story.trials.map(trial => trial.weight);
  const tail = story.form && describeMixtureTotal(story.form, "C", a, c);
  const prompt = tail
    ? `Count ${first}, ${second} and ${third} in that order. Mix A ${u} weighs ${a} g. B ${v} weighs ${b} g. C uses ${w}. ${tail} Find each item's weight.`
    : `Read each mix in this order: ${first}, ${second}, ${third}. Mixes ${u}, ${v} and ${w} weigh ${a}, ${b} and ${c} g, respectively. Find each item's weight.`;
  return { kind: "fields", prompt, rows: labels(story).map((label, i) => ({ label, blank: part(i) })) };
}

const counts = String.raw`\(([0-9]),([0-9]),([0-9])\)`;
const printed = new RegExp(String.raw`^Read each mix in this order: ([a-z ]+), ([a-z ]+), ([a-z ]+)\. Mixes ${counts}, ${counts} and ${counts} weigh ([1-9]\d{0,2}), ([1-9]\d{0,2}) and ([1-9]\d{0,2}) g, respectively\. Find each item\x27s weight\.$`);

const alternate = new RegExp(String.raw`^Count ([a-z ]+), ([a-z ]+) and ([a-z ]+) in that order\. Mix A ${counts} weighs ([1-9]\d{0,2}) g\. B ${counts} weighs ([1-9]\d{0,2}) g\. C uses ${counts}\. (.+) Find each item\x27s weight\.$`);

function readMixtures(prompt: string): Story | null {
  const original = printed.exec(prompt);
  if (original) {
    const [, first, second, third, ...digits] = original;
    const numbers = digits.map(Number);
    const trials = [0, 1, 2].map(i => ({ amounts: numbers.slice(3 * i, 3 * i + 3), weight: numbers[9 + i] }));
    return readStory({ items: [first, second, third], trials });
  }
  const replacement = alternate.exec(prompt);
  if (!replacement) return null;
  const [, first, second, third, a, b, c, firstMass, d, e, f, secondMass, g, h, i, tail] = replacement;
  const recovered = recoverMixtureTotal(tail, "C", Number(firstMass));
  if (!recovered) return null;
  return readStory({ items: [first, second, third], form: recovered.form, trials: [
    { amounts: [a, b, c].map(Number), weight: Number(firstMass) },
    { amounts: [d, e, f].map(Number), weight: Number(secondMass) },
    { amounts: [g, h, i].map(Number), weight: recovered.weight },
  ] });
}

function at({ amounts }: Trial, weights: Triple<number>) {
  return amounts.reduce((total, count, i) => total + count * weights[i], 0);
}

function solveAgain([prompt = "", ...rows]: readonly string[]) {
  const question = readMixtures(prompt);
  if (!question || rows.length !== 3 || labels(question).some((label, i) => rows[i] !== label + "□") ||
      !determinant(triple(question.trials.map(trial => trial.amounts)))) return null;
  const initial = question.trials[0];
  const [a,b,c] = initial.amounts;
  for (let x = 1; x <= MAX_MASS; x++) {
    for (let y = 1; y <= MAX_MASS; y++) {
      const z = (initial.weight-a*x-b*y)/c;
      const weights: Triple<number> = [x,y,z];
      if (whole(z, 1, MAX_MASS) && question.trials.every(trial => at(trial, weights) === trial.weight)) {
        return { question, answer: key(weights) };
      }
    }
  }
  return null;
}

function storySteps(question: Story, worked: boolean) {
  const parts = answer(question);
  const equations = question.trials.map(({ amounts, weight }) => {
    const terms = amounts.flatMap((amount, i) => amount ? [`${amount === 1 ? "" : amount}${"xyz"[i]}`] : []);
    return `${terms.join(" + ")} = ${weight}`;
  });
  if (!worked) {
    const solution = parts.parts.map(({ value }, i) => `${"xyz"[i]} = ${value}`).join(", ");
    return [...equations, solution, answerLine(parts)].map(text => ({ text, marks: [] }));
  }
  const [first, second, third] = question.items.map(item => item.replace(/s$/, ""));
  const [x, y, z] = parts.parts.map(({ value }) => value);
  return [
    `Let x, y and z be the weights in grams of one ${first}, one ${second} and one ${third}.`,
    equations.map((line, i) => `(${i + 1}) ${line}`).join("; "),
    ...threeEquationElimination(question.trials.map(({ amounts, weight }) => [...amounts, weight])),
    `The weights are ${x} g, ${y} g and ${z} g, respectively.`,
  ].map(text => ({ text, marks: [] }));
}

export const wordThreeQuantities: Shape<Limits, Story> = {
  id: "word.three-quantities",
  version: 1,
  answerKind: "quantity",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const unknown = Object.keys(raw).find(field => field !== "stories");
    if (unknown !== undefined) return { ok: false, problem: `unknown limit "${unknown}"` };
    if (!Array.isArray(raw.stories) ||
        raw.stories.length < 1 || raw.stories.length > 100) return { ok: false, problem: "stories must list 1 to 100 three-quantity situations" };
    const stories: Story[] = [];
    const seen = new Set<string>();
    for (const entry of raw.stories) {
      const story = readStory(entry);
      const id = story && JSON.stringify(identity(story));
      if (!story || !id || !weightsOf(story) || seen.has(id)) return { ok: false, problem: "stories need distinct mixtures with three positive whole weights" };
      seen.add(id);
      stories.push(story);
    }
    return { ok: true, limits: { stories } };
  },
  ...smallSpace<Limits, Story>({
    list: ({ stories }) => stories,
    item: question => ({ question: { items: [...question.items], trials: triple(question.trials.map(trial => ({
      amounts: [...trial.amounts], weight: trial.weight,
    }))), ...(question.form && { form: question.form }) }, answer: answer(question) }),
    width: question => face(question).prompt.length,
    difficulty: question => Math.max(...question.trials.map(trial => trial.weight)),
  }),
  forms: ({ stories }) => fieldForms(stories.map(question => ({ question, answer: answer(question) })), face),
  identity,
  answer,
  face,
  solveAgain,
  steps: question => storySteps(question, false),
  workedSteps: question => storySteps(question, true),
};
