import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { followUpCost, renderFollowUpCost, sampleInput, type CostRow, type SampleInput } from "@/lib/maya-follow-up-cost";
import { newLiveReport } from "@/lib/maya-live-report";

type Call = SampleInput["calls"][number];
type Row = SampleInput["evidence"][number];
const day = (n: number) => `2026-01-${String(n).padStart(2, "0")}T16:00:00Z`;
const ended = (reason: string, assistance = "hint") => ({ reason, assistance }) as Call["outcome"];
const call = (id: string, at: number, question: string, more: Partial<Call> = {}): Call => ({
  id, childId: "kid", question, channel: "chat", model: "m", promptVersion: "1", startedAt: day(at), endedAt: day(at), outcome: ended("solved"), ...more,
});
const lesson = (id: string, at: number, question: string, more: Partial<Row> = {}): Row => ({ id, childId: "kid", question, at: day(at), channel: "chat", result: "assisted", turns: [], ...more });
const first: Row["turns"] = [{ turn: 1, step: "result", check: "right", move: null, request: null, intent: null, help: "independent", result: "progress", borrow: false }];
const alone = { result: "independent", turns: first } as const;
const paid = (callId: string | null, micros: number | null, what: CostRow["what"] = "model"): CostRow => ({ id: `${callId}/${what}`, callId, what, micros });
const full = (callId: string, micros: number, review = 0) => [paid(callId, micros), paid(callId, review, "human_review")];

const base = (): SampleInput => ({
  calls: [call("a", 1, "52 - 28"), call("b", 3, "62 - 28", { outcome: ended("solved", "independent") })],
  evidence: [lesson("a", 1, "52 - 28"), lesson("b", 3, "62 - 28", alone)],
  costs: [...full("a", 300_000, 1_000_000), ...full("b", 100_000)],
});
const run = (more: Partial<SampleInput> = {}) => followUpCost(sampleInput({ ...base(), ...more }));
const show = (more: Partial<SampleInput> = {}) => renderFollowUpCost(run(more));

