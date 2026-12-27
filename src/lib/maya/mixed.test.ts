import { describe, expect, it } from "vitest";
import {
  allLineTexts,
  createSession,
  heldReason,
  lineOffers,
  plainLanguageProblem,
  rightForQuestion,
  step,
  TEMPLATES,
  valuesIn,
  type LineOffer,
  type Session,
  type SessionEvent,
} from "@/lib/maya";
import { teachingPackage } from "@/lib/maya-teaching";
import { mayaTeaches, selectWorkbookQuestion } from "@/lib/maya-workbook-question";
import { mayaWorkbookFixture } from "@/lib/maya-workbook-fixture";
import { mayaCalls } from "@/lib/maya-call";
import { noteFacts } from "@/lib/maya-call-note";
import { ruleConversationalModel } from "@/lib/maya-model-fake";
import {
  checkQuestionPackage,
  equivalent,
  operationProblem,
  operationResult,
  operationText,
  type AnswerValue,
  type FractionOperand,
  type Operation,
  type OperationPackage,
  type QuestionPackage,
} from "@/lib/question-package";
import { upgradedFractionPackage } from "@/lib/workbook-v2-publish/fraction-copy";
import { mixedSteps, mixedView } from "./mixed";
import { readOptionsFor } from "./fractions";
import { packageLines, spokenOffer } from "./lines";
import { readAnswer } from "./numbers";
import { scopeReason } from "./scope";
import { spokenMath } from "@/lib/maya-voice-spoken";

const W = (value: number): FractionOperand => ({ type: "number", value });
const F = (numerator: number, denominator: number): FractionOperand => ({ type: "fraction", numerator, denominator });
const M = (whole: number, numerator: number, denominator: number): FractionOperand => ({ type: "mixed", whole, numerator, denominator });
const add = (a: FractionOperand, b: FractionOperand): Operation => ({ kind: "fraction-add", operands: [a, b] });
const sub = (a: FractionOperand, b: FractionOperand): Operation => ({ kind: "fraction-subtract", operands: [a, b] });

const printed = (v: FractionOperand) => (v.type === "number" ? String(v.value) : v.type === "fraction" ? `${v.numerator}⁄${v.denominator}` : `${v.whole} ${v.numerator}⁄${v.denominator}`);
const promptOf = (op: Operation) => {
  const [a, b] = op.operands as [FractionOperand, FractionOperand];
  return `${printed(a)} ${op.kind === "fraction-add" ? "+" : "−"} ${printed(b)} = □`;
};

const ref = { source: "workbook" as const, workbookId: "55555555-5555-4555-8555-555555555555", page: 31, question: 1 };
function stored(op: Operation, answer: AnswerValue = operationResult(op), at: typeof ref = ref): QuestionPackage {
  return {
    id: `v2:composed-synthetic/1/back/${at.question}`, ref: at, templateId: null, textSource: "code", text: promptOf(op),
    item: { format: "write-number", scorable: false, parentChecked: false, regions: [{ id: "answer", kind: "box", label: null, answer }], checks: [], error: null },
    answer: null, operation: null, steps: [], skill: { standard: "3.5", skills: [] }, level: 5, difficulty: 2, wrongAnswers: [], easierExample: null,
  };
}

const kinds = (op: Operation) => mixedSteps(op)?.map((s) => s.kind);

