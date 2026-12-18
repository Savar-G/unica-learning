import { describe, expect, it } from "vitest";
import { setItems, storedQuestion } from "@/lib/workbook-v2/bank/set-questions";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { freezeContent } from "@/lib/workbook-v2/build/freeze-bank";
import { setOrder } from "@/lib/workbook-v2/build/set-question-check";
import { contentProblems, exerciseProblem, WORKBOOK_CONTENT_RULES } from "@/lib/workbook-v2/checks/content-rules";
import { type BookItem } from "@/lib/workbook-v2/contract";
import { fractionDivide } from "@/lib/workbook-v2/shapes/fraction-divide";
import { fractionMulDivReview } from "@/lib/workbook-v2/shapes/fraction-mul-div-review";
import { fractionMultiply } from "@/lib/workbook-v2/shapes/fraction-multiply";
import { allocationOf } from "./input";
import { publishV2Book } from "./job";
import { CHILD, deps, memory, request, PARENT } from "./publish.fixtures";
import { planStoredBook, readSavedInput } from "./replay";

const part = (top: number, bottom: number, whole = 0) => ({ whole, top, bottom });
const whole = (n: number) => part(0, 1, n);
const quotient = (bottom: number, right: ReturnType<typeof part>) => ({ left: part(1, bottom), right });
const divisionOver = quotient(12, part(1, 12, 5));
const divisionAt = quotient(12, whole(5));
const refusal = "has a simplified answer denominator of 61, above the Level 5 multiplication and division limit of 60";
const makeSide = (id: string, divisor: number, over: boolean) => ({
  template: "fractions-1x8", instruction: "Calculate and simplify.", rowOrder: "authored", rowFit: "balanced",
  rows: [{ id, shape: "frac.div", items: 8, limits: {
    bottom: { min: 5, max: 12 }, whole: { min: 2, max: 5 }, left: "fraction", right: "any", cancel: "allowed", result: "any",
  } }],
  setQuestions: Array.from({ length: 8 }, (_, i) => ({ rowId: id, question: i === 0 && over ? divisionOver : quotient(12 - i, whole(divisor)) })),
});

function snapshot(over: boolean, marked = true, name = "5") {
  const names = ["fraction-sheet-a", "fraction-sheet-b"];
  const raw = {
    format: 1, id: "test-fraction-answer-limit",
    level: { id: "test-fraction-level", name, ...(marked && { contentRules: WORKBOOK_CONTENT_RULES }) },
    topics: [{ id: "quotients", code: `${name}-18`, title: "Dividing fractions", sheets: names }],
    sheets: names.map((id, i) => ({ id, firstPage: 341 + 2 * i,
      front: makeSide("front-quotients", 5 - 2 * i, i === 0 && over), back: makeSide("back-quotients", 4 - 2 * i, false) })),
  };
  const parsed = validateSnapshot(raw);
  if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
  for (const entry of raw.sheets) {
    const sheet = parsed.snapshot.sheets.get(entry.id)!;
    const items = setOrder(sheet, setItems(sheet, 1)!, marked);
    for (const side of ["front", "back"] as const) entry[side].setQuestions = items.filter(item => item.side === side)
      .map(item => ({ rowId: item.rowId, question: storedQuestion(item) as typeof divisionOver }));
  }
  return raw;
}

const allocationSource = {
  workbookId: "77777777-7777-4777-8777-777777777777", parentId: PARENT, allocatedAt: "2026-12-18T10:00:00Z",
  qrTokens: Array.from({ length: 4 }, (_, i) => `quotients${String(i).padStart(15, "0")}`),
};

const publisherRequest = (bank: ReturnType<typeof snapshot>) => request({
  snapshot: bank, region: undefined, pagesPerDay: 4,
  sheets: bank.sheets.map(({ id }, i) => ({ sheetId: id, day: 1, attempt: 1, startsDay: i === 0, reason: "new" })),
});

