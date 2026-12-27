import { describe, expect, it } from "vitest";
import { allLineTexts, createSession, heldReason, lineOffers, plainLanguageProblem, readOptionsFor, step, valuesIn, type LineOffer, type Session, type SessionEvent } from "@/lib/maya";
import { countsMultiples, readAnswer } from "@/lib/maya/numbers";
import { scopeReason } from "@/lib/maya/scope";
import { isTutorQuestion } from "@/lib/maya/tutor";
import { mayaCalls } from "@/lib/maya-call";
import { ruleConversationalModel } from "@/lib/maya-model-fake";
import { teachingPackage } from "@/lib/maya-teaching";
import { spokenMath } from "@/lib/maya-voice-spoken";
import { mayaWorkbookFixture } from "@/lib/maya-workbook-fixture";
import { mayaTeaches, selectWorkbookQuestion } from "@/lib/maya-workbook-question";
import { checkQuestionPackage, QUESTION_PACKAGE_VERSION, type AnswerValue, type OperationPackage, type QuestionPackage, type WorkbookQuestionRef } from "@/lib/question-package";
import { storedContent } from "@/lib/workbook-content";
import { upgradedMultiplesPackage } from "./multiples-copy";

const ref: WorkbookQuestionRef = { source: "workbook", workbookId: "55555555-5555-4555-8555-555555555555", page: 30, question: 1 };
const number = (value: number): AnswerValue => ({ type: "number", value });

function stored(text: string, answer: AnswerValue, at: WorkbookQuestionRef = ref): QuestionPackage {
  return {
    id: `v2:composed-synthetic/1/back/${"question" in at ? at.question : 1}`, ref: at, templateId: null, textSource: "code", text,
    item: { format: "write-number", scorable: false, parentChecked: false, regions: [{ id: "answer", kind: "box", label: null, answer }], checks: [], error: null },
    answer: null, operation: null, steps: [], skill: { standard: "5.1", skills: [] }, level: 5, difficulty: 2, wrongAnswers: [], easierExample: null,
  };
}

function lowest(a: number, b: number): number {
  let n = Math.max(a, b);
  while (n % a !== 0 || n % b !== 0) n++;
  return n;
}
const line = (a: number, b: number, at?: WorkbookQuestionRef) => stored(`LCM(${a},${b}) = □`, number(lowest(a, b)), at);

const EQUATION = /(?<![\d×+] ?)(\d+) ([×+]) (\d+) = (\d+)/g;
const falseEquation = (text: string) => [...text.matchAll(EQUATION)].find(([, x, op, y, z]) => (op === "×" ? Number(x) * Number(y) : Number(x) + Number(y)) !== Number(z))?.[0] ?? null;

describe("lowest common multiple in a v2 workbook", () => {
  it("reads a printed book's question as one Maya teaches", () => {
    const pkg = upgradedMultiplesPackage(line(6, 8))!;
    expect(pkg.operation).toEqual({ kind: "common-multiple", operands: [6, 8] });
    expect(storedContent({ schemaVersion: QUESTION_PACKAGE_VERSION, package: line(6, 8) }, ref)).toEqual({ status: "found", package: pkg });
    expect(pkg.wrongAnswers.map((w) => w.value)).toEqual([48, 8, 2, 14].map(number));
  });

  it("teaches every pair up to 20 in the live voice, with an easier one that has another answer", () => {
    for (let a = 2; a <= 20; a++) for (let b = 2; b <= 20; b++) {
      if (a === b) continue;
      const label = `LCM(${a},${b})`;
      const pkg = upgradedMultiplesPackage(line(a, b)) as OperationPackage;
      expect(pkg, label).not.toBeNull();
      expect(mayaTeaches(pkg), label).toBe(true);
      expect(isTutorQuestion(teachingPackage(pkg) as OperationPackage), label).toBe(true);
      expect(pkg.easierExample.answer, label).not.toEqual(pkg.answer.value);
      expect(pkg.wrongAnswers.map((w) => w.value), label).not.toContainEqual(pkg.answer.value);
    }
  });

  it.each([
    ["a stored answer that is only a shared multiple", stored("LCM(6,8) = □", number(48))],
    ["the same number twice", stored("LCM(6,6) = □", number(6))],
    ["three numbers", stored("LCM(2,3,4) = □", number(12))],
    ["a greatest common factor", stored("GCF(6,8) = □", number(2))],
    ["a question that is not from a v2 book", { ...line(6, 8), id: "6-8" }],
  ])("leaves alone %s", (_, pkg) => {
    expect(upgradedMultiplesPackage(pkg)).toBeNull();
    expect(checkQuestionPackage(pkg).status).toBe("not-checked");
    expect(heldReason(teachingPackage(pkg))).not.toBeNull();
  });

  it("takes the child's own work on the two numbers, and nothing else, as part of the question", () => {
    const pkg = upgradedMultiplesPackage(line(6, 15)) as OperationPackage;
    for (const text of ["6 x 15", "15 x 6", "6 + 15", "15 + 15", "15 x 2", "6 x 5", "60 + 15", "15 ÷ 6", "18 ÷ 6"]) expect(scopeReason(pkg, text, false), text).toBeNull();
    for (const text of ["7 x 8", "100 + 200"]) expect(scopeReason(pkg, text, false), text).toBe("changed_problem");
  });

  it("hears a list of multiples as work, not as an answer", () => {
    const heard = (a: number, b: number, text: string) => readAnswer(text, readOptionsFor(upgradedMultiplesPackage(line(a, b)) as OperationPackage)).final;
    for (const text of ["15, 30", "15 and 30 and 45", "6, 12, 18, and then 24", "the multiples of 6 are 6, 12, 18", "fifteen thirty forty five"]) {
      expect(countsMultiples(text, [6, 15]), text).toBe(true);
      expect(heard(6, 15, text), text).toBeNull();
    }
    for (const text of ["30", "15, 30, so it's 30", "30 because 6 times 5 is 30"]) expect(heard(6, 15, text), text).toEqual(number(30));
    expect(heard(6, 8, "8, 16")).toEqual(number(16));
    expect(heard(6, 8, "8, 16, 24")).toBeNull();
  });

  it("says the question in words", () => {
    expect(spokenMath("Try LCM(6,8).")).toBe("Try the LCM of 6 and 8.");
    expect(spokenMath("The LCM(6, 8) = 24.")).toBe("the LCM of 6 and 8 equals 24.");
  });
});

