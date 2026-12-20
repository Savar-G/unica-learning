import { describe, expect, it } from "vitest";
import { repeatFindings } from "../checks/repeat-rule";
import { canonicalJson } from "../hash";
import { rowMembership } from "../checks/membership";
import { factAdd } from "../shapes/facts";
import { historyItems } from "./book-history";
import { planBook } from "./build-book";

function fixedBank() {
  const side = (id: string, b: number) => {
    const question = { a: 3, b };
    return {
      instruction: "Add.", template: "facts-2x10",
      rows: [{
        id, shape: "fact.add", items: 1,
        limits: { tables: [3], second: { min: 1, max: 9 }, result: { min: 1, max: 20 }, order: "mixed" },
      }],
      fixedQuestions: [{ rowId: id, question, answers: factAdd.answer(question).parts }],
    };
  };
  return {
    format: 1, id: "fixed-test-bank", level: { id: "test-level", name: "8" },
    topics: [{ id: "adding", code: "8-1", title: "Adding", sheets: ["first", "second"] }],
    sheets: [
      { id: "first", firstPage: 1, front: side("front-one", 4), back: side("back-one", 5) },
      { id: "second", firstPage: 3, front: side("front-two", 6), back: side("back-two", 7) },
    ],
  };
}

function fixedBook(...requests: [string, number][]) {
  return { bookId: "fixed-test", childId: "first-child", sheets: requests.map(([sheetId, attempt]) => ({
    sheetId, attempt, qr: { front: `${sheetId}-${attempt}-front`, back: `${sheetId}-${attempt}-back` },
  })) };
}

describe("set workbook questions", () => {
  it("uses the same questions, answers and source pages for the redo and for another child", () => {
    const snapshot = fixedBank();
    const first = planBook({ snapshot, book: fixedBook(["first", 1]) });
    const redo = planBook({ snapshot, book: { ...fixedBook(["first", 2]), childId: "second-child" } });
    if (!first.ok || !redo.ok) throw new Error("The original and redo must both plan");
    expect(redo.items.map(({ question, answer, face }) => ({ question, answer, face })))
      .toEqual(first.items.map(({ question, answer, face }) => ({ question, answer, face })));
    expect(redo.pages.map(page => [page.sheetId, page.page, page.side])).toEqual(first.pages.map(page => [page.sheetId, page.page, page.side]));
  });

  it("allows the same slot to repeat on a redo and reports the same question on a different page", () => {
    const snapshot = fixedBank();
    const book = fixedBook(["first", 1], ["first", 2], ["second", 1]);
    const findings = () => {
      const plan = planBook({ snapshot, book });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return repeatFindings({ ...plan.source, items: plan.items, book: "whole" },
        item => ({ sheet: item.sheetId, page: 1, slot: String(item.number) }), rowMembership());
    };
    expect(findings()).toEqual([]);
    const original = snapshot.sheets[0].front.fixedQuestions[0];
    const repeated = snapshot.sheets[1].front.fixedQuestions[0];
    Object.assign(repeated, { question: original.question, answers: original.answers });
    expect(findings()).toEqual([expect.objectContaining({ rule: "no-repeat" })]);
  });

  it("allows a history-backed redo of the same pins and checks repeat identity on a new page", () => {
    const snapshot = fixedBank();
    const first = planBook({ snapshot, book: fixedBook(["first", 1]) });
    if (!first.ok) throw new Error(first.problems.join("\n"));
    const known = historyItems(first.items);
    const history = {
      selection: 2,
      childId: "first-child",
      books: [{ bookId: "earlier-book", items: known }],
      lastAttempts: [{
        sheetId: "first", attempt: 1,
        items: first.items.map((item, index) => ({
          ...known[index], side: item.side, rowId: item.rowId, form: canonicalJson(item.question),
        })),
      }],
      seenPhrasings: [],
    };
    const check = (request: [string, number]) => {
      const plan = planBook({ snapshot, book: { ...fixedBook(request), history } });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      return repeatFindings({ ...plan.source, items: plan.items, book: "part" },
        item => ({ sheet: item.sheetId, page: 1, slot: String(item.number) }), rowMembership());
    };
    expect(check(["first", 2])).toEqual([]);
    const original = snapshot.sheets[0].front.fixedQuestions[0];
    Object.assign(snapshot.sheets[1].front.fixedQuestions[0], { question: original.question, answers: original.answers });
    expect(check(["second", 1])).toEqual([expect.objectContaining({ rule: "unseen-first" })]);
  });

  it("rejects a saved question with a different answer", () => {
    const snapshot = fixedBank();
    snapshot.sheets[0].front.fixedQuestions[0].answers[0].value = "8";
    const plan = planBook({ snapshot, book: fixedBook(["first", 1]) });
    expect(plan).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("answer parts do not match")]) });
  });
});
