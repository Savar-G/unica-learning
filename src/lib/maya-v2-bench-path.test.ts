import { describe, expect, it } from "vitest";
import { mayaCalls } from "@/lib/maya-call";
import { ruleConversationalModel } from "@/lib/maya-model-fake";
import { mayaWorkbookFixture } from "@/lib/maya-workbook-fixture";
import { selectWorkbookQuestion } from "@/lib/maya-workbook-question";

type Ref = { source: "workbook"; workbookId: string; page: number; question: number };

const storedV2 = (text: string, numerator: number, denominator: number) => (ref: Ref) => ({
  id: `v2:composed-synthetic/1/back/${ref.question}`, ref, templateId: null, textSource: "code", text,
  item: { format: "write-number", scorable: false, parentChecked: false, checks: [], error: null,
    regions: [{ id: "answer", kind: "box", label: null, answer: { type: "fraction", numerator, denominator } }] },
  answer: null, operation: null, steps: [], skill: { standard: "3.5", skills: [] }, level: 5, difficulty: 2, wrongAnswers: [], easierExample: null,
});

async function benchSession(make: (ref: Ref) => unknown, turns: string[]) {
  const f = await mayaWorkbookFixture(make);
  const selected = await selectWorkbookQuestion({ childId: f.ids.child, workbookId: f.ids.workbook, reference: "page 4 number 1" }, f.reader);
  if (!selected.ok) throw Error(selected.error);
  let call = await f.calls.start({ ...selected, kind: "admin_test", confirmWorkbook: true, startedBy: "admin" });
  if (!call.ok) throw Error(call.error);
  const turnsCalls = mayaCalls({ ...f.seams, model: () => ruleConversationalModel() });
  const replies: string[] = [];
  for (const text of turns) {
    if (call.view.status === "ended") break;
    f.advance();
    call = await turnsCalls.input(call.view.id, call.view.revision, { type: "child", text }, "Iris");
    if (!call.ok) throw Error(call.error);
    replies.push(call.output.say.join(" "));
  }
  return { replies, outcome: call.view.outcome?.reason ?? null, status: call.view.status };
}

const RIGHT_AMOUNT = /right amount|equal to the answer|same amount|right value/i;
const SIMPLIFY = /simplif|simplest form/i;
const FALSE_CLAIM = /the question (?:asks for|wants)/i;

describe("Level 5 v2 fraction sums on the admin bench path (stored package as printed, conversational turns)", () => {
  it("credits an equal but unsimplified first answer and asks to simplify, without saying 6/7", async () => {
    const { replies, outcome } = await benchSession(storedV2("5⁄14 + 1⁄2 = □", 6, 7), ["12/14", "I don't know", "6/7", "I wrote it.", "Okay."]);
    expect(replies[0]).toMatch(RIGHT_AMOUNT);
    expect(replies[0]).toMatch(SIMPLIFY);
    expect(replies.slice(0, 2).join(" ")).not.toMatch(/6\/7/);
    expect(replies.join(" ")).not.toMatch(FALSE_CLAIM);
    expect(replies.join(" ")).not.toMatch(/write (?:it as )?12\/14|12\/14 on your paper/i);
    expect(outcome === null || outcome === "solved").toBe(true);
    expect(replies.join(" ")).toMatch(/6\/7/);
  });

  it("does the same for a like-denominator sum answered as 10/22, and accepts 5/11", async () => {
    const { replies } = await benchSession(storedV2("4⁄11 + 1⁄11 = □", 5, 11), ["10/22", "5/11"]);
    expect(replies[0]).toMatch(RIGHT_AMOUNT);
    expect(replies[0]).not.toMatch(/5\/11/);
    expect(replies[1]).toMatch(/5\/11/);
    expect(replies.join(" ")).not.toMatch(FALSE_CLAIM);
  });

  it("never opens a wrong first answer with \"Now\", never gives 3/4 away, and credits 6/8 mid-way as the right amount", async () => {
    const { replies } = await benchSession(storedV2("1⁄8 + 5⁄8 = □", 3, 4), ["6/16", "I don't know", "6", "6/8", "3/4"]);
    expect(replies[0]).not.toMatch(/^(?:Now|Next up)\b/);
    expect(replies[0]).not.toMatch(RIGHT_AMOUNT);
    expect(replies.slice(0, 4).join(" ")).not.toMatch(/3\/4/);
    expect(replies[3]).toMatch(RIGHT_AMOUNT);
    expect(replies[3]).not.toMatch(/Tell me what you're thinking/);
    expect(replies[4]).toMatch(/3\/4/);
  });

  it.each(["Maybe 12/14?", "I think 12/14."])("does not credit a hedged %j as the right amount before the child commits", async (said) => {
    const { replies } = await benchSession(storedV2("5⁄14 + 1⁄2 = □", 6, 7), [said]);
    expect(replies[0]).not.toMatch(RIGHT_AMOUNT);
    expect(replies[0]).not.toMatch(/6\/7/);
  });
});
