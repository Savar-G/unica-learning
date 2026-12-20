import { describe, expect, it } from "vitest";
import { readV2Region, validV2AnswerParts, v2ItemResult } from "@/lib/scan-marking-v2";
import { v2MarkingRegions } from "@/lib/scan-marking-regions";
import { request } from "@/lib/scan-marking-request";
import { itemAnswer } from "@/lib/workbook-v2-publish/contract-writer";
import { answerProblem } from "../workbook-v2/checks/answer-form";
import { printedAnswerProblem } from "../workbook-v2/checks/printed-answers";
import { answerLine, PROOF_SHAPE, type Answer, type BookItem, type Ink, type Region } from "../workbook-v2/contract";
import { shapeLibrary, SHAPES, type Shape } from "../workbook-v2/shapes";

const options = [{ id: "expand", label: "Expand the product" }, { id: "add", label: "Add the sides" }];
const answer: Answer = { parts: [
  { name: "blank-1", kind: "proof-expression", value: "a²+2ab+b²" },
  { name: "blank-2", kind: "proof-equation", value: "(a+b)^2=a²+2ab+b²" },
  { name: "blank-3", kind: "proof-reason", value: "expand", options },
] };
const item: BookItem = {
  id: "synthetic-proof", shape: PROOF_SHAPE, shapeVersion: 1, sheetId: "fixture", rowId: "proof", side: "front", number: 1,
  question: { letters: ["a", "b"] }, face: { kind: "fields", prompt: "Complete the identity", rows: [
    { label: "Expand (a+b)^2", blank: "blank-1" }, { label: "Write the equation", blank: "blank-2" }, { label: "Why?", blank: "blank-3" },
  ] }, answer, steps: [{ text: answerLine(answer), marks: [] }], difficulty: 1,
};

const text = (value: string, x: number, y: number, w: number): Ink =>
  ({ kind: "text", text: value, rect: { x, y, w, h: 10 }, role: "body-large", align: "left" });
const outline = (x: number, y: number): Ink => ({ kind: "outline", rect: { x, y, w: 10, h: 10 }, color: "black", width: 1 });
const region = (role: "question" | "answer", part: string | null, x: number, y: number, w: number, h: number, ink: Ink[] = []): Region =>
  ({ id: part ?? role, role, item: item.id, part, rect: { x, y, w, h }, ink });
const regions = [
  region("question", null, 0, 0, 300, 100, [
    text("Expand (a+b)^2: ", 0, 0, 100), text("Write the equation: ", 0, 20, 100), text("Why? ", 0, 40, 70),
    outline(80, 40), text("Expand the product", 95, 40, 95), outline(195, 40), text("Add the sides", 210, 40, 80),
  ]),
  region("answer", "blank-1", 105, 0, 190, 10),
  region("answer", "blank-2", 105, 20, 190, 10),
  region("answer", "blank-3", 78, 40, 218, 10),
];

const proof: Shape = {
  ...SHAPES.get("alg.polynomial")!,
  id: PROOF_SHAPE, version: 1, answerKind: "proof-steps",
  solveAgain(rows) {
    const source = /^Expand \(([a-z])\+([a-z])\)\^2: □$/.exec(rows[0]);
    if (!source || rows[1] !== "Write the equation: □" || !rows[2]?.startsWith("Why? ") || rows.length !== 3) return null;
    const [a, b] = source.slice(1);
    const labels: string[] = JSON.parse(rows[2].slice(5));
    const expanded = `${a}²+2${a}${b}+${b}²`;
    return { question: { letters: [a, b] }, answer: { parts: [
      { name: "blank-1", kind: "proof-expression", value: expanded },
      { name: "blank-2", kind: "proof-equation", value: `(${a}+${b})^2=${expanded}` },
      { name: "blank-3", kind: "proof-reason", value: "expand", options: labels.map(label => ({ label, id: label === "Expand the product" ? "expand" : "add" })) },
    ] } };
  },
};
const shapes = shapeLibrary([proof]);