describe("Maya follows the book for mixed numbers: wholes and fractions apart, then regroup or borrow", () => {
  it("adds 7 12/17 + 9 14/17 as 26/17 and 16, then makes 1 more whole", () => {
    const steps = mixedSteps(add(M(7, 12, 17), M(9, 14, 17)))!;
    expect(steps.map((s) => s.kind)).toEqual(["combine-numerators", "combine-wholes", "regroup-fraction", "result"]);
    expect(steps[0]).toMatchObject({ numerators: [12, 14], numerator: 26, denominator: 17 });
    expect(steps[1]).toMatchObject({ wholes: [7, 9], total: 16 });
    expect(steps[2]).toMatchObject({ from: { numerator: 26, denominator: 17 }, whole: 16, rest: { numerator: 9, denominator: 17 }, total: 17 });
    expect(steps[3]).toMatchObject({ value: { type: "mixed", whole: 17, numerator: 9, denominator: 17 } });
  });

  it("makes a whole number when the fractions fill a whole: 2 7/17 + 2 10/17 = 5", () => {
    const steps = mixedSteps(add(M(2, 7, 17), M(2, 10, 17)))!;
    expect(steps.at(-2)).toMatchObject({ kind: "regroup-fraction", rest: { numerator: 0 }, total: 5 });
    expect(steps.at(-1)).toMatchObject({ value: { type: "number", value: 5 } });
  });

  it("keeps the whole of a mixed number plus a fraction, and only adds the wholes of a whole plus a mixed number", () => {
    expect(kinds(add(M(2, 3, 17), F(5, 17)))).toEqual(["combine-numerators", "result"]);
    expect(kinds(add(W(3), M(4, 5, 12)))).toEqual(["combine-wholes", "result"]);
  });

  it("finds a common denominator and simplifies the fraction part last", () => {
    expect(kinds(add(M(2, 3, 4), M(1, 5, 6)))).toEqual(["common-denominator", "combine-numerators", "combine-wholes", "regroup-fraction", "result"]);
    expect(kinds(add(M(1, 1, 4), M(2, 1, 4)))).toEqual(["combine-numerators", "combine-wholes", "simplify", "result"]);
  });

  it("borrows 1 whole when the fraction to take away is bigger, and when the first number is whole", () => {
    const steps = mixedSteps(sub(M(5, 3, 14), M(2, 9, 14)))!;
    expect(steps.map((s) => s.kind)).toEqual(["borrow-whole", "combine-numerators", "combine-wholes", "simplify", "result"]);
    expect(steps[0]).toMatchObject({ whole: 5, from: { numerator: 3, denominator: 14 }, to: { numerator: 17, denominator: 14 }, left: 4 });
    expect(steps[2]).toMatchObject({ wholes: [4, 2], total: 2 });
    expect(mixedSteps(sub(W(6), F(3, 11)))![0]).toMatchObject({ kind: "borrow-whole", from: { numerator: 0, denominator: 11 }, to: { numerator: 11, denominator: 11 }, left: 5 });
  });

  it("has no steps for a whole number plus a fraction, or a difference whose fractions cancel, so Maya holds them", () => {
    expect(mixedSteps(add(W(13), F(2, 5)))).toBeNull();
    expect(mixedSteps(sub(M(3, 2, 5), M(1, 2, 5)))).toBeNull();
    expect(mixedSteps(add(F(1, 5), F(2, 5)))).toBeNull();
  });
});

describe("the mixed-number lines", () => {
  const KEYS = ["point.wholes", "point.wholes.borrowed", "operation.wholes.add", "operation.wholes.subtract", "point.regroup", "operation.regroup", "operation.regroup.exact",
    "point.borrow", "point.borrow.whole", "operation.borrow", "operation.borrow.whole"] as const;
  it("has 5 to 8 plain wordings for every new line (D-202)", () => {
    for (const key of KEYS) {
      const wordings = TEMPLATES[key] as readonly string[];
      expect(wordings.length, key).toBeGreaterThanOrEqual(5);
      expect(wordings.length, key).toBeLessThanOrEqual(8);
      for (const w of wordings) {
        expect(plainLanguageProblem(w.replace(/\{\w+\}/g, "x")), w).toBeNull();
        expect(w, w).not.toMatch(/, (so|then|because|since) /);
      }
    }
  });
});

const viewOf = (op: Operation) => mixedView(upgradedFractionPackage(stored(op)) as OperationPackage);
const BORROW = viewOf(sub(M(5, 1, 14), M(2, 9, 14)));
const CARRY = viewOf(add(M(7, 12, 17), M(9, 14, 17)));
const linesOf = (pkg: OperationPackage, id: string) => packageLines(pkg).help(id, "due").flatMap((o) => o.texts);

