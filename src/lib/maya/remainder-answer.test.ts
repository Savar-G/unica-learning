import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workedSteps, type AnswerValue, type Operation, type OperationPackage } from "@/lib/question-package";
import { liveSession } from "@/lib/maya-live";
import { createTextSession } from "@/lib/maya-text";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { readOptionsFor } from "./fractions";
import { readAnswer } from "./numbers";
import { childAnswerOf, childTurnFacts, createSession, step, type Session } from "./session";
import { testKind } from "./tutor-kinds";
import { tutorBrief } from "./tutor-prompt";
import type { TutorKind } from "./tutor-kind";
import { writtenRemainders } from "./written-remainders";

const remainder = (quotient: number, left: number): AnswerValue => ({ type: "remainder", quotient, remainder: left });
const operation: Operation = { kind: "divide", operands: [95, 7] };
const easier: Operation = { kind: "divide", operands: [57, 6] };
const DIVISION = {
  id: "wbq-remainder", ref: { source: "workbook", workbookId: "11111111-1111-4111-8111-111111111111", page: 23, question: 4 }, templateId: null,
  text: "95 ÷ 7 = □ R □", answer: { value: remainder(13, 4), accepted: [], unit: null }, operation, steps: workedSteps(operation),
  skill: { standard: "5.6", skills: [] }, level: 5, difficulty: 2,
  wrongAnswers: [{ value: remainder(13, 3), cause: "O3", description: "Slips in the last subtraction", step: null }],
  easierExample: { text: "57 ÷ 6 = □ R □", operation: easier, answer: remainder(9, 3), steps: workedSteps(easier) },
} as OperationPackage;

const kind: TutorKind = {
  id: "remainder-test", fits: (p) => p.answer.value.type === "remainder",
  steps: (p) => p.steps.flatMap((x) => (x.kind === "divide-digit" ? [{ id: x.id, place: x.place, work: `${x.current} ÷ 7 = ${x.quotient}`, result: x.quotient }] : [])),
  numberMeaning: () => "a number in this question", workValues: () => [9, 1, 7, 2, 25, 3, 21, 4], streamScope: () => ({ numbers: [], expressions: [] }),
  stepQuestion: () => null, drawings: () => [], draw: () => ({ commands: [], keys: [] }), boardNeeds: () => ({}), claimProblems: () => [],
};
let undo = () => {};
beforeAll(() => { undo = testKind(kind); });
afterAll(() => undo());

const started = () => step(createSession({ callId: "remainder", package: DIVISION, tutor: true, conversational: true }), { type: "start", at: 0 }).session;
const says = (s: Session, text: string, at = 1) => step(s, { type: "child_turn", at, text }).session;
const judged = (text: string) => childAnswerOf(says(started(), text), (x) => x);
const heard = (s: Session, text: string, at: number) => step(says(s, text, at), { type: "live_heard", at }).session;

describe("a quotient and a remainder as one answer", () => {
  it.each(["13 remainder 4", "13 R 4", "I got thirteen remainder four", "It's 13 with 4 left over", "thirteen, four left over", "13. Remainder 4.", "I got 13 and there's 4 left",
    "The quotient is 13 and the remainder is 4", "95 divided by 7 is 13 with 4 left over", "13 remainder 3. No, 13 remainder 4"])("hears %s as right", (text) => {
    expect(judged(text)).toEqual({ value: "13 R 4", verdict: "right", right: "13 R 4" });
    expect(heard(started(), text, 1)).toMatchObject({ solved: "child", lastResult: "right" });
  });

  it.each([["13 remainder 5", "13 R 5"], ["I got 12, 11 left over", "12 R 11"], ["12 remainder 4", "12 R 4"], ["4 remainder 13", "4 R 13"], ["95 divided by 7 is 13 remainder 5", "13 R 5"]])("hears %s as wrong", (text, value) => {
    expect(judged(text)).toEqual({ value, verdict: "wrong", right: "13 R 4" });
    expect(heard(started(), text, 1).solved).toBeNull();
    expect(childTurnFacts(says(started(), text)).join(" ")).toContain(`The child said ${value}: a quotient and a remainder. As the child's answer this turn it is wrong`);
  });

  it.each(["13", "I got 13", "The answer is 13", "4", "It's 4", "Is it 13 remainder 5?", "maybe 13 remainder 5", "9 divided by 7 is 1 remainder 2", "25 divided by 7 is 3 with 4 left over", "13 times 7 is 91, 4 left over"])("does not call %s right or wrong", (text) => {
    expect(judged(text)?.verdict).toBe("unknown");
    expect(heard(started(), text, 1).solved).toBeNull();
  });

  it("calls a number that is neither part wrong", () => expect(judged("I got 14")).toEqual({ value: 14, verdict: "wrong", right: "13 R 4" }));

  it("takes a right answer back when the child changes one part", () => {
    const solved = heard(started(), "13 remainder 4", 1);
    expect(heard(solved, "13 remainder 4", 2).solved).toBe("child");
    expect(heard(solved, "No, it's 13 remainder 5", 2).solved).toBeNull();
  });

  it("does the same on a live call", async () => {
    let now = Date.UTC(2026, 11, 26);
    const model = { id: "idle", promptVersion: "none", output: 3 as const, propose: async () => { throw new Error("not asked"); } };
    const options = { callId: "44444444-4444-4444-8444-444444444444", package: DIVISION, model, clock: () => (now += 500), runner: "text" as const, tutor: true, childName: "Robin", grade: 5 };
    const live = liveSession({ ...options, resume: await createTextSession(options).saved(), checker: "checker" });
    await live.start();
    live.say("What did you get for 95 divided by 7?");
    expect(live.hear("I got 13 remainder 5").notes.join(" ")).toMatch(/13 R 5.*it is wrong/);
    live.say("Which step gives you what is left?");
    expect(live.hear("Oh, it's 13 remainder 4").notes.join(" ")).toMatch(/right whole answer/);
    live.say("Yes, that's right.");
    expect(live.hear("No wait, it's 13 remainder 5").notes.join(" ")).toMatch(/13 R 5.*it is wrong/);
  });

  it("tells Maya the child has just given the right final answer", () => {
    expect(tutorBrief(says(started(), "13 remainder 4")).notes.join(" ")).toContain("The child just said the right final answer.");
    expect(tutorBrief(says(started(), "13")).notes.join(" ")).not.toContain("The child just said the right final answer.");
  });
});

describe("reading what is left over", () => {
  it.each(["13 times 7 is 91, 4 left over", "95 divided by 7, remainder 4", "7 goes into 9 one time, 2 left", "there are 4 left", "I had 13 and gave 4 away"])("leaves %s alone", (text) => expect(writtenRemainders(text)).toBe(text));

  it("is only for questions whose answer has a remainder", () => {
    for (const pkg of Object.values(FIXTURES)) if (pkg.answer && pkg.answer.value.type !== "remainder") expect(readOptionsFor(pkg as OperationPackage).remainders).toBeUndefined();
    expect(readAnswer("13 with 4 left over", readOptionsFor(DIVISION)).final).toEqual(remainder(13, 4));
    expect(readAnswer("13 with 4 left over", {}).final).toEqual({ type: "number", value: 4 });
  });
});