describe("the cost of a follow-up solved alone", () => {
  it("counts AI, review, stopped and failed calls against each one solved alone", () => {
    expect(run().groups).toMatchObject([{ calls: 2, next: { alone: 1 }, perAloneMicros: 1_400_000 }]);
    expect(show()).toContain("solved alone: CA$1.4000");
    const { calls, evidence, costs } = base();
    const more = [call("c", 4, "72 - 28", { outcome: ended("child_stopped") }), call("d", 5, "82 - 28", { outcome: ended("technical_issue") }), call("e", 6, "52 - 28", { startedAt: null, outcome: null }), call("f", 6, "52 - 28", { outcome: null })];
    const [group] = run({ calls: [...calls, ...more], evidence, costs: [...costs, ...more.flatMap((c) => full(c.id, 50_000))] }).groups;
    expect(group).toMatchObject({ calls: 6, access: { solved: 2, stopped: 1, technical: 1, unavailable: 1, open: 1 }, perAloneMicros: 1_600_000 });
  });

  it.each<[string, Partial<Row>[], string]>([
    ["right on paper", [{ channel: "scan", result: "independent" }], "right"],
    ["right after a second try", [{ result: "independent", turns: [{ ...first[0], turn: 2 }] }], "right"],
    ["wrong", [{ result: "wrong" }], "missed"],
    ["solved with help", [{}], "missed"],
    ["not clear, even when a later one is right", [{ result: "unknown" }, { ...alone, id: "later", at: day(9), question: "72 - 28" }], "unknown"],
    ["the same question again", [{ ...alone, question: "52 - 28" }], "none"],
    ["another skill", [{ ...alone, question: "27 + 39" }], "none"],
    ["not there yet", [], "none"],
  ])("gives no credit when the next question is %s", (_, rows, next) => {
    const later = rows.map((r) => lesson("b", 3, "62 - 28", r));
    const calls = [base().calls[0], ...later.filter((r) => r.channel !== "scan").map((r) => call(r.id, 3, r.question, { outcome: ended("solved", "independent") }))];
    const report = run({ calls, evidence: [lesson("a", 1, "52 - 28"), ...later] });
    expect(report.groups.find((g) => g.title.startsWith("Subtraction"))).toMatchObject({ next: { alone: 0, [next]: 1 }, perAloneMicros: null });
    expect(renderFollowUpCost(report)).toContain("no figure, because none was solved alone");
  });

  const example = () => JSON.parse(readFileSync("scripts/maya-follow-up-cost-example.json", "utf8")) as SampleInput;
  const lessonsOf = (input: SampleInput) => {
    const { groups, leftOut } = followUpCost(sampleInput(input));
    return { ...groups.find((g) => g.title.startsWith("Subtraction") && g.title.includes("chat"))!.next, left: leftOut.lessons };
  };

  it.each<[string, (x: SampleInput) => void, object]>([
    ["names no known call", (x) => { x.evidence[1].id = "gone"; }, { unknown: 1 }],
    ["has a call of another child", (x) => { x.calls[1].childId = "child-3"; }, { unknown: 1 }],
    ["is saved under another child", (x) => { x.evidence[1].childId = "child-3"; }, { unknown: 1 }],
    ["has a call about another question", (x) => { x.calls[1].question = "82 - 28"; }, { unknown: 1 }],
    ["is saved under another skill", (x) => { x.evidence[1].question = "27 + 39"; }, { unknown: 1 }],
    ["has a call on another channel", (x) => { x.calls[1].channel = "voice"; }, { unknown: 1 }],
    ["has a call that never started", (x) => { x.calls[1].startedAt = null; }, { unknown: 1 }],
    ["comes before its call", (x) => { x.evidence[1].at = "2026-01-01T12:00:00Z"; }, { unknown: 1 }],
    ["comes long after its call ended", (x) => { x.evidence[1].at = "2026-01-08T16:02:00Z"; }, { unknown: 1 }],
    ["has a call that began before the lesson's call", (x) => { x.calls[1].startedAt = "2026-01-01T15:00:00Z"; }, { unknown: 1 }],
    ["has a call that began before the lesson's call ended", (x) => { x.calls[1].startedAt = "2026-01-01T16:04:59Z"; }, { unknown: 1 }],
    ["has a failed call that began before the lesson's call ended", (x) => { Object.assign(x.calls[1], { startedAt: "2026-01-01T16:04:00Z", outcome: ended("technical_issue") }); }, { unknown: 1 }],
    ["has a failed call that began as the lesson's call ended", (x) => { Object.assign(x.calls[1], { startedAt: "2026-01-01T16:05:00Z", outcome: ended("technical_issue") }); }, { unknown: 1 }],
    ["fits inside the lesson's call, after an early answer", (x) => {
      x.evidence[0].at = x.calls[0].startedAt!;
      Object.assign(x.calls[1], { startedAt: "2026-01-01T16:01:00Z", endedAt: "2026-01-01T16:02:00Z" });
      x.evidence[1].at = "2026-01-01T16:02:00Z";
    }, { unknown: 1 }],
    ["follows a lesson that comes after its call ended", (x) => { x.evidence[0].at = "2026-01-01T16:06:00Z"; }, { left: 1 }],
    ["has a call that recorded help", (x) => { x.calls[1].outcome = ended("solved"); }, { unknown: 1 }],
    ["has a call that ended on a question problem", (x) => { x.calls[1].outcome = ended("content_issue", "independent"); }, { unknown: 1 }],
    ["has no check on the first try", (x) => { delete (x.evidence[1].turns[0] as Partial<Row["turns"][number]>).check; }, { right: 1 }],
    ["follows a lesson with a call of another child", (x) => { x.calls[0].childId = "child-3"; }, { left: 1 }],
    ["follows a lesson with a call about another question", (x) => { x.calls[0].question = "82 - 28"; }, { left: 1 }],
    ["follows a lesson with a call that never started", (x) => { x.calls[0].startedAt = null; }, { left: 1 }],
    ["follows a lesson with a call that ended on a question problem", (x) => { x.calls[0].outcome = ended("content_issue"); }, { left: 1 }],
  ])("gives no credit, then or later, when the follow-up %s", (_, spoil, next) => {
    const input = example();
    const nobody = { alone: 0, right: 0, missed: 0, unknown: 0, none: 1, left: 0 };
    expect(lessonsOf(input)).toEqual({ ...nobody, alone: 1 });
    input.calls.push(call("call-9", 9, "72 - 28", { childId: "child-1", model: "sample-model", outcome: ended("solved", "independent") }));
    input.evidence.push(lesson("call-9", 9, "72 - 28", { childId: "child-1", ...alone }));
    spoil(input);
    expect(lessonsOf(input)).toEqual({ ...nobody, ...next });
  });

  it.each<[string, (c: Call) => Partial<Call>]>([
    ["has no ending saved", () => ({ outcome: null })],
    ...["safety", "technical_issue", "no_response"].map((reason): [string, (c: Call) => Partial<Call>] => [`ended with ${reason}`, (c) => ({ outcome: { ...c.outcome!, reason } as Call["outcome"] })]),
    ["raised a safety flag", (c) => ({ outcome: { ...c.outcome!, safetyFlag: true } })],
    ["has a safety severity", (c) => ({ outcome: { ...c.outcome!, safetySeverity: "concern" } })],
    ...(["unsafe_request", "safety_concern", "safety_immediate"] as const).map((level): [string, (c: Call) => Partial<Call>] => [`was flagged ${level} on its record`, (c) => ({ flag: { level, at: c.endedAt! } })]),
    ["had a mishearing corrected", (c) => ({ outcome: { ...c.outcome!, mishearing: { confirmations: 1, corrections: 1 } } })],
    ["has no child turn", () => ({ lines: { childTurns: 0, mayaTurns: 2 } })],
    ...[-1, 0.5, NaN].map((childTurns): [string, (c: Call) => Partial<Call>] => [`has a child turn count of ${childTurns}`, () => ({ lines: { childTurns, mayaTurns: 2 } })]),
    ["has no end time", () => ({ endedAt: null })],
    ["has an end time that cannot be read", () => ({ endedAt: "soon" })],
    ["ended before it started", () => ({ endedAt: "2025-12-31T16:00:00Z" })],
  ])("gives no credit but keeps the spend when either call %s", (_, spoil) => {
    const spend = (x: SampleInput) => followUpCost(sampleInput(x)).groups.map(({ calls, ai, review }) => ({ calls, ai, review }));
    for (const [i, next] of [{ left: 1 }, { unknown: 1 }].entries()) {
      const input = example();
      Object.assign(input.calls[i], spoil(input.calls[i]));
      expect(lessonsOf(input)).toEqual({ alone: 0, right: 0, missed: 0, unknown: 0, none: 1, left: 0, ...next });
      expect(spend(input)).toEqual(spend(example()));
      expect(spend(input).reduce((sum, g) => sum + g.ai.micros + g.review.micros, 0)).toBe(1_600_000);
    }
  });

  it.each<[string, Partial<Call>, object]>([
    ["ended with safety", { outcome: ended("safety") }, { unknown: 1 }],
    ["ended with technical_issue", { outcome: ended("technical_issue") }, { unknown: 1 }],
    ["was solved with help", {}, { unknown: 1 }],
    ["began as the lesson's call ended, with no end saved", { startedAt: "2026-01-01T16:05:00Z", endedAt: null, outcome: null }, { unknown: 1 }],
    ["never started", { startedAt: null, endedAt: null, outcome: null }, { alone: 1 }],
    ["was another child's", { childId: "child-3" }, { alone: 1 }],
    ["came after the follow-up", { startedAt: day(9), endedAt: day(9) }, { alone: 1 }],
  ])("lets a call with no saved lesson use up the first question only when it %s", (_, more, next) => {
    const input = example();
    input.calls.push(call("lost", 2, "62 - 28", { childId: "child-1", model: "sample-model", ...more }));
    input.costs.push(paid("lost", 50_000));
    expect(lessonsOf(input)).toEqual({ alone: 0, right: 0, missed: 0, unknown: 0, none: 1, left: 0, ...next });
    expect(followUpCost(sampleInput(input)).groups.reduce((sum, g) => sum + g.ai.micros + g.review.micros, 0)).toBe(1_650_000);
  });

  it("does not let IDs choose between two follow-ups at the same moment, unless they agree", () => {
    for (const id of ["a-twin", "z-twin"]) for (const [more, next] of [[{ result: "unknown" }, { alone: 0, unknown: 1 }], [alone, { alone: 1, unknown: 0 }]] as const) {
      const { calls, evidence } = base();
      const twin = call(id, 3, "72 - 28", { outcome: ended("solved", "independent") });
      expect(run({ calls: [...calls, twin], evidence: [...evidence, lesson(id, 3, "72 - 28", more)] }).groups[0].next).toMatchObject(next);
    }
  });

  it.each(["solved", "child_stopped", "maya_closed", "time_limit"])("credits calls that both ended with %s", (reason) => {
    const input = example();
    for (const c of input.calls.slice(0, 2)) c.outcome = ended(reason, c.outcome!.assistance);
    expect(lessonsOf(input)).toMatchObject({ alone: 1, left: 0 });
  });

  it.each<[string, (x: SampleInput) => void]>([
    ["starts the moment the lesson's call ends", (x) => { x.calls[1].startedAt = x.calls[0].endedAt; }],
    ["starts the moment the lesson's call ends, after an early answer", (x) => { x.evidence[0].at = x.calls[0].startedAt!; x.calls[1].startedAt = x.calls[0].endedAt; }],
    ["comes at the start of its call", (x) => { x.evidence[1].at = x.calls[1].startedAt!; }],
    ["has an empty flag on both records", (x) => { for (const c of x.calls.slice(0, 2)) c.flag = null; }],
    ["has a real child turn count", (x) => { for (const c of x.calls.slice(0, 2)) c.lines = { childTurns: 1, mayaTurns: 2 }; }],
    ["comes after an old call with no ending saved", (x) => {
      x.calls.push(call("old", 1, "72 - 28", { childId: "child-1", model: "sample-model", startedAt: "2025-12-01T16:00:00Z", endedAt: null, outcome: null }));
      x.evidence.push(lesson("old", 1, "72 - 28", { childId: "child-1", at: "2025-12-01T16:05:00Z" }));
    }],
    ["comes after the lesson's question was open twice", (x) => {
      x.calls.push(call("twin", 1, "52 - 28", { childId: "child-1", model: "sample-model", endedAt: "2026-01-01T16:09:00Z" }));
      x.evidence.push(lesson("twin", 1, "52 - 28", { childId: "child-1", at: "2026-01-01T16:09:00Z", result: "unknown" }));
    }],
  ])("still credits a follow-up that %s", (_, change) => {
    const input = example();
    change(input);
    expect(lessonsOf(input)).toMatchObject({ alone: 1, unknown: 0 });
  });

  it("keeps the spend of a call that ended on a question problem, and still credits one the child ended", () => {
    const after = (reason: string) => run({ calls: [base().calls[0], call("b", 3, "62 - 28", { outcome: ended(reason, "independent") })] }).groups[0];
    const { ai, review } = run().groups[0];
    expect(after("content_issue")).toMatchObject({ next: { alone: 0, unknown: 1 }, ai, review, perAloneMicros: null });
    expect(after("child_stopped")).toMatchObject({ next: { alone: 1 }, ai, review });
  });

  it("stops when two copies of a lesson disagree, in either order, or its time cannot be read", () => {
    const { evidence } = base();
    const copy = { ...evidence[1], result: "wrong" as const };
    for (const rows of [[...evidence, copy], [copy, ...evidence]]) expect(() => run({ evidence: rows })).toThrow("Two copies of one lesson disagree.");
    expect(() => run({ evidence: [evidence[0], { ...evidence[1], at: "soon" }] })).toThrow("a time that can be read");
  });

  it("credits a follow-up solved alone on the other channel", () => {
    const { calls, evidence } = base();
    const { groups } = run({ calls: [calls[0], { ...calls[1], channel: "voice" }], evidence: [evidence[0], { ...evidence[1], channel: "voice" }] });
    expect(groups.map((g) => g.next.alone)).toEqual([1, 0]);
  });

  it("shows an easier question right in the same call, and gives no credit for it", () => {
    const live = { ...newLiveReport("m", "v", "c"), events: [{ at: 1, kind: "fresh_offered" as const }, { at: 2, kind: "fresh_right" as const }] };
    const report = run({ calls: [call("a", 1, "52 - 28", { live })], evidence: [lesson("a", 1, "52 - 28")] });
    expect(report).toMatchObject({ sameCallRight: 1, groups: [{ next: { alone: 0, none: 1 }, perAloneMicros: null }] });
  });

  it.each<[string, Partial<Call>]>([
    ["its record", { flag: { level: "safety_immediate", at: day(1) } }],
    ["its outcome", { outcome: { ...ended("solved")!, safetyFlag: true } }],
    ...["safety", "technical_issue", "no_response"].map((reason): [string, Partial<Call>] => [`its ending, ${reason}`, { outcome: ended(reason) }]),
    ["a mishearing", { outcome: { ...ended("solved")!, mishearing: { confirmations: 1, corrections: 1 } } }],
    ["no child turn", { lines: { childTurns: 0, mayaTurns: 2 } }],
  ])("does not count an easier question in a call ruled out by %s, or a repeat of it", (_, flagged) => {
    const live = { ...newLiveReport("m", "v", "c"), events: [{ at: 1, kind: "fresh_offered" as const }, { at: 2, kind: "fresh_right" as const }] };
    const calls = [call("a", 1, "52 - 28", { live, questionHash: "q" }), call("b", 3, "52 - 28", { live, questionHash: "q" })];
    expect(run({ calls }).sameCallRight).toBe(1);
    expect(run({ calls: [{ ...calls[0], ...flagged }, calls[1]] }).sameCallRight).toBe(0);
  });

  it.each([[undefined, undefined], [null, null], ["q", undefined], [undefined, "q"], ["q", "q"]])("counts an easier question once per child and calculation, with question hashes %j and %j", (a, b) => {
    const live = { ...newLiveReport("m", "v", "c"), events: [{ at: 1, kind: "fresh_offered" as const }, { at: 2, kind: "fresh_right" as const }] };
    const stopped = call("a", 1, "52 - 28", { live, questionHash: a, outcome: ended("safety") });
    const again = call("b", 3, "52 - 28", { live, questionHash: b });
    const count = (...calls: Call[]) => run({ calls }).sameCallRight;
    for (const calls of [[stopped, again], [again, stopped]]) expect(count(...calls)).toBe(0);
    expect(count({ ...stopped, outcome: ended("solved") }, again)).toBe(1);
    expect(count({ ...stopped, childId: "other" }, again)).toBe(1);
    expect(count({ ...stopped, startedAt: null }, again)).toBe(1);
    expect(count({ ...stopped, question: "62 - 28" }, again)).toBe(a && a === b ? 0 : 1);
  });

  it("does not treat questions with no known calculation as one question", () => {
    const live = { ...newLiveReport("m", "v", "c"), events: [{ at: 1, kind: "fresh_offered" as const }, { at: 2, kind: "fresh_right" as const }] };
    const input = sampleInput({ calls: [call("a", 1, "52 - 28", { live }), call("b", 3, "62 - 28", { live })], evidence: [], costs: [] });
    for (const c of input.calls) c.pkg = { ...c.pkg, operation: null };
    expect(followUpCost(input).sameCallRight).toBe(2);
  });

  it.each<[string, CostRow[], object]>([
    ["no record", [paid("b", 0, "human_review")], { ai: { gaps: 1 }, review: { gaps: 0 } }],
    ["an unfinished charge", [...full("b", 100_000), paid("b", null, "note")], { ai: { gaps: 1 }, review: { gaps: 0 } }],
    ["only a side charge", [paid("b", 100_000, "note"), paid("b", 0, "human_review")], { ai: { gaps: 1 }, review: { gaps: 0 } }],
    ["no review record", [paid("b", 100_000)], { ai: { gaps: 0 }, review: { gaps: 1 } }],
  ])("never takes a missing cost as zero: %s", (_, rows, gaps) => {
    const costs = [...full("a", 300_000), ...rows];
    expect(run({ costs }).groups).toMatchObject([gaps]);
    expect(show({ costs })).toContain("solved alone: at least CA$0.");
  });

  it("says not known when there are no costs, and needs the voice charge for a voice call", () => {
    expect(show({ costs: [] })).toContain("solved alone: not known\n");
    const calls = base().calls.map((c) => ({ ...c, channel: "voice" as const }));
    expect(run({ calls }).groups[0].ai.gaps).toBe(2);
    expect(run({ calls, costs: [...base().costs, paid("a", 1, "speech_to_text"), paid("b", 1, "speech_to_text")] }).groups[0].ai.gaps).toBe(0);
  });

  it("counts a repeated record once and stops when two copies disagree", () => {
    const { calls, evidence, costs } = base();
    expect(run({ calls: [...calls, ...calls], evidence: [...evidence, ...evidence], costs: [...costs, ...costs] })).toEqual(run());
    expect(() => run({ costs: [...costs, paid("a", 1)] })).toThrow("Two copies of one cost record disagree.");
    expect(() => run({ calls: [...calls, call("a", 2, "52 - 28")] })).toThrow("Two copies of one call disagree.");
    for (const bad of [-1, 0.5, NaN]) expect(() => run({ costs: [paid("a", bad)] })).toThrow("whole micro-dollars");
  });

  it.each([undefined, null, "", " "])("stops when an ID is %j, but takes a cost with no call", (blank) => {
    const { calls, evidence, costs } = base();
    const id = blank as string;
    for (const bad of [{ id }, { childId: id }]) {
      expect(() => run({ calls: [{ ...calls[0], ...bad }, calls[1]] })).toThrow("Each call needs its IDs");
      expect(() => run({ evidence: [{ ...evidence[0], ...bad }, evidence[1]] })).toThrow("Each lesson needs its IDs");
    }
    expect(() => run({ costs: [{ ...costs[0], id }] })).toThrow("Each cost record needs its IDs");
    expect(run({ costs: [...costs, paid(null, 7)] }).leftOut).toMatchObject({ costs: 1, micros: 7 });
  });

  it.each<[string, Partial<Call>]>([["channel", { channel: "voice" }], ["model", { model: "other" }], ["prompt", { promptVersion: "2" }], ["skill", { question: "27 + 39" }]])("keeps a different %s in its own group", (_, more) => {
    const { calls, costs } = base();
    const { groups } = run({ calls: [...calls, call("z", 5, "52 - 28", { childId: "other", ...more })], costs: [...costs, ...full("z", 9_000_000)] });
    expect(groups.map((g) => g.perAloneMicros).sort()).toEqual([1_400_000, null]);
  });

  it("does not mix children, and shows what it leaves out", () => {
    const { calls, evidence, costs } = base();
    expect(run({ evidence: [evidence[0], { ...evidence[1], childId: "other" }] }).groups[0].next).toMatchObject({ alone: 0, unknown: 1 });
    const extra = { evidence: [...evidence, lesson("gone", 1, "52 - 28", { childId: "other" })], costs: [...costs, paid(null, 7), paid("gone", 5)] };
    expect(run(extra).leftOut).toEqual({ calls: 0, lessons: 1, costs: 2, micros: 12 });
    expect(show(extra)).toContain("solved alone: at least CA$1.4000");
    const input = sampleInput({ calls, evidence, costs });
    input.calls[0].pkg = { ...input.calls[0].pkg, operation: null };
    expect(followUpCost(input).leftOut).toEqual({ calls: 1, lessons: 1, costs: 0, micros: 1_300_000 });
  });

  it("reads made-up questions only, and prints the example without any ID", () => {
    expect(() => run({ calls: [call("a", 1, "Robin has 3 apples")] })).toThrow("made-up lessons only");
    const text = renderFollowUpCost(followUpCost(sampleInput(example())));
    expect(text).toContain("solved alone: at least CA$1.6000");
    expect(text).toContain("no figure, because none was solved alone");
    expect(text).not.toMatch(/(?:call|child|cost)-\d/);
  });
});
