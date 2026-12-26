import { describe, expect, it } from "vitest";
import { allLineTexts, createSession, heldReason, lineOffers, plainLanguageProblem, step, valuesIn, type LineOffer, type Session, type SessionEvent } from "@/lib/maya";
import { isTutorQuestion } from "@/lib/maya/tutor";
import { mayaCalls } from "@/lib/maya-call";
import { ruleConversationalModel } from "@/lib/maya-model-fake";
import { teachingPackage } from "@/lib/maya-teaching";
import { mayaWorkbookFixture } from "@/lib/maya-workbook-fixture";
import { mayaTeaches, selectWorkbookQuestion } from "@/lib/maya-workbook-question";
import { checkQuestionPackage, QUESTION_PACKAGE_VERSION, type AnswerValue, type OperationPackage, type QuestionPackage, type WorkbookQuestionRef } from "@/lib/question-package";
import { storedContent } from "@/lib/workbook-content";
import type { BookItem } from "@/lib/workbook-v2/contract";
import { mulLine } from "@/lib/workbook-v2/shapes/mul-line";
import { mulLineRecall } from "@/lib/workbook-v2/shapes/mul-line-recall";
import type { Shape } from "@/lib/workbook-v2/shapes/shape";
import { copiedPackage } from "./package-copy";
import { upgradedTimesPackage } from "./times-copy";

const ref: WorkbookQuestionRef = { source: "workbook", workbookId: "55555555-5555-4555-8555-555555555555", page: 30, question: 1 };
const number = (value: number): AnswerValue => ({ type: "number", value });

function stored(text: string, answer: AnswerValue, at: WorkbookQuestionRef = ref): QuestionPackage {
  return {
    id: `v2:composed-synthetic/1/back/${"question" in at ? at.question : 1}`, ref: at, templateId: null, textSource: "code", text,
    item: { format: "write-number", scorable: false, parentChecked: false, regions: [{ id: "answer", kind: "box", label: null, answer }], checks: [], error: null },
    answer: null, operation: null, steps: [], skill: { standard: "3.5", skills: [] }, level: 5, difficulty: 2, wrongAnswers: [], easierExample: null,
  };
}
const line = (a: number, b: number, at?: WorkbookQuestionRef) => stored(`${a} × ${b} = □`, number(a * b), at);

function copied(shape: Shape<unknown, unknown>, question: { a: number; b: number }): QuestionPackage {
  return copiedPackage({
    id: "item", sheetId: "s", side: "front", rowId: "r", number: 1, shape: shape.id, shapeVersion: shape.version,
    question, face: shape.face(question), answer: shape.answer(question), steps: [], difficulty: 0,
  } as unknown as BookItem, ref, 5);
}

const EQUATION = /(?<![\d×+] ?)(\d+) × (\d+)(?: \+ (\d+))? = (\d+)/g;
const falseEquation = (text: string) => [...text.matchAll(EQUATION)].find((m) => Number(m[1]) * Number(m[2]) + Number(m[3] ?? 0) !== Number(m[4]))?.[0] ?? null;

describe("times by a one-digit number, written on a line", () => {
  it.each([["mul.line", mulLine], ["mul.line-recall", mulLineRecall]] as const)("%s: publish gives a checked question Maya teaches, the same as reading a printed book", (_, shape) => {
    for (const [a, b] of [[13, 8], [46, 2], [30, 4], [105, 6], [990, 9], [208, 7], [11, 9]]) {
      const pkg = copied(shape as Shape<unknown, unknown>, { a, b });
      expect(pkg.operation, pkg.text).toEqual({ kind: "multiply", operands: [a, b] });
      expect(pkg.answer?.value).toEqual(number(a * b));
      expect(mayaTeaches(pkg), pkg.text).toBe(true);
      expect(storedContent({ schemaVersion: QUESTION_PACKAGE_VERSION, package: { ...line(a, b), id: pkg.id } }, ref)).toEqual({ status: "found", package: pkg });
    }
  });

  it("teaches every 2 and 3 digit number times 2 to 9, in the live voice, ones first as the book does", () => {
    for (let a = 10; a <= 999; a++) for (let b = 2; b <= 9; b++) {
      const label = `${a} × ${b}`;
      const pkg = upgradedTimesPackage(line(a, b)) as OperationPackage;
      expect(pkg, label).not.toBeNull();
      if ((a + b) % 7 === 0) {
        expect(mayaTeaches(pkg), label).toBe(true);
        expect(isTutorQuestion(teachingPackage(pkg) as OperationPackage), label).toBe(true);
      }
      expect(pkg.steps[0], label).toMatchObject({ kind: "multiply-digit", place: "ones", top: a % 10, multiplier: b });
      expect(pkg.easierExample.answer, label).not.toEqual(pkg.answer.value);
    }
  });

  it("offers an easier one that carries when the question carries", () => {
    const easier = (a: number, b: number) => (upgradedTimesPackage(line(a, b)) as OperationPackage).easierExample;
    expect(easier(367, 4).text).toBe("14 × 3 = ?");
    expect(easier(123, 2).text).toBe("12 × 3 = ?");
    expect(easier(367, 4).steps.some((s) => s.kind === "multiply-digit" && s.carryOut > 0)).toBe(true);
  });

  it("names the carry left out, and never lists the right answer as wrong", () => {
    expect(upgradedTimesPackage(line(26, 4))!.wrongAnswers.map((w) => w.value)).toEqual([number(84), number(30), number(105)]);
    expect(upgradedTimesPackage(line(12, 3))!.wrongAnswers.map((w) => w.value)).toEqual([number(15), number(37)]);
  });

  it.each([
    ["a stored answer that is not the product", stored("13 × 8 = □", number(105))],
    ["a two-digit multiplier", stored("13 × 20 = □", number(260))],
    ["a one-digit first number", stored("7 × 8 = □", number(56))],
    ["a missing factor", stored("13 × □ = 104", number(8))],
    ["a sum with more to do", stored("51 × 9+5", number(464))],
    ["a question that is not from a v2 book", { ...line(13, 8), id: "13-8" }],
  ])("leaves alone %s", (_, pkg) => {
    expect(upgradedTimesPackage(pkg)).toBeNull();
    expect(checkQuestionPackage(pkg).status).toBe("not-checked");
    expect(heldReason(teachingPackage(pkg))).not.toBeNull();
  });
});

