import { describe, expect, it, vi } from "vitest";
import { differenceInterval, exactInterval, marksOf, paired, score, type BenchCall, type BenchPage, type BenchRecord, type BenchSet } from "@/lib/scan-marking-bench";
import { benchRoute, BudgetStop, liveClient, LocalBudget, oracleOutput, type Candidate } from "@/lib/scan-marking-bench-run";
import type { MarkResult, Observation } from "@/lib/scan-observation";

vi.mock("server-only", () => ({}));
const answer = (result: MarkResult | null, text = "7"): Observation => ({ result, regions: [{ regionId: "answer", text, value: text, certainty: "certain", result, issue: null }] }) as unknown as Observation;
const page: BenchPage = { id: "p1", source: "v2", page: 1, condition: "clean", image: "p1.jpg", sha256: "a", items: ["right", "wrong", "messy", "scribbled"].map((kind, n) => ({ number: n + 1, kind: "whole-number", case: kind, regions: [{ regionId: "answer", text: kind === "scribbled" ? null : "7" }] })) };
const set: BenchSet = { name: "t", workbook: "w", pages: [page] };
const marks = [answer("right"), answer("wrong"), answer("right"), answer(null)], truth = new Map([["p1", { marks, last: marks }]]);
const call = (ms: number, costUsd: number | null): BenchCall => ({ ms, status: 200, costUsd, inputTokens: 1, outputTokens: 1, provider: "x", error: null });
const record = (observations: Observation[], over: Partial<BenchRecord> = {}): BenchRecord => ({ page: "p1", sha256: "a", repeat: 1, first: "m", second: null, status: "finished", observations, timeLog: null, calls: [call(2000, 0.01)], secondCalls: [], content: "{}", at: "", ...over });

describe("the marking benchmark score", () => {
  it("counts wrong marks among definite marks and passes a perfect reader", () => {
    const s = score("m", set, truth, [record([answer("right"), answer("wrong"), answer("right"), answer(null)])]);
    expect(s).toMatchObject({ passes: true, wrongMarks: { wrong: 0, of: 3 }, wrongAsRight: { wrong: 0, of: 1 }, clearUnsure: { wrong: 0, of: 2 }, unsure: { wrong: 1, of: 4 }, costPerPage: 0.01, medianSeconds: 2 });
  });
  it("fails a wrong answer marked right, and counts a mark on an unreadable answer as wrong", () => {
    const s = score("m", set, truth, [record([answer("right"), answer("right"), answer("right"), answer("wrong")])]);
    expect(s).toMatchObject({ passes: false, wrongMarks: { wrong: 2, of: 4 }, wrongAsRight: { wrong: 1, of: 1 }, guessedUnreadable: { wrong: 1, of: 1 }, clearWrong: { wrong: 1, of: 2 } });
    expect(s.errors.map(e => e.number)).toEqual([2, 4]);
  });
  it("accepts the last digit written over an earlier one, but no other mark", () => {
    const over = new Map([["p1", { marks, last: [...marks.slice(0, 3), answer("right")] }]]), read = (last: Observation) => score("m", set, over, [record([...marks.slice(0, 3), last])]);
    expect(read(answer("right"))).toMatchObject({ wrongMarks: { wrong: 0, of: 4 }, guessedUnreadable: { wrong: 1, of: 1 } });
    expect(read(answer("wrong")).wrongMarks).toEqual({ wrong: 1, of: 4 });
    expect(read(answer(null)).wrongMarks).toEqual({ wrong: 0, of: 3 });
  });
  it("reports a wrong reading that still got the right mark", () => {
    expect(score("m", set, truth, [record([answer("right"), answer("wrong", "1"), answer("right"), answer(null)])]).misreads).toEqual({ wrong: 1, of: 3 });
  });
  it("adds the second look to cost and time, and fails a page with no reading", () => {
    expect(score("m", set, truth, [record([answer("right"), answer("wrong"), answer("right"), answer(null)], { secondCalls: [call(3000, 0.02)] })])).toMatchObject({ costPerPage: 0.03, medianSeconds: 5 });
    expect(score("m", set, truth, [record([], { content: null })])).toMatchObject({ failedPages: 1, passes: false });
  });
  it("refuses a reading of a different photo", () => {
    expect(() => score("m", set, truth, [record([], { sha256: "b" })])).toThrow("not the photo");
  });
  it("checks the time box", () => {
    const timed: BenchSet = { ...set, pages: [{ ...page, time: { start: "4:05", finish: "4:15" } }] }, all = [answer("right"), answer("wrong"), answer("right"), answer(null)];
    const read = (finish: string) => score("m", timed, truth, [record(all, { timeLog: { state: "read", start: "4:05", finish } as BenchRecord["timeLog"] })]);
    expect(read("4:15").timeWrong).toEqual({ wrong: 0, of: 1 });
    expect(read("4:16").timeWrong).toEqual({ wrong: 1, of: 1 });
    expect(score("m", timed, truth, [record(all)]).timeUnsure).toEqual({ wrong: 1, of: 1 });
  });
});

