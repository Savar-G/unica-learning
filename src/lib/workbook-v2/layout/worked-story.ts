// The Solution of a story page that opens its topic: a different story, why it becomes its calculation, and the finished
// working. The stories are approved ones of the level, never one that the child is asked, plus a few approved only for this use.
import type { WorkedStory } from "../bank/authored-example";
import type { SnapshotSheet } from "../bank/snapshot";
import { tokenText, writtenFraction, type BookItem, type FlowToken } from "../contract";
import { seedFrom } from "../hash";
import { STORY_SHAPE_ID, storyShape, type StoryLimits, type StoryQuestion } from "../shapes/story";
import { add, fractionText, gcd, lcm, simplestText, type Fraction } from "../shapes/fraction";
import { givesAway, valueKey } from "./asked-facts";
import { authoredExampleFits } from "./example";
import { exampleBox } from "./variants";

/** The numbers of the two stories below, in the order that they are tried. Only the numbers of an approved story change. */
const WALKS: readonly Fraction[] = [
  [3, 10], [5, 12], [1, 6], [1, 8], [3, 14], [5, 18], [5, 24], [5, 22], [5, 26],
  // These make a mixed number.
  [7, 10], [5, 8], [5, 6], [9, 10], [3, 4],
].map(([top, bottom]) => ({ top, bottom }));
const LAPS: readonly (readonly [Fraction, number])[] = [
  [2, 5, 10], [2, 5, 5], [2, 3, 6], [3, 5, 5], [3, 5, 10], [2, 3, 9], [4, 5, 10], [5, 6, 12], [2, 3, 12],
  // These make a mixed number.
  [2, 5, 4], [3, 4, 3], [2, 3, 4], [3, 8, 3],
].map(([top, bottom, count]) => [{ top, bottom }, count] as const);

/** An improper fraction as a mixed number, before it is simplified: 14/10 is 1 4/10. */
const asMixed = (top: number, bottom: number) => `${Math.floor(top / bottom)} ${fractionText(top % bottom, bottom)}`;
function walk({ top, bottom }: Fraction): Approved {
  const part = fractionText(top, bottom), total = simplestText({ top: 2 * top, bottom }), mixed = 2 * top > bottom ? [asMixed(2 * top, bottom)] : [];
  return { numbers: [part, part], solution: {
    story: `You walk ${part} km to the park and ${part} km back. How far do you walk in all?`,
    explanation: "Going and coming back are two parts of one walk, so add. Then simplify the answer.",
    equation: [`${part} + ${part}`, fractionText(2 * top, bottom), ...mixed, total].join(" = "), result: `You walk ${total} km.`,
  } };
}
function laps([{ top, bottom }, count]: readonly [Fraction, number]): Approved {
  const part = fractionText(top, bottom), total = simplestText({ top: top * count, bottom });
  return { numbers: [part, String(count)], solution: {
    story: `One lap of a track is ${part} km. You run ${count} laps. How far do you run in all?`,
    explanation: `Every lap is the same length, so multiply. Multiply the top number by ${count}.`,
    equation: `${part} × ${count} = ${fractionText(top * count, bottom)} = ${total}`, result: `You run ${total} km.`,
  } };
}
function flour(a: number, b: number): Approved {
  const numbers = [a, b].map(top => fractionText(top, 11)), total = fractionText(a + b, 11);
  return { numbers, solution: {
    story: `A bowl has ${numbers[0]} kg of flour in it. You add ${numbers[1]} kg more. How much flour is in the bowl now?`,
    explanation: "More is added, so add. The bottom numbers match, so add the top numbers.",
    equation: `${numbers.join(" + ")} = ${total}`, result: `The answer is ${total} kg.`,
  } };
}

