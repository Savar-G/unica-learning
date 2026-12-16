import { describe, expect, it } from "vitest";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { isWorkedStory } from "../bank/authored-example";
import { checkLayout } from "../checks/layout-check";
import { levelFivePageMeasurements } from "../checks/level-five-pages";
import { openRenderer } from "../render/typst";
import { LEVEL_FIVE_OPENERS, writtenFraction } from "../contract";
import { levelFiveRepeatsSnapshot, MIXED_DIVISION, REPEATED_OPENERS } from "../testing/level-five-repeats";
import { skipTypstTests, testAssets } from "../testing/typst";
import { askedFacts, factsIn } from "./asked-facts";
import { repeatedPageSolution } from "./level-five-openers";
import { fitDrawnWorkbookPages } from "./row-fit";

const snapshot = levelFiveRepeatsSnapshot();

const request = (sheetIds: readonly string[], childId: string, attempt: number) => planBook({ snapshot, book: {
  bookId: "repeated-openers", childId, region: "CA", pageLayout: LEVEL_5_PAGE_LAYOUT,
  sheets: sheetIds.map((sheetId, i) => ({ sheetId, attempt, startsDay: i === 0, qr: { front: `front-${i}`, back: `back-${i}` } })),
} });
/** The sheets in this order, as a repeat of an earlier book. */
function plan(sheetIds: readonly string[], childId = "made-up-child") {
  const result = request(sheetIds, childId, 2);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result;
}

