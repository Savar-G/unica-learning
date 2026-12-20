import { expect, it } from "vitest";
import { readV2Region } from "@/lib/scan-marking-v2";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { checkLevel } from "@/lib/workbook-v2/checks/level-check";
import { SYSTEM_COMPARISON } from "@/lib/workbook-v2/contract";
import { linearSystem } from "@/lib/workbook-v2/shapes/linear-system";

const equations = ["2x+2y=-2", "x-y+z=-5", "2y+z=6"];
const guide = "adjust-triple-both";
const rows = [
  ...equations,
  "Then change equation (1): 3x+2y=-2",
  "A x=□A y=□",
  "A z=□B x=□",
  "B y=□B z=□",
];

it("draws one comparison with six separately marked answers", () => {
  const side = {
    template: SYSTEM_COMPARISON,
    fullAdvanceClearance: true,
    instruction: "Solve the original system (A), then the changed system (B).",
    rows: [{ id: "compare", shape: linearSystem.id, items: 1, limits: { systems: [equations], guide } }],
  };
  const plan = planBook({
    snapshot: { format: 1, id: "comparison-sample", level: { id: "level-8", name: "8" },
      topics: [{ id: "comparison", code: "8-1", title: "Compare systems", sheets: ["comparison-sheet"] }],
      sheets: [{ id: "comparison-sheet", firstPage: 1, front: side, back: { ...side, rows: [{ ...side.rows[0], id: "compare-back" }] } }] },
    book: { bookId: "comparison-book", childId: "comparison-child",
      sheets: [{ sheetId: "comparison-sheet", attempt: 1, qr: { front: "comparison-front", back: "comparison-back" } }] },
  });
  if (!plan.ok) throw new Error(plan.problems.join("\n"));
  expect(checkLevel({ ...plan.source, pages: plan.pages, items: plan.items, book: "part" })).toEqual([]);
  const page = plan.pages[0];
  const boxes = page.regions.filter(region => region.role === "answer");
  const expected = ["-3 1/2", "2 1/2", "1", "-2 6/11", "2 9/11", "4/11"];
  expect(plan.items[0].answer.parts.map(part => part.value)).toEqual(expected);
  expect(boxes.map(box => box.part)).toEqual(["before-x", "before-y", "before-z", "after-x", "after-y", "after-z"]);
  for (const [i, part] of plan.items[0].answer.parts.entries()) {
    const { x, y, w, h } = boxes[i].rect;
    const box = { x, y, width: w, height: h };
    const mark = (text: string) => readV2Region({ id: part.name, kind: "v2-answer", part, box, printedReach: box },
      { state: "written", issue: null }, text, null).result;
    expect(mark(part.name.slice(-1) + " = " + expected[i])).toBe("right");
    expect(mark("0")).toBe("wrong");
  }
});

it("refuses a comparison that prints a different change or omits the first result", () => {
  expect(linearSystem.solveAgain(rows)?.answer.parts).toHaveLength(6);
  expect(linearSystem.solveAgain(rows.map(line => line.replace("3x+2y", "4x+2y")))).toBeNull();
  expect(linearSystem.solveAgain(rows.filter((_, i) => i !== 4))).toBeNull();
});
