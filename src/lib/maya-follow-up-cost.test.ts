import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { followUpCost, renderFollowUpCost, sampleInput, type CostRow, type SampleInput } from "@/lib/maya-follow-up-cost";
import { newLiveReport } from "@/lib/maya-live-report";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import type { Operation } from "@/lib/question-package";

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

  it("says not known when there are no costs", () => {
    expect(show({ costs: [] })).toContain("solved alone: not known\n");
  });

  const report = newLiveReport("m", "v", "c");
  it.each<[string, Partial<Call>, CostRow["what"][], number]>([
    ["a Classic call with all three charges", { engine: "classic" }, ["speech_to_text", "model", "voice"], 0],
    ["a Classic call with no speech_to_text", { engine: "classic" }, ["model", "voice"], 1],
    ["a Classic call with no model", { engine: "classic" }, ["speech_to_text", "voice"], 1],
    ["a Classic call with no voice", { engine: "classic" }, ["speech_to_text", "model"], 1],
    ["a Classic call with only a side charge", { engine: "classic" }, ["review"], 1],
    ["a call with no known engine", {}, ["speech_to_text"], 1],
    ["a call with no known engine and all three charges", {}, ["speech_to_text", "model", "voice"], 0],
    ["a Live call", { engine: "live" }, ["speech_to_text"], 0],
    ["a Live call with no speech_to_text", { engine: "live" }, ["model", "voice"], 1],
    ["a call with a Live report", { live: report }, ["speech_to_text"], 0],
    ["a Classic call with a Live report", { engine: "classic", live: report }, ["speech_to_text"], 1],
  ])("keeps every known voice charge and counts at most one gap for %s", (_, more, whats, gaps) => {
    const costs = [...whats.map((what) => paid("a", 10, what)), paid("a", 5, "human_review")];
    const { groups } = run({ calls: [call("a", 1, "52 - 28", { channel: "voice", ...more })], evidence: [], costs });
    expect(groups).toMatchObject([{ ai: { micros: 10 * whats.length, gaps }, review: { micros: 5, gaps: 0 } }]);
  });

  const solo = { outcome: ended("solved", "independent") };
  const offered = (at = 1): Partial<Call> => ({ live: { ...report, events: [{ at, kind: "fresh_offered" }] } });
  const stepped = (at = Date.parse(day(1))): Partial<Call> => ({ turns: [{ kind: "maya", at, state: "ASSESS", stateAfter: "MODEL_EXAMPLE", attempts: [], output: { act: "example_step", say: [], board: [] } }] });
  const nextOf = (calls: Call[], evidence: Row[]) => Object.fromEntries(Object.entries(run({ calls, evidence, costs: [] }).groups[0].next).filter(([, n]) => n));

  it.each<[string, Partial<Call>, boolean]>([
    ["an offer event", offered(), true],
    ["a fresh record", { live: { ...report, fresh: { helped: false, tried: false, right: false } } }, true],
    ["a Live report with no offer", { live: report }, false],
    ["no Live report", {}, false],
  ])("takes 18 + 5 after 27 + 39 as a repeat only when it was offered: %s", (_, more, repeat) => {
    const calls = [call("a", 1, "27 + 39", more), call("b", 3, "18 + 5", solo), call("c", 5, "37 + 25")];
    const evidence = [lesson("a", 1, "27 + 39"), lesson("b", 3, "18 + 5", alone), lesson("c", 5, "37 + 25", { result: "wrong" })];
    expect(nextOf(calls.slice(0, 1), evidence.slice(0, 1))).toEqual({ none: 1 });
    expect(nextOf(calls.slice(0, 2), evidence.slice(0, 2))).toEqual(repeat ? { none: 1 } : { alone: 1 });
    expect(nextOf(calls, evidence)).toEqual(repeat ? { missed: 1 } : { alone: 1 });
    expect(nextOf(calls, [evidence[0], evidence[2]])).toEqual(repeat ? { missed: 1 } : { unknown: 1 });
  });

  it.each<[string, Partial<Call>, object]>([
    ["earlier, in a call that failed", { outcome: ended("technical_issue") }, { none: 1 }],
    ["to another child", { childId: "other" }, { alone: 1 }],
    ["only later", { startedAt: day(6), endedAt: day(6) }, { alone: 1 }],
    ["in a call that never started", { startedAt: null, endedAt: null }, { alone: 1 }],
    ["earlier, as an example step in a call with no saved start", { live: undefined, ...stepped(), startedAt: null }, { none: 1 }],
    ["earlier, as an example step in a call with a start that cannot be read", { live: undefined, ...stepped(), startedAt: "soon" }, { none: 1 }],
  ])("keeps offers to their own child and time: %s", (_, more, next) => {
    const calls = [call("x", 1, "27 + 39", { ...offered(), ...more }), call("a", 2, "47 + 26"), call("b", 3, "18 + 5", solo)];
    expect(nextOf(calls, [lesson("a", 2, "47 + 26"), lesson("b", 3, "18 + 5", alone)])).toEqual(next);
  });

  it("uses the time of the offer inside a call", () => {
    const minute = (n: number) => `2026-01-01T16:0${n}:00Z`;
    const evidence = [lesson("a", 1, "27 + 39", { at: minute(1) }), lesson("page", 1, "18 + 5", { at: minute(3), channel: "scan", result: "independent" })];
    const next = (at: string) => nextOf([call("a", 1, "27 + 39", { ...offered(Date.parse(at)), endedAt: minute(5) })], evidence);
    expect(next(minute(2))).toEqual({ none: 1 });
    expect(next(minute(4))).toEqual({ right: 1 });
  });

  it.each<[string, number, Partial<Call>, object]>([
    ["after the page", 4, {}, { right: 1 }],
    ["as the page came", 3, {}, { none: 1 }],
    ["before the page", 2, {}, { none: 1 }],
    ["at a time before the call", 0, {}, { none: 1 }],
    ["after the page, to another child", 4, { childId: "other" }, { right: 1 }],
    ["before the page, to another child", 2, { childId: "other" }, { right: 1 }],
    ["after the page, with an end that cannot be read", 4, { endedAt: "soon" }, { none: 1 }],
    ["after its own call ended", 4, { endedAt: "2026-01-01T16:03:30Z" }, { none: 1 }],
    ["before the page, in a call that failed after guided help", 2, { outcome: ended("technical_issue", "guided") }, { none: 1 }],
    ["after the page, in a call that failed after a worked example", 4, { outcome: ended("technical_issue", "worked_example") }, { right: 1 }],
    ["before the page, in a flagged call", 2, { outcome: ended("solved", "guided"), flag: { level: "unsafe_request", at: day(1) } }, { none: 1 }],
    ["after the page, in a flagged call", 4, { outcome: ended("solved", "guided"), flag: { level: "unsafe_request", at: day(1) } }, { right: 1 }],
    ["at no known time", 4, { live: { ...report, fresh: { helped: false, tried: false, right: false } } }, { none: 1 }],
  ])("uses the time of an offer or example step in a call with no saved end: %s", (_, at, more, next) => {
    const minute = (n: number) => `2026-01-01T16:0${n}:00Z`;
    const evidence = [lesson("a", 1, "27 + 39", { at: minute(1) }), lesson("page", 1, "18 + 5", { at: minute(3), channel: "scan", result: "independent" })];
    for (const how of [offered, stepped]) {
      const open = call("open", 1, "27 + 39", { ...how(Date.parse(minute(at))), startedAt: minute(2), endedAt: null, outcome: null, ...more });
      expect(nextOf([call("a", 1, "27 + 39", { endedAt: minute(1) }), open], evidence)).toEqual(next);
    }
  });

  const turn = (more: Partial<Row["turns"][number]>): Row["turns"] => [{ ...first[0], check: "unknown", result: "unknown", ...more }];
  const worked = turn({ move: "example", help: "worked_example" });
  it.each<[string, Row["turns"], string, boolean, Partial<Call>?]>([
    ["a worked example", worked, "worked_example", true],
    ["its first step, before any other help", turn({ move: "example" }), "guided", true],
    ["an example with no record of its showing", turn({ help: "worked_example" }), "guided", true],
    ["an example after the last child turn", turn({}), "worked_example", true],
    ["an example after guided help, in the call's own turns", turn({ help: "guided" }), "guided", true, stepped()],
    ["guided help, with no turns saved", turn({ help: "guided" }), "guided", false],
    ["another kind of help", turn({ move: "small", help: "hint" }), "hint", false],
    ["no turns", [], "hint", false],
  ])("takes 18 + 5 after 27 + 39 as a repeat only when Maya worked it: %s", (_, turns, assistance, repeat, own) => {
    for (const how of [{ channel: "chat" }, { channel: "voice", engine: "classic" }] as const) {
      const { channel } = how;
      const calls = [call("a", 1, "27 + 39", { ...how, ...own, outcome: ended("solved", assistance) }), call("b", 3, "18 + 5", { ...how, ...solo }), call("c", 5, "37 + 25", how)];
      const evidence = [lesson("a", 1, "27 + 39", { channel, turns }), lesson("b", 3, "18 + 5", { channel, ...alone }), lesson("c", 5, "37 + 25", { channel, result: "wrong" })];
      expect(nextOf(calls.slice(0, 2), evidence.slice(0, 2))).toEqual(repeat ? { none: 1 } : { alone: 1 });
      expect(nextOf(calls, evidence)).toEqual(repeat ? { missed: 1 } : { alone: 1 });
    }
  });

  it.each<[string, Partial<Row>, Partial<Call>, number]>([
    ["earlier", {}, {}, 0],
    ["earlier, in a call with no saved start", {}, { startedAt: null }, 0],
    ["earlier, in a call saved under another child", {}, { childId: "other", startedAt: day(6), endedAt: day(6) }, 0],
    ["to another child", { childId: "other" }, { childId: "other" }, 1],
    ["only later", { at: day(6) }, { startedAt: day(6), endedAt: day(6) }, 1],
  ])("keeps worked examples to their own child and time: %s", (_, row, more, credit) => {
    const calls = [call("x", 1, "27 + 39", more), call("a", 2, "47 + 26"), call("b", 3, "18 + 5", solo)];
    const evidence = [lesson("x", 1, "27 + 39", { turns: worked, ...row }), lesson("a", 2, "47 + 26"), lesson("b", 3, "18 + 5", alone)];
    expect(run({ calls, evidence, costs: [] }).groups[0].next.alone).toBe(credit);
  });

  const minute = (n: number) => `2026-01-01T16:0${n}:00Z`;
  const stepAt = (at: number) => stepped(Date.parse(minute(at)));
  it.each<[string, Partial<Call>, Partial<Row>, object]>([
    ["after the page", stepAt(4), {}, { right: 1 }],
    ["after the page, in a call on the first question", { ...stepAt(4), question: "27 + 39" }, { question: "27 + 39" }, { right: 1 }],
    ["as the page came", stepAt(3), {}, { alone: 1 }],
    ["as the call started", stepAt(2), {}, { alone: 1 }],
    ["before the page, then again after it", { turns: [...stepAt(3).turns!, ...stepAt(4).turns!] }, {}, { alone: 1 }],
    ["after the page, in a call flagged later", { ...stepAt(4), flag: { level: "unsafe_request", at: day(1) } }, {}, { right: 1 }],
    ["after the page, in a call with no saved end", { ...stepAt(4), endedAt: null, outcome: null }, {}, { right: 1 }],
    ["at no saved time", {}, {}, { alone: 1 }],
    ["at a time that cannot be read", stepped(NaN), {}, { alone: 1 }],
    ["at a time after its call ended", stepAt(6), { at: minute(7) }, { alone: 1 }],
    ["at a time after its lesson was saved", { ...stepAt(5), endedAt: minute(6) }, { at: minute(4) }, { alone: 1 }],
    ["after the page, in a turn that failed", { turns: stepAt(4).turns!.map((t) => ({ ...t, output: null })) }, {}, { alone: 1 }],
    ["after the page, in a call on another question", { ...stepAt(4), question: "21 + 43" }, {}, { alone: 1 }],
    ["as the page came, in a call saved under another child", { ...stepAt(3), childId: "other" }, {}, { right: 1 }],
    ["after the page, in a call saved under another child, with the lesson saved as the page came", { ...stepAt(4), childId: "other" }, { at: minute(3) }, { alone: 1 }],
  ])("takes a page on 18 + 5 as a repeat only from the example step on, also when the lesson notes the example: %s", (_, more, row, next) => {
    for (const how of [{ channel: "chat" }, { channel: "voice", engine: "classic" }] as const) for (const turns of [turn({ move: "example", help: "guided" }), turn({ help: "worked_example" }), worked]) {
      const { channel } = how;
      const x = call("x", 1, "21 + 34", { ...how, promptVersion: "2", startedAt: minute(2), endedAt: minute(5), outcome: ended("maya_closed", "guided"), ...more });
      const calls = [call("a", 1, "27 + 39", { startedAt: minute(1), endedAt: minute(1) }), x, call("b", 2, "37 + 25", solo)];
      const evidence = [lesson("a", 1, "27 + 39", { at: minute(1) }), lesson("page", 1, "18 + 5", { at: minute(3), channel: "scan", result: "independent" }), lesson("x", 1, "21 + 34", { at: minute(5), channel, turns, ...row }), lesson("b", 2, "37 + 25", alone)];
      const { groups } = run({ calls, evidence, costs: [] });
      expect(groups.find((g) => g.title.includes("carrying"))?.next).toEqual({ alone: 0, right: 0, missed: 0, unknown: 0, none: 0, ...next });
    }
  });

  it.each(["a/call", "a/call/call"])("does not lose a lesson with the ID %s to calls with no saved lesson", (id) => {
    const lost = ["a", "a/call"].filter((x) => x !== id).map((x) => call(x, 5, "72 - 28"));
    const calls = [call("first", 1, "52 - 28"), call(id, 3, "62 - 28", solo), ...lost];
    expect(nextOf(calls, [lesson("first", 1, "52 - 28"), lesson(id, 3, "62 - 28", alone)])).toEqual({ alone: 1 });
  });

  it("does not take an item for used because it is named like a call with no saved lesson", () => {
    const { calls, evidence } = base();
    const before = "2025-12-30T16:00:00Z";
    const input = sampleInput({ calls: [call("x", 1, "72 - 28", { startedAt: before, endedAt: before }), ...calls], evidence, costs: [] });
    input.evidence[1].item = "x/call";
    expect(followUpCost(input).groups[0].next).toMatchObject({ alone: 1, none: 0 });
  });

  it("knows one calculation with its properties in another order, but keeps the order of its numbers", () => {
    const [x, y] = [{ type: "fraction", numerator: 3, denominator: 4 }, { type: "fraction", numerator: 1, denominator: 8 }] as const;
    const [xTurned, yTurned] = [{ denominator: 4, numerator: 3, type: "fraction" }, { denominator: 8, numerator: 1, type: "fraction" }] as const;
    const next = (operation: Operation) => {
      const input = sampleInput({ ...base(), costs: [] });
      const pkg = SAMPLE_PACKAGES["add-fractions-3-4-1-8"];
      for (const row of [input.calls[0], input.evidence[0]]) row.pkg = pkg;
      for (const row of [input.calls[1], input.evidence[1]]) row.pkg = { ...pkg, operation };
      return followUpCost(input).groups[0].next;
    };
    expect(next({ operands: [xTurned, yTurned], kind: "fraction-add" })).toMatchObject({ alone: 0, none: 1 });
    expect(next({ kind: "fraction-add", operands: [y, x] })).toMatchObject({ alone: 1, none: 0 });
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
