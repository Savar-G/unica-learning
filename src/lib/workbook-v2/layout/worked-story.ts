// The Solution of a story page that opens its topic: a different story, why it becomes its calculation, and the finished
// working. The stories are approved ones of the level, never one that the child is asked, plus two approved only for this use.
import type { WorkedStory } from "../bank/authored-example";
import type { SnapshotSheet } from "../bank/snapshot";
import { tokenText, writtenFraction, type BookItem, type FlowToken } from "../contract";
import { seedFrom } from "../hash";
import { STORY_SHAPE_ID, storyShape, type StoryLimits, type StoryQuestion } from "../shapes/story";
import { add, fractionText, lcm, simplestText, type Fraction } from "../shapes/fraction";
import { givesAway, valueKey } from "./asked-facts";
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
const TRIES = 40;

/** How a one-step story is worked: its sign and its numbers. Stories of one method are worked in the same way. */
interface Method { sign: string; way: string; numbers: string[] }

/** The method of a story, or null for a story with more steps. A Solution never shows a part of a story's work. */
function methodOf({ solver, slots }: StoryQuestion): Method | null {
  if ("fractionSum" in solver) {
    const numbers = [...solver.fractionSum], bottoms = new Set(numbers.map(number => writtenFraction(number)?.fraction?.bottom));
    return numbers.length === 2 ? { sign: "+", way: bottoms.size === 1 ? "same bottoms" : "other bottoms", numbers } : null;
  }
  if (!("op" in solver) || (solver.op !== "×" && solver.op !== "÷")) return null;
  const numbers = [solver.left, solver.right].map(side => "slot" in side ? String(slots.find(({ name }) => name === side.slot)?.value)
    : "fraction" in side ? side.fraction.join("/") : "number" in side ? String(side.number) : null);
  if (!numbers.every(number => number !== null)) return null;
  if (solver.op === "×") return { sign: "×", way: numbers.some(number => number.includes("/")) ? "fraction groups" : "whole groups", numbers };
  // A total shared among a number of groups asks how many each gets. A total put in groups of a size asks how many groups.
  return { sign: "÷", way: "slot" in solver.right && solver.right.slot === "groups" ? "share" : "group", numbers };
}

/** The words of a filled story: a mark that ends a sentence joins the word before it. */
const sentence = (tokens: readonly FlowToken[]): string => tokens.map(tokenText).join(" ").replace(/ ([.,?!])/g, "$1");

/** Two fractions with the same bottom number first, then their sum, with its lowest terms last. */
function addWorking([a, b]: readonly Fraction[]): string {
  const bottom = lcm(a.bottom, b.bottom);
  const tops = [a, b].map(term => term.top * (bottom / term.bottom));
  const parts = [`${fractionText(a.top, a.bottom)} + ${fractionText(b.top, b.bottom)}`, `${fractionText(tops[0], bottom)} + ${fractionText(tops[1], bottom)}`,
    fractionText(tops[0] + tops[1], bottom), simplestText(add(a, b))];
  return [...new Set(parts)].join(" = ");
}

/** The Solution of an approved story. Only the one-step stories that a Solution can show in full have one. */
function solutionOf(story: StoryQuestion, { sign, way, numbers }: Method, answer: string): WorkedStory | null {
  const text = { story: sentence(story.tokens), result: `The answer is ${answer} ${story.unit}.` };
  if (sign === "+" && numbers.every(number => /^\d+\/\d+$/.test(number))) {
    return { ...text, equation: addWorking(numbers.map(number => writtenFraction(number)!.fraction!)),
      explanation: `More is added, so add. ${way === "same bottoms" ? "The bottom numbers match, so add the top numbers." : "First write both with the same bottom number."}` };
  }
  if (!numbers.every(number => /^\d+$/.test(number))) return null;
  const [first, second] = numbers;
  if (sign === "×") return { ...text, equation: `${first} × ${second} = ${answer}`, explanation: "Every group has the same number, so multiply." };
  const why = way === "share" ? `The total is split into ${second} equal groups` : `The total is put in groups of ${second}`;
  return { ...text, equation: `${first} ÷ ${second} = ${answer}`, explanation: `${why}, so divide. ${second} × ${answer} = ${first}.` };
}

/** A fixed story and how it is worked, which its sum says. */
const fixedWay = ({ equation }: WorkedStory) => equation.includes("×") ? "fraction groups" : "same bottoms";

/**
 * The worked story of a page that opens topic `code`. `items` holds the questions of both sides, and `asked` the facts of
 * the whole book. The story is worked like one of the front page, its situation is new to the front (and to the sheet when
 * there is such a story), no line of it shows a fact of the book, and its result is no answer of the sheet. The fixed story
 * of the topic comes first, then the stories of the topic, then those of the topics before it, the nearest first. A story
 * with the same sign and another way of working (whole groups for fraction groups) is taken only when no other is left.
 */
export function workedStory(code: string, levelSheets: readonly SnapshotSheet[], items: readonly BookItem[], asked: ReadonlySet<string>): WorkedStory | null {
  const answers = new Set(items.flatMap(({ answer }) => answer.parts.map(({ value }) => valueKey(value))));
  const fits = (solution: WorkedStory, answer: string) => !answers.has(valueKey(answer)) && !givesAway(solution, asked)
    && authoredExampleFits(exampleBox("front", "story"), solution);
  const stories = items.filter(item => item.face.kind === "story").map(item => ({ side: item.side, story: item.question as StoryQuestion }));
  const front = stories.filter(({ side }) => side === "front").map(({ story }) => story);
  const targets = front.map(methodOf).filter(method => method !== null);
  const ways = new Set(targets.map(({ way }) => way)), signs = new Set(targets.map(({ sign }) => sign));

  const fixed = Object.hasOwn(SOLUTION_STORIES, code) ? SOLUTION_STORIES[code] : undefined;
  if (fixed && ways.has(fixedWay(fixed)) && fits(fixed, fixed.equation.split(" = ").at(-1)!)) return fixed;

  const codes = [...new Set(levelSheets.map(({ topic }) => topic.code))];
  const situations = (list: readonly StoryQuestion[]) => new Set(list.map(({ scenario }) => scenario));
  const used = [situations(stories.map(({ story }) => story)), situations(front)];
  for (const matches of [({ way }: Method) => ways.has(way), ({ sign }: Method) => signs.has(sign)]) {
    for (const from of codes.slice(0, codes.indexOf(code) + 1).reverse()) {
      const rows = levelSheets.filter(({ topic }) => topic.code === from).flatMap(sheet => [...sheet.front.rows, ...sheet.back.rows])
        .filter(row => row.shape.id === STORY_SHAPE_ID).map(row => row.limits as StoryLimits);
      for (const taken of used) for (const limits of rows) for (const [index, { question, scenario }] of limits.questions.entries()) {
        if (taken.has(scenario.id)) continue;
        const space = storyShape.space!(limits)!;
        for (let k = 0; k < TRIES; k++) {
          const { question: story, answer } = space.at(index, seedFrom(question.id, "solution", k));
          const method = methodOf(story);
          if (!method || !matches(method)) break;
          const [{ value }] = answer.parts, solution = solutionOf(story, method, value);
          if (solution && fits(solution, value)) return solution;
        }
      }
    }
  }
  return null;
}
