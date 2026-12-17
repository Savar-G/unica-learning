import { describe, expect, it } from "vitest";
import { matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import { checkBank } from "../build/check-bank";
import { checkPage } from "../checks/page-rules";
import { PRINT_RULES, SYSTEM_EXAMPLE, SYSTEM_REVIEW, WORKED_SYSTEMS } from "../contract";
import { questionRows } from "../checks/printed-answers";
import { openRenderer } from "../render/typst";
import { linearSystem } from "../shapes/linear-system";
import { fourEquations, threeEquations } from "../testing/registrations/system-linear";
import { skipTypstTests, testAssets } from "../testing/typst";
import { WORKSHEET_EQUALS_RIGHT_BEARING } from "./worksheet-math-ink";

/** A new book works a different system above the practice one, so each row lists a spare. */
const spareSystems: Record<number, string[]> = {
  2: ["x+y=9", "x-y=3"],
  3: ["x+y+z=9", "x-y+z=5", "x+y-z=3"],
  4: ["x+y+z+w=14", "y+z+w=12", "z+w=9", "2w=10"],
};
const side = (id: string, equations: string[]) => ({
  template: WORKED_SYSTEMS,
  instruction: "Solve the system. Show your working.",
  rows: [{ id, shape: "system.linear", items: 1, limits: { systems: [equations, spareSystems[equations.length]] } }],
});
const snapshot = {
  format: 1, id: "system-practice", level: { id: "practice-level", name: "8", contentRules: "source-content-v1" },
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
  ["6x+y=20", "2x+y=8"],
  ["5x+3y=31", "2x+3y=16"],
  ["8x+5y=44", "3x+5y=29"],
  ["9x+2y=33", "4x+2y=18"],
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
    // Each face takes its own systems, with enough to choose from: a book never prints a system twice.
    const solved = [[1, 2, 3], [2, 3, 4], [3, 4, 1], [4, 1, 2], [2, 5, 3], [5, 2, 4], [3, 3, 5], [4, 4, 2]];
    const all = solved.map(([x, y, z]) => [`x+2y+3z=${x + 2 * y + 3 * z}`, `2x+3y+3z=${2 * x + 3 * y + 3 * z}`, `4x+y+3z=${4 * x + y + 3 * z}`]);
    const side = (id: string, systems: string[][]) => ({ template: SYSTEM_REVIEW, instruction: "Eliminate z from both pairs.", rows: [
      { id, items: 3, shape: "system.linear", limits: { guide: "eliminate-z", systems } },
    ] });
    // The review follows the sheet that works the form, as the same rules ask: three review slots leave no room for a Solution.
    const review = { id: "review", firstPage: 143, front: side("eliminate-front", all.slice(0, 4)), back: side("eliminate-back", all.slice(4)) };
    const result = planBook({ snapshot: {
      ...guidedSnapshot, topics: [{ ...snapshot.topics[0], sheets: ["systems", "review"] }], sheets: [...guidedSnapshot.sheets, review],
    }, book: {
      bookId: "guided-three-variable-book", childId: "test-child",
      sheets: [{ sheetId: "systems", attempt: 1, qr: { front: "opener-front", back: "opener-back" } },
        { sheetId: "review", attempt: 1, qr: { front: "front", back: "back" } }],
    } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const reviewPages = result.pages.filter(page => page.sheetId === "review");
    expect(reviewPages).toHaveLength(2);
    for (const page of reviewPages) {
      expect(page.regions.some(region => region.role === "example")).toBe(false);
      const items = result.items.filter(item => item.sheetId === "review" && item.side === page.side);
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
  it("opens on the example sheet, with the givens, the method and every value of another system", () => {
    // Rules for every workbook, every level (2026-12-13) and Worked introductions.
    const result = plan();
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const [front, back] = result.pages;
    expect([front.template, back.template]).toEqual([SYSTEM_EXAMPLE, WORKED_SYSTEMS]);
    const panel = front.regions.find(region => region.role === "example")!.ink.flatMap(mark => mark.kind === "text" ? [mark.text] : []);
    expect(panel).toContain("x+y+z=9  ·  x-y+z=5  ·  x+y-z=3");
    expect(panel).toContain("Use the equations to find one letter. Then use its value to find the others in order.");
    expect(panel.at(-1)).toBe("x = 4  ·  y = 2  ·  z = 3");
  });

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
    const front = side("renamed", renamed);
    // Rules for every workbook, every level (2026-12-13) put a Solution on a new opener, which needs a second system.
    // This check reads the names of one fixed system, so it plans that system alone under the original rules.
    const sides = { ...snapshot.sheets[0], front: { ...front, rows: front.rows.map(row => ({ ...row, limits: { systems: [renamed] } })) } };
    const proof = planBook({ snapshot: { ...snapshot, sheets: [sides] }, book: {
      bookId: "renamed-system-book", childId: "test-child",
      sheets: [{ sheetId: "systems", attempt: 1, qr: { front: "front", back: "back" } }],
    } }, undefined, undefined, { legacyContent: true });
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
