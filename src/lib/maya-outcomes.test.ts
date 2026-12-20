import { describe, expect, it } from "vitest";
import { SAMPLE_PACKAGES } from "./maya-samples";
import { insightFor, memoryFor, summarize, type Evidence, type MemorySource } from "./maya-memory";
import { measureLearning, methodEvidence, reviewCandidates } from "./maya-outcomes";
import type { Move } from "./maya-observation";
import { workedSteps, type Operation } from "./question-package";

const day = 86400000;
const base = SAMPLE_PACKAGES["subtract-52-28"];
const next = SAMPLE_PACKAGES["subtract-83-46"];
const now = 150 * day;
function item(n: number, when: number, result: Evidence["result"] = "independent", move?: Move): Evidence {
  const operation: Operation = { kind: "subtract", operands: [42 + (n % 6) * 10 + Math.floor(n / 6), 28] };
  return {
    id: String(n), item: String(n), at: when * day, result, channel: move ? "chat" : "scan",
    pkg: { ...base, operation, steps: workedSteps(operation) },
    review: { skill: base.skill.skills[0], step: 1, unit: "2.4", curriculum: { key: "bc", version: "1" } },
    turns: move ? [{ turn: 1, step: "tens", check: "unknown", move, request: null, intent: "trade",
      help: "hint", result: "progress", borrow: false }] : [],
  };
}
const teach = (n: number, when: number, move: Move = "picture") => item(n, when, "assisted", move);
const read = (rows: Evidence[]) => measureLearning(rows, now)[0];
function cue(rows: Evidence[]) {
  const src: MemorySource = { preference: "auto", revision: 4, styles: ["pictures"], assessment: [], evidence: rows };
  return memoryFor(src, next, "chat", now).cue;
}

