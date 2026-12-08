// UNI-394: Maya teaches a Workbook v2 question with its topic's approved method, its own worked steps and v2's answer
// rules. A real v2 item is built from the synthetic conformance snapshot; method text here is synthetic.
import { beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { allocationOf } from "@/lib/workbook-v2-publish/input";
import { PARENT as BUILD_PARENT, request } from "@/lib/workbook-v2-publish/publish.fixtures";
import { buildBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import type { AnswerPart, BookItem } from "@/lib/workbook-v2/contract";
import { copiedPackage } from "@/lib/workbook-v2-publish/package-copy";
import { itemAnswer } from "@/lib/workbook-v2-publish/contract-writer";
import { memoryV2ItemReader, v2ItemOf, type V2Item, type V2ItemKey, type V2ItemRow } from "@/lib/maya-workbook-v2";
import {
  approvedSentences, memoryMethodSources, methodBrief, methodBriefOf, methodNotes, methodTurnNotes, v2ItemOfEvent, v2PartVerdict,
  v2TeachingPackage, withMethodBrief,
} from "@/lib/maya-v2-teaching";
import { checkQuestionPackage, type QuestionPackage } from "@/lib/question-package";
import { teachingPackage } from "@/lib/maya-teaching";
import { mayaPackageCheck } from "@/lib/maya/session";
import { learningEvents } from "@/lib/learning-events";
import { memoryLearningEventStore } from "@/lib/learning-events-memory";
import { memoryWordingHistoryStore } from "@/lib/maya";
import { mayaCalls } from "@/lib/maya-call";
import { memoryCallStore, memoryConnectionLog } from "@/lib/maya-call-memory";
import { conversationalFake, reply } from "@/lib/maya-model-fake";
import { fakeTalkReviewer } from "@/lib/maya-talk-review";
import { fakeMathReviewer } from "@/lib/maya-math-review";
import { mulColumn } from "@/lib/workbook-v2/shapes/mul-column";
import { divisionSteps } from "@/lib/workbook-v2/shapes/division";
import { v2BoardFrame, v2BoardSafeSteps } from "@/lib/maya-v2-board";
import { V2_METHOD_LEVELS } from "@/lib/maya-v2-teaching-server";

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const V2 = "88888888-8888-4888-8888-888888888888";
const REV = "a".repeat(28);
const PAGE = 2;
const METHOD = ["Say the fact as a row of equal groups.", "Count the groups by the size of one group.", "Write the last number you count in the box."];
const GUESS = "Children may also skip-count backwards.";

let fact: BookItem;
let row: V2ItemRow;
let item: V2Item;
let pkg: QuestionPackage;
beforeAll(async () => {
  const tokens = Array.from({ length: 8 }, (_, i) => `mayav2${String(i).padStart(18, "0")}`);
  const planned = allocationOf(request(), { workbookId: V2, qrTokens: tokens, allocatedAt: "2026-11-27T02:35:00.000Z", parentId: BUILD_PARENT });
  if (!planned.ok) throw Error(planned.problems.join("\n"));
  const built = await buildBook({ snapshot: request().snapshot, book: planned.candidate.allocation.book }, fakeRenderer(), wholeBook(planned.candidate.allocation.pagesPerDay));
  if (built.status !== "built") throw Error(built.problems.join("\n"));
  fact = { ...built.items.find(i => i.shape === "fact.mul")!, number: 1 };
  const a = itemAnswer(fact, PAGE, 1, "snapshot-1", "2.0.0");
  row = {
    parent_id: PARENT, child_id: CHILD, workbook_id: V2, printed_revision: REV, page_number: PAGE, question_number: a.questionNumber,
    item_id: a.itemId, sheet_id: a.sheetId, row_id: a.rowId, snapshot_id: a.snapshotId, attempt: a.attempt, prompt: a.prompt,
    answer_kind: a.answerKind, answer_value: a.answerValue, accepted_forms: a.acceptedForms, unit: a.unit, parts: a.parts, worked_steps: a.workedSteps,
  };
  const key: V2ItemKey = { parent: PARENT, child: CHILD, workbook: V2, revision: REV, page: PAGE, question: 1 };
  item = v2ItemOf(row, key)!;
  pkg = copiedPackage(fact, { source: "workbook", workbookId: V2, page: PAGE, question: 1 }, 3) as QuestionPackage;
});

const TOPIC = { code: "3-6", title: "Multiplication facts" };
const sources = (o: { approved?: boolean; topic?: boolean } = {}) => memoryMethodSources({
  topics: o.topic === false ? {} : { [`snapshot-1/${row.sheet_id}`]: TOPIC },
  methods: o.approved === false ? {} : { "3-6": METHOD },
  examples: { "3-6": ["arith mul 2x1 facts=1", "arith mul 3x1 facts=1"] },
});
const lastStep = () => item.workedSteps.at(-1)!.text;

describe("the v2 teaching brief", () => {
  it("holds the approved method, the topic's examples, the question's worked steps without the answer, and v2's rule", async () => {
    const b = await methodBrief(item, sources());
    expect(b.item).toEqual({ itemId: `v2:${fact.id}`, sheetId: fact.sheetId, rowId: fact.rowId, attempt: item.attempt, snapshotId: "snapshot-1" });
    expect(b.topic).toEqual(TOPIC);
    expect(b.method?.sentences).toEqual(METHOD);
    expect(b.examples).toEqual(["arith mul 2x1 facts=1", "arith mul 3x1 facts=1"]);
    expect(b.steps).toEqual(item.workedSteps.slice(0, -1).map(s => s.text));
    expect(b.answer).toMatchObject({ kind: item.answerKind, parts: item.parts.map(p => p.name) });
    expect(b.answer.rule.length).toBeGreaterThan(0);
  });

  it("names no method and no examples when the topic has no approved record, the sheet no topic, or a source fails", async () => {
    const failing = { ...sources(), methodOf: async () => { throw Error("db down"); } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const s of [sources({ approved: false }), sources({ topic: false }), failing]) {
      const b = await methodBrief(item, s);
      expect(b.method).toBeNull();
      expect(b.examples).toEqual([]);
      expect(b.steps.length).toBe(item.workedSteps.length - 1);
    }
  });

  it("counts a record only when the row and the record are both approved, and drops guessed sentences", () => {
    const record = (status: string) => ({ status, summary: [...METHOD.map(text => ({ kind: "step", text, cites: [] })), { kind: "step", text: GUESS, cites: [], guess: true }] });
    expect(approvedSentences("approved", record("approved"))).toEqual(METHOD);
    expect(approvedSentences("drafted", record("approved"))).toBeNull();
    expect(approvedSentences("approved", record("drafted"))).toBeNull();
    expect(approvedSentences("approved", { status: "approved", summary: [] })).toBeNull();
  });
});

describe("the notes Maya teaches with", () => {
  it("tell her to teach only with the approved method, in its words, with its easier example, and never give the answer", async () => {
    const taught = withMethodBrief(pkg, await methodBrief(item, sources()));
    const notes = methodNotes(taught).join("\n");
    expect(notes).toContain("only with Unica's approved method for topic 3-6");
    expect(notes).toContain("never switch to another method");
    for (const s of METHOD) expect(notes).toContain(s);
    expect(notes).not.toContain(GUESS);
    expect(notes).toContain("work the easier example first with this same method");
    expect(notes).not.toContain(`(${item.workedSteps.length}) `);
    expect(methodBriefOf(taught)?.steps).not.toContain(lastStep());
  });

  it("fall back honestly when no method is approved: no method named, only code's worked steps", async () => {
    const taught = withMethodBrief(pkg, await methodBrief(item, sources({ approved: false })));
    const notes = methodNotes(taught).join("\n");
    expect(notes).toContain("no approved Unica method yet. Do not name or invent a method");
    expect(notes).not.toContain("approved method for topic");
    expect(notes).not.toContain(`(${item.workedSteps.length}) `);
  });

  it("are empty for a package with no brief (a v1 question, or a session saved before UNI-394)", () => {
    expect(methodNotes(pkg)).toEqual([]);
    expect(methodNotes({ ...pkg, method: { version: 2 } })).toEqual([]);
    expect(methodTurnNotes(pkg, "6/8")).toEqual([]);
  });
});

describe("the package Maya teaches", () => {
  it("keeps the brief through the call's checks and leaves a v1 package unchanged", async () => {
    const taught = await v2TeachingPackage(pkg, item, sources());
    expect(checkQuestionPackage(taught).ok).toBe(true);
    expect(mayaPackageCheck(taught).ok).toBe(true);
    expect(methodBriefOf(teachingPackage(taught))?.item.itemId).toBe(`v2:${fact.id}`);
    expect(await v2TeachingPackage(pkg, undefined, sources())).toBe(pkg);
  });
});

describe("v2's answer rules", () => {
  const part = (kind: AnswerPart["kind"], value: string, unit?: string): AnswerPart => ({ name: "answer", kind, value, ...(unit ? { unit } : {}) });
  it.each([
    ["whole-number", "2520", "2,520", "right"],
    ["whole-number", "2520", "2502", "wrong"],
    ["digit", "7", "7", "right"],
    ["fraction", "3/4", "3/4", "right"],
    ["fraction", "3/4", "6/8", "right"],
    ["fraction", "3/4", "5/8", "wrong"],
    ["decimal", "0.5", "0.50", "right"],
    ["signed-number", "-3", "-3", "right"],
    ["signed-number", "-3", "3", "wrong"],
  ] as const)("%s %s: %s is %s", (kind, value, said, verdict) => {
    expect(v2PartVerdict(part(kind, value), said)).toBe(verdict);
  });

  const fractionPkg = (value: QuestionPackage["answer"] extends infer A ? A extends { value: infer V } ? V : never : never, kind: AnswerPart["kind"]) => ({
    ...pkgLike(), answer: { value, accepted: [] }, method: { version: 1, item: { itemId: "v2:x", sheetId: "s", rowId: "r", attempt: 1, snapshotId: "n" }, topic: null, method: null, examples: [], steps: [], answer: { kind, parts: ["answer"], unit: null, rule: "" } },
  });
  const pkgLike = () => ({ id: "v2:x" });

  it("turn an unreduced or improper form of the right value into targeted method feedback, never a verdict", () => {
    const quarter = fractionPkg({ type: "fraction", numerator: 3, denominator: 4 }, "fraction");
    expect(methodTurnNotes(quarter, "I got 6/8")[0]).toContain("not in lowest terms");
    expect(methodTurnNotes(quarter, "3/4")).toEqual([]);
    expect(methodTurnNotes(quarter, "5/8")).toEqual([]);
    const mixed = fractionPkg({ type: "mixed", whole: 1, numerator: 1, denominator: 4 }, "fraction");
    expect(methodTurnNotes(mixed, "it is 5/4")[0]).toContain("mixed number");
    const two = fractionPkg({ type: "number", value: 2 }, "fraction");
    expect(methodTurnNotes(two, "8/4")[0]).toContain("wrote a whole number as a fraction");
  });
});

describe("a whole v2 call", () => {
  async function call(script: unknown[], childTurns: string[]) {
    let now = Date.UTC(2026, 11, 7);
    let id = 0;
    const clock = () => now;
    const store = memoryCallStore({ testFamilies: [], clock });
    const events = memoryLearningEventStore({ children: [{ id: CHILD, parentId: PARENT }] });
    const briefs: string[] = [];
    const model = conversationalFake({ id: "fake-v3", answer: (brief, n) => { briefs.push(JSON.stringify(brief)); return script[Math.min(n, script.length - 1)]; } });
    const calls = mayaCalls({
      tutorFamilies: true, store, connections: memoryConnectionLog(store, clock), history: memoryWordingHistoryStore(), events: learningEvents(events),
      rebuild: async () => true, model: () => model, reviewer: () => fakeTalkReviewer(), mathReviewer: () => fakeMathReviewer(),
      isTestFamily: async () => false, canChat: async () => true, canCallVoice: async () => true, note: async () => null as never,
      alerts: { send: async () => {}, list: async () => [] }, clock, newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`, seed: () => 3,
    });
    const start = await calls.start({ kind: "chat", parentId: PARENT, childId: CHILD, childName: "Ava", grade: 3, startedBy: PARENT, package: await v2TeachingPackage(pkg, item, sources()) });
    if (!start.ok) throw Error(start.error);
    let current = start;
    for (const text of childTurns) {
      now += 5000;
      const r = await calls.input(current.view.id, current.view.revision, { type: "child", text }, "Ava");
      if (!r.ok) throw Error(r.error);
      current = r;
    }
    const maya = current.view.transcript.filter(t => t.speaker === "maya").map(t => t.text);
    if ((await store.get(start.view.id))?.status !== "ended") await calls.input(current.view.id, current.view.revision, { type: "end" }, "Ava");
    return { briefs, events: await events.range(CHILD, { from: "2026-12-06", to: "2026-12-08" }), maya };
  }

  it("briefs the model with the method on every turn, and the learning event names the v2 sheet, row and item", async () => {
    const r = await call([reply("Let's count the groups together. How many groups are there?", "guide"), reply("Bye for now.", "close")], ["I don't know", `It's ${fact.answer.parts[0].value}.`]);
    expect(r.briefs.length).toBeGreaterThan(0);
    for (const b of r.briefs) expect(b).toContain("approved method for topic 3-6");
    expect(r.events).toHaveLength(1);
    expect(r.events[0].question).toEqual({ source: "workbook", workbookId: V2, page: PAGE, question: 1 });
    const reader = memoryV2ItemReader(new Map([[V2, { parentId: PARENT, childId: CHILD, generator: "v2", printedRevision: REV }]]), [row]);
    expect(await v2ItemOfEvent(r.events[0], reader)).toEqual({ sheetId: fact.sheetId, rowId: fact.rowId, itemId: `v2:${fact.id}` });
  });

  it("never lets the model say the answer before the child does", async () => {
    const answer = fact.answer.parts[0].value;
    const r = await call([reply(`The answer is ${answer}.`, "guide"), reply("Bye for now.", "close")], ["I don't know"]);
    // Maya spoke after the child's turn (the opening and her reply), and none of it is the answer the model wrote.
    expect(r.maya.length).toBeGreaterThan(1);
    expect(r.maya.join(" ")).not.toContain(`answer is ${answer}`);
  });

  it("maps no event of a v1 book or another family to a v2 item", async () => {
    const reader = memoryV2ItemReader(new Map([[V2, { parentId: PARENT, childId: CHILD, generator: "v1", printedRevision: null }]]), [row]);
    const event = { parentId: PARENT, childId: CHILD, question: { source: "workbook" as const, workbookId: V2, page: PAGE, question: 1 } };
    expect(await v2ItemOfEvent(event, reader)).toBeNull();
    const v2 = memoryV2ItemReader(new Map([[V2, { parentId: PARENT, childId: CHILD, generator: "v2", printedRevision: REV }]]), [row]);
    expect(await v2ItemOfEvent({ ...event, childId: "33333333-3333-4333-8333-333333333333" }, v2)).toBeNull();
  });
});

describe("Levels 3-4 (UNI-395)", () => {
  it("reads the topic maps of Levels 3 to 8, so each level's records are used once they are approved", () => {
    const codes = V2_METHOD_LEVELS.flatMap(l => l.map.topics.map(t => t.code));
    for (const level of [3, 4, 5, 6, 7, 8]) for (const topic of [1, 20]) expect(codes).toContain(`${level}-${topic}`);
    expect(new Set(codes).size).toBe(codes.length);
    expect(V2_METHOD_LEVELS.map(l => l.map.level)).toEqual(["C", "D", "E", "F", "G", "H"]);
    expect(V2_METHOD_LEVELS.slice(1).every(l => l.examples.examples.length === 0)).toBe(true);
  });

  it("gives the brief the board of a column multiplication, checked against the package's operation", async () => {
    const column = { ...item, workedSteps: mulColumn.steps({ a: 47, b: 6 }) };
    const b = await methodBrief(column, sources(), { kind: "multiply", operands: [47, 6] });
    expect(b.board?.layout).toEqual({ kind: "column", op: "×", top: "47", bottom: "6" });
    expect(v2BoardSafeSteps(b.board!)).toBe(1);
    expect(v2BoardFrame(b.board!, 2)).toBeNull();
    expect((await methodBrief(column, sources(), { kind: "multiply", operands: [47, 7] })).board).toBeNull();
    // The board is for the board only: the model notes never list its marks.
    expect(methodNotes(withMethodBrief(pkg, b)).join("\n")).not.toContain("carry\"");
  });

  it("gives the brief the division bracket with a remainder held back", async () => {
    const steps = divisionSteps({ dividend: 157, divisor: 4, form: "bracket", parts: 2 }, "39 R 1");
    const b = await methodBrief({ ...item, workedSteps: steps, parts: [{ name: "quotient", kind: "whole-number", value: "39" }, { name: "remainder", kind: "whole-number", value: "1" }] }, sources(), { kind: "divide", operands: [157, 4] });
    expect(b.board?.layout).toEqual({ kind: "bracket", divisor: "4", dividend: "157" });
    expect(b.board?.answer).toHaveLength(2);
  });

  it("has no board for a fact with no marks, and the package still passes every check", async () => {
    const taught = await v2TeachingPackage(pkg, item, sources());
    expect(methodBriefOf(taught)?.board).toBeNull();
    expect(mayaPackageCheck(taught).ok).toBe(true);
  });

  it("teaches an amount with a unit (a word problem, an area) from the question to the answer with its unit", async () => {
    const story = withMethodBrief(pkg, await methodBrief({ ...item, answerKind: "quantity", unit: "apples" }, sources({ approved: false })));
    const notes = methodNotes(story).join("\n");
    expect(notes).toContain("asks for an amount with a unit");
    expect(notes).toContain("which operation joins them and why");
    expect(notes).toContain("with its unit");
    expect(notes).toContain("The unit (apples) is printed");
    expect(methodNotes(withMethodBrief(pkg, await methodBrief(item, sources()))).join("\n")).not.toContain("amount with a unit");
  });
});
