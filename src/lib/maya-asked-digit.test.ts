import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { learningEvents, type NewLearningEvent } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore } from "@/lib/maya";
import { mayaCalls, type CallSeams } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { workedSteps, type Operation, type QuestionPackage } from "@/lib/question-package";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const WORKBOOK = "44444444-4444-4444-8444-444444444444";
const inBook = (pkg: QuestionPackage) => ({ ...pkg, ref: { source: "workbook" as const, workbookId: WORKBOOK, page: 1, question: 1 } });
const ADD = inBook(SAMPLE_PACKAGES["add-27-39"]);
const sum = (a: number, b: number): QuestionPackage => {
  const operation: Operation = { kind: "add", operands: [a, b] };
  return { ...ADD, text: `${a} + ${b} = ?`, operation, steps: workedSteps(operation), answer: { value: { type: "number", value: a + b }, accepted: [], unit: null }, wrongAnswers: [{ value: { type: "number", value: 999 }, cause: "O9", description: "A made-up mistake", step: null }] };
};

type Turns = [child: string, maya: string][];
const ASK_ONES = "Yes, 16 is right. What do we write in the ones?";
const ASK_TENS = "What do you get for 1 plus 2 plus 3 in the tens?";
const ASK_WHOLE = "What is the whole answer?";
const START: Turns = [["I don't get it.", "What is 7 plus 9?"]];
const TO_ONES: Turns = [...START, ["16", ASK_ONES]];

function setup(answer: () => string) {
  let now = Date.UTC(2026, 11, 27, 16);
  let event: NewLearningEvent | null = null;
  const store = memoryCallStore({ testFamilies: [PARENT] });
  const events = learningEvents(memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }], tests: [] }));
  const model = conversationalFake({ answer: () => reply(answer(), "guide") });
  const seams: CallSeams = {
    tutorFamilies: true, store, connections: memoryConnectionLog(store, () => now), history: memoryWordingHistoryStore(),
    events: { ...events, append: async (e) => { event = e; return events.append(e); } },
    rebuild: async () => true, model: () => model, reviewer: () => fakeTalkReviewer(() => ({ verdict: "pass" })),
    mathReviewer: () => fakeMathReviewer(() => ({ verdict: "true", reason: "true" })),
    isTestFamily: async () => true, canChat: async () => true, canCallVoice: async () => true, alerts: { send: async () => {}, list: async () => [] },
    clock: () => now, newId: () => "00000000-0000-4000-8000-000000000001", seed: () => 42,
  };
  const saved = () => {
    const { result, stuckStep } = event! as NewLearningEvent;
    const board = JSON.stringify(store.rows()[0].trace!.board);
    return { result, stuckStep, drewTens: board.includes(`"column":"tens"},"value"`) };
  };
  return { calls: mayaCalls(seams), wait: () => { now += 5000; }, saved };
}

async function chat(turns: Turns, pkg: QuestionPackage = ADD) {
  let n = 0;
  const { calls, wait, saved } = setup(() => turns[n][1]);
  let r = await calls.start({ kind: "chat", parentId: PARENT, childId: CHILD, childName: "Robin", grade: 3, package: pkg, startedBy: PARENT });
  for (; n < turns.length; n++) {
    if (!r.ok) throw new Error(r.error);
    wait();
    r = await calls.input(r.view.id, r.view.revision, { type: "child", text: turns[n][0] }, "Robin");
  }
  if (!r.ok) throw new Error(r.error);
  wait();
  await calls.input(r.view.id, r.view.revision, { type: "end" }, "Robin");
  return saved();
}

async function voice(turns: Turns, pkg: QuestionPackage = ADD) {
  const { calls, wait, saved } = setup(() => "");
  const started = await calls.startVoice({ kind: "family", parentId: PARENT, childId: CHILD, childName: "Robin", grade: 3, package: pkg, startedBy: PARENT });
  if (!started.ok) throw new Error(started.error);
  const opened = await calls.openVoice(started.view.id, { speechToText: "fake", voice: "fake" }, "Robin", { voice: "fake", checker: null });
  if (!opened.ok) throw new Error(opened.error);
  const live = opened.call.live!;
  await opened.call.start();
  for (const [child, maya] of turns) {
    wait();
    live.hear(child);
    wait();
    live.say(maya);
    live.replied();
  }
  await opened.call.end({ reason: "child_stopped" });
  return saved();
}