describe("what a child hears on a borrow question", () => {
  it("never says 1 parts, or that the page shows 4 when it shows 5", () => {
    const texts = allLineTexts(BORROW);
    for (const t of texts) expect(t).not.toMatch(/\b1 parts\b|borrowed whole|extra whole/);
    for (const t of linesOf(BORROW, "wholes").filter((x) => /whole numbers? (?:is|are)/.test(x))) expect(t).toContain("5");
  });

  it("keeps a spoken way to show the trade when the first number is whole", () => {
    const whole = viewOf(sub(W(6), F(3, 11)));
    const show = packageLines(whole).help("borrow", "due").find((o) => o.line === "step.show")!;
    expect(spokenOffer(show).texts.join(" ")).toContain("Change the 1 whole into 11/11.");
  });

  it("says fractions with names up to twentieths, for old fraction questions too", () => {
    expect(spokenMath("12/17 + 14/17 = 26/17")).toBe("twelve seventeenths plus fourteen seventeenths equals twenty six seventeenths");
    expect(spokenMath("5 1/14 − 2 9/14")).toBe("five and one fourteenth minus two and nine fourteenths");
    expect(spokenMath("5/18 + 7/18")).toBe("five eighteenths plus seven eighteenths");
    expect(spokenMath("9/20 − 3/20")).toBe("nine twentieths minus three twentieths");
  });
});

describe("hearing mixed numbers", () => {
  const mixed = (whole: number, numerator: number, denominator: number) => ({ type: "mixed", whole, numerator, denominator });
  it.each([
    ["Seventeen and nine seventeenths.", mixed(17, 9, 17)], ["17 and 9/17.", mixed(17, 9, 17)],
    ["17 wholes and 9/17", mixed(17, 9, 17)], ["It makes 1 whole and 9/17.", mixed(1, 9, 17)],
    ["one whole, and nine seventeenths", mixed(1, 9, 17)], ["five wholes and a half", mixed(5, 1, 2)],
  ])("reads %j as one mixed number", (said, value) => {
    expect(valuesIn(said, readOptionsFor(CARRY))).toEqual([value]);
  });

  it("keeps wholes and other counts apart", () => {
    expect(valuesIn("2 wholes and 3 ones", readOptionsFor(CARRY))).toEqual([{ type: "number", value: 2 }, { type: "number", value: 3 }]);
  });

  it("reads the step between, and only the one this question has", () => {
    const parts = (whole: number, numerator: number, denominator: number) => [{ type: "number", value: whole }, { type: "fraction", numerator, denominator }];
    expect(valuesIn("Four and fifteen fourteenths.", readOptionsFor(BORROW))).toEqual(parts(4, 15, 14));
    expect(valuesIn("16 and 26/17", readOptionsFor(CARRY))).toEqual(parts(16, 26, 17));
    expect(readAnswer("5 and 15/14", readOptionsFor(BORROW))).toMatchObject({ kept: [], final: null });
    expect(readAnswer("5 15/14", readOptionsFor(BORROW))).toMatchObject({ kept: [], final: null });
    expect(readAnswer("4 16/14", readOptionsFor(BORROW))).toMatchObject({ kept: [], final: null });
    expect(valuesIn("16 and 26/17", { fractions: true })).toEqual([]);
  });

  it("reads the step between the same way when it is typed without and", () => {
    for (const [typed, spoken, pkg] of [["16 26/17", "16 and 26/17", CARRY], ["4 15/14", "4 and 15/14", BORROW], ["I got 16 26/17.", "I got 16 and 26/17.", CARRY], ["is it 4 15/14?", "is it 4 and 15/14?", BORROW]] as const) {
      expect(valuesIn(typed, readOptionsFor(pkg)), typed).toHaveLength(2);
      expect(readAnswer(typed, readOptionsFor(pkg)), typed).toEqual(readAnswer(spoken, readOptionsFor(pkg)));
    }
    expect(valuesIn("16 26/17", { fractions: true })).toEqual([]);
  });
});