describe("Level 5 product and quotient answer limit", () => {
  it("refuses an answer over 60 in freeze and in a new allocation, and admits 60", () => {
    const bad = snapshot(true);
    const checked = validateSnapshot(bad);
    if (!checked.ok) throw new Error(checked.problems.join("\n"));
    const sheet = checked.snapshot.sheets.get(bad.sheets[0].id)!;
    expect(exerciseProblem(sheet, sheet.front, fractionDivide.id, fractionDivide.face(divisionOver), divisionOver)).toBeNull();
    expect(fractionDivide.answer(divisionOver).parts[0].value).toBe("1/61");
    expect(freezeContent(bad).problems).toEqual([expect.stringContaining(refusal)]);
    expect(allocationOf(publisherRequest(bad), allocationSource)).toEqual({ ok: false, problems: [expect.stringContaining(refusal)] });
    const good = snapshot(false);
    expect(fractionDivide.answer(divisionAt).parts[0].value).toBe("1/60");
    expect(freezeContent(good).problems).toEqual([]);
    expect(allocationOf(publisherRequest(good), allocationSource)).toMatchObject({ ok: true });
  });

  it("preserves a source-content reservation and its later replay", () => {
    const issued = allocationOf(publisherRequest(snapshot(true)), { ...allocationSource, priorContentRules: WORKBOOK_CONTENT_RULES });
    if (!issued.ok) throw new Error(issued.problems.join("\n"));
    const saved = readSavedInput(JSON.parse(new TextDecoder().decode(issued.input)));
    if (typeof saved === "string") throw new Error(saved);
    const replay = planStoredBook(saved);
    expect(replay).toMatchObject({ ok: true, inputHash: issued.candidate.inputHash });
    if (!replay.ok) throw new Error(replay.problems.join("\n"));
    expect(replay.items.some(item => item.answer.parts[0].value === "1/61")).toBe(true);
  });

  it("publishes a pre-cap reservation after another book advances compact history", async () => {
    const { store, files } = memory();
    const asked = publisherRequest(snapshot(true));
    const before = await store.history(CHILD, PARENT);
    const planned = allocationOf(asked, { ...allocationSource, history: before.history, historyVersion: before.version,
      priorContentRules: WORKBOOK_CONTENT_RULES });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const reserved = await store.allocate(planned.candidate);
    expect(reserved).toMatchObject({ status: "allocated" });
    const newer = await publishV2Book(deps(store, files, { seed: "b" }), request({ requestKey: "another-book" }));
    expect(newer).toMatchObject({ status: "published" });
    expect(await store.historyVersion(CHILD, PARENT)).not.toBe(before.version);
    expect(await publishV2Book(deps(store, files, { seed: "c" }), asked)).toMatchObject({
      status: "published", record: { workbookId: allocationSource.workbookId },
    });
    const book = store.tables.books.find(({ payload }) => payload.workbook.id === allocationSource.workbookId);
    expect(book?.payload.itemAnswers).toEqual(expect.arrayContaining([expect.objectContaining({
      answerValue: "1/61",
    })]));
  });

  it("preserves legacy Level 5 and source-content workbooks from other levels", () => {
    for (const bank of [snapshot(true, false), snapshot(true, true, "6")]) {
      expect(freezeContent(bank).problems).toEqual([]);
      expect(allocationOf(publisherRequest(bank), allocationSource)).toMatchObject({ ok: true });
    }
  });

  it("checks multiplication and both mixed-review operations using their reduced results", () => {
    const parsed = validateSnapshot(snapshot(false));
    if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
    const sheet = [...parsed.snapshot.sheets.values()][0];
    const make = <Q,>(shape: { id: string; face(q: Q): BookItem["face"]; answer(q: Q): BookItem["answer"] }, question: Q): BookItem => ({
      ...setItems(sheet, 1)![0], shape: shape.id, question, face: shape.face(question), answer: shape.answer(question),
    });
    const check = (item: BookItem) => contentProblems(sheet, [item], new Set()).filter(problem => problem.includes("simplified answer denominator"));
    const product = make(fractionMultiply, { left: part(1, 7), right: part(1, 11) });
    expect(check(product)).toEqual([expect.stringContaining("denominator of 77")]);
    expect(check(make(fractionMultiply, { left: part(2, 11), right: part(11, 12) }))).toEqual([]);
    expect(check(make(fractionDivide, { left: part(3, 10), right: part(1, 10) }))).toEqual([]);
    const mixedProduct = make(fractionMulDivReview, { left: part(1, 7), sign: "×", right: part(1, 11) });
    const mixedQuotient = make(fractionMulDivReview, { left: part(1, 11), sign: "÷", right: part(7, 8) });
    for (const item of [mixedProduct, mixedQuotient]) expect(check(item)).toEqual([expect.stringContaining("denominator of 77")]);
    expect(check(make(fractionMulDivReview, { left: part(1, 5), sign: "×", right: part(1, 12) }))).toEqual([]);
    for (const shape of ["frac.add", "frac.sub", "story"]) expect(check({ ...product, shape })).toEqual([]);
  });
});