const QUESTIONS: [number, number][] = [[6, 8], [4, 12], [4, 6], [2, 3], [7, 9], [12, 20], [8, 20]];

describe("what Maya says for them", () => {
  it.each(QUESTIONS)("LCM(%i,%i): every line is true and plain, and no help line has the answer", (a, b) => {
    const pkg = upgradedMultiplesPackage(line(a, b)) as OperationPackage;
    const right = lowest(a, b);
    for (const text of allLineTexts(pkg)) {
      expect(text).not.toMatch(/[{}]|undefined|NaN|null/);
      expect(falseEquation(text), text).toBeNull();
      expect(plainLanguageProblem(text.replace("Now put it all together.", "")), text).toBeNull();
    }
    let s: Session = createSession({ callId: "lcm", package: pkg, random: 3 });
    const send = (e: SessionEvent) => { s = step(s, e).session; };
    send({ type: "start", at: 0 });
    send({ type: "proposal", at: 0, proposal: { version: 2, act: "open", parts: [{ line: "open.hello" }] } });
    send({ type: "child_turn", at: 1, text: "Show me." });
    const offers = (lineOffers(s).guide ?? []) as LineOffer[];
    expect(offers.length).toBeGreaterThan(0);
    for (const o of offers.filter((x) => x.requires?.answer !== "right")) {
      for (const t of o.texts) expect(right !== Math.max(a, b) && valuesIn(t).some((v) => v.type === "number" && v.value === right), `${o.line}: ${t}`).toBe(false);
    }
  });

  it.each(QUESTIONS)("LCM(%i,%i): a whole session never gives the answer first or praises a wrong one", async (a, b) => {
    const f = await mayaWorkbookFixture((at) => line(a, b, at));
    const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 1" }, f.reader);
    if (!selected.ok) throw Error(selected.say);
    const calls = mayaCalls({ ...f.seams, model: () => ruleConversationalModel() });
    const right = String(lowest(a, b));
    const wrong = String(lowest(a, b) + 1);
    const gives = new RegExp(`(?:=|is|answer is|it's|that makes) ${right}\\b(?! (?:a|in|also)\\b)`, "i");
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
      for (const text of said.slice(0, turns.indexOf(right) + 1)) {
        if (Number(right) === Math.max(a, b)) expect(text).not.toMatch(gives);
        else expect(valuesIn(text).some((v) => v.type === "number" && v.value === Number(right)), text).toBe(false);
      }
      expect(said[turns.indexOf(wrong) + 1]).not.toMatch(/^(?:yes\b|that's right|that's it|correct|you got it|exactly|nice|great|good job|well done)/i);
      expect(said.length).toBeGreaterThan(turns.indexOf(right) + 1);
    }
  }, 60_000);
});
