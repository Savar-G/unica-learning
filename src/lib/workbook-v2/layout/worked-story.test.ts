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

  const sumOf = ({ solver, slots }: StoryQuestion): string | null => {
    if ("fractionSum" in solver) return solver.fractionSum.join(" + ");
    if (!("op" in solver) || solver.op === "remainder") return null;
    const side = (expr: typeof solver.left) => "slot" in expr ? slots.find(({ name }) => name === expr.slot)!.value : "fraction" in expr ? expr.fraction.join("/") : null;
    return `${side(solver.left)} ${solver.op} ${side(solver.right)}`;
  };

  /** The story for a book that also asks `line` as a bare equation. */
  const beside = (code: string, line: string): WorkedStory | null => { const found = tell(code, line); return typeof found === "string" ? null : found; };
  const tell = (code: string, line: string): WorkedStory | string => {
    const plan = book(code);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const { sheets, stories } = plan.source.snapshot;
    const bound = [...sheets.values()].map(sheet => bindSheet(sheet, stories!, { region: "CA", interest: "default" }));
    return workedStory(code, bound, plan.items, new Set([...plan.items.flatMap(askedFacts), ...factsIn(line, true)]));
  };
  it.each([
    ["5-3", "the same sum", "7/10 + 7/10"], ["5-3", "its inverse", "14/10 - 7/10"], ["5-3", "equal numbers", "14/20 + 7/10"], ["5-3", "its first step", "7/10 + 7/10 + 1/10"], ["5-3", "its mixed number", "14/10 = 1 4/10"], ["5-3", "its sum in mixed numbers", "1 7/10 + 2 7/10"],
    ["5-16", "the same product", "2/5 × 4"], ["5-16", "the turned product", "4 × 2/5"], ["5-16", "a quotient", "8/5 ÷ 4"], ["5-16", "its mixed number", "1 3/5 = 8/5"],
  ])("keeps the story of %s and takes its next numbers when the book asks %s", (code, _, line) => {
    const first = opened(code).solution, next = beside(code, line)!, words = (text: string) => text.replace(/\d+(\/\d+)?/g, "#");
    expect(next.equation).toBe(code === "5-3" ? "5/8 + 5/8 = 10/8 = 1 2/8 = 1 1/4" : "3/4 × 3 = 9/4 = 2 1/4");
    for (const part of ["story", "explanation"] as const) expect(words(next[part])).toBe(words(first[part]));
  });

  const VARIANTS = {
    "5-3": ["7/10 + 7/10 = 14/10 = 1 4/10 = 1 2/5", "5/8 + 5/8 = 10/8 = 1 2/8 = 1 1/4", "5/6 + 5/6 = 10/6 = 1 4/6 = 1 2/3", "9/10 + 9/10 = 18/10 = 1 8/10 = 1 4/5", "3/4 + 3/4 = 6/4 = 1 2/4 = 1 1/2"],
    "5-16": ["2/5 × 4 = 8/5 = 1 3/5", "3/4 × 3 = 9/4 = 2 1/4", "2/3 × 4 = 8/3 = 2 2/3", "3/8 × 3 = 9/8 = 1 1/8"],
  };
  it.each(Object.entries(VARIANTS))("tries the numbers of %s in order, and then shows no other story", (code, equations) => {
    for (const [i, equation] of equations.entries()) expect(beside(code, equations.slice(0, i).map(line => line.split(" = ")[0]).join(". "))!.equation).toBe(equation);
    expect(beside(code, equations.map(line => line.split(" = ")[0]).join(". "))).toBeNull();
  });

  it.each([["5-1", (a: string, b: string) => [`${a} ÷ ${b}`, `4 × ${b}`, `${b} × 4`]], ["5-4", (a: string, b: string) => [`${b} + ${a}`]]] as const)("takes another story for %s when a bare equation asks its sum in another form", (code, forms) => {
    const first = opened(code).solution.equation, [, a, b] = /^(\S+) [+÷] (\S+) = /.exec(first)!;
    for (const line of forms(a, code === "5-1" ? first.split(" = ")[1] : b)) {
      expect(beside(code, line)!.equation).not.toBe(first);
      expect(factsIn(beside(code, line)!.equation)).not.toContain(factsIn(line)[0]);
    }
  });

  it.each([["5-3", "You walk 5/8 km", "1 1/4"], ["5-16", "One lap of a track is 3/4 km. You run 3 laps.", "2 1/4"]])("changes the numbers of %s in a book that asks its sum on another page", (code, story, total) => {
    const { solution } = opened(code, { codes: upTo(code), bare: true });
    expect(solution.story).toContain(story);
    expect(solution.result).toContain(` ${total} km.`);
  });

  it("takes a story that needs no step that its page does not need, and a harder one only when no other is left", () => {
    // No front sum of 5-5 has to be simplified. 1/3 + 1/6 comes first in the topic before it, and has to be.
    expect(beside("5-5", "1/4 + 3/8")!.equation).toBe("1/2 + 1/4 = 2/4 + 1/4 = 3/4");
    expect(beside("5-5", "1/4 + 3/8. 2/5 + 3/10. 1/2 + 1/4. 1/3 + 1/9. 1/5 + 1/10. 1/2 + 1/7. 1/3 + 1/12. 1/5 + 1/15")!.equation).toBe("1/3 + 1/6 = 2/6 + 1/6 = 3/6 = 1/2");
  });

  it.each(["5-1", "5-2"])("divides past ten in the Solution of %s only when its page does", (code) => {
    const long = (total: number, by: number) => total / by <= 10 ? 0 : Math.floor(total / 10) % by === 0 ? 1 : 2;
    for (const child of CHILDREN) {
      const { solution, stories } = opened(code, {}, child), [, total, by] = /^(\d+) ÷ (\d+) /.exec(solution.equation)!;
      const page = stories.slice(0, 3).map(sumOf).map(line => /^(\d+) ÷ (\d+)$/.exec(line ?? "")).filter(sum => sum !== null).map(sum => long(Number(sum[1]), Number(sum[2])));
      expect(long(Number(total), Number(by))).toBeLessThanOrEqual(Math.max(...page));
    }
  });

  it("takes the third numbers of the park walk when mixed numbers ask the second", () => {
    expect(beside("5-3", "7/10 + 7/10. 1 5/8 + 2 5/8")!.equation).toBe("5/6 + 5/6 = 10/6 = 1 4/6 = 1 2/3");
  });

  it("says when no story has the operation and the numbers of the front", () => {
    const plan = book("5-4");
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const bound = [...plan.source.snapshot.sheets.values()].map(sheet => bindSheet(sheet, plan.source.snapshot.stories!, { region: "CA", interest: "default" }));
    // The topics up to 5-3 only multiply, divide and add fractions with equal bottoms.
    expect(workedStory("5-2", bound, plan.items, new Set())).toBe("no approved story in a new situation has the operation and the kind of numbers of its front questions");
    expect(tell("5-4", "1/2 + 1/4. 1/3 + 1/9. 1/5 + 1/10. 1/2 + 1/7. 1/3 + 1/12. 1/5 + 1/15")).toContain("a fact or an answer that the book asks");
  });

  it("takes no story of another kind of sum when the fitting stories of a topic are asked", () => {
    // The topic before 5-4 only adds fractions with equal bottoms, and the ones before that multiply and divide.
    expect(beside("5-4", "1/2 + 1/4. 1/3 + 1/9. 1/5 + 1/10. 1/2 + 1/7. 1/3 + 1/12. 1/5 + 1/15")).toBeNull();
  });

  it("says why a topic has no Solution when no approved story is left", () => {
    expect(book("5-5", { codes: ["5-5"] })).toEqual({ ok: false, problems: [
      `Sheet "${storySheetOf("5-5")}" opens topic 5-5 again, and no approved story in a new situation has the operation and the kind of numbers of its front questions.`,
    ] });
  });

  // The kind of a sum: its operation, and whole numbers, fractions with equal or different bottoms, or both kinds of number.
  const kindOf = (line: string) => {
    const [, left, sign, right] = /^(\S+) ([+×÷]) (\S+)/.exec(line)!, bottoms = [left, right].map(number => number.split("/")[1]);
    return [sign, bottoms.every(bottom => !bottom) ? "whole" : bottoms.some(bottom => !bottom) ? "fraction and whole" : bottoms[0] === bottoms[1] ? "same bottoms" : "other bottoms"].join(" ");
  };
  it.each(STORY_TOPIC_CODES)("works the story of %s with the operation and the kind of numbers of a front question", (code) => {
    for (const bare of code === "5-3" || code === "5-16" ? [false, true] : [false]) for (const child of CHILDREN) {
      const { solution, stories } = opened(code, { codes: upTo(code), bare }, child);
      expect(stories.slice(0, 3).map(sumOf).filter(line => line !== null).map(kindOf)).toContain(kindOf(solution.equation));
    }
  });
});