describe("the parent note", () => {
  it.each([
    [add(M(7, 12, 17), M(9, 14, 17)), "wholes", "adding the whole numbers"], [add(M(7, 12, 17), M(9, 14, 17)), "regroup", "making a whole from the fraction"],
    [sub(M(5, 1, 14), M(2, 9, 14)), "borrow", "taking 1 whole to make a bigger fraction"],
  ])("says where the child got stuck, from the stored question", (op, step, words) => {
    const pkg = upgradedFractionPackage(stored(op)) as OperationPackage;
    const outcome = { reason: "child_stopped", assistance: "hint", paperStatus: "unknown", understanding: "uncertain", highestHint: 1, safetyFlag: false, safetySeverity: null, mishearing: { confirmations: 0, corrections: 0 }, seconds: 60 } as const;
    expect(pkg.steps.map((s) => s.id)).not.toContain(step);
    expect(noteFacts({ outcome, event: { result: "wrong", stuckStep: step } as never, package: pkg, question: pkg.ref }).stuckOn).toBe(words);
  });
});

describe("the child's own order", () => {
  it.each(["Five minus two is three.", "5 - 2 = 3", "1/14 minus 9/14", "9 minus 1 is 8", "nine take away one is eight", "3 minus 1 is 2", "4 minus 2 is 2", "15 minus 9 is 6"])("takes %j as work on 5 1/14 − 2 9/14", (said) => {
    expect(scopeReason(BORROW, said, false)).toBeNull();
  });

  it("takes the whole printed question as the same question", () => {
    for (const said of ["7 12/17 + 9 14/17", "What is 7 and 12/17 plus 9 and 14/17?", "9 14/17 + 7 12/17"]) expect(scopeReason(CARRY, said, false), said).toBeNull();
    expect(scopeReason(BORROW, "5 1/14 - 2 9/14", false)).toBeNull();
    expect(scopeReason(BORROW, "2 9/14 - 5 1/14", false)).toBe("changed_problem");
    expect(scopeReason(CARRY, "7 12/17 + 8 14/17", false)).toBe("changed_problem");
  });

  it("takes the wholes and the fractions of a sum in any order, and still turns away other work", () => {
    for (const said of ["7 plus 9 is 16", "9 plus 7", "12/17 plus 14/17", "14 plus 12"]) expect(scopeReason(CARRY, said, false), said).toBeNull();
    for (const said of ["8 plus 3 is 11", "5 minus 2 is 3"]) expect(scopeReason(CARRY, said, false), said).toBe("changed_problem");
    expect(scopeReason(BORROW, "8 minus 3 is 5", false)).toBe("changed_problem");
  });
});

const NUM = String.raw`\d+ \d+/\d+|\d+/\d+|\d+`;
const SIDE = String.raw`(?:${NUM})(?: [+−] (?:${NUM}))*`;
const EQUATION = new RegExp(String.raw`(?<![\d/÷×+−] ?)(${SIDE}) = (${SIDE})(?![\d/])`, "g");

function valueOfSide(side: string): [number, number] {
  let top = 0, bottom = 1;
  for (const m of side.matchAll(new RegExp(String.raw`(^|[+−]) ?(${NUM})`, "g"))) {
    const t = m[2].match(/^(?:(\d+) )?(\d+)\/(\d+)$/);
    const [n, d] = t ? [Number(t[1] ?? 0) * Number(t[3]) + Number(t[2]), Number(t[3])] : [Number(m[2]), 1];
    const sign = m[1] === "−" ? -1 : 1;
    top = top * d + sign * n * bottom;
    bottom *= d;
  }
  return [top, bottom];
}

function falseEquation(text: string): string | null {
  for (const m of text.matchAll(EQUATION)) {
    const [a, b] = valueOfSide(m[1]), [c, d] = valueOfSide(m[2]);
    if (a * d !== b * c) return m[0];
  }
  return null;
}

function call(pkg: OperationPackage, said: string) {
  let s: Session = createSession({ callId: "mixed-call", package: pkg, random: 3 });
  const send = (e: SessionEvent) => {
    s = step(s, e).session;
  };
  send({ type: "start", at: 0 });
  send({ type: "proposal", at: 0, proposal: { version: 2, act: "open", parts: [{ line: "open.hello" }] } });
  send({ type: "child_turn", at: 1, text: said });
  return s;
}

