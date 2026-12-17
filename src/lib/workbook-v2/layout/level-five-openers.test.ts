import { describe, expect, it } from "vitest";
import { LEVEL_5_PAGE_LAYOUT } from "../build/book-input";
import { planBook } from "../build/build-book";
import { isWorkedStory } from "../bank/authored-example";
import { checkLayout } from "../checks/layout-check";
import { levelFivePageMeasurements } from "../checks/level-five-pages";
import { openRenderer } from "../render/typst";
import { writtenFraction } from "../contract";
import { levelFiveRepeatsSnapshot, MIXED_DIVISION, REPEATED_OPENERS } from "../testing/level-five-repeats";
import { skipTypstTests, testAssets } from "../testing/typst";
import { askedFacts, factsIn, givesAway } from "./asked-facts";
import { repeatedPageSolution, singleRewriteSolution } from "./level-five-openers";
import { fitDrawnWorkbookPages } from "./row-fit";

const snapshot = levelFiveRepeatsSnapshot();

const request = (sheetIds: readonly string[], childId: string, attempt: number) => planBook({ snapshot, book: {
  bookId: "repeated-openers", childId, region: "CA", pageLayout: LEVEL_5_PAGE_LAYOUT,
  sheets: sheetIds.map((sheetId, i) => ({ sheetId, attempt, startsDay: i === 0, qr: { front: `front-${i}`, back: `back-${i}` } })),
} });
/** The sheets in this order, as a repeat of an earlier book unless `attempt` is 1. */
function plan(sheetIds: readonly string[], childId = "made-up-child", attempt = 2) {
  const result = request(sheetIds, childId, attempt);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result;
}

describe("a Level 5 sheet that opens its topic", () => {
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
    expect(checkLayout({ pages, items: first.items, drawn, wholeBook: false, issuedLayout: first.issuedLayout })).toEqual([]);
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
    // A page of single rewrites may use one from a far page, so it has its own tests.
    for (const sheetId of numberPages.filter(id => id !== "five-rewrite-one")) for (const child of CHILDREN.slice(0, 12)) {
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

  describe("a page of rewrites", () => {
    type Item = ReturnType<typeof plan>["items"][number];
    const ONE = "five-rewrite-one";
    /** The fraction that each row of a rewrite finishes, from its print: 1/2 = 6/12 finishes 6/12. */
    const finishes = (line: string) => rewritten(line).map(row => row.split(" is ")[1]);
    const solved = (page: readonly Item[]) => new Set(page.map(print).flatMap(finishes));
    const row = () => { const { source, items } = plan([ONE]); const sheet = source.snapshot.sheets.get(ONE)!, { shape, limits } = sheet.front.rows[0];
      const pool = shape.list!(limits).map((question, i): Item => ({ ...items[0], id: `pool-${i}`, question, face: shape.face(question), answer: shape.answer(question) })); return { sheet, pool }; };
    const finishOf = (item: Item) => finishes(print(item))[0];

    it.each([ONE, "five-rewrite-pair"])("finishes no fraction in the Solution of %s that a question of the sheet finishes", (sheetId) => {
      for (const child of CHILDREN) {
        const { source, items } = plan([sheetId], child), shown = finishes(source.sheets[0].sheet.front.authoredExample!.equation);
        expect(shown).toHaveLength(sheetId === ONE ? 1 : 2);
        for (const fraction of shown) expect(solved(items)).not.toContain(fraction);
      }
    });

    it("always leaves a choice for a page of 12 single rewrites", () => {
      const { sheet, pool } = row(), fractions = [...new Set(pool.map(finishOf))];
      // A question finishes one fraction, so 12 questions leave at least 9 of the 21.
      expect([pool.length, fractions.length]).toEqual([26, 21]);
      for (let start = 0; start < fractions.length; start++) {
        const own = Array.from({ length: 12 }, (_, i) => pool.find(item => finishOf(item) === fractions[(start + i) % 21])!);
        const { equation } = singleRewriteSolution(sheet, [own], 0)!;
        expect(solved(own)).not.toContain(finishes(equation)[0]);
        expect(Number(equation.split("/").at(-1))).toBeLessThanOrEqual(12);
      }
    });

    it("takes an unused rewrite first, then the one whose nearest use is the furthest away, and none of a page beside it", () => {
      const { sheet, pool } = row(), fractions = [...new Set(pool.map(finishOf))], [far, twice, near, free] = fractions;
      const of = (...wanted: string[]) => pool.filter(item => wanted.includes(finishOf(item)));
      const rest = fractions.slice(4), own = rest.slice(0, 11).map(fraction => of(fraction)[0]);
      const choose = (pages: Record<number, string[]>) => {
        const found = singleRewriteSolution(sheet, Array.from({ length: 10 }, (_, page) => page === 4 ? own : of(...(pages[page] ?? []))), 4);
        return found && finishes(found.equation)[0];
      };
      const beside = { 3: rest.slice(11, 14), 5: rest.slice(14) };
      expect(choose({ ...beside, 0: [far, twice], 6: [twice], 7: [near] })).toBe(free);
      expect(choose({ ...beside, 0: [far, twice], 6: [twice], 7: [near], 9: [far], 5: [...beside[5], free] })).toBe(far);
      expect(choose({ ...beside, 0: [far, twice], 6: [twice, far], 7: [near], 5: [...beside[5], free] })).toBe(near);
      expect(choose({ ...beside, 0: [far], 6: [twice], 3: [...beside[3], far, near], 5: [...beside[5], free] })).toBe(twice);
      expect(choose({ 3: [...beside[3], far, near], 5: [...beside[5], free, twice], 0: [far] })).toBeNull();
    });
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

  it.each(REPEATED_OPENERS)("prints %s under a Solution that gives nothing away when the child meets it for the first time", (sheetId) => {
    const { pages: [front, back], source, items } = plan([sheetId], "made-up-child", 1);
    expect(source.sheets[0].attempt).toBe(1);
    expect([front, back].map(page => levelFivePageMeasurements(page).solution)).toEqual([true, false]);
    const solution = source.sheets[0].sheet.front.authoredExample!, asked = new Set(items.flatMap(askedFacts));
    // A page of single rewrites has its own rule for facts.
    if (sheetId !== "five-rewrite-one") expect(givesAway(solution, asked)).toBe(false);
  });

  it.each(REPEATED_OPENERS.flatMap(id => [[id, 1], [id, 2]] as const))("adds no Solution to %s after another sheet of its topic at attempt %i, and prints the same questions", (sheetId, attempt) => {
    const topic = snapshot.topics.find(({ sheets }) => sheets.includes(sheetId))!;
    const other = topic.sheets.find(id => id !== sheetId && REPEATED_OPENERS.includes(id))!;
    const later = plan([other, sheetId], undefined, attempt), first = plan([sheetId], undefined, attempt);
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
