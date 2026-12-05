import { describe, expect, it } from "vitest";
import { makeExample, makeItem, makePage } from "@/lib/reference-method/test-records";
import type { ArithExpr } from "@/lib/reference-record";
import { buildMissingReport, checkMissingReport } from "./missing-report";
import { DEMO, demoLevel, demoMethods, titleOf, validLadder } from "./test-level";
import { buildTopicMap } from "./topic-map";
import type { MissingReport, TopicMap, WorkedExampleDecisions } from "./types";

const mul = (a: number, b: number): ArithExpr => ({ kind: "arith", op: "mul", operands: [a, b] });

function build(level = demoLevel(), reviewTopics: number[] = [], withLadder = false) {
  const methods = demoMethods(level);
  const built = buildTopicMap(DEMO, methods);
  if (!built.ok) throw new Error(built.problems.join("\n"));
  const ladder = withLadder ? validLadder(built.map) : undefined;
  return { map: built.map, methods, ladder, report: buildMissingReport(built.map, methods, reviewTopics, ladder) };
}

describe("buildMissingReport", () => {
  it("lists every step with no method, every missing opener and every front and back with no verified photo", () => {
    const { map, methods, report } = build(demoLevel({ withoutOpener: [7, 20], statuses: { "demo:Z:25a": "machine_read" } }), [1, 2]);
    const gaps = methods.flatMap((m) => m.evidence.gaps);
    expect(gaps.length).toBeGreaterThan(0);
    // 40 fronts minus the two missing openers have a photo, and one of them is machine_read.
    expect(report.counts).toEqual({ noMethod: gaps.length, stepNotKnown: 0, openers: 2, aSides: 200 - (40 - 2 - 1), bSides: 200 });
    // Topic 7 has no opener, so no worked example: every step of its other page has no method.
    expect(report.steps.filter((s) => s.topic === 7).map((s) => s.pages)).toEqual([["demo:Z:65a"]]);
    expect(report.openers.map((o) => o.ref)).toEqual(["demo:Z:61a", "demo:Z:191a"]);
    expect(report.aSides.find((p) => p.ref === "demo:Z:25a")).toMatchObject({ state: "not_verified", neededToFill: expect.stringMatching(/Check the record of 25a/) });
    expect(report.bSides.every((p) => /Photograph \d+b to see the back side/.test(p.neededToFill))).toBe(true);
    expect(report.openers[0].neededToFill).toMatch(/Photograph 61a, the first page of the topic, or approve a Unica opener/);
    // Without a ladder, front actions do not guess a ladder kind.
    expect(report.aSides.find((p) => p.ref === "demo:Z:2a")?.neededToFill).not.toMatch(/interpolated or own/);
    expect(checkMissingReport(report, map, methods, [1, 2])).toEqual([]);
  });

  it("reads the actual ladder kind and cites into front actions when a ladder is given", () => {
    const { map, methods, ladder } = build(demoLevel(), [], true);
    if (!ladder) throw new Error("expected ladder");
    const line2a = ladder.lines.find((l) => l.topic === 1 && l.sheet === 2 && l.side === "a");
    if (!line2a) throw new Error("expected 2a");
    line2a.kind = "observed";
    line2a.cites = ["demo:Z:1a"];
    const report = buildMissingReport(map, methods, [], ladder);
    expect(report.aSides.find((p) => p.ref === "demo:Z:2a")?.neededToFill).toBe(
      "Photograph 2a if the book is available. Sheet 2a in the ladder is observed (cites 1a).",
    );
  });

  it("marks the steps of review topics as steps that the founders may skip", () => {
    const { report } = build(demoLevel(), [1]);
    const [first, second] = report.steps;
    expect(first).toMatchObject({ topic: 1, priorLevelReview: true, neededToFill: expect.stringMatching(/if both founders confirm, skip this step/) });
    expect(second).toMatchObject({ topic: 2, priorLevelReview: false });
    expect(second.neededToFill).not.toMatch(/skip/);
  });

  it.each([
    ["the gap of the invented page", [], 1, ["carrying"]],
    ["one gap", [makeItem(1, mul(43, 2), "vertical")], 1, []],
    ["many gaps", [makeItem(1, mul(43, 2), "vertical"), makeItem(2, mul(35, 2), "vertical"), makeItem(3, mul(43, 3), "vertical")], 3, ["carrying", "carrying"]],
  ])("reconciles %s in a topic", (_name, items, count, highlights) => {
    const level = demoLevel();
    if (items.length > 0) level.records.splice(level.records.findIndex((r) => r.source_ref === "demo:Z:5a"), 1, makePage("5a", { title: titleOf(1), items }));
    const topic1 = build(level).report.steps.filter((s) => s.topic === 1);
    expect(topic1).toHaveLength(count);
    expect(topic1.flatMap((s) => s.highlights)).toEqual(highlights);
    for (const step of topic1) expect(step.neededToFill).toMatch(/^Photograph a page of topic 9-1 with a worked example of .+ \(questions on 5a\)\.$/);
  });

  it("names the hints that a person can look at, and says a hint is not a method", () => {
    const page = makePage("5a", { title: titleOf(1), items: [makeItem(1, mul(43, 2), "vertical")], examples: [makeExample(null)] });
    const level = demoLevel({ extra: [page] });
    level.records.splice(level.records.findIndex((r) => r.source_ref === "demo:Z:5a"), 1);
    const step = build(level).report.steps.find((s) => s.topic === 1 && s.step.includes("mul"));
    expect(step?.neededToFill).toMatch(/Look first at 5a examples\[0\] \(example\): a hint is not a method/);
  });
});

