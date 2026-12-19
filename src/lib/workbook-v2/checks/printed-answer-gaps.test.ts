import { expect, it } from "vitest";
import type { PageModel } from "../contract";
import { printedAnswerGaps, type PrintedFace } from "./printed-answer-gaps";

it("subtracts the half stroke and ignores equals outside the answer row", () => {
  const rect = { x: 200, y: 100, w: 50, h: 30 };
  const model: Pick<PageModel, "regions"> = { regions: [{
    id: "answer-1", role: "answer", rect, item: "item-1", part: "answer",
    ink: [{ kind: "outline", color: "black", rect, width: 1 }],
  }] };
  const printed: PrintedFace = {
    page: 2, lines: [], outlines: [{ bounds: [200, 100, 250, 130], stroke: 1 }],
    equals: [{ x: 85, baseline: 113, advanceRight: 94.5 }, { x: 186, baseline: 113, advanceRight: 195.5 },
      { x: 186, baseline: 150, advanceRight: 196 }],
  };
  expect(printedAnswerGaps(model, printed)).toEqual([{ gap: 4, centerGap: 4.5, minimum: 4.8, question: undefined }]);
});
