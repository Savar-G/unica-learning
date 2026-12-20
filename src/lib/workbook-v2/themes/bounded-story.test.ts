import { expect, it } from "vitest";
import { tokenText } from "../contract";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { storyAnswerProblem } from "../checks/story-answers";
import invented from "../fixtures/snapshot-invented-topic.json";
import { LONG_RESPONSE_STORY_TEMPLATE } from "../layout/rational-story-place";

it("prints exact bounded quantities and independently reads the marked answers", () => {
  const unit = "[unit.length]";
  const phrase = (id: string, text: string) => ({
    id, tokens: text.split(" ").map(word => ["[start]", "[end]"].includes(word) ? { math: word } : { word }),
  });
  const bounds = {
    variable: "n",
    lower: { expression: { slot: "start" }, inclusive: false },
    upper: { expression: { slot: "end" }, inclusive: true },
  };
  const base = {
    unit, scenarioKind: "pour", difficulty: 1,
    slots: { start: { min: 3, max: 3 }, end: { min: 7, max: 7 } },
    phrasings: [
      phrase("first", "The cable is longer than [start] [units.length] and at most [end] [units.length]. Give the lengths."),
      phrase("second", "The cable is no longer than [end] [units.length] and longer than [start] [units.length]. Give the lengths."),
    ],
  };
  const questions = [
    { ...base, id: "continuous", solver: { bounded: { ...bounds, answer: "exact-range" } } },
    { ...base, id: "discrete", solver: { bounded: { ...bounds, answer: "whole-number-set" } } },
  ];
  const side = (id: string) => ({
    template: LONG_RESPONSE_STORY_TEMPLATE, instruction: "Read the cable problem.",
    rows: [{ id, shape: "story", items: 1, limits: { questions: [id] } }],
  });
  const snapshot = {
    format: 1, id: "bounds", level: { id: "sample", name: "1" }, defaultRegion: invented.defaultRegion,
    regionPacks: invented.regionPacks,
    scenarios: invented.scenarios.filter(s => s.kind === "pour").map(s => ({ ...s, quantityLimits: base.slots })),
    questions,
    topics: [{ id: "bounds", code: "1-1", title: "Bounds", sheets: ["sheet"] }],
    sheets: [{ id: "sheet", firstPage: 1, front: side("continuous"), back: side("discrete") }],
  };
  const book = { bookId: "book", childId: "child", sheets: [{ sheetId: "sheet", attempt: 1, qr: { front: "front", back: "back" } }] };
  const model = planBook({ snapshot, book });
  if (!model.ok) throw new Error(model.problems.join("\n"));
  const [range, list] = model.items.map(item => item.answer.parts[0]);
  expect(range).toMatchObject({ quantityFormat: "exact-range", value: "3<n<=7", unit: "centimetres" });
  expect(list).toMatchObject({ quantityFormat: "whole-number-set", value: "4, 5, 6, 7", unit: "centimetres" });
  expect(matchAnswer("n > 3 and n ≤ 7", range)?.result).toBe("right");
  expect(matchAnswer("3 ≤ n ≤ 7", range)?.result).toBe("wrong");
  expect(matchAnswer("7, 5, 6, 4", list)?.result).toBe("right");
  for (const wrong of ["4, 4, 5, 6, 7", "4, 6, 7", "4, 5, 6, 7, 8", "none"]) {
    expect(matchAnswer(wrong, list)?.result).toBe("wrong");
  }
  for (const [index, item] of model.items.entries()) {
    const regions = model.pages[index].regions.filter(region => region.item === item.id);
    expect(storyAnswerProblem(item, regions)).toBeNull();
    const flow = regions.flatMap(region => region.ink).find(mark => mark.kind === "flow");
    const changed = flow?.tokens.find(token => tokenText(token) === "3");
    if (!changed) throw new Error("The interval endpoint was not printed.");
    changed.pieces[0] = "2";
    expect(storyAnswerProblem(item, regions)).toContain("the text prints the numbers");
  }
});
