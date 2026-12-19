import { expect, it } from "vitest";
import type { PageModel } from "../../contract";
import { printedAnswerGaps } from "./print";

const model: PageModel = {
  id: "test", sheetId: "test-s02", side: "front", page: 2, attempt: 1, levelName: "6", topicCode: "6-11",
  topicTitle: "Combining two grouped fractions", instruction: "Calculate as shown.", template: "synthetic", qr: "",
  size: { w: 612, h: 792 }, captures: [],
  regions: [{ role: "answer", id: "answer-1", item: "item-1", part: "answer", rect: { x: 200, y: 100, w: 50, h: 30 },
    ink: [{ kind: "outline", rect: { x: 200, y: 100, w: 50, h: 30 }, color: "#111", width: 1 }] }],
};

it("subtracts the half stroke and ignores equals outside the answer row", () => {
  const printed = { page: 2, lines: [], outlines: [{ bounds: [200, 100, 250, 130] as [number, number, number, number], stroke: 1 }],
    equals: [{ x: 186, baseline: 113, advanceRight: 195.5 }, { x: 186, baseline: 150, advanceRight: 196 }] };
  expect(printedAnswerGaps(model, printed)).toEqual([{ gap: 4, centerGap: 4.5, minimum: 4.8, question: undefined }]);
});