describe("a repeated Level 5 sheet that opens its topic", () => {
  it.each(REPEATED_OPENERS)("prints %s under a worked Solution", (sheetId) => {
    const [front, back] = plan([sheetId]).pages;
    expect(levelFivePageMeasurements(front).solution).toBe(true);
    expect(levelFivePageMeasurements(back).solution).toBe(false);
  });

  it.skipIf(skipTypstTests()).each(REPEATED_OPENERS)("fits %s on the printed page", async (sheetId) => {
    const first = plan([sheetId]);
    const renderer = await openRenderer(testAssets());
    const pages = await fitDrawnWorkbookPages(renderer, first.pages);
    const drawn = await renderer.render(pages);
    expect(checkLayout({ pages, items: first.items, drawn, wholeBook: false })).toEqual([]);
  });

  const CHILDREN = Array.from({ length: 40 }, (_, i) => `made-up-child-${i}`);
  const value = (text: string) => { const read = writtenFraction(text); return read ? read.value.top / read.value.bottom : text; };

  // The second sheet puts a guided row of the same topic in the book: its answer has three parts, and the last is the sum.
  it.each([["five-whole-stories"], ["five-fraction-stories"], ["five-fraction-stories", "five-add"]])("tells another story above %s %s and gives no answer away", (...sheetIds) => {
    for (const child of CHILDREN) {
      const { source, items } = plan(sheetIds.filter(Boolean), child);
      const example = source.sheets[0].sheet.front.authoredExample!;
      if (!isWorkedStory(example)) throw new Error("the Solution of a story page is no story");
      const onSheet = items.filter(item => item.sheetId === sheetIds[0]);
      const asked = onSheet.map(item => (item.question as { tokens: { pieces: string[] }[] }).tokens.flatMap(token => token.pieces).join(" "));
      const numbers = (text: string) => (text.match(/\d+\/\d+|\d+/g) ?? []).map(value).sort();
      expect(onSheet.flatMap(({ answer }) => answer.parts.map(part => value(part.value)))).not.toContain(value(example.equation.split(" = ").at(-1)!));
      for (const story of asked) expect(numbers(story)).not.toEqual(numbers(example.story));
      const things = sheetIds[0] === "five-whole-stories" ? ["beads", "buttons"] : ["tape", "ribbon"];
      for (const story of asked.slice(0, 3)) expect(story).toContain(things[0]);
      expect(example.story).toContain(things[1]);
    }
  });

  /** The whole-number facts of a line, with both factors in order: a ÷ b, a × b and a × b + c, where `steps` adds a × b. Own arithmetic. */
  const wholeFacts = (line: string, steps = false) => [...line.matchAll(/(?<![\d/])(\d+) ?([×÷]) ?(\d+)(?![\d/])(?: ?\+ ?(\d+))?/g)].flatMap(([, left, sign, right, more = "0"]) => {
    const [a, b] = [Number(left), Number(right)];
    const [one, two, total] = sign === "÷" ? [b, (a - a % b) / b, a] : [a, b, a * b + Number(more)];
    return [total, ...(steps && Number(more) ? [a * b] : [])].map(made => `${Math.min(one, two)} and ${Math.max(one, two)} make ${made}`);
  });
  const print = ({ face, answer }: ReturnType<typeof plan>["items"][number]) => face.kind === "bracket" ? `${face.inside} ÷ ${face.outside}`
    : face.kind === "equation" ? face.tokens.map(token => "blank" in token ? ` ${answer.parts.find(({ name }) => name === token.blank)!.value} ` : "text" in token ? ` ${token.text} ` : "").join("").replace(/\s+/g, " ").replace(/ ?\/ ?/g, "/") : "";
  const rewritten = (line: string) => [...line.matchAll(/(\d+\/\d+) = (\d+\/\d+)/g)].map(([, from, to]) => `${from} is ${to}`);

  it("shows no fact that another question of the book asks, in no form and in no line of its working", () => {
    const numberPages = REPEATED_OPENERS.filter(id => !id.includes("stories"));
    for (const sheetId of numberPages) for (const child of CHILDREN.slice(0, 12)) {
      const { source, items } = plan([sheetId, ...numberPages.filter(id => id !== sheetId)], child);
      const { equation, explanation } = source.sheets[0].sheet.front.authoredExample!;
      const asked = new Set(items.map(print).flatMap(line => [...wholeFacts(line, true), ...rewritten(line)]));
      expect(asked.size).toBeGreaterThan(80);
      for (const fact of [...wholeFacts(equation), ...wholeFacts(explanation), ...rewritten(equation)]) expect(asked, `${sheetId}: ${equation}`).not.toContain(fact);
    }
  });

  it("shows no product that a check of the book starts with", () => {
    const { source, items } = plan(["five-multiply"]), sheet = source.sheets[0].sheet;
    const solution = (line: string) => repeatedPageSolution(sheet, items, new Set([...items.flatMap(askedFacts), ...factsIn(line, true)]), "fact")!.equation;
    const first = solution("");
    expect(first).toBe(sheet.front.authoredExample!.equation);
    expect(solution(`${first.split(" = ")[0]} + 1`)).not.toBe(first);
  });

  /** What a printed question asks the child to do: its operation and whole numbers or fractions. */
  const kindOf = (line: string) => [/[×÷]/.exec(line)?.[0] ?? "rewrite", /\+/.test(line) ? "and add" : "", line.includes("/") ? "fractions" : "whole"].join(" ");
  it.each(REPEATED_OPENERS.filter(id => !id.includes("stories")))("works the Solution of %s with the operation and the kind of numbers of a front question", (sheetId) => {
    for (const child of CHILDREN.slice(0, 12)) {
      const { source, items } = plan([sheetId], child), front = items.filter(({ side }) => side === "front").map(print).map(kindOf);
      expect(front).toContain(kindOf(source.sheets[0].sheet.front.authoredExample!.equation));
    }
  });

  it("uses the smallest larger bottom number when a book asks every rewrite of its page", () => {
    const { source, items } = plan(["five-rewrite-one"]);
    const sheet = source.snapshot.sheets.get("five-rewrite-one")!, every = new Set<string>();
    for (let top = 1; top < 12; top++) for (let bottom = top + 1; bottom <= 12; bottom++) for (let target = 2 * bottom; target <= 12; target += bottom) every.add(`${top}/${bottom} = ${top * target / bottom}/${target}`);
    const solution = (more: readonly string[]) => repeatedPageSolution(sheet, items, new Set([...items.flatMap(askedFacts), ...[...every, ...more].flatMap(line => factsIn(line))]), LEVEL_FIVE_OPENERS["example-book-rewrite-singles-2x6"].panel)!.equation;
    expect(solution([])).toBe("1/2 = 7/14");
    expect(solution(["1/2 = 7/14"])).toMatch(/^[12]\/3 = \d+\/15$|^[1-4]\/5 = \d+\/15$/);
  });

  it("tells no story whose product or quotient a bare equation of the book asks", () => {
    let same = 0;
    for (const child of CHILDREN) {
      const alone = plan(["five-whole-stories"], child), { source, items } = plan(["five-whole-stories", "five-divide", "five-multiply", "five-check", "five-long-division"], child);
      const [fact] = wholeFacts(source.sheets[0].sheet.front.authoredExample!.equation), asked = items.map(print).flatMap(line => wholeFacts(line, true));
      expect(asked).not.toContain(fact);
      if (asked.includes(wholeFacts(alone.source.sheets[0].sheet.front.authoredExample!.equation)[0])) same++;
    }
    // Without the other pages some of these stories would give one of their answers away.
    expect(same).toBeGreaterThan(0);
  });

  it("shares a small answer on a page of facts, and never the fact", () => {
    const shared = CHILDREN.map(child => plan(["five-divide"], child)).filter(({ source, items }) => {
      const { equation } = source.sheets[0].sheet.front.authoredExample!;
      return items.some(({ answer }) => answer.parts[0].value === equation.split(" = ")[1]);
    });
    expect(shared.length).toBeGreaterThan(0);
    for (const { source, items } of shared) {
      const [fact] = wholeFacts(source.sheets[0].sheet.front.authoredExample!.equation);
      expect(items.map(print).flatMap(line => wholeFacts(line, true))).not.toContain(fact);
    }
  });

  it.each(REPEATED_OPENERS)("leaves %s as it was when the child meets it for the first time", (sheetId) => {
    const fresh = request([sheetId], "made-up-child", 1);
    expect(fresh).toMatchObject({ ok: false, problems: [expect.stringContaining("the topic opener needs a worked Solution")] });
  });

  it.each(REPEATED_OPENERS)("adds no Solution to %s after another sheet of its topic, and prints the same questions", (sheetId) => {
    const topic = snapshot.topics.find(({ sheets }) => sheets.includes(sheetId))!;
    const other = topic.sheets.find(id => id !== sheetId && REPEATED_OPENERS.includes(id))!;
    const later = plan([other, sheetId]), first = plan([sheetId]);
    const front = later.pages.find(page => page.sheetId === sheetId && page.side === "front")!;
    expect(levelFivePageMeasurements(front).solution).toBe(false);
    expect(front.template).not.toBe(first.pages[0].template);
    const questions = ({ items }: ReturnType<typeof plan>) => items.filter(item => item.sheetId === sheetId).map(({ id, question, answer, face }) => ({ id, question, answer, face }));
    expect(questions(first)).toEqual(questions(later));
    const boxes = (page: typeof front) => page.regions.filter(({ role }) => role === "answer").map(({ id, item, rect }) => ({ id, item, w: rect.w, h: rect.h }));
    expect(boxes(first.pages[0])).toEqual(boxes(front));
  });

  it("shows a carry with three different digits on a mixed division page", () => {
    for (const child of CHILDREN) {
      const { equation, explanation } = plan([MIXED_DIVISION], child).source.sheets[0].sheet.front.authoredExample!;
      const [, digits] = /^([1-9]{3}) × [2-9] = \d+$/.exec(equation)!;
      expect(new Set(digits).size).toBe(3);
      expect(explanation).toMatch(/^Ones: .*carry \d\. Tens: .* Hundreds: /);
    }
  });
});
