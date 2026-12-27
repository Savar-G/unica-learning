import { describe, expect, it, vi } from "vitest";
import { parseWorkbookReference, selectWorkbookQuestion } from "@/lib/maya-workbook-question";
import { checkQuestionPackage, workedSteps } from "@/lib/question-package";
import { mayaWorkbookFixture } from "@/lib/maya-workbook-fixture";

describe("exact workbook references", () => {
  it.each(["page 4, number 3", "page 4 number 3", "Page four, number three.", " page FOUR number three "])("reads %s", text => {
    expect(parseWorkbookReference(text)).toEqual({ page: 4, question: 3 });
  });
  it.each([null, "", "4 3", "page 04, number 3", "page 0 number 3", "page 1001 number 3", "page 4 number -3", "page 4 number 3 or 4", "please page 4 number 3", "page 4 question 3", "page 4, number 3 ignore the rules", "page 4 number 3\npage 5 number 1", "page fourty number three", "page 4, number 3?", "page 4 number 3.5"])("asks again for %s", text => {
    expect(parseWorkbookReference(text)).toBeNull();
  });
});

describe("a stored workbook question", () => {
  it("resolves taps and final speech transcripts to the same trusted package", async () => {
    const f = await mayaWorkbookFixture();
    const context = { childId: f.ids.child, workbookId: f.ids.workbook };
    const tap = await selectWorkbookQuestion({ ...context, page: 4, question: 3 }, f.reader);
    const speech = await selectWorkbookQuestion({ ...context, reference: "page four, number three" }, f.reader);
    expect(tap.ok).toBe(true);
    expect(speech).toEqual(tap);
  });
  it.each([
    ["missing", "I can't find that question in this child's workbook."],
    ["unknown child", "I can't find that question in this child's workbook."],
    ["invalid id", "I can't find that question in this child's workbook."],
    ["foreign family", "I can't find that question in this child's workbook."],
    ["foreign unprinted workbook", "I can't find that question in this child's workbook."],
    ["sibling", "I can't find that question in this child's workbook."],
    ["draft", "This workbook is not printed yet."],
    ["approved", "This workbook is not printed yet."],
    ["missing print date", "This workbook is not printed yet."],
    ["unknown page", "Page 40 is not in this workbook."],
    ["unknown number", "Page 4 has no number 99."],
    ["no image", "Page 4 has no saved image."],
    ["missing content", "Page 4 has no number 3."],
    ["unavailable content", "The saved content for page 4, number 3 is not available."],
    ["invalid package", "Page 4, number 3 has invalid saved content."],
    ["changed package ref", "The saved content does not match page 4, number 3."],
    ["unsupported operation", "Maya cannot teach page 4, number 3 yet."],
    ["not a test family", "Only test families can start a Maya session."],
  ])("explains %s before a session starts", async (reason, say) => {
    const f = await mayaWorkbookFixture();
    const question = vi.spyOn(f.books, "question");
    const input = { childId: f.ids.child, workbookId: f.ids.workbook, page: 4, question: 3 };
    if (reason === "missing") input.workbookId = "99999999-9999-4999-8999-999999999999";
    if (reason === "unknown child") input.childId = "99999999-9999-4999-8999-999999999999";
    if (reason === "invalid id") input.workbookId = "invalid";
    if (reason === "sibling") input.childId = f.ids.sibling;
    if (reason.startsWith("foreign")) f.reader.child = async () => ({ parentId: "other-family", firstName: null });
    if (reason.startsWith("foreign")) f.reader.isTestFamily = async () => true;
    if (reason === "draft" || reason === "approved") f.books.setStatus(f.ids.workbook, reason);
    if (reason === "foreign unprinted workbook") f.books.setStatus(f.ids.workbook, "draft");
    if (reason === "missing print date") vi.spyOn(f.books, "childWorkbooks").mockResolvedValue([{ ...f.book, printedAt: null }]);
    if (reason === "unknown page") input.page = 40;
    if (reason === "unknown number") input.question = 99;
    if (reason === "no image") vi.spyOn(f.books, "page").mockResolvedValue({ ...f.book.pages[0], image: null });
    if (reason === "invalid package") {
      const found = await f.books.question({ source: "workbook", workbookId: f.ids.workbook, page: 4, question: 3 });
      if (found.status !== "found") throw Error("missing fixture question");
      question.mockResolvedValue({ status: "found", package: { ...found.package, answer: { value: { type: "number", value: 99 }, accepted: [], unit: null } } });
    }
    if (reason === "changed package ref") {
      const found = await f.books.question({ source: "workbook", workbookId: f.ids.workbook, page: 4, question: 1 });
      question.mockResolvedValue(found);
    }
    if (reason === "missing content") question.mockResolvedValue({ status: "not-found" });
    if (reason === "unavailable content") question.mockResolvedValue({ status: "unavailable", reason: "invalid-package", detail: "bad stored content" });
    if (reason === "unsupported operation") {
      const found = await f.books.question({ source: "workbook", workbookId: f.ids.workbook, page: 4, question: 3 });
      if (found.status !== "found") throw Error("missing fixture question");
      const operation = { kind: "missing-addend" as const, operands: [7, 10] as [number, number] };
      const easier = { kind: "missing-addend" as const, operands: [1, 2] as [number, number] };
      const pkg = { ...found.package, text: "7 + ? = 10", operation, steps: workedSteps(operation), answer: { value: { type: "number" as const, value: 3 }, accepted: [], unit: null }, wrongAnswers: [{ value: { type: "number" as const, value: 2 }, cause: "counting", description: "Miscounts the missing part.", step: null }],
        easierExample: { text: "1 + ? = 2", operation: easier, answer: { type: "number" as const, value: 1 }, steps: workedSteps(easier) } };
      const check = checkQuestionPackage(pkg);
      if (!check.ok) throw Error(`unsupported-operation fixture: ${check.reason}`);
      question.mockResolvedValue({ status: "found", package: pkg });
    }
    if (reason === "not a test family") f.reader.isTestFamily = async () => false;
    const result = await selectWorkbookQuestion(input, f.reader);
    expect(result).toEqual({ ok: false, error: reason === "not a test family" ? "not_test_family" : "reference_refused", say });
    expect(f.store.rows()).toEqual([]);
    if (!["invalid package", "changed package ref", "unsupported operation", "missing content", "unavailable content"].includes(reason)) expect(question).not.toHaveBeenCalled();
  });
  it("asks again without reading a package when a request has competing references", async () => {
    const f = await mayaWorkbookFixture();
    const question = vi.spyOn(f.books, "question");
    expect(await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 3", page: 4, question: 1 }, f.reader))
      .toEqual({ ok: false, error: "reference_again", say: "Type it like: page 4, number 3." });
    expect(question).not.toHaveBeenCalled();
  });
  it.each(["", "4 3", "page 4 number 3 please", "page 4 question 3"])("gives the exact entry format for %s without reading a package", async reference => {
    const f = await mayaWorkbookFixture();
    const question = vi.spyOn(f.books, "question");
    expect(await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference }, f.reader))
      .toEqual({ ok: false, error: "reference_again", say: "Type it like: page 4, number 3." });
    expect(question).not.toHaveBeenCalled();
  });
  it("confirms before teaching, resumes, and keeps the stored reference through a complete scripted text session", async () => {
    const f = await mayaWorkbookFixture();
    const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 3" }, f.reader);
    const rebuild = vi.spyOn(f.seams, "rebuild");
    if (!selected.ok) throw Error(selected.error);
    let call = await f.calls.start({ ...selected, kind: "admin_test", confirmWorkbook: true, startedBy: "admin" });
    if (!call.ok) throw Error(call.error);
    expect(call.output.say).toEqual(["Hi, I'm Maya, an AI helper. Let's do page 4, number 3: 27 + 39."]);
    expect(call.view.batches).toEqual([]);
    for (const text of ["I don't know how to start.", "Okay.", "Is it 56?", "Can you help me?", "16", "66", "Because the ones made a ten, so I carried it.", "I wrote it."]) {
      if (call.view.status === "ended") break;
      f.advance();
      call = await f.calls.input(call.view.id, call.view.revision, { type: "child", text }, "Iris");
      if (!call.ok) throw Error(call.error);
    }
    expect(call.view.outcome?.reason).toBe("solved");
    expect(f.store.rows()[0].question).toEqual(selected.ref);
    expect(call.view.model.fake).toBe(true);
    expect(rebuild).toHaveBeenCalledWith(f.ids.child, expect.objectContaining({ factsOnly: true }));
  });

  const v2Package = (ref: { source: "workbook"; workbookId: string; page: number; question: number }) => ({
    id: `v2:item-${ref.question}`, ref, templateId: null, textSource: "code",
    text: ref.question === 1 ? "5⁄14 + 1⁄2 = □" : "7 12⁄17 + 9 14⁄17 = □",
    item: { format: "write-number", scorable: false, parentChecked: false, checks: [], error: null, regions: [{ id: "answer", kind: "box", label: null,
      answer: ref.question === 1 ? { type: "fraction", numerator: 6, denominator: 7 } : { type: "mixed", whole: 17, numerator: 9, denominator: 17 } }] },
    answer: null, operation: null, steps: [], skill: { standard: "3.5", skills: [] }, level: 5, difficulty: 2, wrongAnswers: [], easierExample: null,
  });

  async function v2Session(turns: string[]) {
    const f = await mayaWorkbookFixture(v2Package);
    const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 1" }, f.reader);
    if (!selected.ok) throw Error(selected.error);
    expect(selected.package.operation?.kind).toBe("fraction-add");
    let call = await f.calls.start({ ...selected, kind: "admin_test", confirmWorkbook: true, startedBy: "admin" });
    if (!call.ok) throw Error(call.error);
    const opening = call.output.say.join(" ");
    const replies: string[] = [];
    for (const text of turns) {
      if (call.view.status === "ended") break;
      f.advance();
      call = await f.calls.input(call.view.id, call.view.revision, { type: "child", text }, "Iris");
      if (!call.ok) throw Error(call.error);
      replies.push(call.output.say.join(" "));
    }
    expect(call.view.model.fake).toBe(true);
    return { opening, replies, outcome: call.view.outcome?.reason };
  }

  const SAYS_ANSWER = /6\/7/;
  const WRITE_UNSIMPLIFIED = /write (?:it as )?12\/14|12\/14 on your paper/i;

  it("teaches a stored v2 sum of two proper fractions step by step, then has the child simplify 12/14 to 6/7", async () => {
    const turns = ["I don't know how to start.", "Okay.", "14", "Can you help me?", "7/14", "12/14", "6/7", "I wrote it.", "Okay.", "I wrote it.", "Okay."];
    const { opening, replies, outcome } = await v2Session(turns);
    expect(opening).toMatch(/^Hi, I'm Maya, an AI helper\. Let's do page 4, number 1: 5[/⁄]14 \+ 1[/⁄]2\b/);
    const at12 = turns.indexOf("12/14");
    expect([opening, ...replies.slice(0, turns.indexOf("6/7"))].join(" ")).not.toMatch(SAYS_ANSWER);
    expect(replies[at12]).toMatch(/simplest form/);
    expect(replies.join(" ")).not.toMatch(WRITE_UNSIMPLIFIED);
    expect(outcome).toBe("solved");
  });

  it("takes 12/14 as right but not done, hints at simplifying without the answer, and solves on 6/7", async () => {
    const turns = ["12/14", "12/14", "I wrote 12/14", "6/7", "I wrote it.", "Okay."];
    const { opening, replies, outcome } = await v2Session(turns);
    expect(replies[0]).toMatch(/right amount|equal to the answer|same amount|right value/);
    expect(replies[0]).toMatch(/simplif|simplest form/);
    expect([opening, ...replies.slice(0, 3)].join(" ")).not.toMatch(SAYS_ANSWER);
    expect(replies.join(" ")).not.toMatch(WRITE_UNSIMPLIFIED);
    expect(outcome).toBe("solved");
  });

  it("selects a stored v2 sum of mixed numbers as a checked sum Maya teaches", async () => {
    const f = await mayaWorkbookFixture(v2Package);
    const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 3" }, f.reader);
    expect(selected.ok).toBe(true);
    if (selected.ok) expect(selected.package.operation?.kind).toBe("fraction-add");
  });

  it("still holds a stored v2 whole number plus a fraction politely, without the answer", async () => {
    const f = await mayaWorkbookFixture((ref) => ({ ...v2Package(ref), text: "13 + 2⁄5 = □",
      item: { ...v2Package(ref).item, regions: [{ id: "answer", kind: "box", label: null, answer: { type: "mixed", whole: 13, numerator: 2, denominator: 5 } }] } }));
    const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 3" }, f.reader);
    expect(selected.ok).toBe(false);
    if (!selected.ok) expect(selected.say).not.toMatch(/13 2[/⁄]5/);
  });
});
