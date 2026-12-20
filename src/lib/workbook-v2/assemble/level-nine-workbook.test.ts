import { describe, expect, it } from "vitest";
import { checkLevelNinePrint, hasLargeDenominatorPrime, levelNineDenominators } from "../checks/level-nine-print";
import { validateSnapshot } from "../bank/snapshot";
import { checkSource } from "../checks/source-check";
import { planBook } from "../build/build-book";
import invented from "../fixtures/snapshot-invented-topic.json";
import { areaProof } from "../shapes/area-proof";
import { AREA_PROOF_TEMPLATE, IMAGE_PIXELS_PER_INCH, PROOF_SHAPE } from "../contract";
import { strayInk } from "../checks/blank";
import { printedAnswerChecker } from "../checks/printed-answers";
import { SHAPES } from "../shapes";
import { squareRoot } from "../shapes/square-root";
import { factAdd } from "../shapes/facts";
import { LEVEL_NINE_STARTS, planLevelNineAtlas, planLevelNineStarter, readLevelNineCatalogue } from "./level-nine-workbook";

function syntheticCatalogue() {
  const topics = Array.from({ length: 20 }, (_, i) => ({
    id: `topic-${i + 1}`, code: `9-${i + 1}`, title: "Addition control",
    sheets: Array.from({ length: 10 }, (_, j) => `sheet-${10 * i + j + 1}`),
  }));
  const pairs = Array.from({ length: 21 }, (_, a) => Array.from({ length: 21 - a }, (_, b) => ({ a, b }))).flat();
  const sheets = topics.flatMap(topic => topic.sheets).map((id, index) => {
    const side = (suffix: string, n: number) => {
      const question = pairs[n % pairs.length];
      const { a, b } = question;
      const rowId = `${id}-${suffix}`;
      return {
        instruction: "Add.", template: "facts-2x10",
        rows: [{ id: rowId, shape: "fact.add", items: 1,
          limits: { tables: [a], second: { min: b, max: b }, result: { min: a + b, max: a + b }, order: "mixed" } }],
        fixedQuestions: [{ rowId, question, answers: factAdd.answer(question).parts }],
      };
    };
    return { id, firstPage: 2 * index + 1, front: side("front", 2 * index), back: side("back", 2 * index + 1) };
  });
  return { ...invented, id: "synthetic-level-nine", level: { id: "level-nine", name: "9" }, topics, sheets };
}

