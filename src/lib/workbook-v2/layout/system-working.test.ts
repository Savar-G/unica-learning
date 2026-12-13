import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { checkPage } from "../checks/page-rules";
import { PRINT_RULES, WORKED_SYSTEMS } from "../contract";
import { openRenderer } from "../render/typst";
import { fourEquations, threeEquations } from "../testing/registrations/system-linear";
import { skipTypstTests, testAssets } from "../testing/typst";
import { WORKSHEET_EQUALS_RIGHT_BEARING } from "./worksheet-math-ink";

const side = (id: string, equations: string[]) => ({
  template: WORKED_SYSTEMS,
  instruction: "Solve the system. Show your working.",
  rows: [{ id, shape: "system.linear", items: 1, limits: { systems: [equations] } }],
});
const snapshot = {
  format: 1, id: "system-practice", level: { id: "practice-level", name: "8" },
  topics: [{ id: "system-topic", code: "8-8", title: "Three and four unknowns", sheets: ["systems"] }],
  sheets: [{ id: "systems", firstPage: 141, front: side("three", threeEquations), back: side("four", fourEquations) }],
};
const plan = () => planBook({ snapshot, book: {
  bookId: "system-book", childId: "test-child",
  sheets: [{ sheetId: "systems", attempt: 1, qr: { front: "front", back: "back" } }],
} });

describe("systems with labelled answer boxes", () => {
  it("marks separate variables and keeps every reach above the working area", () => {
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.items.map(item => item.answer.parts.map(part => part.value))).toEqual([["3", "1", "2"], ["1", "2", "3", "4"]]);
    for (const page of result.pages) {
      const item = result.items.find(item => item.side === page.side)!;
      expect(checkPage(page, [item])).toEqual([]);
      const reaches = page.regions.filter(region => region.role === "reach");
      expect(reaches.map(region => region.part)).toEqual(item.answer.parts.map(part => part.name));
      const work = page.regions.find(region => region.role === "work")!;
      for (const reach of reaches) {
        const part = item.answer.parts.find(part => part.name === reach.part)!;
        expect(matchAnswer(part.value, part)?.result).toBe("right");
        expect(matchAnswer(`${part.name} = ${part.value}`, part)?.result).toBe("right");
        expect(matchAnswer("0", part)?.result).toBe("wrong");
        expect(matchAnswer(`q = ${part.value}`, part)).toBeNull();
        expect(work.rect.y).toBeGreaterThan(reach.rect.y + reach.rect.h);
      }
      expect(work.rect.y + work.rect.h).toBeCloseTo(700);
    }
    expect(matchAnswer("z = 4/2", result.items[0].answer.parts[2])?.note).toBe("whole");
    expect(matchAnswer("z = 2/4", { name: "z", kind: "fraction", value: "1/2" })?.note).toBe("reduce");
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("draws the variable labels at the optical gap and reads back the system", async () => {
    const renderer = await openRenderer(testAssets());
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages) {
      const { texts } = await renderer.report([page]);
      for (const region of page.regions.filter(region => region.role === "answer")) {
        const printed = texts.find(mark => mark.text === `${region.part}=`)!;
        expect(region.rect.x - PRINT_RULES.answer.outline / 2 - (printed.end.x - WORKSHEET_EQUALS_RIGHT_BEARING)).toBeCloseTo(4, 2);
      }
    }
    const strict = await checkBank(snapshot, renderer, { seeds: 2, requireFullPage: true });
    expect(strict.problems).toEqual([]);
    expect(strict.coverageFindings).toEqual([]);
  });
});
