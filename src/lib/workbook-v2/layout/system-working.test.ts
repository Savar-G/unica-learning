import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { buildBook, PART_OF_BOOK, planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { checkPage } from "../checks/page-rules";
import { PRINT_RULES, SYSTEM_EXAMPLE, SYSTEM_REVIEW, WORKED_SYSTEMS } from "../contract";
import { questionRows } from "../checks/printed-answers";
import { openRenderer } from "../render/typst";
import { linearSystem, workedLinearSystemSteps } from "../shapes/linear-system";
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

const guidedSystems = [
  ["6x+3y=48", "2x+3y=24"],
  ["7x+4y=33", "3x+4y=21"],
  ["5x+y=29", "2x+y=14"],
  ["4x+2y=22", "x+2y=10"],
];
const guidedRow = (id: string, guide: string, items: number) => ({
  id, shape: "system.linear", items, limits: { systems: guidedSystems, guide },
});
const guidedSnapshot = {
  ...snapshot,
  sheets: [{
    ...snapshot.sheets[0],
    front: { ...snapshot.sheets[0].front, template: SYSTEM_EXAMPLE,
      rows: [guidedRow("full-guide", "subtract-y-check", 2)] },
    back: { ...snapshot.sheets[0].back, template: SYSTEM_REVIEW, rowOrder: "authored",
      rows: [guidedRow("recall", "subtract-y-check", 1),
        guidedRow("practice", "subtract-y", 2)] },
  }],
};

describe("subtraction and substitution guides", () => {
  it("shows direct addition when coefficients are opposites", () => {
    const equations = ["3x+4y=2", "2x-4y=-12"];
    const steps = workedLinearSystemSteps({ equations }).map(step => step.text);
    expect(steps.slice(0, 2)).toEqual([
      "Add: 5x=-10, so x = -2",
      "Substitute x = -2 into (1) to get y = 2.",
    ]);
    expect(linearSystem.solveAgain([...equations, "x=□y=□"])?.answer).toEqual(linearSystem.answer({ equations }));
  });

  it("scales both equations by the smallest multipliers before subtracting", () => {
    const equations = ["2x+3y=5", "3x+5y=8"];
    const steps = workedLinearSystemSteps({ equations }).map(step => step.text);
    expect(steps.slice(0, 3)).toEqual([
      "Multiply (1) by 3: 6x+9y=15",
      "Multiply (2) by 2: 6x+10y=16",
      "Subtract: -y=-1, so y = 1",
    ]);
    expect(linearSystem.solveAgain([...equations, "x=□y=□"])?.answer).toEqual(linearSystem.answer({ equations }));
  });

  it("clears the denominators in both equations before showing elimination", () => {
    const equations = ["(x+2y)/3=13/3", "(3x-y)/4=18/4"];
    const steps = workedLinearSystemSteps({ equations, guide: "clear-fractions" }).map(step => step.text);
    expect(steps.slice(0, 2)).toEqual([
      "Multiply (1) by 3 and collect: x+2y=13",
      "Multiply (2) by 4 and collect: 3x-y=18",
    ]);
    expect(steps).toContain("Add: 7x=49, so x = 7");
  });

  it("shows two actual procedures and preserves the two-field marking key", () => {
    const question = { equations: ["y=2x+1", "3x+y=6"], guide: "compare-methods" } as const;
    const pair = { ...question, equations: [...question.equations] };
    const steps = workedLinearSystemSteps(pair).map(step => step.text);
    expect(steps).toContain("Substitute (1) into (2): 3x+(2x+1)=6, so 5x=5 and x = 1.");
    expect(steps).toContain("Subtract: -5x=-5, so x = 1");
    expect(steps).toContain("Both methods give the same values.");
    const printed = [...pair.equations, "Solve both ways and compare.", "x=□y=□"];
    expect(linearSystem.solveAgain(printed)?.answer).toEqual(linearSystem.answer(pair));
    expect(linearSystem.solveAgain([...printed.slice(0, -1), "y=□x=□"])).toBeNull();
  });

  it("matches the same letter in both pairs after scaling one triple equation", () => {
    const equations = ["x+3y+2z=0", "3x-4y+6z=13", "4x+2y+6z=0"];
    const steps = workedLinearSystemSteps({ equations }).map(step => step.text);
    expect(steps.slice(0, 3)).toEqual([
      "Multiply (1) by 3: 3x+9y+6z=0",
      "Subtract (1) from (2): -13y=13",
      "Subtract (1) from (3): x-7y=0",
    ]);
  });

  it("chooses the uniquely matched letter and writes a fractional solution", () => {
    const equations = ["2x+2y+4z=12", "4x-2y+2z=3", "3x+2y-2z=4"];
    const question = { equations };
    const steps = workedLinearSystemSteps(question).map(step => step.text);
    expect(steps.slice(0, 3)).toEqual([
      "Choose y because its coefficients have equal magnitude.",
      "Add (2) and (1): 6x+6z=15",
      "Subtract (1) from (3): x-6z=-8",
    ]);
    expect(steps.at(-1)).toBe("1, 2, 1 1/2");
    expect(linearSystem.solveAgain([...equations, "x=□y=□z=□"])?.answer).toEqual(linearSystem.answer(question));
  });

  it("keeps the two-letter equation while cancelling the missing letter in the others", () => {
    const equations = ["2x+y=12", "3x+y+4z=49", "x+3y+4z=43"];
    const steps = workedLinearSystemSteps({ equations }).map(step => step.text);
    expect(steps.slice(0, 3)).toEqual([
      "Keep (1): 2x+y=12",
      "Subtract (2) from (3): -2x+2y=-6",
      "Solve: x = 5, y = 2. Substitute: z = 8.",
    ]);
  });

  it("compares adding all four equations with subtracting and substituting", () => {
    const equations = ["y+z+w=14", "x+z+w=16", "x+y+w=12", "x+y+z=15"];
    const steps = workedLinearSystemSteps({ equations, guide: "four-compare" }).map(step => step.text);
    expect(steps).toContain("Add all four: 3(x+y+z+w) = 57, so the total is 19.");
    expect(steps).toContain("Substitute in (1): 3x - 1 = 14, so x = 5.");
    const labs = ["x=□y=□", "z=□w=□"];
    const printed = [...equations, "Add the equations and compare with subtraction.", ...labs];
    expect(linearSystem.solveAgain(printed)?.answer).toEqual(linearSystem.answer({ equations }));
    expect(linearSystem.solveAgain([...printed.slice(0, -2), ...labs.toReversed()])).toBeNull();
  });

  it("keeps the recall first and puts unscored boxes above the labelled answers", () => {
    const result = planBook({ snapshot: guidedSnapshot, book: {
      bookId: "guided-system-book", childId: "test-child",
      sheets: [{ sheetId: "systems", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.items.map(item => item.number)).toEqual([1, 2, 1, 2, 3]);
    expect(result.pages[0].regions.find(region => region.role === "example")?.ink).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "text", text: expect.stringContaining("Subtract:") }),
    ]));
    for (const page of result.pages) {
      const items = result.items.filter(item => item.side === page.side);
      expect(checkPage(page, items)).toEqual([]);
      for (const item of items) {
        const regions = page.regions.filter(region => region.item === item.id);
        const question = regions.find(region => region.role === "question")!;
        const boxes = question.ink.filter(mark => mark.kind === "outline");
        const reaches = regions.filter(region => region.role === "reach");
        expect(boxes).toHaveLength(page.side === "front" || item.number === 1 ? 7 : 2);
        expect(reaches.map(region => region.part)).toEqual(["x", "y"]);
        expect(Math.max(...boxes.map(mark => mark.rect.y + mark.rect.h))).toBeLessThan(Math.min(...reaches.map(region => region.rect.y)));
        const rows = questionRows(regions, item.face);
        expect(linearSystem.solveAgain(rows)?.answer).toEqual(item.answer);
        expect(linearSystem.solveAgain(rows.map(row => row.replace("Subtract: ", "Add: ")))).toBeNull();
      }
    }
  });

  it("fits a three-variable elimination frame in each of the three review slots", () => {
    const systems = [
      ["x+2y+3z=14", "2x+3y+3z=17", "4x+y+3z=15"],
      ["x+2y+3z=20", "2x+3y+3z=25", "4x+y+3z=23"],
      ["x+2y+3z=16", "2x+3y+3z=21", "4x+y+3z=19"],
    ];
    const side = (id: string) => ({ template: SYSTEM_REVIEW, instruction: "Eliminate z from both pairs.", rows: [
      { id, items: 3, shape: "system.linear", limits: { guide: "eliminate-z", systems } },
    ] });
    const result = planBook({ snapshot: {
      ...snapshot, sheets: [{ ...snapshot.sheets[0], front: side("eliminate-front"), back: side("eliminate-back") }],
    }, book: {
      bookId: "guided-three-variable-book", childId: "test-child",
      sheets: [{ sheetId: "systems", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages) {
      const items = result.items.filter(item => item.side === page.side);
      expect(items).toHaveLength(3);
      for (const item of items) {
        const regions = page.regions.filter(region => region.item === item.id);
        expect(regions.find(region => region.role === "question")?.ink.filter(ink => ink.kind === "outline")).toHaveLength(6);
        const reaches = regions.filter(region => region.role === "reach");
        expect(reaches.map(region => region.part)).toEqual(["x", "y", "z"]);
        expect(new Set(reaches.map(region => region.rect.y)).size).toBe(1);
        expect(regions.find(region => region.role === "work")!.rect.h).toBeGreaterThanOrEqual(PRINT_RULES.workLine);
        expect(linearSystem.solveAgain(questionRows(regions, item.face))?.answer).toEqual(item.answer);
      }
    }
  });

  it("rejects a four-total guide when the sum is 29/3", () => {
    const systems = [["y+z+w=9", "x+z+w=8", "x+y+w=7", "x+y+z=5"]];
    expect(linearSystem.readLimits({ systems, guide: "four-total" })).toMatchObject({ ok: false });
    expect(linearSystem.readLimits({ systems })).toMatchObject({ ok: true });
  });

  it.each([
    ["multiply-y", ["2x+3y=16", "3x+y=10"], ["2", "4"], "Multiply equation (2) by "],
    ["clear-fractions", ["(x+2y)/3=10/3", "(3x-y)/4=2/4"], ["2", "4"], "First equation: multiply by 3."],
    ["clear-fractions", ["(x/2+y)/4=3/4", "x-y=3"], ["4", "1"], "First equation: multiply by 8."],
    ["substitute-y", ["y=3x-2", "2x+3y=16"], ["2", "4"], "Replace y: "],
    ["four-total", ["y+z+w=9", "x+z+w=8", "x+y+w=7", "x+y+z=6"], ["1", "2", "3", "4"], "Add all four: "],
    ["compare-triples", ["x+2y=4", "x-y+z=3", "2y+z=4"], ["2", "1", "2"], "Compare (1): "],
    ["adjust-triple", ["x+2y=4", "x-y+z=3", "2y+z=4"], ["1 1/4", "3/4", "2 1/2"], "Change equation (1): "],
  ])("reads the %s guide independently of its key", (guide, equations, values, prompt) => {
    const input = linearSystem.readLimits({ systems: [equations], guide });
    if (!input.ok) throw new Error(input.problem);
    const question = { equations, guide: input.limits.guide };
    const face = linearSystem.face(question);
    if (face.kind !== "fields") throw new Error("A guided system must use labelled fields");
    const guideInk = face.systemGuide?.map(row => row.join("")) ?? [];
    expect(guideInk.at(0)).toContain(prompt);
    const lines = [...equations, ...guideInk, ...face.rows.map(row => row.label + "□")];
    const read = linearSystem.solveAgain(lines);
    expect(read?.question).toEqual(question);
    expect(read?.answer.parts.map(part => part.value)).toEqual(values);
    expect(linearSystem.solveAgain(lines.map(line => line.replace(prompt, "Different method")))).toBeNull();
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("renders the guides, example, and recall through the strict bank check", async () => {
    const strict = await checkBank(guidedSnapshot, await openRenderer(testAssets()), { seeds: 8, requireFullPage: true });
    expect(strict.problems).toEqual([]);
    expect(strict.coverageFindings).toEqual([]);
  });
});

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

  it("checks three bracketed equations and honours the printed variable names", () => {
    const equations = ["2(x+y)+z=8", "z=x+y-1", "x-y=1"];
    expect(linearSystem.readLimits({ systems: [equations] }).ok).toBe(true);
    const answer = linearSystem.answer({ equations });
    expect(answer.parts.map(part => [part.name, part.value])).toEqual([["x", "2"], ["y", "1"], ["z", "2"]]);
    const labels = ["x=□", "y=□", "z=□"];
    expect(linearSystem.solveAgain([...equations, ...labels])?.answer).toEqual(answer);
    expect(linearSystem.solveAgain(["3(x+y)+z=8", ...equations.slice(1), ...labels])?.answer.parts.map(part => part.value))
      .toEqual(["1 5/8", "5/8", "1 1/4"]);
    const nonlinear = ["xy+z=5", ...equations.slice(1)];
    expect(linearSystem.readLimits({ systems: [nonlinear] }).ok).toBe(false);
    expect(linearSystem.solveAgain([...nonlinear, ...labels])).toBeNull();

    const renamed = ["2a+b=8", "a-b=1"];
    const sides = { ...snapshot.sheets[0], front: side("renamed", renamed) };
    const proof = planBook({ snapshot: { ...snapshot, sheets: [sides] }, book: {
      bookId: "renamed-system-book", childId: "test-child",
      sheets: [{ sheetId: "systems", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!proof.ok) throw new Error(proof.problems.join("\n"));
    const [item] = proof.items;
    expect(item.answer.parts.map(part => [part.name, part.value])).toEqual([["a", "3"], ["b", "2"]]);
    expect(matchAnswer("a = 3", item.answer.parts[0])?.result).toBe("right");
    expect(matchAnswer("x = 3", item.answer.parts[0])).toBeNull();
  });

  it.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("keeps brackets, exact decimals and fractions in their original equations", async () => {
    const front = side("bracketed", ["2(x+y)=y+17", "x-y=1"]);
    const back = side("fractional", ["x/3+y=6", "0.5x+(1/2)y=5"]);
    const proof = { ...snapshot, sheets: [{ ...snapshot.sheets[0], front, back }] };
    const strict = await checkBank(proof, await openRenderer(testAssets()), { seeds: 4, requireFullPage: true });
    expect(strict.problems).toEqual([]);
    expect(strict.coverageFindings).toEqual([]);
  });
});


it.skipIf(skipTypstTests())("fits STIX variable labels and inline mixed numbers in a worked system", async () => {
  const front = {
    ...snapshot.sheets[0].front, template: SYSTEM_EXAMPLE,
    printSymbols: true, mathStyle: "stix", fullAdvanceClearance: true,
    rows: [{ id: "practice", shape: "system.linear", items: 1,
      limits: { systems: [["2x+2y+6z=39", "4x-2y+2z=15", "2x+4y-2z=9"]] } }],
    exampleRow: { id: "example", shape: "system.linear", items: 1,
      limits: { systems: [["2x+2y+4z=12", "4x-2y+2z=3", "3x+2y-2z=4"]] } },
  };
  const input = { ...snapshot, sheets: [{ ...snapshot.sheets[0], front }] };
  const book = await buildBook({ snapshot: input, book: {
    bookId: "stix-system", childId: "test-child",
    sheets: [{ sheetId: "systems", attempt: 1, qr: { front: "front", back: "back" } }],
  } }, await openRenderer(testAssets()), PART_OF_BOOK);
  if (book.status !== "built") throw Error(book.problems.join("\n"));
  expect(book.pages[0].model.regions.filter(region => region.role === "answer").map(region => region.part)).toEqual(["x", "y", "z"]);
});
