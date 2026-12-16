import { describe, expect, it } from "vitest";
import { isWorkedStory, type WorkedStory } from "../bank/authored-example";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { bindSheet } from "../themes/sheets";
import { evaluateExpression } from "../shapes/rational-expression";
import type { StoryQuestion } from "../shapes/story";
import { BARE_SUMS, levelFiveStoriesSnapshot, STORY_THINGS, STORY_TOPIC_CODES, storySheetOf } from "../testing/level-five-repeats";
import { askedFacts, factsIn } from "./asked-facts";
import { noHarder, workedStory } from "./worked-story";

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

  it.each([["5-3", "3/10 + 3/10 = 6/10 = 3/5"], ["5-16", "2/5 × 10 = 20/5 = 4"]])("shows the story approved for %s", (code, equation) => {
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
  const tell = (code: string, line: string, worked?: ReadonlyMap<string, WorkedStory>): WorkedStory | string => {
    const plan = book(code);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const { sheets, stories } = plan.source.snapshot;
    const bound = [...sheets.values()].map(sheet => bindSheet(sheet, stories!, { region: "CA", interest: "default" }));
    return workedStory(code, bound, plan.items, new Set([...plan.items.flatMap(askedFacts), ...factsIn(line, true)]), worked);
  };
  it.each([
    ["5-3", "the same sum", "3/10 + 3/10"], ["5-3", "its inverse", "6/10 - 3/10"], ["5-3", "equal numbers", "6/20 + 3/10"], ["5-3", "its first step", "3/10 + 3/10 + 1/10"], ["5-3", "its lowest terms", "6/10 = 3/5"], ["5-3", "its sum in mixed numbers", "1 3/10 + 2 3/10"],
    ["5-16", "the same product", "2/5 × 10"], ["5-16", "the turned product", "10 × 2/5"], ["5-16", "a quotient", "4 ÷ 2/5"],
  ])("keeps the story of %s and takes its next numbers when the book asks %s", (code, _, line) => {
    const first = opened(code).solution, next = beside(code, line)!, words = (text: string) => text.replace(/\d+(\/\d+)?/g, "#");
    expect(next.equation).toBe(code === "5-3" ? "5/12 + 5/12 = 10/12 = 5/6" : "2/3 × 6 = 12/3 = 4");
    for (const part of ["story", "explanation"] as const) expect(words(next[part])).toBe(words(first[part]));
  });

  // No question of these two pages makes a mixed number, so the lines that make one come last.
  const VARIANTS = {
    "5-3": ["3/10 + 3/10 = 6/10 = 3/5", "5/12 + 5/12 = 10/12 = 5/6", "1/8 + 1/8 = 2/8 = 1/4", "3/14 + 3/14 = 6/14 = 3/7", "5/18 + 5/18 = 10/18 = 5/9", "5/24 + 5/24 = 10/24 = 5/12", "5/22 + 5/22 = 10/22 = 5/11", "5/26 + 5/26 = 10/26 = 5/13",
      "7/10 + 7/10 = 14/10 = 1 4/10 = 1 2/5", "5/8 + 5/8 = 10/8 = 1 2/8 = 1 1/4", "5/6 + 5/6 = 10/6 = 1 4/6 = 1 2/3", "9/10 + 9/10 = 18/10 = 1 8/10 = 1 4/5", "3/4 + 3/4 = 6/4 = 1 2/4 = 1 1/2"],
    "5-16": ["2/5 × 10 = 20/5 = 4", "2/3 × 6 = 12/3 = 4", "4/5 × 10 = 40/5 = 8", "5/6 × 12 = 60/6 = 10", "2/3 × 12 = 24/3 = 8", "2/5 × 4 = 8/5 = 1 3/5", "3/4 × 3 = 9/4 = 2 1/4", "2/3 × 4 = 8/3 = 2 2/3", "3/8 × 3 = 9/8 = 1 1/8"],
  };
  it.each(Object.entries(VARIANTS))("tries the numbers of %s in order, and then shows no other story", (code, equations) => {
    for (const [i, equation] of equations.entries()) expect(beside(code, equations.slice(0, i).map(line => line.split(" = ")[0]).join(". "))!.equation).toBe(equation);
    expect(beside(code, equations.map(line => line.split(" = ")[0]).join(". "))).toBeNull();
  });

  type Sum = { sum?: string[]; multiply?: [string | number, number]; about?: string };
  /** The Solution for a front that asks only these sums, in a situation of its own. `topicOf` puts the stories of the bank in another topic. */
  const under = (code: string, sums: Sum[], asked = "", topicOf = code): WorkedStory | string => {
    const plan = book(code);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const { sheets, stories } = plan.source.snapshot, bound = [...sheets.values()].map(sheet => bindSheet(sheet, stories!, { region: "CA", interest: "default" }))
      .map(sheet => sheet.topic.code === code ? { ...sheet, topic: { ...sheet.topic, code: topicOf } } : sheet);
    const number = (value: string | number) => typeof value === "string" ? { fraction: value.split("/").map(Number) } : { number: value };
    const items = plan.items.filter(({ side }) => side === "front").slice(0, sums.length).map((item, i) => {
      const { sum, multiply, about } = sums[i], solver = sum ? { fractionSum: sum } : { op: "×", left: number(multiply![0]), right: number(multiply![1]) };
      return { ...item, question: { ...(item.question as StoryQuestion), solver, scenario: "elsewhere", ...(about && { tokens: [{ pieces: [about] }] }) } as unknown as StoryQuestion, answer: { ...item.answer, parts: [{ ...item.answer.parts[0], value: "999" }] } };
    });
    return workedStory(topicOf, bound, items, new Set(factsIn(asked, true)));
  };
  const shown = (found: WorkedStory | string) => typeof found === "string" ? found : found.equation;

  it.each([
    // 5/6 + 5/6 makes a mixed number and is simplified. One question has to do both.
    ["add fractions with the same bottoms", "5/6 + 5/6", ["4/5 + 3/5", "1/8 + 3/8"], false], ["add fractions with the same bottoms", "5/6 + 5/6", ["4/5 + 3/5", "5/8 + 7/8"], true],
    ["add fractions with the same bottoms", "5/24 + 5/24", ["1/8 + 3/8"], true], ["add fractions with the same bottoms", "2/5 + 3/5", ["4/5 + 3/5"], false],
    ["multiply whole numbers", "9 × 12", ["3 × 12", "9 × 8"], false], ["multiply whole numbers", "9 × 12", ["4 × 13"], true], ["multiply whole numbers", "3 × 12", ["4 × 5"], true], ["multiply whole numbers", "3 × 104", ["4 × 5"], false],
    ["multiply a fraction by a whole number", "2/5 × 10", ["1/4 × 8"], true], ["multiply a fraction by a whole number", "2/5 × 10", ["3/5 × 4"], false], ["multiply a fraction by a whole number", "2/5 × 4", ["1/4 × 8"], false],
    ["share a total", "48 ÷ 4", ["44 ÷ 4"], true], ["share a total", "48 ÷ 4", ["36 ÷ 6"], false], ["share a total", "72 ÷ 4", ["48 ÷ 4"], false], ["share a total", "40 ÷ 4", ["36 ÷ 6"], true],
  ] as const)("compares the steps to %s in %s with each of %j", (way, line, page, expected) => {
    const method = (sum: string) => ({ way, numbers: sum.split(/ [+×÷] /) });
    expect(noHarder(method(line), page.map(method))).toBe(expected);
  });

  it("compares a story only with questions that are worked the same way", () => {
    const numbers = ["2/5", "3/5"];
    expect(noHarder({ way: "add fractions with the same bottoms", numbers }, [{ way: "add mixed numbers", numbers: ["1 2/5", "3/5"] }])).toBe(false);
  });

  const NONE_LEFT = "or more laps than its front multiplies by";

  it("keeps the words of the park walk in its two last easy numbers", () => {
    const used = "3/10 + 3/10. 5/12 + 5/12. 1/6 + 1/6. 1/8 + 1/8. 3/14 + 3/14. 5/18 + 5/18. 5/24 + 5/24";
    expect(beside("5-3", used)).toEqual({ story: "You walk 5/22 km to the park and 5/22 km back. How far do you walk in all?",
      explanation: "Going and coming back are two parts of one walk, so add. Then simplify the answer.", equation: "5/22 + 5/22 = 10/22 = 5/11", result: "You walk 5/11 km." });
    expect(beside("5-3", `${used}. 5/11 = 10/22`)!.equation).toBe("5/26 + 5/26 = 10/26 = 5/13");
  });

  it("ends a lap story on a whole number or on a mixed number, as its page does", () => {
    expect(shown(under("5-16", [{ multiply: ["1/4", 12] }]))).toBe("2/5 × 10 = 20/5 = 4");
    expect(shown(under("5-16", [{ multiply: ["3/5", 12] }]))).toBe("2/5 × 4 = 8/5 = 1 3/5");
  });

  it("tells the four longer lap stories after the first five and before one that makes a mixed number", () => {
    const page = [{ multiply: ["1/4", 12] as [string, number] }], first = ["2/5 × 10", "2/5 × 5", "2/3 × 6", "3/5 × 5", "3/5 × 10"], longer = ["2/3 × 9 = 18/3 = 6", "4/5 × 10 = 40/5 = 8", "5/6 × 12 = 60/6 = 10", "2/3 × 12 = 24/3 = 8"];
    const asked = (count: number) => [...first, ...longer.slice(0, count).map(line => line.split(" = ")[0])].join(". ");
    for (const [i, equation] of longer.entries()) expect(shown(under("5-16", page, asked(i)))).toBe(equation);
    expect(under("5-16", page, asked(0))).toEqual({ story: "One lap of a track is 2/3 km. You run 9 laps. How far do you run in all?",
      explanation: "Every lap is the same length, so multiply. Multiply the top number by 9.", equation: longer[0], result: "You run 6 km." });
    expect(shown(under("5-16", page, asked(4)))).toBe("2/5 × 4 = 8/5 = 1 3/5");
  });

  it("never runs more laps than the largest whole number of the page, also as the last resort", () => {
    expect(shown(under("5-16", [{ multiply: ["1/4", 8] }]))).toBe("2/5 × 5 = 10/5 = 2");
    expect(shown(under("5-16", [{ multiply: ["1/4", 8] }], "2/5 × 5. 2/3 × 6. 3/5 × 5"))).toBe("2/5 × 4 = 8/5 = 1 3/5");
    expect(shown(under("5-16", [{ multiply: ["1/3", 3] }]))).toBe("3/4 × 3 = 9/4 = 2 1/4");
    expect(shown(under("5-16", [{ multiply: ["1/3", 3] }], "3/4 × 3. 3/8 × 3"))).toContain(NONE_LEFT);
    expect(shown(under("5-16", [{ multiply: ["1/2", 2] }]))).toContain(NONE_LEFT);
  });

  it("tells the two flour stories of 5-2 after its easy stories and before a harder one", () => {
    const page = [{ sum: ["2/7", "3/7"] }];
    expect(under("5-3", page, "", "5-2")).toEqual({ story: "A bowl has 2/11 kg of flour in it. You add 3/11 kg more. How much flour is in the bowl now?",
      explanation: "More is added, so add. The bottom numbers match, so add the top numbers.", equation: "2/11 + 3/11 = 5/11", result: "The answer is 5/11 kg." });
    expect(shown(under("5-3", page, "2/11 + 3/11", "5-2"))).toBe("3/11 + 4/11 = 7/11");
    // Every story of this bank is simplified, which only the second page does.
    const ofBank = /^\d+\/(6|8|9|10|12|14) \+ /;
    expect(shown(under("5-3", page, "2/11 + 3/11. 3/11 + 4/11", "5-2"))).toMatch(ofBank);
    expect(shown(under("5-3", [{ sum: ["1/8", "3/8"] }], "", "5-2"))).toMatch(ofBank);
  });

  const JUGS = ["1/3 + 2/9 = 3/9 + 2/9 = 5/9", "1/3 + 1/12 = 4/12 + 1/12 = 5/12", "4/5 + 1/10 = 8/10 + 1/10 = 9/10", "1/2 + 5/12 = 6/12 + 5/12 = 11/12", "1/3 + 4/9 = 3/9 + 4/9 = 7/9", "2/3 + 2/9 = 6/9 + 2/9 = 8/9"];
  /** Every sum of 5-4 in this bank that is no harder than a page that only adds. */
  const EASY = "1/4 + 3/8. 2/5 + 3/10. 1/2 + 1/4. 1/3 + 1/9. 1/5 + 1/10. 1/2 + 1/7. 1/3 + 1/12. 1/5 + 1/15";
  const firstSums = (count: number) => JUGS.slice(0, count).map(line => line.split(" = ")[0]).join(". ");

  it("tells the water stories of 5-4 in order, after its easy stories and before a harder one", () => {
    const page = [{ sum: ["1/7", "3/14"] }];
    expect(shown(under("5-4", page))).toBe("1/4 + 3/8 = 2/8 + 3/8 = 5/8");
    expect(under("5-4", page, EASY)).toEqual({ story: "A jug has 1/3 L of water in it. You pour in 2/9 L more. How much water does the jug have now?",
      explanation: "More is added, so add. First write both with the same bottom number.", equation: JUGS[0], result: "The answer is 5/9 L." });
    // A bank story of this topic also adds 1/3 and 1/12, so a book that asks every easy sum skips the second water story.
    for (const at of [2, 3, 4, 5]) expect(shown(under("5-4", page, `${EASY}. ${firstSums(at)}`))).toBe(JUGS[at]);
    expect(shown(under("5-4", page, `${EASY}. ${firstSums(6)}`))).toBe("1/3 + 1/6 = 2/6 + 1/6 = 3/6 = 1/2");
  });

  it("tells no water story above a page that has one", () => {
    const page = [{ sum: ["1/7", "3/14"], about: "water" }];
    expect(shown(under("5-4", page, EASY))).toBe("1/3 + 1/6 = 2/6 + 1/6 = 3/6 = 1/2");
  });

  it("carries in a multiplication only as the last resort, unless a multiplication of its page carries", () => {
    /** Whether each story carries, in the order that a page of `groups` × 12 takes them while the book asks the ones before. */
    const order = (groups: number) => {
      const found: string[] = [];
      for (let next = under("5-1", [{ multiply: [groups, 12] }]); typeof next !== "string"; next = under("5-1", [{ multiply: [groups, 12] }], found.join(". "))) found.push(next.equation.split(" = ")[0]);
      return found.map(line => { const [by, each] = line.split(" × ").map(Number); return each > 9 && by * (each % 10) > 9; });
    };
    const easy = order(3), hard = order(9);
    expect(easy.indexOf(true)).toBeGreaterThan(0);
    expect(easy.slice(easy.indexOf(true))).not.toContain(false);
    expect(hard.slice(hard.indexOf(true))).toContain(false);
  });

  it.each([["5-1", (a: string, b: string) => [`${a} ÷ ${b}`, `4 × ${b}`, `${b} × 4`]], ["5-4", (a: string, b: string) => [`${b} + ${a}`]]] as const)("takes another story for %s when a bare equation asks its sum in another form", (code, forms) => {
    const first = opened(code).solution.equation, [, a, b] = /^(\S+) [+÷] (\S+) = /.exec(first)!;
    for (const line of forms(a, code === "5-1" ? first.split(" = ")[1] : b)) {
      expect(beside(code, line)!.equation).not.toBe(first);
      expect(factsIn(beside(code, line)!.equation)).not.toContain(factsIn(line)[0]);
    }
  });

  it.each([["5-3", "You walk 5/12 km", "5/6"], ["5-16", "One lap of a track is 2/3 km. You run 6 laps.", "4"]])("changes the numbers of %s in a book that asks its sum on another page", (code, story, total) => {
    const { solution } = opened(code, { codes: upTo(code), bare: true });
    expect(solution.story).toContain(story);
    expect(solution.result).toContain(` ${total} km.`);
  });

  it("takes a story that needs no step that its page does not need, and a harder one only when no other is left", () => {
    // No front sum of 5-5 has to be simplified. 1/3 + 1/6 comes first in the topic before it, and has to be.
    expect(beside("5-5", "1/4 + 3/8")!.equation).toBe("1/2 + 1/4 = 2/4 + 1/4 = 3/4");
    expect(beside("5-5", `${EASY}. ${PITCHERS.join(". ")}`)!.equation).toBe("1/3 + 1/6 = 2/6 + 1/6 = 3/6 = 1/2");
  });

  const PITCHERS = ["1/3 + 2/9", "1/2 + 5/12", "1/3 + 5/9", "1/5 + 7/10", "1/5 + 1/10", "1/6 + 5/12"];
  it("tells the juice stories of 5-5 in order, after its easy stories and before a harder one", () => {
    expect(beside("5-5", EASY)).toEqual({ story: "A pitcher has 1/3 L of juice in it. You pour in 2/9 L more. How much juice is in the pitcher now?",
      explanation: "More is added, so add. First write both with the same bottom number.", equation: "1/3 + 2/9 = 3/9 + 2/9 = 5/9", result: "The answer is 5/9 L." });
    // The bank asks 1/5 + 1/10 as an easy story of its own, so this book skips the fifth.
    for (const at of [1, 2, 3, 5]) expect(beside("5-5", `${EASY}. ${PITCHERS.slice(0, at).join(". ")}`)!.equation.split(" = ")[0]).toBe(PITCHERS[at]);
  });

  it("keeps the juice stories to 5-5, and off a page that tells one", () => {
    expect(beside("5-4", EASY)!.story).toContain("water");
    const codes = ["5-5"];
    expect(opened("5-5", { codes }, "made-up-child").solution.story).toContain("juice");
    expect(book("5-5", { codes, about: "juice" }, "made-up-child")).toMatchObject({
      ok: false,
      problems: expect.arrayContaining([expect.stringContaining("no approved story in a new situation")]),
    });
  });

  describe("when 5-4 and 5-5 both open in a book", () => {
    const shows = (equation: string) => new Map([["5-4", { story: "", explanation: "", result: "", equation }]]);
    it("takes another sum than 5-4, with the numbers in either order", () => {
      expect(tell("5-5", EASY, shows("1/3 + 2/9 = 3/9 + 2/9 = 5/9"))).toMatchObject({ equation: "1/2 + 5/12 = 6/12 + 5/12 = 11/12" });
      expect(tell("5-5", "", shows("3/8 + 1/4 = 3/8 + 2/8 = 5/8"))).toMatchObject({ equation: "1/2 + 1/4 = 2/4 + 1/4 = 3/4" });
    });
    it("shows the same sum again when no other easy one is left, and no harder one", () => {
      const left = (sum: string) => `${EASY}. ${PITCHERS.filter(one => one !== sum).join(". ")}`;
      expect(tell("5-5", left("1/3 + 2/9"), shows("1/3 + 2/9 = 3/9 + 2/9 = 5/9"))).toMatchObject({ equation: "1/3 + 2/9 = 3/9 + 2/9 = 5/9" });
      expect(tell("5-5", `${EASY.replace("1/4 + 3/8. ", "")}. ${PITCHERS.join(". ")}`, shows("1/4 + 3/8 = 2/8 + 3/8 = 5/8"))).toMatchObject({ equation: "1/4 + 3/8 = 2/8 + 3/8 = 5/8" });
    });
    it("changes no other topic", () => {
      for (const code of STORY_TOPIC_CODES.filter(code => code !== "5-5")) expect(tell(code, "", new Map(STORY_TOPIC_CODES.map(one => [one, opened(code).solution])))).toEqual(opened(code).solution);
    });
    it("gives a book that repeats both pages two sums", () => {
      const plan = planBook({ snapshot: levelFiveStoriesSnapshot(), book: { bookId: "two-repeats", childId: CHILDREN[0], region: "CA", pageLayout: LEVEL_5_PAGE_LAYOUT,
        sheets: ["5-4", "5-5"].map((code, i) => ({ sheetId: storySheetOf(code), attempt: 2, startsDay: i === 0, qr: { front: `front-${i}`, back: `back-${i}` } })) } });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      const [four, five] = plan.source.sheets.map(({ sheet }) => sheet.front.authoredExample!.equation.split(" = ")[0]);
      expect(four).not.toBe(five);
    });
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
    expect(beside("5-3", "3/10 + 3/10. 1 5/12 + 2 5/12")!.equation).toBe("1/8 + 1/8 = 2/8 = 1/4");
  });

  it("says when no story has the operation and the numbers of the front", () => {
    const plan = book("5-4");
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const bound = [...plan.source.snapshot.sheets.values()].map(sheet => bindSheet(sheet, plan.source.snapshot.stories!, { region: "CA", interest: "default" }));
    // The topics up to 5-3 only multiply, divide and add fractions with equal bottoms.
    expect(workedStory("5-2", bound, plan.items, new Set())).toBe("no approved story in a new situation has the operation and the kind of numbers of its front questions");
    expect(tell("5-4", `${EASY}. ${firstSums(6)}`)).toContain("a fact or an answer that the book asks");
  });

  it("takes no story of another kind of sum when the fitting stories of a topic are asked", () => {
    // The topic before 5-4 only adds fractions with equal bottoms, and the ones before that multiply and divide.
    expect(beside("5-4", `${EASY}. ${firstSums(6)}`)).toBeNull();
  });

  it("says why a topic has no Solution when no approved story is left", () => {
    // A page that tells a juice story itself never takes one.
    expect(book("5-5", { codes: ["5-5"], about: "juice" })).toEqual({ ok: false, problems: [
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
