import { describe, expect, it } from "vitest";
import { isWorkedStory, type WorkedStory } from "../bank/authored-example";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { bindSheet } from "../themes/sheets";
import { evaluateExpression } from "../shapes/rational-expression";
import type { StoryQuestion } from "../shapes/story";
import { BARE_SUMS, levelFiveStoriesSnapshot, STORY_THINGS, STORY_TOPIC_CODES, storySheetOf } from "../testing/level-five-repeats";
import { askedFacts, factsIn } from "./asked-facts";
import { workedStory } from "./worked-story";

type Bank = NonNullable<Parameters<typeof levelFiveStoriesSnapshot>[0]>;
const CHILDREN = Array.from({ length: 12 }, (_, i) => `made-up-child-${i}`);
/** A book that opens with the story page of a topic again. The bare sums of the bank, if any, follow in the same topic. */
function book(code: string, bank: Bank = {}, childId = CHILDREN[0]) {
  return planBook({ snapshot: levelFiveStoriesSnapshot(bank), book: {
    bookId: "repeated-stories", childId, region: "CA", pageLayout: LEVEL_5_PAGE_LAYOUT,
    sheets: [storySheetOf(code), ...(bank.bare ? [BARE_SUMS] : [])].map((sheetId, i) => ({ sheetId, attempt: 2, startsDay: i === 0, qr: { front: `front-${i}`, back: `back-${i}` } })),
  } });
}
/** The topics up to this one. */
const upTo = (code: string) => STORY_TOPIC_CODES.slice(0, STORY_TOPIC_CODES.indexOf(code) + 1);
function opened(code: string, bank?: Bank, childId?: string): { solution: WorkedStory; stories: StoryQuestion[]; answers: string[] } {
  const plan = book(code, bank, childId);
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  const solution = plan.source.sheets[0].sheet.front.authoredExample!;
  if (!isWorkedStory(solution)) throw new Error("the Solution of a story page is no story");
  const items = plan.items.filter(({ sheetId }) => sheetId === storySheetOf(code));
  return { solution, stories: items.map(({ question }) => question as StoryQuestion), answers: items.map(({ answer }) => answer.parts[0].value) };
}
describe("the worked story above a repeated story page", () => {
  it.each(STORY_TOPIC_CODES)("ends the working of topic %s with a new and true answer", (code) => {
    for (const child of CHILDREN) {
      const { solution: { equation, result }, answers } = opened(code, {}, child);
      const terms = equation.split(" = "), values = terms.map(term => evaluateExpression(term)!);
      for (const { top, bottom } of values) expect(top * values[0].bottom).toBe(values[0].top * bottom);
      expect(result).toContain(` ${terms.at(-1)} `);
      for (const answer of answers) { const { top, bottom } = evaluateExpression(answer)!; expect(top * values[0].bottom).not.toBe(values[0].top * bottom); }
    }
  });

  it("takes the story that shares a total on a page of mixed stories, and none with two steps", () => {
    for (const child of CHILDREN) {
      const { solution, stories } = opened("5-1", {}, child);
      expect(stories.slice(0, 3).map(({ solver }) => "op" in solver && solver.op)).toEqual(["×", "÷", "×"]);
      expect(solution.story).toContain("shared equally among 4 jars");
      expect(solution.explanation).toMatch(/^The total is split into 4 equal groups, so divide\. 4 × \d+ = \d+\.$/);
    }
  });

  it("says that a total is put in groups when a story asks how many groups", () => {
    const { solution } = opened("5-2");
    expect(solution.story).toContain("are put in jars of 4");
    expect(solution.explanation).toMatch(/^The total is put in groups of 4, so divide\./);
  });

  it("takes the story of the topic before when a topic has one situation", () => {
    const { solution } = opened("5-5");
    expect(solution.story).toContain(STORY_THINGS["5-4"]);
    expect(solution.explanation).toContain("First write both with the same bottom number.");
  });

  it.each([["5-3", "7/10 + 7/10 = 14/10 = 1 4/10 = 1 2/5"], ["5-16", "2/5 × 4 = 8/5 = 1 3/5"]])("shows the story approved for %s", (code, equation) => {
    expect(opened(code).solution.equation).toBe(equation);
  });

  /** The story for a book that also asks `line` as a bare equation. */
  const beside = (code: string, line: string) => {
    const plan = book(code);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const { sheets, stories } = plan.source.snapshot;
    const bound = [...sheets.values()].map(sheet => bindSheet(sheet, stories!, { region: "CA", interest: "default" }));
    return workedStory(code, bound, plan.items, new Set([...plan.items.flatMap(askedFacts), ...factsIn(line)]))!;
  };
  it.each([
    ["5-3", "the same sum", "7/10 + 7/10", "5-3"], ["5-3", "its inverse", "14/10 - 7/10", "5-3"], ["5-3", "equal numbers", "14/20 + 7/10", "5-3"],
    ["5-16", "the same product", "2/5 × 4", "5-1"], ["5-16", "the turned product", "4 × 2/5", "5-1"], ["5-16", "a quotient", "8/5 ÷ 4", "5-1"],
  ])("takes another approved story for %s when the book asks %s as a bare equation", (code, _, line, from) => {
    const solution = beside(code, line);
    expect(solution.story).toContain(STORY_THINGS[from]);
    expect(solution.explanation).toContain(code === "5-3" ? "so add" : "so multiply");
  });

  it.each([["5-1", (a: string, b: string) => [`${a} ÷ ${b}`, `4 × ${b}`, `${b} × 4`]], ["5-4", (a: string, b: string) => [`${b} + ${a}`]]] as const)("takes another story for %s when a bare equation asks its sum in another form", (code, forms) => {
    const first = opened(code).solution.equation, [, a, b] = /^(\S+) [+÷] (\S+) = /.exec(first)!;
    for (const line of forms(a, code === "5-1" ? first.split(" = ")[1] : b)) {
      expect(beside(code, line).equation).not.toBe(first);
      expect(factsIn(beside(code, line).equation)).not.toContain(factsIn(line)[0]);
    }
  });

  it.each([["5-3", "5-3"], ["5-16", "5-1"]])("keeps the approved story of %s off a book that asks its sum on another page", (code, from) => {
    const { solution } = opened(code, { codes: upTo(code), bare: true });
    expect(solution.story).toContain(STORY_THINGS[from]);
  });

  it.each(["5-3", "5-16"])("says why %s has no Solution when no other approved story is left", (code) => {
    expect(book(code, { codes: [code], bare: true, spare: false })).toEqual({ ok: false, problems: [
      `Sheet "${storySheetOf(code)}" opens topic ${code} again, and every approved story for its Solution has a situation, a fact or an answer that the book asks.`,
    ] });
  });
});