/** The numbers of the water story, in the order that they are tried. No sum is simplified or makes a mixed number. */
const JUGS: readonly (readonly [Fraction, Fraction])[] = [
  [1, 3, 2, 9], [1, 3, 1, 12], [4, 5, 1, 10], [1, 2, 5, 12], [1, 3, 4, 9], [2, 3, 2, 9],
].map(([top, bottom, more, other]) => [{ top, bottom }, { top: more, bottom: other }] as const);
/** The numbers of the juice story, in the order that they are tried. No sum is simplified or makes a mixed number. */
const PITCHERS: readonly (readonly [Fraction, Fraction])[] = [
  [1, 3, 2, 9], [1, 2, 5, 12], [1, 3, 5, 9], [1, 5, 7, 10], [1, 5, 1, 10], [1, 6, 5, 12],
].map(([top, bottom, more, other]) => [{ top, bottom }, { top: more, bottom: other }] as const);
const water = (parts: readonly [Fraction, Fraction]) => poured(parts, (a, b) => `A jug has ${a} L of water in it. You pour in ${b} L more. How much water does the jug have now?`);
const juice = (parts: readonly [Fraction, Fraction]) => poured(parts, (a, b) => `A pitcher has ${a} L of juice in it. You pour in ${b} L more. How much juice is in the pitcher now?`);
function poured(parts: readonly [Fraction, Fraction], story: (a: string, b: string) => string): Approved {
  const numbers = parts.map(({ top, bottom }) => fractionText(top, bottom));
  return { numbers, solution: {
    story: story(numbers[0], numbers[1]),
    explanation: "More is added, so add. First write both with the same bottom number.",
    equation: addWorking(parts), result: `The answer is ${simplestText(add(...parts))} L.`,
  } };
}

/** A story approved for a Solution only, with the numbers of its sum. */
interface Approved { numbers: string[]; solution: WorkedStory }
/** These topics have no approved story that shows the whole method, so no other one is tried. */
const SOLUTION_STORIES: Readonly<Record<string, { way: Way; stories: readonly Approved[] }>> = {
  "5-3": { way: "add fractions with the same bottoms", stories: WALKS.map(walk) },
  "5-16": { way: "multiply a fraction by a whole number", stories: LAPS.map(laps) },
};
/** Tried after the stories of the bank that are no harder than the page and before a harder one, when the front has no story about `thing`. */
const MORE_STORIES: Readonly<Record<string, { way: Way; thing: string; stories: readonly Approved[] }>> = {
  "5-2": { way: "add fractions with the same bottoms", thing: "flour", stories: [flour(2, 3), flour(3, 4)] },
  "5-4": { way: "add fractions with other bottoms", thing: "water", stories: JUGS.map(water) },
  "5-5": { way: "add fractions with other bottoms", thing: "juice", stories: PITCHERS.map(juice) },
};
/** A topic whose Solution takes another sum than the Solution of an earlier topic in the same book, when an easy one is left. */
const OTHER_SUM_THAN: Readonly<Record<string, string>> = { "5-5": "5-4" };
/** The sum that a Solution works, with its numbers in either order. */
const sumOf = ({ equation }: WorkedStory): string => equation.split(" = ")[0].split(" + ").sort().join(" + ");
const ASKED = "every approved story for its Solution has a situation, a fact or an answer that the book asks";
const OTHER_WAY = "no approved story in a new situation has the operation and the kind of numbers of its front questions";
const TRIES = 40;

/** How a one-step story is worked: its operation, the kind of its numbers and, for a division, what it asks. */
type Way = "add fractions with the same bottoms" | "add fractions with other bottoms" | "add mixed numbers" | "multiply whole numbers"
  | "multiply a fraction by a whole number" | "share a total" | "put a total in groups";

type Method = { way: Way; numbers: string[] };

/** The way and the numbers of a story, or null for a story with more steps. A Solution never shows a part of a story's work. */
function methodOf({ solver, slots }: StoryQuestion): Method | null {
  if ("fractionSum" in solver) {
    const numbers = [...solver.fractionSum], bottoms = new Set(numbers.map(number => writtenFraction(number)?.fraction?.bottom));
    if (numbers.length !== 2) return null;
    return { way: numbers.some(number => number.includes(" ")) ? "add mixed numbers" : bottoms.size === 1 ? "add fractions with the same bottoms" : "add fractions with other bottoms", numbers };
  }
  if (!("op" in solver) || (solver.op !== "×" && solver.op !== "÷")) return null;
  const numbers = [solver.left, solver.right].map(side => "slot" in side ? String(slots.find(({ name }) => name === side.slot)?.value)
    : "fraction" in side ? side.fraction.join("/") : "number" in side ? String(side.number) : null);
  if (!numbers.every(number => number !== null)) return null;
  if (solver.op === "×") return { way: numbers.some(number => number.includes("/")) ? "multiply a fraction by a whole number" : "multiply whole numbers", numbers };
  // A total shared among a number of groups asks how many each gets. A total put in groups of a size asks how many groups.
  return { way: "slot" in solver.right && solver.right.slot === "groups" ? "share a total" : "put a total in groups", numbers };
}

