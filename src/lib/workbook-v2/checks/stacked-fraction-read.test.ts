import { describe, expect, it } from "vitest";
import { PRINT_RULES, type BookItem, type Ink, type Rect, type Region } from "../contract";
import { buildPages } from "../layout/build-pages";
import { GUIDED_FRACTION_TEMPLATE, guidedFractions } from "../layout/guided-fraction";
import { SHAPES } from "../shapes";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import { checkPrintedAnswers, printedAnswerProblem } from "./printed-answers";

const shape = SHAPES.get("frac.add-both-guided")!;
const originalRows = ["2/7+5/14=", "□/14+□/14=□"];
const source = shape.solveAgain(originalRows)!;
const item: BookItem = {
  id: "synthetic/1/front/1", sheetId: "synthetic", rowId: "row", side: "front", number: 1,
  shape: shape.id, shapeVersion: shape.version, face: shape.face(source.question),
  question: source.question, answer: source.answer, steps: shape.steps(source.question),
  difficulty: shape.difficulty(source.question),
};
const baseline = 140;
const role = PRINTED_ROLES.tokens;
const region = (id: string, rect: Rect, role: Region["role"], ink: Ink[] = [], part: string | null = null): Region => (
  { id, rect, role, item: item.id, part, ink }
);
const text = (value: string, x: number, y: number, w = 18, h = 13.5): Ink => ({
  kind: "text", text: value, rect: { x, y: y - TYPE_ROLES[role].size * 0.355 - h / 2, w, h }, role, align: "center",
});
const fraction = (numerator: string, denominator: string, x: number): Ink[] => [
  text(numerator, x, baseline - 5),
  { kind: "fill", rect: { x, y: baseline - PRINT_RULES.line.height / 2, w: 18, h: PRINT_RULES.line.height }, color: "black" },
  text(denominator, x, baseline + 15),
];
const answer = (n: number, box: Rect) => region(`answer-${n}`, box, "answer", [], `blank-${n}`);
const numerator = (n: number, x: number) => answer(n, { x, y: baseline - 34, w: 42, h: 34 });
const question = (denominator = "14", offset = 0, operator = "+") => [
  region("label", { x: 60, y: 133, w: 14, h: 18 }, "label", [text("(1)", 60, baseline + 4, 14, 18)]),
  region("question", { x: 78, y: 90, w: 320, h: 100 }, "question", [
    ...fraction("2", "7", 82), text("+", 104, baseline + 5),
    ...fraction("5", "14", 126), text("=", 148, baseline + 5),
    text(denominator, 170, baseline + 15 + offset, 42), text(operator, 216, baseline + 5),
    text("14", 238, baseline + 15, 42), text("=", 284, baseline + 5),
  ]),
  numerator(1, 170), numerator(2, 238), answer(3, { x: 310, y: baseline - 31, w: 86.4, h: 62 }),
];

describe("independent read of a compact stacked fraction equation", () => {
  it("checks the denominator placement in a generated guided fraction page", () => {
    const side = { template: guidedFractions, instruction: "Add the fractions.", rows: [] };
    const back = { ...item, id: "synthetic/1/back/1", side: "back" as const };
    const items = [item, back];
    const built = buildPages([{
      sheet: { id: item.sheetId, topic: { id: "sums", code: "5-4", title: "Adding fractions" }, firstPage: 1, front: side, back: side },
      levelName: "5", attempt: 1, items, qr: { front: "guided-front", back: "guided-back" },
    }]);
    if (!built.ok) throw new Error(built.problems.join("\n"));
    expect(built.pages.map(page => page.template)).toEqual([GUIDED_FRACTION_TEMPLATE, GUIDED_FRACTION_TEMPLATE]);
    expect(checkPrintedAnswers(built.pages, items, SHAPES)).toEqual([]);

    const shifted = structuredClone(built.pages);
    const question = shifted[0].regions.find(({ item: id, role }) => id === item.id && role === "question");
    const guide = question?.ink.find(mark => mark.kind === "text" && mark.text === "/14");
    if (!guide || guide.kind !== "text") throw new Error("the generator did not draw a denominator guide");
    guide.rect.x += 2;
    expect(checkPrintedAnswers(shifted, items, SHAPES)).toEqual([
      expect.stringContaining("front side, question 1 (): the printed question cannot be read"),
    ]);
  });

  it("re-solves two numerator boxes and the final answer on the same physical line", () => {
    expect(printedAnswerProblem(item, question(), SHAPES)).toBeNull();
    expect(shape.solveAgain(originalRows)?.answer.parts.map(part => part.value)).toEqual(["4", "5", "9/14"]);
  });

  it("refuses a wrong denominator, displaced denominator, wrong operator, and missing numerator area", () => {
    const broken = [question("15"), question("14", 8), question("14", 0, "-"), question().filter(r => r.part !== "blank-2")];
    for (const regions of broken) expect(printedAnswerProblem(item, regions, SHAPES)?.problem).toContain("cannot be read");
  });
});