describe("the benchmark statistics", () => {
  it("gives exact 95% limits", () => {
    expect(exactInterval({ wrong: 0, of: 100 })[1]).toBeCloseTo(0.0362, 3);
    const [low, high] = exactInterval({ wrong: 5, of: 100 });
    expect(low).toBeCloseTo(0.0164, 3);
    expect(high).toBeCloseTo(0.1128, 3);
    expect(exactInterval({ wrong: 0, of: 0 })).toEqual([0, 1]);
  });
  it("compares two models on the same answers only", () => {
    const good = marksOf(set, truth, [record([answer("right"), answer("wrong"), answer("right"), answer(null)])]), bad = marksOf(set, truth, [record([answer("wrong"), answer("right"), answer("right"), answer(null)])]);
    expect(paired(bad, good)).toEqual({ both: 0, onlyCandidate: 2, onlyBaseline: 0, pairs: 4, p: 0.5 });
    expect(paired(good, good).p).toBe(1);
    expect(paired(bad, []).pairs).toBe(0);
    expect(differenceInterval(bad, good, () => 0.5, 10)).toEqual([2 / 3, 2 / 3]);
  });
});

describe("the benchmark runner", () => {
  const candidate: Candidate = { name: "m", model: "maker/m", endpoint: "azure", inputPerMillion: 2, outputPerMillion: 10 };
  it("pins one endpoint and refuses Google", () => {
    expect(benchRoute(candidate)).toMatchObject({ only: ["azure"], order: ["azure"], allow_fallbacks: false });
    expect(() => benchRoute({ ...candidate, endpoint: "google-vertex/global" })).toThrow("not allowed");
  });
  it("stops before a call that could pass the cap", () => {
    const budget = new LocalBudget(0.15, 0), hold = budget.reserve(candidate);
    expect(() => budget.reserve(candidate)).toThrow(BudgetStop);
    budget.settle(hold, 0.01);
    expect(budget.spentUsd).toBeCloseTo(0.01);
    budget.settle(budget.reserve(candidate), null);
    expect(budget.spentUsd).toBeCloseTo(0.01 + hold);
  });
  it("records cost, time, provider and the answer of a call", async () => {
    const calls: BenchCall[] = [], kept: string[] = [], budget = new LocalBudget(1, 0);
    const reply = async () => Response.json({ provider: "Azure", choices: [{ finish_reason: "stop", message: { content: "{\"a\":1}" } }], usage: { cost: 0.004, prompt_tokens: 10, completion_tokens: 2 } });
    const { client } = liveClient(candidate, "key", budget, calls, text => { kept.push(text); }, reply)(async () => {})!;
    expect(await client.json({ system: "s", content: [{ type: "text", text: "u" }], maxTokens: 100, schemaName: "a", schema: { type: "object", properties: { a: { type: "number" } }, required: ["a"], additionalProperties: false } } as never, new AbortController().signal)).toEqual({ a: 1 });
    expect(calls).toMatchObject([{ status: 200, costUsd: 0.004, provider: "Azure", inputTokens: 10, outputTokens: 2, error: null }]);
    expect(kept).toEqual(["{\"a\":1}"]);
    expect(budget.spentUsd).toBeCloseTo(0.004);
  });
  it("writes the perfect answer sheet with the names the prompt uses", () => {
    const readings = oracleOutput({ ...page, items: [{ ...page.items[0], regions: [{ regionId: "a", text: "" }, { regionId: "b", text: null }] }], time: { start: "4:05", finish: "4:15" } }).readings;
    expect(readings.map(r => [r.item, r.region, r.state])).toEqual([["i1", "r1", "blank"], ["i1", "r1-2", "uncertain"], ["c1", "c1-1", "written"], ["c1", "c1-2", "written"]]);
  });
});
