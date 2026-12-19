import { describe, expect, it } from "vitest";
import rawBook from "../fixtures/book.json";
import rawSnapshot from "../fixtures/snapshot.json";
import { planBook } from "../build/build-book";
import { fakeRenderer } from "../testing/fake-renderer";
import { fitDrawnDayHeadings } from "./fit-day-heading";
import { roleAdvanceWidth } from "./text-width";
import { PRINTED_ROLES } from "../type-roles";
import { titleBodyOffset } from "./title-clearance";
import { titleInstructionGaps } from "../checks/title-instruction-gap";
import { placeTexts } from "../checks/texts";
import { placeProblems } from "../checks/level-check";

const title = "Count each value in 3 -> 7 -> 11";

function sourcePlan(topicTitle = title) {
  const snapshot = structuredClone(rawSnapshot);
  snapshot.topics[0].title = topicTitle;
  const book = { ...rawBook, sheets: rawBook.sheets.map(sheet => ({ ...sheet, startsDay: true })) };
  const plan = planBook({ snapshot, book });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  return plan;
}

const sourcePages = (topicTitle = title) => sourcePlan(topicTitle).pages;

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

  it("moves only the body when a measured title changes from one line to two", async () => {
    const plan = sourcePlan();
    const [source] = plan.pages;
    const front = { ...source, preserveTitleGap: true as const };
    const renderer = fakeRenderer({ report: ({ texts }) => {
      for (const item of texts) item.natural.w = item.text === title ? 218 : roleAdvanceWidth(item.text, PRINTED_ROLES.heading);
    } });
    const [wrapped] = await fitDrawnDayHeadings(renderer, [front]);
    const offset = titleBodyOffset(wrapped.regions.find(region => region.role === "heading"));
    expect(offset).toBeCloseTo(9.1475);
    expect(wrapped.captures).toEqual(front.captures);
    for (const original of front.regions.filter(region => region.role !== "heading")) {
      const updated = wrapped.regions.find(region => region.id === original.id)!;
      const fixed = ["capture", "qr", "footer", "scan-mark"].includes(original.role);
      expect(updated.rect.y).toBeCloseTo(original.rect.y + (fixed ? 0 : offset));
    }
    const crowded = { ...wrapped, regions: wrapped.regions.map(region =>
      region.role === "instruction" ? front.regions.find(original => original.role === "instruction")! : region) };
    const { template, note, method } = plan.source.sheets[0].sheet.front;
    const own = plan.items.filter(item => item.side === "front");
    expect(placeProblems(wrapped, { ...template, preserveTitleGap: true }, own, note, method)).toEqual([]);
    const cases = [wrapped, crowded];
    const measured = titleInstructionGaps(cases, placeTexts(cases, (await fakeRenderer().report(cases)).texts));
    expect(measured[0].measured).toBeGreaterThanOrEqual(measured[0].minimum!);
    expect(measured[1].measured).toBeLessThan(measured[1].minimum!);
    expect(measured[0].measured! - measured[1].measured!).toBeCloseTo(offset);
  });
});