const OPERANDS = (form: "whole" | "fraction" | "mixed", d: number, wholes: number[]): FractionOperand[] =>
  form === "whole" ? wholes.map(W) : Array.from({ length: d - 1 }, (_, i) => i + 1).flatMap((n) => (form === "fraction" ? [F(n, d)] : wholes.map((w) => M(w, n, d))));

function generated(): Operation[] {
  const pairs: [number, number][] = [...Array.from({ length: 11 }, (_, i): [number, number] => [i + 2, i + 2]), [2, 3], [3, 4], [4, 6], [2, 5], [6, 8], [3, 8], [5, 10], [4, 12]];
  const out: Operation[] = [];
  const forms = { add: [["mixed", "fraction"], ["fraction", "mixed"], ["mixed", "mixed"], ["whole", "mixed"], ["mixed", "whole"]], subtract: [["mixed", "fraction"], ["whole", "fraction"], ["mixed", "mixed"], ["mixed", "whole"]] } as const;
  for (const [d1, d2] of pairs) {
    for (const [l, r] of forms.add) for (const a of OPERANDS(l, d1, [1, 4])) for (const b of OPERANDS(r, d2, [2])) out.push(add(a, b));
    for (const [l, r] of forms.subtract) for (const a of OPERANDS(l, d1, [3, 6])) for (const b of OPERANDS(r, d2, [1])) out.push(sub(a, b));
  }
  return out.filter((op) => operationProblem(op) === null);
}

describe("brute force: every generated mixed sum and difference", () => {
  const all = generated();

  it("is taught as a checked package with a smaller easier example, or held politely with nothing to give away", () => {
    let taught = 0;
    for (const op of all) {
      const raw = stored(op);
      const up = upgradedFractionPackage(raw);
      const label = promptOf(op);
      if (up === null) {
        expect(checkQuestionPackage(raw).status, label).toBe("not-checked");
        expect(heldReason(teachingPackage(raw)), label).not.toBeNull();
        continue;
      }
      taught++;
      expect(checkQuestionPackage(up).ok, label).toBe(true);
      expect(mayaTeaches(up), label).toBe(true);
      const pkg = up as OperationPackage;
      expect(equivalent(pkg.easierExample.answer, pkg.answer.value), label).toBe(false);
      expect(operationText(pkg.easierExample.operation).match(/\d/g)!.length, label).toBeLessThanOrEqual(operationText(pkg.operation).match(/\d/g)!.length);
      const view = mixedView(pkg);
      expect([...view.steps, ...view.easierExample.steps].map((s) => s.kind), label).not.toContain("to-improper");
    }
    expect(taught / all.length).toBeGreaterThan(0.85);
  });

  it("says only true equations in every line, and never the answer in a help line", () => {
    for (const [i, op] of all.entries()) {
      if (i % 6 !== 0) continue;
      const up = upgradedFractionPackage(stored(op)) as OperationPackage | null;
      if (!up) continue;
      const label = promptOf(op);
      for (const text of allLineTexts(up)) {
        expect(text, `${label}: ${text}`).not.toMatch(/[{}]|undefined|NaN|null/);
        expect(falseEquation(text), `${label}: ${text}`).toBeNull();
        expect(plainLanguageProblem(text.replace("Now put it all together.", "")), text).toBeNull();
      }
      const offers = (lineOffers(call(up, "Show me.")).guide ?? []) as LineOffer[];
      const answer = up.answer.value;
      const equals = (t: string) => [...t.matchAll(EQUATION)].some((m) => equivalent({ type: "fraction", numerator: valueOfSide(m[2])[0], denominator: valueOfSide(m[2])[1] }, answer));
      const reveals = (t: string) => answer.type === "number" ? equals(t) : valuesIn(t, { fractions: true }).some((v) => rightForQuestion(up, v));
      for (const o of offers.filter((x) => x.requires?.answer !== "right")) for (const t of o.texts) expect(reveals(t), `${label} ${o.line}: ${t}`).toBe(false);
    }
  });
});

