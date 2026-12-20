import { expect, it } from "vitest";
import type { Ink, Region } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { printedMathPages } from "../layout/printed-maths";
import { goodPages } from "../testing/sample";
import { levelEightClearance, levelEightMathStyle } from "./level-eight-style";

it("rejects plain item math even if the face has no Solution", () => {
  const [page] = goodPages();
  const rect = { x: 112.5, y: 114, w: 410, h: 21 };
  const question: Region = { id: "question-1", role: "question", rect, item: null, part: null,
    ink: [{ kind: "text", role: PRINTED_ROLES.tokens, align: "left", rect, text: "(3x+1)(x+3)=3x²+mx+3" }] };
  const example = { ...page, regions: [question], printSymbols: true as const, mathStyle: "stix" as const };
  expect(levelEightMathStyle(example)).toHaveLength(1);
  expect(levelEightMathStyle(printedMathPages([example])[0])).toEqual([]);
});

it("requires one instruction line and four points below the last Solution line", () => {
  const [page] = goodPages();
  const instruction = { x: 112.5, y: 67.5, w: 441, h: 14 };
  const panel = { ...instruction, y: 96, h: 130 };
  const line = (y: number): Ink => ({
    kind: "text", role: PRINTED_ROLES.exampleStep, align: "left", text: "Add the terms.", rect: { ...instruction, y },
  });
  const box: Ink = { kind: "outline", color: "black", width: 0.6, rect: panel };
  const regions = (y: number, wrap = false): Region[] => [
    { id: "instruction", role: "instruction", rect: instruction, item: null, part: null,
      ink: wrap ? [line(67.5), line(81.5)] : [line(67.5)] },
    { id: "example", role: "example", rect: panel, item: null, part: null, ink: [box, line(y)] },
  ];
  const sample = { ...page, instruction: "Collect like terms." };
  expect(levelEightClearance({ ...sample, regions: regions(208) })).toEqual([]);
  expect(levelEightClearance({ ...sample, regions: regions(209) })).toEqual([expect.stringContaining("3.00 pt")]);
  expect(levelEightClearance({ ...sample, regions: regions(208, true) })).toEqual([expect.stringContaining("2 lines")]);
});