describe("checkMissingReport", () => {
  const ROWS: Array<[string, (r: MissingReport) => void, RegExp]> = [
    ["a dropped gap", (r) => void r.steps.pop(), /is not listed/],
    ["an invented gap", (r) => void r.steps.push({ ...r.steps[0], step: "arith add 9x9 horizontal" }), /is not a gap of the method records/],
    ["a missed opener", (r) => void r.openers.pop(), /1 missing openers are listed, and 2 topics have none[\s\S]*opener of topic 9-20 is not listed/],
    ["omitted back sides", (r) => void r.bSides.splice(0, 10), /190 b sides are listed, and the topic map has 200/],
    ["omitted front sides", (r) => void r.aSides.pop(), /a sides are listed/],
    ["an empty action", (r) => void (r.bSides[3].neededToFill = " "), /neededToFill is empty/],
    ["a changed review-topic policy", (r) => void (r.reviewTopics = [20]), /reviewTopics is \[20\], expected \[\]/],
  ];
  it.each(ROWS)("finds %s", (_name, edit, problem) => {
    const { map, methods, report } = build(demoLevel({ withoutOpener: [7, 20] }));
    const copy = structuredClone(report);
    edit(copy);
    expect(checkMissingReport(copy, map as TopicMap, methods, []).join("\n")).toMatch(problem);
  });

  it("requires a matching confirmation and enough detail to reopen a skipped step", () => {
    const { map, methods, report } = build(demoLevel(), [1]);
    const gap = report.steps.find((s) => s.topic === 1);
    if (!gap) throw new Error("Expected an earlier-practice gap");
    const decisions: WorkedExampleDecisions = {
      examples: [], priorReviewSkip: { confirmedOn: "2026-01-01", steps: [{ topic: gap.topic, step: gap.step }] },
    };
    const resolved = buildMissingReport(map, methods, [1], undefined, decisions);
    const [step] = resolved.skipped ?? [];
    if (!step) throw new Error("Expected the confirmed skip");
    const check = (value: MissingReport, input: WorkedExampleDecisions = decisions) =>
      checkMissingReport(value, map, methods, [1], input).join("\n");
    const cases: Array<[MissingReport, RegExp]> = [
      [{ ...resolved, skipped: undefined }, /no list of skipped steps/],
      [{ ...resolved, steps: [...resolved.steps, gap], skipped: [] }, /confirmed skip and is still open/],
      [{ ...resolved, skipped: [{ ...step, step: "other" }] }, /no matching prior-review confirmation/],
      [{ ...resolved, skipped: [{ ...step, topic: 2 }] }, /no matching prior-review confirmation/],
      [{ ...resolved, skipped: [{ ...step, priorLevelReview: false }] }, /no matching prior-review confirmation/],
      [{ ...resolved, skipped: [{ ...step, kind: "step_not_known" }] }, /no matching prior-review confirmation/],
      [{ ...resolved, skipped: [{ ...step, confirmedOn: "2026-01-02" }] }, /no matching prior-review confirmation/],
      [{ ...resolved, skipped: [{ ...step, neededToFill: "" }] }, /neededToFill is empty/],
      [{ ...resolved, counts: { ...resolved.counts, skipped: 0 } }, /skipped count does not match/],
    ];
    expect(check(resolved)).toBe("");
    expect(check(resolved, { examples: [] })).toMatch(/without a prior-review confirmation/);
    for (const [edited, problem] of cases) expect(check(edited)).toMatch(problem);
  });
});
