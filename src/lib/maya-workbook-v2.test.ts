import { beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { CONFORMANCE_SNAPSHOT } from "@/lib/workbook-v2-publish/conformance-book.fixtures";
import { allocationOf } from "@/lib/workbook-v2-publish/input";
import { PARENT as BUILD_PARENT, request } from "@/lib/workbook-v2-publish/publish.fixtures";
import { buildBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import type { BookItem } from "@/lib/workbook-v2/contract";
import { copiedPackage } from "@/lib/workbook-v2-publish/package-copy";
import { itemAnswer } from "@/lib/workbook-v2-publish/contract-writer";
import { mayaWorkbookFixture } from "@/lib/maya-workbook-fixture";
import { mayaTeaches, selectFamilyWorkbookQuestion, selectWorkbookQuestion, WORKBOOK_NOT_PRINTED, WORKBOOK_REFERENCE_REFUSED, type FamilyWorkbookReader } from "@/lib/maya-workbook-question";
import { resolveV2Question, v2Confirmation, v2ItemOf, v2PartsLine, type V2ItemRow } from "@/lib/maya-workbook-v2";
import { v2PrintedPrompt } from "@/lib/maya/spoken-question";
import { openingLine, TEMPLATES } from "@/lib/maya/lines";
import { checkQuestionPackage, type OperationPackage, type QuestionPackage } from "@/lib/question-package";

const V2 = "88888888-8888-4888-8888-888888888888";
const FOREIGN_PARENT = "99999999-9999-4999-8999-999999999999";
const REV = "a".repeat(28);
const PAGE = 2;

let items: Record<"fact" | "story" | "linear" | "division" | "half", BookItem>;
beforeAll(async () => {
  const tokens = Array.from({ length: 8 }, (_, i) => `mayav2${String(i).padStart(18, "0")}`);
  const bookRequest = request({ snapshot: structuredClone(CONFORMANCE_SNAPSHOT) });
  const planned = allocationOf(bookRequest, { workbookId: V2, qrTokens: tokens, allocatedAt: "2026-11-27T02:35:00.000Z", parentId: BUILD_PARENT });
  if (!planned.ok) throw Error(planned.problems.join("\n"));
  const built = await buildBook({ snapshot: bookRequest.snapshot, book: planned.candidate.allocation.book }, fakeRenderer(), wholeBook(planned.candidate.allocation.pagesPerDay));
  if (built.status !== "built") throw Error(built.problems.join("\n"));
  const of = (shape: string) => {
    const item = built.items.find(i => i.shape === shape);
    if (!item) throw Error(`The Maya fixture needs a ${shape} question.`);
    return item;
  };
  const div = of("div.fact");
  const half = built.items.find(i => i.shape === "story" && copiedPackage(i, { source: "workbook", workbookId: V2, page: PAGE, question: 5 }, 3).operation?.kind === "fraction-multiply");
  if (!half) throw Error("The Maya fixture needs a fraction multiplication story.");
  items = {
    fact: { ...of("fact.mul"), number: 1 },
    story: { ...of("story"), number: 2 },
    linear: { ...of("eq.linear"), number: 3 },
    division: { ...div, number: 4, answer: { parts: [{ name: "quotient", kind: "whole-number", value: "9" }, { name: "remainder", kind: "whole-number", value: "1" }] } },
    half: { ...half, number: 5 },
  };
});

const rowOf = (item: BookItem, o: { parent?: string; child?: string; revision?: string } = {}, parent: string, child: string): V2ItemRow => {
  const a = itemAnswer(item, PAGE, 1, "snapshot-1", "2.0.0");
  return {
    parent_id: o.parent ?? parent, child_id: o.child ?? child, workbook_id: V2, printed_revision: o.revision ?? REV, page_number: PAGE,
    question_number: a.questionNumber, item_id: a.itemId, sheet_id: a.sheetId, row_id: a.rowId, snapshot_id: a.snapshotId, attempt: a.attempt,
    prompt: a.prompt, answer_kind: a.answerKind, answer_value: a.answerValue, accepted_forms: a.acceptedForms, unit: a.unit, parts: a.parts, worked_steps: a.workedSteps,
  };
};

async function setup(status: "printed" | "shipped" = "shipped") {
  const f = await mayaWorkbookFixture();
  const all = Object.values(items);
  const write = await f.books.write({ id: V2, childId: f.ids.child, number: 2, levels: [3], pdfPath: null, profileBuild: null,
    pages: [{ number: PAGE, type: "practice", dayLabel: "Day 1", qrToken: "maya-v2-page-two-token", image: { path: `${f.ids.parent}/${V2}/page-2.png`, width: 1275, height: 1650 },
      questions: all.map((item, i) => ({ number: item.number, box: { x: 40, y: 100 + i * 300, width: 1100, height: 260 },
        package: copiedPackage(item, { source: "workbook", workbookId: V2, page: PAGE, question: item.number }, 3) })) }] });
  if (write.status !== "written") throw Error(write.reason);
  f.books.setStatus(V2, "printed");
  if (status === "shipped") f.books.setStatus(V2, "shipped");
  f.v2Books.set(V2, { parentId: f.ids.parent, childId: f.ids.child, generator: "v2", printedRevision: REV });
  f.v2Rows.push(...all.map(item => rowOf(item, {}, f.ids.parent, f.ids.child)));
  const family: FamilyWorkbookReader = { books: f.books, v2: f.reader.v2, pageExists: async (w, p) => !!await f.books.page(w, p) };
  const desk = (at: { reference?: string; page?: number; question?: number }) => selectFamilyWorkbookQuestion(f.ids.parent, f.ids.child, { workbookId: V2, ...at }, family);
  const bench = (at: { reference?: string; page?: number; question?: number }) => selectWorkbookQuestion({ childId: f.ids.child, workbookId: V2, ...at }, f.reader);
  return { ...f, desk, bench };
}

const answersOf = (item: BookItem) => item.answer.parts.map(p => p.value);
const sayOf = (r: { ok: boolean; say?: string }) => r.ok ? "" : r.say ?? "";

describe("selecting a Workbook v2 question", () => {
  it("resolves typed, spoken and tapped references on the desk and the bench to the printed answer row", async () => {
    const f = await setup("shipped");
    for (const r of [await f.desk({ reference: "page 2, number 1" }), await f.desk({ reference: "page two number one" }), await f.desk({ page: 2, question: 1 }),
      await f.bench({ reference: "Page 2, number 1." }), await f.bench({ page: 2, question: 1 })]) {
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (!r.ok) continue;
      expect(r.ref).toEqual({ source: "workbook", workbookId: V2, page: 2, question: 1 });
      expect(r.v2).toMatchObject({ itemId: `v2:${items.fact.id}`, sheetId: items.fact.sheetId, rowId: items.fact.rowId, printedRevision: REV, page: 2, question: 1 });
      expect(r.v2!.workedSteps.length).toBeGreaterThan(0);
      expect(openingLine(r.package as OperationPackage, { page: 2, number: 1 })).toContain("page 2, number 1 today: 5 times 1 equals blank.");
    }
  });

  it("confirms a word problem with its whole printed prompt, and the call opens on it", async () => {
    const f = await setup("printed");
    const r = await f.bench({ page: 2, question: 2 });
    if (!r.ok) throw Error(r.say);
    expect(r.v2!.prompt).toContain("How many muffins are there in all?");
    const opening = openingLine(r.package as OperationPackage, { page: 2, number: 2 });
    expect(opening).toContain("page 2, number 2 today: There are 8 boxes at the bakery. Each one holds 4 muffins. How many muffins are there in all? blank muffins.");
    const started = await f.calls.start({ kind: "admin_test", parentId: r.parentId, childId: r.childId, childName: r.childName, grade: r.grade, startedBy: "admin", package: r.package, confirmWorkbook: true });
    expect(started.ok).toBe(true);
    const said = JSON.stringify(f.store.rows()[0]);
    expect(said).toContain("There are 8 boxes at the bakery.");
    expect(opening).not.toMatch(/\b32\b/);
  });

  it("confirms a question with several answer areas, then holds it with the approved lines before any session", async () => {
    const f = await setup("shipped");
    const desk = await f.desk({ page: 2, question: 4 });
    expect(desk).toEqual({ ok: false, error: "held", say: `${TEMPLATES["held.hello"][0]} ${v2Confirmation({ page: 2, question: 4, prompt: rowOf(items.division, {}, "", "").prompt, parts: items.division.answer.parts })} ${TEMPLATES["held.cannot"][0]} ${TEMPLATES["held.next"][0]}` });
    expect(sayOf(desk)).toContain("Write the quotient and the remainder.");
    f.books.setStatus(V2, "printed");
    const bench = await f.bench({ reference: "page 2 number 4" });
    expect(sayOf(bench)).toMatch(/^Page 2, number 4: .* Write the quotient and the remainder\. Maya cannot teach this question yet\.$/);
    for (const r of [desk, bench]) for (const value of answersOf(items.division)) expect(sayOf(r)).not.toMatch(new RegExp(`(^|\\D)${value}(\\D|$)`));
    expect(f.store.rows()).toEqual([]);
  });

  it("holds a one-answer question Maya cannot teach yet, and never says its answer", async () => {
    const f = await setup("shipped");
    expect(checkQuestionPackage(copiedPackage(items.linear, { source: "workbook", workbookId: V2, page: 2, question: 3 }, 3)).status).toBe("not-checked");
    const r = await f.desk({ reference: "page 2, number 3" });
    expect(r).toMatchObject({ ok: false, error: "held" });
    expect(sayOf(r)).toBe(`Hi, I'm Maya, an AI. Page 2, number 3: 2x + 1 = 9, x = □ ${TEMPLATES["held.cannot"][0]} ${TEMPLATES["held.next"][0]}`);
  });

  it("holds a checked question Maya cannot teach yet (a fraction product) before any session, and never says its answer", async () => {
    const f = await setup("shipped");
    const pkg = copiedPackage(items.half, { source: "workbook", workbookId: V2, page: 2, question: 5 }, 3);
    expect(checkQuestionPackage(pkg).ok).toBe(true);
    expect(mayaTeaches(pkg)).toBe(false);
    const r = await f.desk({ reference: "page 2, number 5" });
    expect(r).toMatchObject({ ok: false, error: "held" });
    expect(sayOf(r)).toContain(TEMPLATES["held.cannot"][0]);
    for (const value of answersOf(items.half)) expect(sayOf(r)).not.toMatch(new RegExp(`(^|\\D)${value}(\\D|$)`));
    expect(mayaTeaches(copiedPackage(items.fact, { source: "workbook", workbookId: V2, page: 2, question: 1 }, 3))).toBe(true);
    expect(f.store.rows()).toEqual([]);
  });

  it("refuses a missing, stale, foreign or damaged answer row with the words of a missing question", async () => {
    const cases: [string, (f: Awaited<ReturnType<typeof setup>>) => void][] = [
      ["no answer row", f => { f.v2Rows.splice(0, f.v2Rows.length, ...f.v2Rows.filter(r => r.question_number !== 1)); }],
      ["a row of an earlier printed revision", f => { f.v2Books.set(V2, { ...f.v2Books.get(V2)!, printedRevision: "b".repeat(28) }); }],
      ["a row of another family", f => { f.v2Rows[0] = { ...f.v2Rows[0], parent_id: FOREIGN_PARENT }; }],
      ["a row whose stored answer does not match its parts", f => { f.v2Rows[0] = { ...f.v2Rows[0], answer_value: "6" }; }],
      ["a row with no worked steps", f => { f.v2Rows[0] = { ...f.v2Rows[0], worked_steps: [] }; }],
      ["a package copy that is not this row's prompt", f => { f.v2Rows[0] = { ...f.v2Rows[0], prompt: "5 × 2 = □" }; }],
      ["a package copy of another item", f => { f.v2Rows[0] = { ...f.v2Rows[0], item_id: "another-item" }; }],
      ["a part whose value is not text", f => { f.v2Rows[0] = { ...f.v2Rows[0], parts: [{ name: "discriminant", kind: "signed-number", value: { toString: null, valueOf: null } }, { name: "solution-kind", kind: "solution-kind", value: "two" }] }; }],
    ];
    for (const [name, damage] of cases) {
      const f = await setup("shipped");
      damage(f);
      const desk = await f.desk({ page: 2, question: 1 });
      expect(desk, name).toEqual({ ok: false, error: "invalid_question", say: WORKBOOK_REFERENCE_REFUSED });
      f.books.setStatus(V2, "printed");
      const bench = await f.bench({ page: 2, question: 1 });
      expect(bench.ok, name).toBe(false);
      expect(sayOf(bench), name).not.toContain("5 × 1");
      expect(f.store.rows(), name).toEqual([]);
    }
  });

  it("refuses a package copy that code did not write", async () => {
    const f = await setup("shipped");
    const ref = { source: "workbook" as const, workbookId: V2, page: PAGE, question: 1 };
    const found = await f.books.question(ref);
    if (found.status !== "found") throw Error("no package");
    const { textSource: _, ...rest } = found.package;
    expect(await resolveV2Question(f.reader.v2, { parent: f.ids.parent, child: f.ids.child, workbook: V2, page: PAGE, question: 1 }, rest as QuestionPackage))
      .toEqual({ kind: "refused", reason: "mismatch" });
  });

  it("refuses a book of another family, an unshipped desk book and an unprinted bench book", async () => {
    const f = await setup("printed");
    expect(await f.desk({ page: 2, question: 1 })).toMatchObject({ ok: false, error: "not_found", say: WORKBOOK_REFERENCE_REFUSED });
    f.v2Books.set(V2, { ...f.v2Books.get(V2)!, printedRevision: null });
    expect(await f.bench({ page: 2, question: 1 })).toMatchObject({ ok: false, say: WORKBOOK_NOT_PRINTED });
    f.v2Books.set(V2, { parentId: FOREIGN_PARENT, childId: f.ids.child, generator: "v2", printedRevision: REV });
    expect(sayOf(await f.bench({ page: 2, question: 1 }))).not.toMatch(/print|5 × 1/i);
    f.books.setStatus(V2, "shipped");
    expect(await f.desk({ page: 2, question: 1 })).toEqual({ ok: false, error: "invalid_question", say: WORKBOOK_REFERENCE_REFUSED });
  });

  it("keeps a v1 book on its package path", async () => {
    const f = await mayaWorkbookFixture();
    const r = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4, number 3" }, f.reader);
    expect(r.ok && r.v2).toBeUndefined();
    expect(r.ok && openingLine(r.package as OperationPackage, { page: 4, number: 3 })).toContain("27 plus 39");
  });
});

describe("the v2 answer row", () => {
  it("says a printed prompt's signs as words, and leaves prose and algebra as printed", () => {
    const pkg = (text: string) => ({ id: "v2:item", text, textSource: "code" as const, ref: { source: "workbook" as const, workbookId: V2, page: 2, question: 1 } });
    expect(v2PrintedPrompt(pkg("For x = -9, 6x + 1 = □"), true)).toBe("For x equals -9, 6x plus 1 equals blank");
    expect(v2PrintedPrompt(pkg("Each box 3 holds 4 − 1 apples. □ apples"), true)).toBe("Each box 3 holds 4 minus 1 apples. blank apples");
    expect(v2PrintedPrompt(pkg("48 ÷ 6 = □"), true)).toBe("48 divided by 6 equals blank");
    expect(v2PrintedPrompt({ ...pkg("5 × 1 = □"), id: "33333333:4:1" })).toBeNull();
    expect(v2PrintedPrompt({ ...pkg("5 × 1 = □"), textSource: "ai" as const })).toBeNull();
  });

  it("leaves bracket and figure layouts to the operation, not the printed line", () => {
    const pkg = (text: string) => ({ id: "v2:item", text, textSource: "code" as const, ref: { source: "workbook" as const, workbookId: V2, page: 2, question: 1 } });
    expect(v2PrintedPrompt(pkg("□ 2)2"), true)).toBeNull();
    expect(v2PrintedPrompt(pkg("□ 7)45"))).toBeNull();
    expect(v2PrintedPrompt(pkg("13 | 13 (?) Total = □"), true)).toBeNull();
    expect(v2PrintedPrompt(pkg("(3 + 4) × 2 = □"), true)).toBe("(3 plus 4) times 2 equals blank");
  });

  it("names every answer area, never a value", () => {
    expect(v2PartsLine([{ name: "answer" }])).toBeNull();
    expect(v2PartsLine([{ name: "quotient" }, { name: "remainder" }])).toBe("Write the quotient and the remainder.");
    expect(v2PartsLine([{ name: "blank-1" }, { name: "blank-2" }, { name: "blank-3" }])).toBe("There are 3 blanks to fill.");
    expect(v2PartsLine([{ name: "x" }, { name: "y" }, { name: "d" }])).toBe("Write the x, the y and the d.");
  });

  it("is checked against the key it was read for", () => {
    const row = rowOf(items.fact, {}, "p", "c");
    const key = { parent: "p", child: "c", workbook: V2, revision: REV, page: PAGE, question: 1 };
    expect(v2ItemOf(row, key)).not.toBeNull();
    for (const k of ["parent", "child", "workbook", "revision", "page", "question"] as const) {
      expect(v2ItemOf(row, { ...key, [k]: k === "page" || k === "question" ? 9 : "other" }), k).toBeNull();
    }
    expect(v2ItemOf({ ...row, answer_kind: "colour" }, key)).toBeNull();
    expect(v2ItemOf({ ...row, accepted_forms: ["6"] }, key)).toBeNull();
  });
});
