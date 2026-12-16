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
import { fitDrawnWorkbookPages } from "./row-fit";

const snapshot = levelFiveRepeatsSnapshot();

/** The sheets in this order, as a repeat of an earlier book. */
function plan(sheetIds: readonly string[], childId = "made-up-child") {
  const result = planBook({ snapshot, book: {
    bookId: "repeated-openers", childId, region: "CA", pageLayout: LEVEL_5_PAGE_LAYOUT,
    sheets: sheetIds.map((sheetId, i) => ({ sheetId, attempt: 2, startsDay: i === 0, qr: { front: `front-${i}`, back: `back-${i}` } })),
  } });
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

  it("never prints a question of the page as its Solution", () => {
    for (const sheetId of REPEATED_OPENERS.filter(id => !id.includes("stories"))) for (const child of CHILDREN.slice(0, 12)) {
      const { source, items } = plan([sheetId], child);
      const sums = source.sheets[0].sheet.front.authoredExample!.equation.split(" and ").map(sum => sum.match(/\d+/g)!.map(Number));
      for (const { face } of items.filter(item => item.side === "front")) {
        const text = face.kind === "bracket" ? `${face.inside} ${face.outside}` : face.kind === "equation" ? face.tokens.map(token => "text" in token ? token.text : "").join(" ") : "";
        // A rewrite names its first fraction and its new bottom number; every other line names the numbers that it works with.
        const printed = [...text.matchAll(/(\d+)\s*\/\s*(\d+)\s*=\s*\/?\s*(\d+)/g)].map(match => match.slice(1).map(Number));
        const asked = printed.length ? printed : [text.match(/\d+/g)!.map(Number)];
        for (const sum of sums) for (const numbers of asked) {
          expect(printed.length ? [sum[0], sum[1], sum[3]] : sum.slice(0, numbers.length).sort()).not.toEqual(printed.length ? numbers : numbers.sort());
        }
      }
    }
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