function replay(bookItem = item) {
  const saved = JSON.parse(JSON.stringify(itemAnswer(bookItem, 1, 1, "fixture", "fixture")));
  expect(answerProblem({ parts: saved.parts }, saved.answerKind)).toBeNull();
  const printed = regions.slice(1).map(({ part, rect }, i) => ({
    id: part!, kind: i === 2 ? "choice" as const : "box" as const,
    box: { x: rect.x, y: rect.y, width: rect.w, height: rect.h },
  }));
  const q = { regions: printed, printed: { regions: printed, box: { x: 0, y: 0, width: 300, height: 100 } } };
  const key = { shape: saved.shape, answer_kind: saved.answerKind, parts: saved.parts, answer_value: saved.answerValue,
    accepted_forms: saved.acceptedForms, unit: saved.unit };
  expect(validV2AnswerParts(q, key)).toBe(true);
  expect(validV2AnswerParts(q, { ...key, shape: "alg.polynomial" })).toBe(false);
  expect(validV2AnswerParts({ ...q, regions: [
    { ...printed[0], box: printed[1].box }, { ...printed[1], box: printed[0].box }, printed[2],
  ] }, key)).toBe(false);
  const capture = v2MarkingRegions({ ...q, package: null, v2: {
    itemId: saved.itemId, parts: saved.parts, snapshotId: saved.snapshotId, sheetId: saved.sheetId, attempt: saved.attempt,
  } });
  return capture.flatMap(region => region.kind === "v2-answer" ? [region] : []);
}

describe("Level 9 proof replay", () => {
  it("reconstructs the question and independently solves the printed steps and choices", () => {
    expect(printedAnswerProblem(item, regions, shapes)).toBeNull();
    const moved = structuredClone(regions);
    [moved[1].part, moved[2].part] = [moved[2].part, moved[1].part];
    expect(printedAnswerProblem(item, moved, shapes)).not.toBeNull();
    const changed = structuredClone(regions);
    changed[0].ink[0] = text("Expand (a+c)^2: ", 0, 0, 100);
    expect(printedAnswerProblem(item, changed, shapes)?.problem).toContain("another");
    const broken = structuredClone(regions);
    broken[0].ink[3] = outline(78, 65);
    expect(printedAnswerProblem(item, broken, shapes)).not.toBeNull();
  });

  it.each([
    ["a²+2ab+b²", "(a+b)^2=a²+2ab+b²", "Expand the product", "right"],
    ["b^2+2ba+a^2", "b²+a²+2ba=(b+a)^2", "Expand the product", "right"],
    ["a²+b²", "(a+b)^2=a²+2ab+b²", "Expand the product", "wrong"],
    ["a²+2ab+b²", "(a+b)^2=a²-2ab+b²", "Expand the product", "wrong"],
    ["a²+2ab+b²", "a²+b²=a²+b²", "Expand the product", "wrong"],
    ["a²+2ab+b²", "a²=a²=a²", "Expand the product", null],
    ["a²+2ab+b²", "(a+b)^2=a²+2ab+b²", "Add the sides", "wrong"],
    ["a²+2ab+b²", "(a+b)^2=a²+2ab+b²", "expand", null],
    ["a²+2ab+b²", "(a+b)^2=a²+2ab+b²", "Expand the product, Add the sides", null],
  ] as const)("marks %s / %s / %s as %s", (expression, equation, reason, result) => {
    const capture = replay();
    expect(capture).toHaveLength(3);
    const readings = capture.map((region, i) => readV2Region(region, { state: "written", issue: null }, [expression, equation, reason][i], null));
    const parts = capture.map(region => region.part);
    expect(v2ItemResult(parts, readings)).toBe(result);
    expect(v2ItemResult(parts, [...readings].reverse())).toBeNull();
  });

  it("requests visible labels in print order and records the same stable choice ID after reordering", () => {
    const reordered = { ...item, answer: { parts: [...answer.parts.slice(0, 2), { ...answer.parts[2], options: [...options].reverse() }] } };
    const [reason] = replay(reordered).slice(2);
    const metadata = request(new Uint8Array(), [{ ...reason, item: "q", region: "r" }]).content[0];
    expect(metadata.type === "text" && JSON.parse(metadata.text).items[0]).toMatchObject({
      kind: "choice", mark: "tick", choices: ["Add the sides", "Expand the product"],
    });
    expect(readV2Region(reason, { state: "written", issue: null }, "Expand the product", null)).toMatchObject({ value: "expand", result: "right" });
    expect(readV2Region(reason, { state: "blank", issue: null }, "", null)).toMatchObject({ result: "blank" });
    expect(readV2Region(reason, { state: "uncertain", issue: "multiple-marks" }, null, "multiple-marks")).toMatchObject({ result: null, issue: "multiple-marks" });
  });
});
