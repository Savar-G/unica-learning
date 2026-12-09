import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRINTED_ROLES } from "../type-roles";
import { bestDayTitleSplit, dayTitleLines, frame, headingTexts } from "./page-frame";
import { roleAdvanceWidth } from "./text-width";

interface Topic { code: string; title: string }

const levelDocs = new URL("../../../../docs/workbook-v2-levels/", import.meta.url);
const publishedTopics = readdirSync(levelDocs)
  .filter(name => /^level-\d+$/.test(name))
  .flatMap(name => (JSON.parse(readFileSync(new URL(`${name}/topic-map.json`, levelDocs), "utf8")) as { topics: Topic[] }).topics);
const width = (line: string) => roleAdvanceWidth(line, PRINTED_ROLES.heading);
const roomFor = (code: string) => headingTexts(frame("front").heading, code, true).title.w;
const multipleWords = (line: string) => line.includes(" ");
const endsInLinkWord = (line: string) => ["and", "by", "for", "in", "of", "or", "the", "to", "with"]
  .includes(line.toLowerCase().split(" ").at(-1) ?? "");
const difference = ([first, second]: readonly string[]) => Math.abs(width(first) - width(second));

function fittingSplits(title: string, room: number): string[][] {
  return [...title.matchAll(/ /g)]
    .map(({ index }) => [title.slice(0, index), title.slice(index + 1)])
    .filter(lines => lines.every(line => width(line) <= room));
}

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

      const readable = fitting.filter(lines => lines.every(multipleWords) && !endsInLinkWord(lines[0]));
      const cleanStart = fitting.filter(([first]) => multipleWords(first) && !endsInLinkWord(first));
      const completeStart = fitting.filter(([first]) => multipleWords(first));
      const eligible = [readable, cleanStart, completeStart, fitting].find(splits => splits.length)!;
      expect(eligible, label).toContainEqual(chosen);
      expect(difference(chosen), label).toBeCloseTo(Math.min(...eligible.map(difference)), 8);
    }
  });

  it.each([
    ["3-1", "Adding and subtracting warm-up", ["Adding and subtracting", "warm-up"]],
    ["3-17", "Long division: 2 digits by 1 digit", ["Long division: 2", "digits by 1 digit"]],
    ["3-19", "Long division: 3 digits by 1 digit", ["Long division: 3", "digits by 1 digit"]],
  ])("chooses the break for %s, %s", (code, title, expected) => {
    expect(bestDayTitleSplit(title, roomFor(code))).toEqual(expected);
  });

  it("uses a fitting split even when every break ends the first line with a linking word", () => {
    const title = "Finding missing sides with the Pythagorean theorem";
    expect(dayTitleLines(title, roomFor("9-18"))).toEqual(["Finding missing sides with", "the Pythagorean theorem"]);
  });
});