const QUESTIONS: [number, number][] = [[13, 8], [46, 2], [30, 4], [105, 6], [987, 9], [208, 7], [123, 3]];

describe("what Maya says for them", () => {
  it.each(QUESTIONS)("%i × %i: every line is true and plain, and no help line has the answer", (a, b) => {
    const pkg = upgradedTimesPackage(line(a, b)) as OperationPackage;
    for (const text of allLineTexts(pkg)) {
      expect(text).not.toMatch(/[{}]|undefined|NaN|null/);
      expect(falseEquation(text), text).toBeNull();
      expect(plainLanguageProblem(text.replace("Now put it all together.", "")), text).toBeNull();
    }
    let s: Session = createSession({ callId: "times", package: pkg, random: 3 });
    const send = (e: SessionEvent) => { s = step(s, e).session; };
    send({ type: "start", at: 0 });
    send({ type: "proposal", at: 0, proposal: { version: 2, act: "open", parts: [{ line: "open.hello" }] } });
    send({ type: "child_turn", at: 1, text: "Show me." });
    const offers = (lineOffers(s).guide ?? []) as LineOffer[];
    expect(offers.length).toBeGreaterThan(0);
    for (const o of offers.filter((x) => x.requires?.answer !== "right")) {
      for (const t of o.texts) expect(valuesIn(t).some((v) => v.type === "number" && v.value === a * b), `${o.line}: ${t}`).toBe(false);
    }
  });

  it.each(QUESTIONS)("%i × %i: a whole session never gives the answer first or praises a wrong one", async (a, b) => {
    const f = await mayaWorkbookFixture((at) => line(a, b, at));
    const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 1" }, f.reader);
    if (!selected.ok) throw Error(selected.say);
    const calls = mayaCalls({ ...f.seams, model: () => ruleConversationalModel() });
    const wrong = String(a * b + 1);
    const right = String(a * b);
    for (const turns of [["I don't know how to start.", "Show me.", "Help.", "Show me.", wrong, right, "Okay."], [wrong, "Help.", "Show me.", "I don't get it.", right, "Okay."]]) {
      let now = await f.calls.start({ ...selected, kind: "admin_test", confirmWorkbook: true, startedBy: "admin" });
      if (!now.ok) throw Error(now.error);
      const said = [now.output.say.join(" ")];
      for (const text of turns) {
        if (now.view.status === "ended") break;
        f.advance();
        now = await calls.input(now.view.id, now.view.revision, { type: "child", text }, "Iris");
        if (!now.ok) throw Error(now.error);
        said.push(now.output.say.join(" "));
      }
      for (const text of said) expect(falseEquation(text), text).toBeNull();
      for (const text of said.slice(0, turns.indexOf(right) + 1)) expect(valuesIn(text).some((v) => v.type === "number" && v.value === a * b), text).toBe(false);
      expect(said[turns.indexOf(wrong) + 1]).not.toMatch(/^(?:yes\b|that's right|that's it|correct|you got it|exactly|nice|great|good job|well done)/i);
      expect(said.length).toBeGreaterThan(turns.indexOf(right) + 1);
    }
  }, 60_000);
});
