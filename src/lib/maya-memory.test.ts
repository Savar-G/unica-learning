import { describe, expect, it } from "vitest";
import { workedSteps, type Operation } from "@/lib/question-package";
import { SAMPLE_PACKAGES } from "@/lib/maya-samples";
import { insightFor, memoryFor, summarize, type Evidence, type MemorySource } from "@/lib/maya-memory";
import { classifyRequest, type Observation } from "@/lib/maya-observation";

const subtraction = SAMPLE_PACKAGES["subtract-52-28"];
const next = SAMPLE_PACKAGES["subtract-83-46"];
const now = Date.UTC(2026, 11, 15);
const turn: Observation = { turn: 1, step: "tens", intent: "trade", move: "picture", result: "progress", help: "hint", request: null, borrow: true, check: "unknown" };
function history(day: number, patch: Partial<Evidence> = {}): Evidence {
  const operation: Operation = { kind: "subtract", operands: [52 + (day % 4) * 10, 28] };
  const pkg = { ...subtraction, operation, steps: workedSteps(operation) };
  return { at: now - day * 86400000, id: String(day), item: String(day), pkg, channel: "chat", result: "assisted", turns: [], ...patch };
}
const source = (evidence: Evidence[], patch: Partial<MemorySource> = {}): MemorySource => ({ revision: 1, preference: "auto", styles: [], assessment: [], evidence, ...patch });
const read = (rows: Evidence[], pkg = next) => memoryFor(source(rows), pkg, "chat", now);
const two = [history(2, { turns: [turn] }), history(3, { turns: [turn] })];