const PRAISE = /^(?:yes\b|that's right|that's it|correct|you got it|exactly|nice|great|good job|well done)/i;

async function bench(op: Operation, turns: string[]) {
  const answer = operationResult(op);
  const f = await mayaWorkbookFixture((r) => stored(op, answer, r));
  const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 1" }, f.reader);
  if (!selected.ok) throw Error(selected.say);
  let started = await f.calls.start({ ...selected, kind: "admin_test", confirmWorkbook: true, startedBy: "admin" });
  if (!started.ok) throw Error(started.error);
  const conversational = mayaCalls({ ...f.seams, model: () => ruleConversationalModel() });
  const said = [started.output.say.join(" ")];
  for (const text of turns) {
    if (started.view.status === "ended") break;
    f.advance();
    started = await conversational.input(started.view.id, started.view.revision, { type: "child", text }, "Iris");
    if (!started.ok) throw Error(started.error);
    said.push(started.output.say.join(" "));
  }
  return { said, outcome: started.view.outcome?.reason, answer };
}

const textOf = (v: AnswerValue) => (v.type === "number" ? String(v.value) : v.type === "fraction" ? `${v.numerator}/${v.denominator}` : v.type === "mixed" ? `${v.whole} ${v.numerator}/${v.denominator}` : "");
const wrongOf = (v: AnswerValue): AnswerValue => (v.type === "number" ? { type: "number", value: v.value + 1 } : v.type === "mixed" ? { ...v, whole: v.whole + 1 } : v);

describe("scripted sessions on the admin bench never give the answer away", () => {
  const ops = [
    add(M(7, 12, 17), M(9, 14, 17)), add(M(2, 7, 17), M(2, 10, 17)), add(M(4, 6, 13), F(5, 13)), add(F(3, 11), M(6, 9, 11)),
    add(W(3), M(4, 5, 12)), add(M(3, 5, 8), M(2, 3, 4)), sub(W(6), F(3, 11)), sub(M(5, 3, 14), M(2, 9, 14)), sub(M(8, 2, 9), F(7, 9)),
  ];
  const scripts = (op: Operation) => {
    const answer = operationResult(op);
    const stepValues = (mixedSteps(op) ?? []).flatMap((s) => (s.kind === "combine-numerators" ? [String(s.numerator)] : s.kind === "combine-wholes" || s.kind === "regroup-fraction" ? [String(s.total)] : s.kind === "borrow-whole" ? [String(s.to.numerator)] : []));
    return [
      ["I don't know how to start.", "Okay.", ...stepValues, textOf(answer), "I wrote it.", "Okay."],
      ["Show me.", "I don't get it.", "Show me.", "Can you help me?", "Show me.", "Show me.", textOf(wrongOf(answer)), textOf(answer), "I wrote it.", "Okay."],
      [textOf(wrongOf(answer)), "Help.", "Show me.", "Show me.", "Show me.", textOf(answer), "I wrote it.", "Okay."],
    ];
  };

  it.each(ops.map((op) => [promptOf(op), op] as const))("%s", async (_label, op) => {
    for (const turns of scripts(op)) {
      const { said, answer } = await bench(op, turns);
      const childFirst = turns.findIndex((t) => valuesIn(t, { fractions: true }).some((v) => equivalent(v, answer)));
      const before = childFirst === -1 ? said : said.slice(0, childFirst + 1);
      const question = promptOf(op).replace(" = □", "").replace(/⁄/g, "/");
      for (const line of before) {
        const spoken = line.replace(/⁄/g, "/").split(question).join(" ");
        expect(valuesIn(spoken, { fractions: true }).some((v) => equivalent(v, answer)), `${question}: ${line}`).toBe(false);
      }
      for (const line of said) expect(falseEquation(line.replace(/⁄/g, "/")), `${question}: ${line}`).toBeNull();
      turns.forEach((t, i) => {
        if (t === textOf(wrongOf(answer)) && said[i + 1] !== undefined) expect(said[i + 1], `${question}: after ${t}`).not.toMatch(PRAISE);
      });
    }
  }, 60_000);
});