/** The steps after the first calculation, and the long steps of a multiplication or a division. */
type Step = "make a mixed number" | "make a whole number" | "carry" | "simplify" | "divide past ten" | "carry a left over";

/** Whether a product carries into another column: 9 × 12 does, and 3 × 12 and 9 × 8 do not. */
function carries(numbers: readonly string[]): boolean {
  const [by, number] = numbers.map(Number).sort((a, b) => a - b);
  return [...String(by)].some(digit => {
    let left = 0;
    return [...String(number)].reverse().slice(0, -1).some(one => (left = Math.floor((Number(one) * Number(digit) + left) / 10)) > 0);
  });
}

function stepsOf({ way, numbers }: Method): Step[] {
  if (way === "multiply whole numbers") return carries(numbers) ? ["carry"] : [];
  if (way === "share a total" || way === "put a total in groups") {
    const [total, by] = numbers.map(Number), quotient = total / by;
    return quotient <= 10 ? [] : Math.floor(total / 10) % by ? ["divide past ten", "carry a left over"] : ["divide past ten"];
  }
  // 1 1/10 + 7/10 adds 1/10 and 7/10: the whole numbers need no step of their own.
  const parts = numbers.map(number => number.split(" ").at(-1)!.split("/").map(Number));
  const bottom = parts.reduce((all, [, one = 1]) => lcm(all, one), 1);
  const tops = parts.map(([top, one = 1]) => top * bottom / one);
  const top = way === "multiply a fraction by a whole number" ? parts[0][0] * parts[1][0] : tops.reduce((sum, one) => sum + one, 0);
  const left = top % bottom;
  return [...(top >= bottom ? [left ? "make a mixed number" as const : "make a whole number" as const] : []), ...(left && gcd(left, bottom) > 1 ? ["simplify" as const] : [])];
}

/** Whether one question of `page` is worked the same way and needs every step of `method`. Steps of two questions do not add up. */
export const noHarder = (method: Method, page: readonly Method[]): boolean =>
  page.some(one => one.way === method.way && stepsOf(method).every(step => stepsOf(one).includes(step)));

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

/** The Solution of an approved story, or null for a way that a Solution does not show in full. */
function solutionOf(story: StoryQuestion, { way, numbers }: Method, answer: string): WorkedStory | null {
  const text = { story: sentence(story.tokens), result: `The answer is ${answer} ${story.unit}.` };
  const [first, second] = numbers;
  const divide = { ...text, equation: `${first} ÷ ${second} = ${answer}` }, check = `so divide. ${second} × ${answer} = ${first}.`;
  switch (way) {
    case "add fractions with the same bottoms":
    case "add fractions with other bottoms":
      return { ...text, equation: addWorking(numbers.map(number => writtenFraction(number)!.fraction!)),
        explanation: `More is added, so add. ${way === "add fractions with the same bottoms" ? "The bottom numbers match, so add the top numbers." : "First write both with the same bottom number."}` };
    case "multiply whole numbers": return { ...text, equation: `${first} × ${second} = ${answer}`, explanation: "Every group has the same number, so multiply." };
    case "share a total": return { ...divide, explanation: `The total is split into ${second} equal groups, ${check}` };
    case "put a total in groups": return { ...divide, explanation: `The total is put in groups of ${second}, ${check}` };
    default: return null;
  }
}

