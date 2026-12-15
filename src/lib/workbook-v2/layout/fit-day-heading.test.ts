import { describe, expect, it } from "vitest";
import rawBook from "../fixtures/book.json";
import rawSnapshot from "../fixtures/snapshot.json";
import { planBook } from "../build/build-book";
import { fakeRenderer } from "../testing/fake-renderer";
import { fitDrawnDayHeadings } from "./fit-day-heading";
import { roleAdvanceWidth } from "./text-width";
import { PRINTED_ROLES } from "../type-roles";

const title = "Count each value in 3 -> 7 -> 11";

function sourcePages(topicTitle = title) {
  const snapshot = structuredClone(rawSnapshot);
  snapshot.topics[0].title = topicTitle;
  const book = { ...rawBook, sheets: rawBook.sheets.map(sheet => ({ ...sheet, startsDay: true })) };
  const plan = planBook({ snapshot, book });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return plan.pages;
}

describe("measured workbook day titles", () => {
  it("fits the full title once per measure and preserves everything else", async () => {
    const pages = sourcePages();
    const renderer = fakeRenderer({ report: ({ texts }) => {
      for (const item of texts) item.natural.w = item.text === title ? 218 : roleAdvanceWidth(item.text, PRINTED_ROLES.heading);
    } });
    const [front, back] = await fitDrawnDayHeadings(renderer, pages);
    expect(front.regions.find(region => region.role === "heading")?.ink.map(mark => mark.kind === "text" && mark.text))
      .toEqual([front.topicCode, "Count each value", "in 3 -> 7 -> 11"]);
    expect(front.regions.filter(region => region.role !== "heading")).toEqual(pages[0].regions.filter(region => region.role !== "heading"));
    expect(back).toBe(pages[1]);
    expect(renderer.drawn.report.map(group => group.length)).toEqual([1]);
  });

  it("uses the actual widths when the estimated split does not fit", async () => {
    const topicTitle = "Finding differences with whole numbers";
    const lines = ["Finding differences with", "whole numbers"];
    const pages = sourcePages(topicTitle);
    const renderer = fakeRenderer({ report: ({ texts }) => {
      for (const item of texts) item.natural.w = lines.includes(item.text) ? 210 : 240;
    } });
    const [front] = await fitDrawnDayHeadings(renderer, pages);
    expect(front.regions.find(region => region.role === "heading")?.ink.map(mark => mark.kind === "text" && mark.text))
      .toEqual([front.topicCode, ...lines]);
  });

  it("keeps the one-line header when the measured title fits", async () => {
    const pages = sourcePages();
    expect(await fitDrawnDayHeadings(fakeRenderer(), pages)).toBe(pages);
  });
});