describe.each([["chat", chat], ["live voice", voice]] as const)("a digit the child gives for the column Maya asked about, in a %s", (_kind, run) => {
  const open = { result: "blank", stuckStep: "tens", drewTens: false };
  const tensDone = { result: "blank", stuckStep: "result", drewTens: false };

  it.each(["6", "six", "It's 6.", "7 plus 9 is 16 so 6", "6, and the 1 goes to the tens", "6, and the 1 goes into the tens", "6 and the 1 goes in the tens"])("does not earn the tens: %s", async (said) => {
    expect(await run([...TO_ONES, [said, ASK_TENS]])).toEqual(open);
  });

  it.each([
    "What digit goes in the ones place?", "How many ones are left?", "What do we write in the ones, and what do we carry to the tens?",
    "What stays in the ones place?", "What do we keep in the ones column?", "What should be written in the ones?", "So what is in the ones column?",
    "After we add the ones, what do we write?", "Now that we have 16 in the ones, what do we write?", "What is 7 plus 9 again?",
    "Before we add the tens, what do we write in the ones?", "What do we write in the ones before we add the tens?", "Before we add the tens, what do we write?",
    "What do we write in the ones, and what goes on top of the tens?", "Now that we have 16 in the ones, what do we get next?",
  ])("does not earn the tens after: %s", async (asked) => {
    expect(await run([...START, ["16", asked], ["6", ASK_TENS]])).toEqual(open);
  });

  it.each<[string, string]>([["let me think", "Take your time."], ["Wait, one second.", "Take your time."], ["Is it 5?", "Do you want to try again?"], ["16", "Which one?"], ["Is it 1 or 6?", "Which one?"], ["Do I write 1 or 6?", "Which one?"], ["6", "Are you sure?"]])("does not earn the tens after: %s %s", async (said, maya) => {
    expect(await run([...TO_ONES, [said, maya], ["6", ASK_TENS]])).toEqual(open);
  });

  it.each(["What do you think?", "Which one, 1 or 6?", "Which do you think?", "Which digit would you write?", "Which digit should we write?", "Which one?", "The 1 goes on to the tens. What do you think?", "Let's move the 1 on to the tens. What do you think?", "Let's not do the tens yet. What do you think?", "Carry the 1 to the tens. What do you think?", "Now carry the 1 to the tens. What do you think?", "Next, the 1 goes to the tens. What do you think?", "Now move the 1 to the tens. What do you think?", "Now put the 1 in the tens. What do you think?", "Next, the 1 goes into the tens. What do you think?", "Next, the 1 goes in the tens. What do you think?", "Now carry the 1 into the tens. What do you think?", "Now carry 1 into the tens. What do you think?", "Next put 1 in the tens. What do you think?", "Now bring the 1 to the tens. What do you think?", "Now move it to the tens. What do you think?", "Now write the 1 above the tens. What do you think?", "Now the extra 1 goes in the tens. What do you think?"])("does not take a guess at two digits for an answer after: %s", async (back) => {
    const guessed: Turns = [...TO_ONES, ["Is it 1 or 6?", back], ["6", ASK_TENS]];
    expect(await run(guessed)).toEqual(open);
    expect(await run([...guessed, ["6", ASK_WHOLE]])).toEqual(tensDone);
  });

  it.each(["7 plus 9 is 6", "7 plus 9, that makes 6", "9 plus 7, that makes 6", "7 plus 9, so 6", "7 plus 9. 6", "7 plus 9 is 16, so 6"])("does not earn the tens from the ones sum when the tens was asked: %s", async (said) => {
    expect(await run([...START, ["16", ASK_TENS], [said, ASK_TENS]])).toEqual(open);
    expect(await run([...START, ["16", ASK_TENS], [said, ASK_TENS], ["1 plus 2 plus 3, that makes 6", ASK_WHOLE]])).toEqual(tensDone);
  });

  it.each(["I added the ones, that makes 6", "I added the ones, so I got 6", "the ones total is 6", "the ones sum is 6", "the total for the ones is 6", "the ones total is 16", "the written digit for the ones is 6"])("does not earn the tens from the ones sum said by name: %s", async (said) => {
    expect(await run([...START, ["16", ASK_TENS], [said, ASK_TENS]])).toEqual(open);
    expect(await run([...START, ["16", ASK_TENS], [said, ASK_TENS], ["I got 6 in the tens", ASK_WHOLE]])).toEqual(tensDone);
  });

  it.each([39, 49, 59].flatMap((other) => ["the ones total is", "the ones sum is", "ones total is"].map((said) => [other, said] as const)))("does not earn the tens of 27 + %i from its total given to the ones: %s", async (other, said) => {
    const [pkg, tens] = [sum(27, other), (27 + other - 6) / 10];
    const asked: Turns = [...START, ["16", `What do you get for 1 plus 2 plus ${(other - 9) / 10} in the tens?`], [`${said} ${tens}`, ASK_TENS]];
    expect(await run(asked, pkg)).toEqual(open);
    expect(await run([...asked, [`the tens total is ${tens}`, ASK_WHOLE]], pkg)).toEqual(tensDone);
    expect(await run([...asked.slice(0, 2), [`the ones total is 16, and the tens total is ${tens}`, ASK_WHOLE]], pkg)).toEqual(tensDone);
  });

  it.each(["I added the ones, and 1 plus 2 plus 3 is 6", "I got 6 in the tens", "After I added the ones, I got 6", "I added the ones, so now the tens, that makes 6", "I added the ones and moved on to the tens, that makes 6", "the tens total is 6"])("control: the tens work earns the tens after the ones is named: %s", async (said) => {
    expect(await run([...START, ["16", ASK_TENS], [said, ASK_WHOLE]])).toEqual(tensDone);
  });

  it.each(["3 plus 1 is 4", "3 plus 1 is 4, write 4"])("does not earn the tens from the ones sum said again: %s", async (said) => {
    const again: Turns = [["I don't get it.", "What is 3 plus 1?"], ["3 plus 1 is 4", "What is 2 plus 2?"], [said, "What is 2 plus 2?"]];
    expect(await run(again, sum(23, 21))).toEqual(open);
    expect(await run([...again, ["2 plus 2 is 4", ASK_WHOLE]], sum(23, 21))).toEqual(tensDone);
  });

  it.each(["What do we write in the tens?", "If we carry 1 to the hundreds, what do we write in the tens?", "If we carry 1, what do we write in the tens?", "If we carry 1 to the hundreds what do we write in the tens?", "If you carry 1 to the hundreds what stays in the tens?"])("does not earn the hundreds from a tens digit after: %s", async (question) => {
    const asked: Turns = [["I don't get it.", "What is 5 plus 6?"], ["11", "What is 1 plus 8 plus 2?"], ["11", question], ["1", "What do we write in the hundreds?"]];
    expect(await run(asked, sum(85, 26))).toEqual({ ...open, stuckStep: "hundreds" });
    expect(await run([...asked, ["1", ASK_WHOLE]], sum(85, 26))).toEqual(tensDone);
  });

  it.each(["Wait, one second.", "Give me one second.", "Just one second.", "One more second."])("does not take a pause for the tens digit: %s", async (pause) => {
    const asked: Turns = [["I don't get it.", "What is 5 plus 6?"], ["11", "What is 1 plus 8 plus 2?"], ["11", "What do we write in the tens?"], [pause, "Take your time."], ["1", "What do we write in the hundreds?"]];
    expect(await run(asked, sum(85, 26))).toEqual({ ...open, stuckStep: "hundreds" });
  });

  it("control: the later tens answer earns the tens, and the whole answer still finishes", async () => {
    const later: Turns = [...TO_ONES, ["6", ASK_TENS], ["6", ASK_WHOLE]];
    expect(await run(later)).toEqual(tensDone);
    expect(await run([...later, ["66", "Do you want to try another one?"]])).toEqual({ result: "right_with_help", stuckStep: "ones", drewTens: true });
  });

  it.each([
    ASK_TENS, "We put 6 in the ones. What do we write in the tens?", "Now that we put 6 in the ones, what is 1 plus 2 plus 3?", "What do you get next?",
    "Now that we put 6 in the ones, what is 2 plus 3 plus the carry?", "Now that the ones are done, what number do we get next?", "After the ones, what do we put next?",
    "Now that we put 6 in the ones, what do you get for the next column?", "What number do we get once the ones are done?", "We did the ones, so what do we add now?",
  ])("control: 6 earns the tens after: %s", async (asked) => {
    expect(await run([...START, ["16", asked], ["6", ASK_WHOLE]])).toEqual(tensDone);
  });

  it("control: 7 earns the tens after the ones are put away", async () => {
    expect(await run([...START, ["16", "Now that we put 6 in the ones, what is 2 plus 4 plus the carry?"], ["7", ASK_WHOLE]], sum(27, 49))).toEqual(tensDone);
  });

  it.each([
    "Now that we added the ones, what do we get next?", "Now that we added the ones what do we get next?", "Now that we've added the ones, what do we get next?",
    "Great job on the ones, what do we get next?", "With the ones done, what do we get next?", "After adding the ones, what do you get next?",
    "With the ones done, what do we write next?",
  ])("control: the tens total earns the tens after: %s", async (asked) => {
    expect(await run([...START, ["16", asked], ["6", ASK_WHOLE]])).toEqual(tensDone);
    expect(await run([...START, ["16", asked], ["7", ASK_WHOLE]], sum(27, 49))).toEqual(tensDone);
  });

  it("control: after the ones are added, only a digit that is not the ones digit earns the tens as the next one to write", async () => {
    const asked = "Now that we added the ones, what do we write next?";
    expect(await run([...START, ["16", asked], ["7", ASK_WHOLE]], sum(27, 49))).toEqual(tensDone);
    expect(await run([...START, ["16", asked], ["6", ASK_TENS]])).toEqual(open);
  });

  it("earns only one column from the same sum said twice", async () => {
    const twice: Turns = [["I don't get it.", "What is 3 plus 3?"], ["3 plus 3 is 6", "What do we write in the ones?"], ["3 plus 3 is 6", "What do we write in the tens?"]];
    expect(await run(twice, sum(33, 33))).toEqual(open);
    expect(await run([...twice, ["3 plus 3 is 6", ASK_WHOLE]], sum(33, 33))).toEqual(tensDone);
  });

  it.each(["It is 6. What do we get next?", "It is 6. What is 1 plus 2 plus 3?", "It is 6. Now the tens. What do you think?", "Now the tens. What do you think?", "On to the tens. What do you think?", "Let's do the tens. What do you think?", "It is 6. Let's move on to the tens. What do you think?", "What do you think the tens digit is?", "What about the tens?", "Next add the tens. What do you think?", "Time for the tens. What do you think?", "We can move on to the tens. What do you think?", "Now move to the tens. What do you think?", "Now move on to the tens. What do you think?", "Now put the tens together. What do you think?", "Let's work on the tens. What do you think?", "Move on to the tens now. What do you think?", "Now carry the 1 and add the tens. What do you think?"])("control: 6 earns the tens once Maya settles the guess: %s", async (settled) => {
    expect(await run([...TO_ONES, ["Is it 1 or 6?", settled]])).toEqual(open);
    expect(await run([...TO_ONES, ["Is it 1 or 6?", settled], ["6", ASK_WHOLE]])).toEqual(tensDone);
  });

  it.each(["7 plus 9 is 16, so 1 plus 2 plus 3 is 6", "7 plus 9 is 16, so the tens is 6"])("control: the tens work after a recap of the ones earns the tens: %s", async (said) => {
    expect(await run([...START, ["16", ASK_TENS], [said, ASK_WHOLE]])).toEqual(tensDone);
  });

  it.each(["1 plus 2 plus 3 is 6", "6 in the tens", "In the tens, it's 6"])("control: the child's own tens work earns the tens when the ones was asked: %s", async (said) => {
    expect(await run([...TO_ONES, [said, ASK_WHOLE]])).toEqual(tensDone);
  });
});

it("control: in a chat about minutes, 1 minute is the tens digit and not a pause", async () => {
  const story = { ...sum(85, 26), text: "Sam ran for 85 minutes. Then Sam got 26 minutes more. How many minutes is that in all?" };
  const asked: Turns = [["I don't get it.", "What is 5 plus 6?"], ["11", "What is 1 plus 8 plus 2?"], ["11", "What do we write in the tens?"], ["1 minute", "Take your time."], ["1", ASK_WHOLE]];
  expect(await chat(asked, story)).toEqual({ result: "blank", stuckStep: "result", drewTens: false });
});

describe("a wrong try in a live voice call", () => {
  it.each<[string, string]>([["Is it 5?", "Try again."], ["7", "Not quite."], ["Wait, one second.", "Take your time."]])("keeps the ones open after: %s %s", async (said, maya) => {
    const tried: Turns = [...TO_ONES, [said, maya], ["6", "Yes, 6."]];
    expect(await voice(tried)).toEqual({ result: "blank", stuckStep: "tens", drewTens: false });
    expect(await voice([...tried, ["6", ASK_WHOLE]])).toEqual({ result: "blank", stuckStep: "result", drewTens: false });
  });
});