describe("learning after Maya", () => {
  it("uses the next fresh calculation, keeps delayed checks separate and applies corrections in place", () => {
    const lesson = teach(1, 1);
    const repeat = { ...item(2, 2), pkg: lesson.pkg };
    const wrong = item(3, 3, "wrong");
    const rows = [lesson, repeat, wrong, item(4, 8), item(5, 13), item(6, 31), item(7, 91)];
    const a = read(rows.toReversed());
    expect(a.followUp).toEqual({ right: 0, total: 1 });
    expect(a.retention).toEqual([7, 30, 90].map(() => ({ right: 1, total: 1 })));
    expect(a.firstTry.total).toBe(0);
    expect(a.independent.total).toBe(6);
    expect(a.review).toBeNull();
    expect(read([...rows, { ...wrong, result: "independent" }]).followUp.right).toBe(1);
  });

  it("never rewards an easier problem, another skill, an unverified result, or a repeat", () => {
    const a = teach(1, 1);
    const b = item(2, 3);
    for (const patch of [{ item: a.item }, { pkg: a.pkg }, { pkg: { ...b.pkg, difficulty: 1 as const } },
      { pkg: { ...b.pkg, skill: { ...b.pkg.skill, skills: ["different"] } } }, { at: 200 * day },
      { at: a.at }, { result: "unknown" as const }]) {
      const result = measureLearning([a, { ...b, ...patch }], now).find(s => s.lessons)!;
      expect(result.followUp.total).toBe(0);
      expect(result.missing).toBe(1);
    }
  });

  it("measures a new format separately and only credits a checked first attempt", () => {
    const lesson = teach(1, 2);
    const answer = { ...item(2, 6), channel: "chat" as const,
      turns: [{ ...lesson.turns[0], move: null, intent: null, step: "result", check: "right" as const, help: "independent" as const }] };
    const fresh = item(3, 9);
    fresh.pkg.item = { format: "show-work", scorable: true, parentChecked: false, regions: [], checks: [], figure: null, error: null };
    const a = read([lesson, answer, fresh]);
    expect(a.firstTry).toEqual({ right: 1, total: 1 });
    expect(a.transfer).toEqual({ right: 1, total: 1 });
    expect(read([lesson, { ...answer, turns: [{ ...answer.turns[0], turn: 2 }] }]).firstTry.total).toBe(0);
  });

  it("keeps help in the denominator and cannot credit a single check to two lessons or two methods", () => {
    const b = teach(2, 2);
    b.turns.push({ ...b.turns[0], turn: 2, move: "small" });
    const a = read([teach(1, 1), b, item(3, 10)]);
    expect(a.followUp).toEqual({ right: 1, total: 2 });
    expect(a.methods).toHaveLength(1);
    expect(a.methods[0].later).toEqual({ right: 0, total: 1 });
    expect(a.retention[0].total).toBe(1);
  });

  it("prefers later unassisted work to misleading next-turn wins and updates with new outcomes", () => {
    const sessions = (start: number, method: Move, result: Evidence["result"]) =>
      [0, 2, 4].flatMap(i => [teach(i + start, i + start, method), item(i + start + 1, i + start + 1, result)]);
    const small = sessions(1, "small", "independent");
    const failed = sessions(7, "picture", "wrong");
    expect(cue(failed)).not.toContain("drawing");
    expect(cue([...small, ...failed])).toContain("smaller calculation");
    const changed = sessions(13, "picture", "independent");
    expect(cue([...small, ...failed, ...changed, item(20, 30, "wrong")])).toContain("drawing");
  });

  it("gives each lesson one vote, preferring the delayed check over the next problem", () => {
    const rows = [1, 4, 7].flatMap(n => [teach(n, 10 * n), item(n + 1, 10 * n + 1), item(n + 2, 10 * n + 8, "wrong")]);
    const m = read(rows).methods[0];
    expect(m.later).toEqual({ right: 3, total: 3 });
    expect(m.retained).toEqual({ right: 0, total: 3 });
    expect(m.recent).toHaveLength(3);
    expect(methodEvidence(m)).toMatchObject({ promote: false, avoid: true });
    expect(cue(rows)).not.toContain("drawing");
  });

  it("does not infer follow-up across a gap in the live sample or use an easier skill to pick a method", () => {
    const rows = [item(4, 9), teach(1, 1)].map((r, i) => ({ ...r, sequence: 1 + i * 2 }));
    const src: MemorySource = { preference: "auto", revision: 1, styles: [], assessment: [], evidence: rows };
    expect(summarize(src, now, next)[0].outcomes?.followUp.total).toBe(0);
    const easier = [teach(1, 1), teach(2, 3)].map(r => ({ ...r, pkg: { ...r.pkg, difficulty: 1 as const } }));
    expect(memoryFor({ ...src, evidence: easier }, next, "chat", now).cue).toBeUndefined();
  });

  it("updates a method when later retention contradicts an encouraging first week", () => {
    const rows = [0, 1, 2].flatMap(i => [teach(3 * i, 40 * i), item(3 * i + 1, 40 * i + 7), item(3 * i + 2, 40 * i + 30, "wrong")]);
    const g = read(rows);
    expect(g.retention.slice(0, 2)).toEqual([{ right: 3, total: 3 }, { right: 0, total: 3 }]);
    expect(g.methods[0].retained).toEqual({ right: 0, total: 3 });
    expect(methodEvidence(g.methods[0])).toMatchObject({ promote: false, avoid: true });
    expect(cue(rows)).not.toContain("drawing");
  });

  it("reports the longest available check to parents even when the next result was unknown", () => {
    const evidence = [teach(1, 1), item(2, 3, "unknown"), item(3, 8), item(4, 31, "wrong")];
    const group = read(evidence);
    expect(group.followUp.total).toBe(0);
    expect(group.missing).toBe(0);
    const source: MemorySource = { preference: "auto", revision: 1, styles: [], assessment: [], evidence };
    const insight = () => insightFor(summarize(source, now)[0], "UTC").later;
    expect(insight()).toContain("30 to 89 days");
    evidence.push(item(5, 92));
    expect(insight()).toContain("90 days or later");
  });

  it("prioritizes a missed check even if another mark from the same scan was right", () => {
    const g = read([teach(1, 1), item(2, 8), item(3, 8, "wrong")]);
    expect(g.review).toMatchObject({ days: 2, at: 10 * day });
  });

  it("schedules due checks once, waits for the next interval and brings a miss forward", () => {
    const a = teach(1, 1);
    expect(reviewCandidates(measureLearning([a], 7 * day), 7 * day)).toEqual([]);
    expect(reviewCandidates(measureLearning([a], 8 * day), 8 * day)).toHaveLength(1);
    const b = item(2, 8);
    expect(read([a, b]).review?.days).toBe(30);
    expect(read([a, item(2, 8, "wrong")]).review?.days).toBe(2);
    expect(reviewCandidates([read([a, b]), read([a])], now)).toHaveLength(1);
  });
});
