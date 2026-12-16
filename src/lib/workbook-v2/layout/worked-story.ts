// The Solution of a story page that opens its topic: a different story, why it becomes its calculation, and the finished
// working. The stories are approved ones of the level, never one that the child is asked, plus two approved only for this use.
import type { WorkedStory } from "../bank/authored-example";
import type { SnapshotSheet } from "../bank/snapshot";
import { tokenText, writtenFraction, type BookItem, type FlowToken } from "../contract";
import { seedFrom } from "../hash";
import { STORY_SHAPE_ID, storyShape, type StoryLimits, type StoryQuestion } from "../shapes/story";
import { add, fractionText, lcm, simplestText, type Fraction } from "../shapes/fraction";
import { authoredExampleFits } from "./example";
import { exampleBox } from "./variants";

/** Stories approved for a Solution only. Their topics have no approved story that shows the whole method. */
const SOLUTION_STORIES: Readonly<Record<string, WorkedStory>> = {
  "5-3": {
    story: "You walk 7/10 km to the park and 7/10 km back. How far do you walk in all?",
    explanation: "Going and coming back are two parts of one walk, so add. Then simplify the answer.",
    equation: "7/10 + 7/10 = 14/10 = 1 4/10 = 1 2/5", result: "You walk 1 2/5 km.",
  },
  "5-16": {
    story: "One lap of a track is 2/5 km. You run 4 laps. How far do you run in all?",
    explanation: "Every lap is the same length, so multiply. Multiply the top number by 4.",
    equation: "2/5 × 4 = 8/5 = 1 3/5", result: "You run 1 3/5 km.",
  },
};
/** The stories of 5-5 use every situation of their topic, so its Solution comes from the topic before it. */
const STORIES_FROM: Readonly<Record<string, string>> = { "5-5": "5-4" };
const TRIES = 20;

/** One spelling for equal numbers, so 2/4 and 1/2 are the same. Anything that is no fraction or whole number stays as it is. */
function valueKey(text: string): string {
  const value = writtenFraction(text)?.value;
  return value ? fractionText(value.top, value.bottom) : text;
}

/** The sign and the numbers of a one-step story, or null for a story with more steps. */
function calculation({ solver, slots }: StoryQuestion): { sign: string; numbers: string[] } | null {
  if ("fractionSum" in solver) return { sign: "+", numbers: [...solver.fractionSum] };
  if (!("op" in solver)) return null;
  const numbers = [solver.left, solver.right].map(side => "slot" in side ? String(slots.find(({ name }) => name === side.slot)?.value)
    : "fraction" in side ? side.fraction.join("/") : "number" in side ? String(side.number) : null);
  return numbers.every(number => number !== null) ? { sign: solver.op, numbers } : null;
}
const calculationKey = (story: StoryQuestion): string | null => {
  const found = calculation(story);
  return found && [found.sign, ...found.numbers.map(valueKey).sort()].join(" ");
};

const isStory = (item: BookItem): boolean => item.face.kind === "story";
const storyOf = (item: BookItem): StoryQuestion => item.question as StoryQuestion;

/** The words of a filled story: a mark that ends a sentence joins the word before it. */
const sentence = (tokens: readonly FlowToken[]): string => tokens.map(tokenText).join(" ").replace(/ ([.,?!])/g, "$1");

/** Two fractions with the same bottom number first, then their sum, with its lowest terms last. */
function addWorking([a, b]: readonly Fraction[]): { equation: string; same: boolean } {
  const bottom = lcm(a.bottom, b.bottom);
  const tops = [a, b].map(term => term.top * (bottom / term.bottom));
  const same = a.bottom === b.bottom;
  const parts = [`${fractionText(a.top, a.bottom)} + ${fractionText(b.top, b.bottom)}`, `${fractionText(tops[0], bottom)} + ${fractionText(tops[1], bottom)}`,
    fractionText(tops[0] + tops[1], bottom), simplestText(add(a, b))];
  return { equation: [...new Set(parts)].join(" = "), same };
}

/** The Solution of an approved story. Only the one-step stories that a Solution can show in full have one. */
function solutionOf(story: StoryQuestion, answer: string): WorkedStory | null {
  const found = calculation(story);
  if (!found || found.numbers.length !== 2) return null;
  const { sign, numbers } = found;
  const text = { story: sentence(story.tokens), result: `The answer is ${answer} ${story.unit}.` };
  if (sign === "+" && numbers.every(number => /^\d+\/\d+$/.test(number))) {
    const { equation, same } = addWorking(numbers.map(number => writtenFraction(number)!.fraction!));
    return { ...text, equation, explanation: `More is added, so add. ${same ? "The bottom numbers match, so add the top numbers." : "First write both with the same bottom number."}` };
  }
  if (!numbers.every(number => /^\d+$/.test(number))) return null;
  const [first, second] = numbers;
  if (sign === "÷") return { ...text, equation: `${first} ÷ ${second} = ${answer}`, explanation: `The total is split into ${second} equal groups, so divide. ${second} × ${answer} = ${first}.` };
  if (sign === "×") return { ...text, equation: `${first} × ${second} = ${answer}`, explanation: "Every group has the same number, so multiply." };
  return null;
}

/**
 * The worked story of a page that opens topic `code`. `onSheet` holds the questions of both sides and `inBook` those of the
 * whole book. The situation must be new to the front page, and new to the sheet when the topic has such a story. The
 * calculation is in no story of the book, and the result is no answer of the sheet. Numbers are compared by their value.
 */
export function workedStory(code: string, levelSheets: readonly SnapshotSheet[], onSheet: readonly BookItem[], inBook: readonly BookItem[]): WorkedStory | null {
  const answers = new Set(onSheet.flatMap(({ answer }) => answer.parts.map(({ value }) => valueKey(value))));
  const own = Object.hasOwn(SOLUTION_STORIES, code) ? SOLUTION_STORIES[code] : undefined;
  if (own) return answers.has(valueKey(own.equation.split(" = ").at(-1)!)) ? null : own;

  const asked = new Set<string | null>(inBook.filter(isStory).map(storyOf).map(calculationKey));
  const stories = onSheet.filter(isStory);
  const front = stories.filter(item => item.side === "front").map(storyOf);
  const signs = new Set(front.map(story => calculation(story)?.sign));
  const situations = (list: readonly StoryQuestion[]) => new Set(list.map(({ scenario }) => scenario));
  const from = STORIES_FROM[code] ?? code;
  const sources = levelSheets.filter(({ topic }) => topic.code === from).flatMap(sheet => [...sheet.front.rows, ...sheet.back.rows])
    .filter(row => row.shape.id === STORY_SHAPE_ID).map(row => row.limits as StoryLimits);
  for (const used of [situations(stories.map(storyOf)), situations(front)]) {
    for (const limits of sources) for (const [index, { question, scenario }] of limits.questions.entries()) {
      if (used.has(scenario.id)) continue;
      const space = storyShape.space!(limits)!;
      for (let k = 0; k < TRIES; k++) {
        const { question: story, answer } = space.at(index, seedFrom(question.id, "solution", k));
        const [{ value }] = answer.parts;
        if (!signs.has(calculation(story)?.sign) || asked.has(calculationKey(story)) || answers.has(valueKey(value))) continue;
        const solution = solutionOf(story, value);
        if (solution && authoredExampleFits(exampleBox("front", "story"), solution)) return solution;
      }
    }
  }
  return null;
}