describe("Maya's teaching record", () => {
  it("separates a return after guidance, a reveal, an independent solve and no evidence", () => {
    const controls = [[], [history(1)], [history(1, { result: "revealed" })], [history(1, { result: "independent" })]];
    expect(new Set(controls.map(rows => JSON.stringify(read(rows).cue))).size).toBe(4);
    expect(read([]).cue).toBeUndefined();
    expect(read([history(31)]).cue).toEqual(read([history(1)]).cue);
    expect(read([history(-1)]).cue).toBeUndefined();
    expect(read(two, SAMPLE_PACKAGES["add-27-39"]).cue).toBeUndefined();
  });

  it("remembers a skill, a useful approach and communication requests across school years", () => {
    const old = [history(730, { turns: [turn] }), history(731, { turns: [turn] })];
    const busy = Array.from({ length: 120 }, (_, i) => history(i + 1, { pkg: SAMPLE_PACKAGES["add-27-39"] }));
    const records = [...busy, ...old];
    expect(read(records).cue).toMatch(/tens.*drawing/);
    const previous = summarize(source(records), now).find(s => s.title.startsWith("Subtraction"))!;
    expect(insightFor(previous, "UTC").lastPractice).toBe("December 15, 2024");
    const preference = old.map(row => ({ ...row, turns: [{ ...turn, request: "slow" as const }] }));
    expect(read([...busy, ...preference], SAMPLE_PACKAGES["add-27-39"]).cue).toContain("Slow down");
    const learned = [...records, history(365, { result: "independent" }), history(364, { result: "independent" })];
    expect(read(learned).cue).toContain("try first");
    expect(read(learned).cue).not.toMatch(/recent|trade|drawing/i);
    const past = summarize(source(learned), now).find(s => s.title.startsWith("Subtraction"))!;
    expect(insightFor(past, "UTC")).toMatchObject({ lastPractice: "December 16, 2025", strength: expect.stringContaining("2"), practice: null, question: null });
  });

  it("lets newer outcomes overrule a long run of old successes or struggles", () => {
    const wins = Array.from({ length: 12 }, (_, i) => history(i + 500, {
      turns: [turn], ...(i % 2 ? { result: "independent" as const, turns: [] } : {}),
    }));
    const noProgress = [1, 2].map(day => history(day, { turns: [{ ...turn, result: "more" as const }] }));
    expect(read(wins).cue).toContain("drawing");
    expect(read([...wins, ...noProgress]).cue).not.toContain("drawing");
    const earlyPreference = source([...wins, ...noProgress], { styles: ["pictures"] });
    expect(memoryFor(earlyPreference, next, "chat", now).cue).not.toContain("drawing");
    const better = [0, 3].map(day => history(day, { turns: [{ ...turn, move: "small" as const }] }));
    expect(read([...wins, ...noProgress, ...better]).cue).toContain("smaller calculation");
    const resolved = [...two, history(1, { result: "independent" }), history(0, { result: "independent" })];
    const newMiss = history(0, { at: now + 1, id: "later", item: "later", result: "wrong" });
    expect(memoryFor(source([...resolved, newMiss]), next, "chat", now + 1).cue).not.toMatch(/Previously asked|tens/);
  });

  it("counts distinct items, pairs delivered support with later progress and retires stale needs", () => {
    const one = read([two[0], two[0]]);
    expect(one.cue).not.toContain("Previously asked");
    expect(one.cue).not.toContain("drawing");
    expect(read(two).cue).toMatch(/Previously asked.*tens/);
    expect(read(two).cue).toContain("drawing");
    expect(memoryFor(source(two), next, "voice", now).cue).not.toContain("drawing");
    const newer = [...two, history(1, { result: "independent" })];
    expect(read(newer).cue).toContain("try first");
    const learned = [...newer, history(0, { result: "independent" })];
    expect(read(learned).cue).not.toContain("trade");
    expect(insightFor(summarize(source(learned), now)[0], "UTC").strength).toContain("2");
    expect(read([...two, history(0, { turns: [{ ...turn, result: "more" }] }), history(1, { turns: [{ ...turn, result: "more" }] })]).cue).not.toContain("drawing");
  });

  it("keeps help attached to repeat attempts and marks and respects a corrected preference", () => {
    const rows = [history(1), history(0, { item: "1", result: "independent", channel: "scan" })];
    expect(read(rows).cue).not.toContain("independent");
    expect(memoryFor(source(two, { preference: "brief" }), next, "chat", now).cue).toContain("short");
    expect(memoryFor(source(two, { preference: "brief" }), next, "chat", now).cue).not.toContain("drawing");
    expect(memoryFor(source([], { styles: ["pictures"] }), next, "chat", now).cue).toContain("drawing");
  });

  it("requires new numbers on different days before retiring a difficulty", () => {
    const a = history(1, { result: "independent" });
    const b = history(0, { result: "independent" });
    expect(summarize(source([...two, a, { ...b, at: a.at + 100 }]), now)[0].retired).toBe(false);
    const repeated = summarize(source([...two, a, { ...b, pkg: a.pkg }]), now)[0];
    expect(repeated.retired).toBe(false);
    expect(repeated.independent).toHaveLength(1);
  });

  it("scopes repeated format requests to a channel and uses assessed skills as tentative starting points", () => {
    const requests = two.map(r => ({ ...r, turns: [{ ...turn, request: "slow" as const }] }));
    expect(read(requests).cue).toContain("Slow down");
    expect(memoryFor(source(requests), next, "voice", now).cue).not.toContain("Slow down");
    const assessed = source([], { assessment: [{ code: next.skill.standard, correct: 3, total: 3 }] });
    expect(memoryFor(assessed, next, "chat", now).cue).toContain("try first");
    expect(memoryFor(assessed, { ...next, skill: { standard: "other", skills: [] } }, "chat", now).cue).toBeUndefined();
  });

  it("updates learned preferences as requests change and defers to a parent correction", () => {
    const earlier = [700, 699].map(day => history(day, { turns: [{ ...turn, request: "brief" as const }] }));
    const later = [5, 4].map(day => history(day, { turns: [{ ...turn, request: "try" as const }] }));
    expect(read(earlier).cue).toContain("short sentence");
    expect(read([...earlier, ...later]).cue).toContain("try first");
    expect(memoryFor(source([...earlier, ...later], { preference: "words" }), next, "chat", now).cue).toContain("words only");
  });

  it("recognizes compatible paraphrases, abstains on ambiguity and keeps reassurance separate", () => {
    for (const text of ["Where did the ten go?", "Why is the 8 a 7?", "Why do the tens change?"]) {
      expect(classifyRequest(text, next, "tens").intent).toBe("trade");
    }
    expect(classifyRequest("Why is the 8 a 7?", subtraction, "tens").intent).not.toBe("trade");
    expect(classifyRequest("Is that right?", next, "ones").intent).toBe("check");
    expect(classifyRequest("Say it again?", next, "ones").intent).toBe("repeat");
    expect(classifyRequest("Okay", next, "ones").intent).toBeNull();
    expect(classifyRequest("Why do the tens change?", SAMPLE_PACKAGES["add-27-39"], "tens").intent).not.toBe("trade");
  });
});