/**
 * The worked story of a page that opens topic `code`. `items` holds the questions of both sides, and `asked` the facts of
 * the whole book. The story has the operation and the kind of numbers of a story of the front page, its situation is new to
 * the front (and to the sheet when there is such a story), no line of it shows a fact of the book, and its result is no
 * answer of the sheet. A topic with a story approved only for Solutions keeps that story and tries its other numbers. The
 * others take a story of the topic, or of the topics before it, the nearest first. A story is no harder than its page when
 * one front question of the same way needs all its steps. A harder one is the last resort. A lap story never
 * has more laps than its page. `worked` holds the Solutions of the topics before this one in the book: 5-5 takes another
 * sum than 5-4 when a story that is no harder has one, and else the same sum. Without a story, the reason is returned.
 */
export function workedStory(code: string, levelSheets: readonly SnapshotSheet[], items: readonly BookItem[], asked: ReadonlySet<string>, worked: ReadonlyMap<string, WorkedStory> = new Map()): WorkedStory | string {
  const answers = new Set(items.flatMap(({ answer }) => answer.parts.map(({ value }) => valueKey(value))));
  const fits = (solution: WorkedStory) => !answers.has(valueKey(solution.equation.split(" = ").at(-1)!)) && !givesAway(solution, asked)
    && authoredExampleFits(exampleBox("front", "story"), solution);
  const stories = items.filter(item => item.face.kind === "story").map(item => ({ side: item.side, story: item.question as StoryQuestion }));
  const front = stories.filter(({ side }) => side === "front").map(({ story }) => story);
  const methods = front.map(methodOf).filter(method => method !== null);
  const ways = new Set(methods.map(({ way }) => way));

  if (Object.hasOwn(SOLUTION_STORIES, code)) {
    const { way, stories: approved } = SOLUTION_STORIES[code];
    if (!ways.has(way)) return OTHER_WAY;
    // A lap story never has more laps than the largest whole number that the front multiplies by, also as the last resort.
    const most = Math.max(...methods.filter(method => method.way === way).flatMap(({ numbers }) => numbers.filter(number => !number.includes("/")).map(Number)));
    const inLaps = way === "multiply a fraction by a whole number";
    const open = approved.filter(({ numbers, solution }) => (!inLaps || Number(numbers[1]) <= most) && fits(solution));
    return (open.find(({ numbers }) => noHarder({ way, numbers }, methods)) ?? open[0])?.solution
      ?? (inLaps ? `${ASKED}, or more laps than its front multiplies by` : ASKED);
  }
  const codes = [...new Set(levelSheets.map(({ topic }) => topic.code))];
  const situations = (list: readonly StoryQuestion[]) => new Set(list.map(({ scenario }) => scenario));
  const before = worked.get(OTHER_SUM_THAN[code]), shown = before && sumOf(before);
  let sameWay = false, sameSum: WorkedStory | undefined, harder: WorkedStory | undefined;
  const used = [situations(stories.map(({ story }) => story)), situations(front)];
  for (const from of codes.slice(0, codes.indexOf(code) + 1).reverse()) {
    const rows = levelSheets.filter(({ topic }) => topic.code === from).flatMap(sheet => [...sheet.front.rows, ...sheet.back.rows])
      .filter(row => row.shape.id === STORY_SHAPE_ID).map(row => row.limits as StoryLimits);
    for (const taken of used) for (const limits of rows) for (const [index, { question, scenario }] of limits.questions.entries()) {
      if (taken.has(scenario.id)) continue;
      const space = storyShape.space!(limits)!;
      for (let k = 0; k < TRIES; k++) {
        const { question: story, answer } = space.at(index, seedFrom(question.id, "solution", k));
        const method = methodOf(story);
        if (!method || !ways.has(method.way)) break;
        sameWay = true;
        const solution = solutionOf(story, method, answer.parts[0].value);
        if (!solution || !fits(solution)) continue;
        if (!noHarder(method, methods)) harder ??= solution;
        else if (sumOf(solution) !== shown) return solution;
        else sameSum ??= solution;
      }
    }
  }
  const more = MORE_STORIES[code];
  const extra = more && !front.some(story => sentence(story.tokens).includes(more.thing))
    ? more.stories.filter(({ numbers, solution }) => noHarder({ way: more.way, numbers }, methods) && fits(solution)).map(({ solution }) => solution) : [];
  return extra.find(solution => sumOf(solution) !== shown) ?? sameSum ?? extra[0] ?? harder ?? (sameWay ? ASKED : OTHER_WAY);
}
