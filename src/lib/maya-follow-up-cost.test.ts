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
    const report = run({ evidence: [lesson("a", 1, "52 - 28"), ...rows.map((r) => lesson("b", 3, "62 - 28", r))] });
    expect(report.groups[0]).toMatchObject({ next: { alone: 0, [next]: 1 }, perAloneMicros: null });
    expect(renderFollowUpCost(report)).toContain("no figure, because none was solved alone");
  });

  it("shows an easier question right in the same call, and gives no credit for it", () => {
    const live = { ...newLiveReport("m", "v", "c"), events: [{ at: 1, kind: "fresh_offered" as const }, { at: 2, kind: "fresh_right" as const }] };
    const report = run({ calls: [call("a", 1, "52 - 28", { live })], evidence: [lesson("a", 1, "52 - 28")] });
    expect(report).toMatchObject({ sameCallRight: 1, groups: [{ next: { alone: 0, none: 1 }, perAloneMicros: null }] });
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

  it.each<[string, Partial<Call>]>([["channel", { channel: "voice" }], ["model", { model: "other" }], ["prompt", { promptVersion: "2" }], ["skill", { question: "27 + 39" }]])("keeps a different %s in its own group", (_, more) => {
    const { calls, costs } = base();
    const { groups } = run({ calls: [...calls, call("z", 5, "52 - 28", { childId: "other", ...more })], costs: [...costs, ...full("z", 9_000_000)] });
    expect(groups.map((g) => g.perAloneMicros).sort()).toEqual([1_400_000, null]);
  });

  it("does not mix children, and shows what it leaves out", () => {
    const { calls, evidence, costs } = base();
    expect(run({ evidence: [evidence[0], { ...evidence[1], childId: "other" }] }).groups[0].next).toMatchObject({ alone: 0, none: 1 });
    const extra = { evidence: [...evidence, lesson("gone", 1, "52 - 28", { childId: "other" })], costs: [...costs, paid(null, 7), paid("gone", 5)] };
    expect(run(extra).leftOut).toEqual({ calls: 0, lessons: 1, costs: 2, micros: 12 });
    expect(show(extra)).toContain("solved alone: at least CA$1.4000");
    const input = sampleInput({ calls, evidence, costs });
    input.calls[0].pkg = { ...input.calls[0].pkg, operation: null };
    expect(followUpCost(input).leftOut).toEqual({ calls: 1, lessons: 1, costs: 0, micros: 1_300_000 });
  });

  it("reads made-up questions only, and prints the example without any ID", () => {
    expect(() => run({ calls: [call("a", 1, "Robin has 3 apples")] })).toThrow("made-up lessons only");
    const example = JSON.parse(readFileSync("scripts/maya-follow-up-cost-example.json", "utf8")) as SampleInput;
    const text = renderFollowUpCost(followUpCost(sampleInput(example)));
    expect(text).toContain("solved alone: at least CA$1.6000");
    expect(text).toContain("no figure, because none was solved alone");
    expect(text).not.toMatch(/(?:call|child|cost)-\d/);
  });
});
