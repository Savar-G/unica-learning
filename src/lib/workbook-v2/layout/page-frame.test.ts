import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { checkPage } from "../checks/page-rules";
import rawBook from "../fixtures/book.json";
import rawSnapshot from "../fixtures/snapshot.json";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { PRINTED_ROLES } from "../type-roles";
import { fitDrawnDayHeadings } from "./fit-day-heading";
import { bestDayTitleSplit, dayTitleLines, frame, headingTexts } from "./page-frame";
import { roleAdvanceWidth } from "./text-width";

interface Topic { code: string; title: string }

const levelDocs = new URL("../../../../docs/workbook-v2-levels/", import.meta.url);
const publishedTopics = readdirSync(levelDocs)
  .filter(name => /^level-\d+$/.test(name) && existsSync(new URL(`${name}/topic-map.json`, levelDocs)))
  .flatMap(name => (JSON.parse(readFileSync(new URL(`${name}/topic-map.json`, levelDocs), "utf8")) as { topics: Topic[] }).topics);
const width = (line: string) => roleAdvanceWidth(line, PRINTED_ROLES.heading);
const roomFor = (code: string) => headingTexts(frame("front").heading, code, true).title.w;
const multipleWords = (line: string) => line.includes(" ");
function endsMidPhrase(line: string): boolean {
  const last = line.toLowerCase().split(" ").at(-1) ?? "";
  return ["and", "by", "for", "in", "of", "or", "the", "to", "with"].includes(last) || /^\d+$/.test(last) || last.endsWith("-");
}
const difference = ([first, second]: readonly string[]) => Math.abs(width(first) - width(second));

function fittingSplits(title: string, room: number): string[][] {
  return [...title.matchAll(/ /g)]
    .map(({ index }) => [title.slice(0, index), title.slice(index + 1)])
    .filter(lines => lines.every(line => width(line) <= room));
}

const namedTitles: readonly (readonly [string, string, readonly [string, string]])[] = [
  ["3-1", "Adding and subtracting warm-up", ["Adding and subtracting", "warm-up"]],
  ["3-6", "Multiply 2 digits by 1 digit: first carries", ["Multiply 2 digits", "by 1 digit: first carries"]],
  ["3-11", "Multiplying 3 and 4 digits by 1 digit", ["Multiplying 3 and 4 digits", "by 1 digit"]],
  ["3-17", "Long division: 2 digits by 1 digit", ["Long division:", "2 digits by 1 digit"]],
  ["3-17", "Long division:  2 digits by 1 digit", ["Long division:", "2 digits by 1 digit"]],
  ["3-19", "Long division: 3 digits by 1 digit", ["Long division:", "3 digits by 1 digit"]],
  ["4-15", "Long division with 3- and 4-digit answers", ["Long division", "with 3- and 4-digit answers"]],
];

describe("day-start title breaks", () => {
  it("checks every public curriculum topic for a fitting, readable and balanced split", () => {
    expect(publishedTopics).toHaveLength(200);
    for (const { code, title } of publishedTopics) {
      const room = roomFor(code);
      const fitting = fittingSplits(title, room);
      const chosen = bestDayTitleSplit(title, room);
      const label = `${code} ${title}`;
      if (!fitting.length) {
        expect(chosen, label).toBeNull();
        continue;
      }
      expect(fitting, label).toContainEqual(chosen);
      if (!chosen) continue;

      const readable = fitting.filter(lines => lines.every(multipleWords) && !endsMidPhrase(lines[0]));
      const cleanStart = fitting.filter(([first]) => multipleWords(first) && !endsMidPhrase(first));
      const completeStart = fitting.filter(([first]) => multipleWords(first));
      const eligible = [readable, cleanStart, completeStart, fitting].find(splits => splits.length)!;
      expect(eligible, label).toContainEqual(chosen);
      expect(difference(chosen), label).toBeCloseTo(Math.min(...eligible.map(difference)), 8);
    }
  });

  it("keeps the full approved 7-20 title beside the time log", () => {
    const title = "Linear equations with fractional and decimal coefficients";
    const heading = headingTexts(frame("front").heading, "7-20", true, title);
    expect(bestDayTitleSplit(title, heading.title.w)).toEqual([
      "Linear equations with fractional", "and decimal coefficients",
    ]);
  });

  it.each(namedTitles)("chooses the break for %s, %s", (code, title, expected) => {
    expect(bestDayTitleSplit(title, roomFor(code))).toEqual(expected);
  });

  it.skipIf(skipTypstTests())("keeps the named phrases together at their actual printed widths", async () => {
    const plans = namedTitles.map(([code, title]) => {
      const snapshot = structuredClone(rawSnapshot);
      snapshot.level.name = code.split("-")[0];
      Object.assign(snapshot.topics[0], { code, title });
      const book = { ...rawBook, sheets: rawBook.sheets.map(sheet => ({ ...sheet, startsDay: true })) };
      const plan = planBook({ snapshot, book });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return plan;
    });
    const fitted = await fitDrawnDayHeadings(await openRenderer(testAssets()), plans.map(plan => plan.pages[0]));
    fitted.forEach((page, i) => {
      const lines = page.regions.find(region => region.role === "heading")?.ink.slice(1);
      expect(lines?.map(ink => ink.kind === "text" ? ink.text : null), page.topicCode).toEqual(namedTitles[i][2]);
      expect(checkPage(page, plans[i].items), namedTitles[i][1]).toEqual([]);
    });
  });

  it("uses a fitting split even when every break ends the first line with a linking word", () => {
    const title = "Finding missing sides with the Pythagorean theorem";
    expect(dayTitleLines(title, roomFor("9-18"))).toEqual(["Finding missing sides with", "the Pythagorean theorem"]);
  });
});
