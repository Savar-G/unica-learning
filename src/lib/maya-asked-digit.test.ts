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

  it.each(["6", "six", "It's 6.", "7 plus 9 is 16 so 6", "6, and the 1 goes to the tens"])("does not earn the tens: %s", async (said) => {
    expect(await run([...TO_ONES, [said, ASK_TENS]])).toEqual(open);
  });

  it.each(["What digit goes in the ones place?", "How many ones are left?", "What do we write in the ones, and what do we carry to the tens?"])("does not earn the tens after: %s", async (asked) => {
    expect(await run([...START, ["16", asked], ["6", ASK_TENS]])).toEqual(open);
  });

  it("does not earn the tens after a pause", async () => {
    expect(await run([...TO_ONES, ["let me think", "Take your time."], ["6", ASK_TENS]])).toEqual(open);
  });

  it("does not earn the hundreds from a tens digit", async () => {
    const asked: Turns = [["I don't get it.", "What is 5 plus 6?"], ["11", "What is 1 plus 8 plus 2?"], ["11", "What do we write in the tens?"], ["1", "What do we write in the hundreds?"]];
    expect(await run(asked, sum(85, 26))).toEqual({ ...open, stuckStep: "hundreds" });
    expect(await run([...asked, ["1", ASK_WHOLE]], sum(85, 26))).toEqual(tensDone);
  });

  it("control: the later tens answer earns the tens, and the whole answer still finishes", async () => {
    const later: Turns = [...TO_ONES, ["6", ASK_TENS], ["6", ASK_WHOLE]];
    expect(await run(later)).toEqual(tensDone);
    expect(await run([...later, ["66", "Do you want to try another one?"]])).toEqual({ result: "right_with_help", stuckStep: "ones", drewTens: true });
  });

  it.each([ASK_TENS, "We put 6 in the ones. What do we write in the tens?", "Now that we put 6 in the ones, what is 1 plus 2 plus 3?", "What do you get next?"])("control: 6 earns the tens after: %s", async (asked) => {
    expect(await run([...START, ["16", asked], ["6", ASK_WHOLE]])).toEqual(tensDone);
  });

  it.each(["1 plus 2 plus 3 is 6", "6 in the tens"])("control: the child's own tens work earns the tens when the ones was asked: %s", async (said) => {
    expect(await run([...TO_ONES, [said, ASK_WHOLE]])).toEqual(tensDone);
  });
});