describe("Level 9 fixed model assembly", () => {
  it("preserves all 400 faces across locale and redo and starts at the four requested topics", () => {
    const catalogue = syntheticCatalogue();
    const options = { childId: "synthetic-child", bookId: "synthetic-book" };
    const ca = planLevelNineAtlas(catalogue, { ...options, region: "CA" });
    if (!ca.ok) throw Error(ca.problems.join("\n"));
    expect(ca.pages.map(page => page.page)).toEqual(Array.from({ length: 400 }, (_, i) => i + 1));
    const us = planLevelNineAtlas(catalogue, { ...options, region: "US", attempt: 3 });
    if (!us.ok) throw Error(us.problems.join("\n"));
    expect(us.pages.map(page => [page.page, page.attempt])).toEqual(ca.pages.map(page => [page.page, 3]));
    expect(us.items.map(item => item.question)).toEqual(ca.items.map(item => item.question));
    for (const region of ["CA", "US"] as const) {
      for (const [i, start] of LEVEL_NINE_STARTS.entries()) {
        const starter = planLevelNineStarter(catalogue, { ...options, region, start });
        if (!starter.ok) throw Error(starter.problems.join("\n"));
        expect(starter.pages[0].topicCode).toEqual(start);
        expect(starter.pages).toHaveLength(i === 3 ? 60 : 72);
        expect(new Set(starter.pages.map(page => page.qr)).size).toEqual(starter.pages.length);
        expect(starter.pages.filter(page => page.captures.some(capture => capture.kind === "time-log"))).toHaveLength(i === 3 ? 9 : 10);
      }
    }
    expect(checkLevelNinePrint(ca, "CA")).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: "R2-proof", page: 369 }),
      expect.objectContaining({ rule: "R6-graph", page: 205 }),
      expect.objectContaining({ rule: "R7-list", page: 195 }),
      expect.objectContaining({ rule: "R5-story-sheet", page: 19 }),
    ]));
  }, 20_000);

  it("prints written steps and individual reason choices beside recall in the normal plan", () => {
    const catalogue = syntheticCatalogue();
    const [control] = catalogue.sheets;
    const variant = 1;
    const question = { variant };
    const rowId = "proof";
    const recall = { radicand: 25 };
    const front = {
      ...control.front, template: AREA_PROOF_TEMPLATE, instruction: "Complete the proof.",
      rows: [{ id: "recall", shape: "root.square", items: 1, limits: { root: { min: 5, max: 5 } } }, { id: rowId, shape: PROOF_SHAPE, items: 1, limits: { variant: { min: variant, max: variant } } }],
      fixedQuestions: [{ rowId: "recall", question: recall, answers: squareRoot.answer(recall).parts }, { rowId, question, answers: areaProof.answer(question).parts }],
    };
    const plan = planBook({ snapshot: { ...catalogue, topics: [{ ...catalogue.topics[0], sheets: [control.id] }],
      sheets: [{ ...control, front }] }, book: {
      bookId: "proof", childId: "synthetic-child",
      sheets: [{ sheetId: control.id, attempt: 2, startsDay: true, qr: { front: "proof-a", back: "proof-b" } }],
    } });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const item = plan.items.find(row => row.shape === PROOF_SHAPE)!;
    const page = plan.pages[0];
    expect(printedAnswerChecker(plan.pages, SHAPES)(item)).toBeNull();
    expect(page.regions.filter(region => region.role === "answer" && region.item === item.id).map(region => region.part))
      .toEqual(["blank-1", "blank-2", "blank-3", "blank-4", "blank-5"]);
    const questionRegion = page.regions.find(region => region.item === item.id && region.role === "question")!;
    const choiceBox = questionRegion.ink.findIndex(mark => mark.kind === "outline");
    const choice = page.regions.find(region => region.item === item.id && region.response === "choice" && region.role === "answer")!;
    const scale = IMAGE_PIXELS_PER_INCH / 72;
    const width = Math.round(page.size.w * scale), height = Math.round(page.size.h * scale);
    const low = new Uint8Array(width * height).fill(255);
    const pixel = (x: number, y: number) => Math.round(y * scale) * width + Math.round(x * scale);
    const tick = questionRegion.ink[choiceBox].rect;
    low[pixel(tick.x, tick.y + tick.h / 2)] = 0;
    expect(strayInk(page, { width, height, low, colour: null })).toEqual([]);
    low[pixel(choice.rect.x + choice.rect.w - 2, choice.rect.y + 10)] = 0;
    expect(strayInk(page, { width, height, low, colour: null })).not.toEqual([]);
    questionRegion.ink.splice(choiceBox, 1);
    expect(printedAnswerChecker(plan.pages, SHAPES)(item)?.problem).toMatch(/cannot be read/);
  });

  it("preflights the starter heading for a sheet that carries a proof", () => {
    const catalogue = syntheticCatalogue();
    const index = 184;
    const control = catalogue.sheets[index];
    const proof = (rowId: string, variant: number) => {
      const question = { variant };
      return {
        instruction: "Complete the area proof.",
        template: AREA_PROOF_TEMPLATE,
        rows: [{ id: rowId, shape: PROOF_SHAPE, items: 1, limits: { variant: { min: variant, max: variant } } }],
        fixedQuestions: [{ rowId, question, answers: areaProof.answer(question).parts }],
      };
    };
    const withProof = { ...catalogue, sheets: catalogue.sheets.map((sheet, at) => at === index
      ? { ...sheet, front: proof("proof-front", 0), back: proof("proof-back", 1) } : sheet) };
    const plan = planLevelNineStarter(withProof, {
      bookId: "starter-with-proof", childId: "synthetic-child", region: "US", start: "9-18",
    });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    expect(plan.items.filter(item => item.shape === PROOF_SHAPE)).toHaveLength(2);
    expect(plan.pages.find(page => page.page === control.firstPage)?.template).toBe(AREA_PROOF_TEMPLATE);
  });

  it("localizes a frozen story by pack and checks its immutable source pin", () => {
    const catalogue = syntheticCatalogue();
    const source = invented.sheets.find(sheet => sheet.id === "story-problems-1")!;
    const [control] = catalogue.sheets;
    const front = { ...source.front, rows: [{ id: "story-row", shape: "story", items: 1, limits: { questions: ["ribbon-cut"] } }] };
    const back = { instruction: control.back.instruction, template: control.back.template, rows: control.back.rows };
    const draft = { ...catalogue, topics: [{ ...catalogue.topics[0], sheets: [control.id] }],
      sheets: [{ ...control, front, back }] };
    const read = validateSnapshot(draft);
    if (!read.ok) throw Error(read.problems.join("\n"));
    const row = read.snapshot.sheets.get(control.id)!.front.rows[0];
    const { question, answer } = row.shape.generate(row.limits, "fixed-ribbon");
    const snapshot = { ...draft, sheets: [{ ...control, front: {
      ...front, fixedQuestions: [{ rowId: row.id, question, answers: answer.parts }],
    } }] };
    const book = { bookId: "proof", childId: "synthetic-child", sheets: [
      { sheetId: control.id, attempt: 1, qr: { front: "story-a", back: "story-b" } },
    ] };
    const ca = planBook({ snapshot, book: { ...book, region: "CA" } });
    const us = planBook({ snapshot, book: { ...book, region: "US" } });
    if (!ca.ok || !us.ok) throw Error((!ca.ok ? ca.problems : !us.ok ? us.problems : []).join("\n"));
    expect(ca.items[0].answer.parts[0].value).toEqual(us.items[0].answer.parts[0].value);
    expect(ca.items[0].answer.parts[0].unit).toEqual("centimetres");
    expect(us.items[0].answer.parts[0].unit).toEqual("inches");
    const model = { ...us.source, items: us.items, pages: us.pages, shapes: SHAPES };
    expect(checkSource(model)).toEqual([]);
    const changed = { ...us.items[0], question: { ...us.items[0].question as object, question: "other-story" } };
    expect(checkSource({ ...model, items: [changed, ...us.items.slice(1)] }))
      .toEqual(expect.arrayContaining([expect.objectContaining({ rule: "fixed-question" })]));
  });

  it("rejects a partial catalogue", () => {
    expect(readLevelNineCatalogue(invented)).toMatchObject({ ok: false,
      problems: ["A Level 9 catalogue needs all 200 sheets."] });
  });

  it("distinguishes a written denominator's prime factors from a solution's size", () => {
    expect(levelNineDenominators("1/13, 3 ⁄ 22, 5∕(49)")).toEqual([13, 22, 49].map(BigInt));
    expect([12, 13, 22, 26, 49, 77, 121, 143].map(n => hasLargeDenominatorPrime(BigInt(n))))
      .toEqual([false, true, false, true, false, false, false, true]);
  });
});
