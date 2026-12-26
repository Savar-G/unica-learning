import { expect, it } from "vitest";
import { bank, emptyProfile, readProfile, readPrior, record, recommend, summary } from "./memory";
import { context, move, equation } from "./lesson";
import { matchReplies, scenarios, summarize } from "./scenarios";

it("checks all twelve questions against independently calculated answers, inverse operations and compensation", () => {
  const results = new Map([
    ["52 − 28", 24],
    ["63 − 37", 26],
    ["74 − 49", 25],
    ["81 − 54", 27],
    ["83 − 46", 37],
    ["61 − 25", 36],
    ["92 − 67", 25],
    ["54 − 38", 16],
    ["27 + 39", 66],
    ["46 + 28", 74],
    ["38 + 47", 85],
    ["55 + 26", 81],
  ]);
  expect(bank).toHaveLength(12);
  for (const s of bank) {
    const result = results.get(equation(s))!;
    const board = JSON.parse(context(s));
    expect(board.privateAnswer).toBe(result);
    const checks = board.privateChecks;
    expect(checks.shiftedResult + checks.adjustment).toBe(result);
    expect(checks.inverse).toEqual([result, s.add ? "-" : "+", s.right, "=", s.left]);
    for (let n = 0; n < 100; n++) expect(move(s, { kind: "answer", value: n }).solved).toBe(n === result);
  }
});
it("uses fresh exercises and does not upgrade help, live calls or a retry into independent evidence", () => {
  const profile = emptyProfile();
  const next = recommend(profile, bank[0])!;
  expect(equation(next)).toBe("63 − 37");
  const solved = move(next, { kind: "answer", value: 26 });
  for (const [fresh, help, live, outcome] of [
    [false, false, false, "checked"],
    [true, false, true, "checked"],
    [true, true, false, "supported"],
    [true, false, false, "independent"],
  ] as const) {
    const p = emptyProfile();
    record(p, solved, fresh, help, live);
    expect(p.results["63 − 37"]).toBe(outcome);
  }
  const helped = move(move(next, { kind: "hint" }), { kind: "answer", value: 26 });
  record(profile, helped, true, false, false);
  record(profile, solved, true, false, false);
  expect(summary(profile, false)).toMatchObject({ independent: 0, supported: 1 });
  expect(summary(profile, true).supported).toBe(0);
  const restored = readProfile(JSON.stringify(profile));
  expect(equation(recommend(restored, bank[0])!)).toBe("74 − 49");
  expect(summary(emptyProfile(), false).supported).toBe(0);
});
it("switches skills after two distinct checks and never recycles an exposed item as fresh", () => {
  const p = emptyProfile();
  p.results["63 − 37"] = "independent";
  p.results["74 − 49"] = "independent";
  expect(recommend(p, bank[0])?.add).toBe(true);
  for (const s of bank) record(p, s, true, false, false);
  expect(recommend(p, bank[0])).toBeUndefined();
});
it("discards unknown fields, invalid preferences, out-of-range claims and free text", () => {
  const p = emptyProfile();
  const clean = readProfile(JSON.stringify({ ...p, transcript: "secret", results: { untrusted: "independent" } }));
  expect(clean).toEqual(p);
  const prior = summary(p, false);
  expect(readPrior({ ...prior, identity: "ignored" })).toEqual(prior);
  expect(readPrior({ ...prior, checked: 9 })).toBeUndefined();
  expect(readPrior({ ...prior, preference: "injected text" })).toBeUndefined();
  expect(() => readProfile("bad")).toThrow();
});
it("does not manufacture ratings or dilute targeted denominators", () => {
  expect(summarize([]).quality).toBe("unrated");
  const grade = { math: true, criterion: true, repeat: false, quality: 9, stale: false };
  expect(
    summarize([
      { target: "alternative", grade },
      { target: "diagnosis", grade: { ...grade, criterion: false, repeat: true } },
    ]),
  ).toMatchObject({
    alternative: "1/1 (100.0%)",
    diagnosis: "0/1 (0.0%)",
    adaptation: "unrated",
    repetition: "1/2 (50.0%)",
  });
  expect(scenarios.flatMap((s) => s.turns).every((t) => t.line.trim() && t.criterion.trim())).toBe(true);
});

it("aligns complete trials to fixed learner turns, rejecting omissions and changed inputs", () => {
  const scenario = scenarios[0];
  const rows = scenario.turns.flatMap((t, i) => [
    { learner: true, text: t.line + "." },
    { learner: false, text: String(i) },
  ]);
  expect(matchReplies(scenario, rows)).toEqual(["0", "1", "2"]);
  expect(matchReplies(scenario, rows.slice(2))).toBeUndefined();
  rows[2].text = rows[2].text.replace("36", "34");
  expect(matchReplies(scenario, rows)).toBeUndefined();
});
it("matches a transcript that drops a hyphen but not one that changes the number", () => {
  const scenario = scenarios.find((s) => s.name === "Compensation")!;
  const rows = scenario.turns.map((turn) => ({ learner: true, text: turn.line }));
  rows[1].text = "Twenty four";
  expect(matchReplies(scenario, rows)).toEqual(["", "", ""]);
  rows[1].text = "Twenty five";
  expect(matchReplies(scenario, rows)).toBeUndefined();
});
