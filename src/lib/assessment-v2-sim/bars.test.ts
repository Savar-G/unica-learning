import { describe, expect, it } from "vitest";
import { LAUNCH_BARS, STATED_LIMITS, barsOptions, barsReport, cellFailures, cellLevels, cellName, ladderLines, median, percentile, runBars, type BarsRun } from "./bars";
import { INVENTED, SimLadder } from "./ladder";
import { realLevel } from "./real-ladder.fixtures";
import { CLEAR_IN_ERROR, cellsFor, runCell, simSetup, type Cell, type CellStats } from "./simulate";

const G37_BEHIND_1 = "band G3-7 (Grades 3-7), child type behind-1, Levels 2-6 (invented structure), seed 1";

/** Stats for 100 children that pass every bar: 95 within 1, 2 at +3, 92 at -3 or better, 10 early signs. */
function passing(cell: Partial<Cell> = {}): CellStats {
  const questions = Array.from({ length: 45 }, () => 0);
  questions[25] = 60;
  questions[33] = 36;
  questions[44] = 4;
  return {
    cell: { band: "G3-7", kind: "behind-1", seed: 1, children: 100, ...cell },
    within1: 95, high3: 2, low3: 92, earlySign: 10, clear: 0, questions, mostOnKey: 15, mostOnOther: 8, overCeiling: 0, errors: 0,
  };
}

describe("command-line options", () => {
  it("defaults to 20,000 children, seeds 1 to 5, one worker a core and 2,000 fuzz runs", () => {
    expect(barsOptions([], 8)).toEqual({ children: 20000, seeds: [1, 2, 3, 4, 5], workers: 8, fuzzRuns: 2000 });
    expect(barsOptions(["--children=50", "--seeds=7,9", "--workers=2", "--fuzz=10"], 8)).toEqual({ children: 50, seeds: [7, 9], workers: 2, fuzzRuns: 10 });
  });

  it.each(["0", "-1", "1.5", "NaN", "", "abc", "Infinity", "9007199254740993"])("refuses %j for each count", (value) => {
    for (const name of ["children", "workers", "fuzz"]) {
      expect(barsOptions([`--${name}=${value}`], 8)).toEqual([`--${name} must be a whole number, 1 or more, not "${value}".`]);
    }
    expect(barsOptions([`--seeds=1,${value}`], 8)).toEqual([`--seeds must be whole numbers, 1 or more, separated by commas, not "1,${value}".`]);
  });
});

describe("launch bars", () => {
  it("has the UNI-305 numbers", () => {
    expect(LAUNCH_BARS).toEqual({
      within1: 0.9,
      high3: 0.06,
      low3: {
        "on-track": 0.89, "on-track-mid": 0.89, "on-track-late": 0.89, "behind-1": 0.89, "behind-2-3": 0.89, "behind-4+": 0.89,
        "ahead-1-3": 0.86, "slip-prone": 0.83,
      },
      medianQuestions: {
        "on-track": 33, "on-track-mid": 33, "on-track-late": 33, "behind-1": 38, "behind-2-3": 38, "behind-4+": 38, "ahead-1-3": 38, "slip-prone": 38,
      },
      p95Questions: 44,
      earlySign: 0.25,
      clearInError: 0.1,
    });
  });

  it("passes stats inside every bar", () => {
    expect(cellFailures(passing())).toEqual([]);
  });

  it.each<[string, Partial<CellStats>, RegExp]>([
    ["start within +1 under 90%", { within1: 89 }, /^band G3-7 \(Grades 3-7\), child type behind-1, Levels 2-6 \(invented structure\), seed 1: start <= \+1 topic 89\.0% < 90%$/],
    ["start +3 or more above 6%", { high3: 7 }, /start >= \+3 topics 7\.0% > 6%/],
    ["start -3 or better under 89%", { low3: 88 }, /start >= -3 topics 88\.0% < 89%/],
    ["early sign above 25%", { earlySign: 26 }, /early sign 26\.0% > 25%/],
    ["a 16th question on a key topic", { mostOnKey: 16, overCeiling: 1 }, /question ceiling: 1 children over it \(16 on a key topic/],
    ["a 9th question on another topic", { mostOnOther: 9, overCeiling: 1 }, /question ceiling: .* \(.*; 9 on another topic, most 8\)/],
    ["a test that threw", { errors: 2, firstError: "Topic L3.t4 has no question left to serve." }, /tests that threw: 2 \(first: Topic L3\.t4 has no question left/],
  ])("fails on %s", (_name, change, message) => {
    const failures = cellFailures({ ...passing(), ...change });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(message);
  });

  it("holds the slip-prone and ahead types to their own -3 bars", () => {
    expect(cellFailures({ ...passing({ kind: "slip-prone" }), low3: 83 })).toEqual([]);
    expect(cellFailures({ ...passing({ kind: "slip-prone" }), low3: 82 })).toHaveLength(1);
    expect(cellFailures({ ...passing({ kind: "ahead-1-3" }), low3: 86 })).toEqual([]);
    expect(cellFailures({ ...passing({ kind: "ahead-1-3" }), low3: 85 })).toHaveLength(1);
  });

  it("fails a median over 33 questions for on-track types and over 38 for the rest, and a 95th percentile over 44", () => {
    const questions = (counts: Record<number, number>) => Array.from({ length: 61 }, (_, n) => counts[n] ?? 0);
    const median34 = questions({ 30: 49, 34: 51 });
    expect(cellFailures({ ...passing({ kind: "on-track" }), questions: median34 })).toEqual([
      "band G3-7 (Grades 3-7), child type on-track, Levels 3-7 (invented structure), seed 1: median questions 34 > 33",
    ]);
    expect(cellFailures({ ...passing({ kind: "behind-1" }), questions: median34 })).toEqual([]);
    expect(cellFailures({ ...passing(), questions: questions({ 30: 90, 46: 10 }) })).toEqual([
      `${G37_BEHIND_1}: 95th percentile questions 46 > 44`,
    ]);
  });

  it("fails a Clear for more than 10% of children 1 to 3 topics short of the top", () => {
    const cell = { band: "G12", kind: "clear-in-error", seed: 4 } as const;
    expect(cellFailures({ ...passing(cell), clear: 10 })).toEqual([]);
    expect(cellFailures({ ...passing(cell), clear: 11 })).toEqual([
      "band G12 (Grade 12), child type clear-in-error, Level 12 (invented structure), seed 4: Clear in error 11.0% > 10%",
    ]);
  });
});

describe("question counts", () => {
  it("reads the median and the 95th percentile from counts, as numpy does", () => {
    // 1, 2, 3, 4: median 2.5; the 95th percentile of 1..20 is 19.05.
    expect(median([0, 1, 1, 1, 1])).toBe(2.5);
    expect(percentile([0, 1, 1, 1, 1], 0.5)).toBe(2.5);
    expect(percentile([0, ...Array.from({ length: 20 }, () => 1)], 0.95)).toBeCloseTo(19.05, 10);
    expect(median([0, 0, 0, 5])).toBe(3);
  });
});

const quiet: BarsRun = { children: 100, seeds: [1], sources: INVENTED.sources, stats: [passing()], fixed: [], fuzz: [], fuzzRuns: 10 };

describe("report", () => {
  it("prints the six stated limits on a passing run and on a failing one", () => {
    for (const run of [quiet, { ...quiet, stats: [{ ...passing(), within1: 10 }] }]) {
      const text = barsReport(run).lines.join("\n");
      expect(STATED_LIMITS).toHaveLength(6);
      for (const limit of STATED_LIMITS) expect(text).toContain(limit);
    }
  });

  it("collects every failure: bars, fixed sequences and the rule check", () => {
    const run = { ...quiet, stats: [{ ...passing(), within1: 10 }], fixed: ["climb: start L9.t0, expected L10.t0"], fuzz: ["run 3: a question served twice"] };
    const { failures, lines } = barsReport(run);
    expect(failures).toEqual([
      `${G37_BEHIND_1}: start <= +1 topic 10.0% < 90%`,
      "climb: start L9.t0, expected L10.t0",
      "run 3: a question served twice",
    ]);
    expect(lines.at(-1)).toMatch(/^FAIL: 3 launch bar failures/);
    expect(barsReport(quiet).lines.at(-1)).toMatch(/^PASS/);
  });

  it("checks every seed apart: one failing seed fails the run whatever the others show", () => {
    const run = { ...quiet, seeds: [1, 2], stats: [{ ...passing(), within1: 100 }, { ...passing({ seed: 2 }), within1: 89 }] };
    expect(barsReport(run).failures).toEqual([`${G37_BEHIND_1.replace("seed 1", "seed 2")}: start <= +1 topic 89.0% < 90%`]);
  });
});

/** Levels 3 to 6 with real structure. */
const real = new SimLadder({ version: 1, levels: ["3", "4", "5", "6"].map((name) => realLevel(name, { keys: [6, 13, 20], untested: [2] })) });

describe("failure messages", () => {
  it("name the band, the child type, the levels (and which have real structure), the seed and the measure", () => {
    const failing: Partial<CellStats> = {
      within1: 10, high3: 50, low3: 10, earlySign: 90, overCeiling: 1, mostOnKey: 16, errors: 1, firstError: "boom",
      questions: Array.from({ length: 61 }, (_, n) => (n === 60 ? 100 : 0)),
    };
    const failures = cellFailures({ ...passing(), ...failing }, real.realLevels);
    const name = "band G3-7 (Grades 3-7), child type behind-1, Levels 2-6 (real structure: 3, 4, 5, 6), seed 1: ";
    const measures = ["tests that threw", "question ceiling", "start <= +1 topic", "start >= +3 topics", "start >= -3 topics", "median questions", "95th percentile questions", "early sign"];
    expect(failures).toHaveLength(measures.length);
    failures.forEach((failure, i) => expect(failure.startsWith(`${name}${measures[i]}`), failure).toBe(true));
  });

  it("give every cell of a run its levels: the band's grades moved by the type's level offsets, on the ladder", () => {
    const named = cellsFor(1, [1]).map((cell) => `${cell.band} ${cell.kind} ${cellLevels(cell).join("-")}`);
    expect(named).toContain("G3-7 behind-4+ 1-3");
    expect(named).toContain("G8-12 ahead-1-3 9-12");
    expect(named).toContain(`G12 ${CLEAR_IN_ERROR} 12-12`);
    expect(cellName({ band: "G8-12", kind: "behind-2-3", seed: 5, children: 1 }, real.realLevels))
      .toBe("band G8-12 (Grades 8-12), child type behind-2-3, Levels 5-10 (real structure: 5, 6), seed 5");
    expect(cellName({ band: "G12", kind: "on-track", seed: 1, children: 1 }, real.realLevels))
      .toBe("band G12 (Grade 12), child type on-track, Level 12 (invented structure), seed 1");
  });
});

describe("ladder report", () => {
  it("says every level is invented while no level is frozen", () => {
    expect(ladderLines(INVENTED.sources)[0]).toBe("Simulation ladder: invented structure for all 12 levels; no level is in real-ladder.json yet.");
  });

  it("says which levels run on real structure and which stay invented, and how each level is built", () => {
    const lines = ladderLines(real.sources);
    expect(lines[0]).toBe(
      "Simulation ladder: real structure (groups, tested flags, builds-on links) for Levels 3-6 from frozen snapshots; invented structure for Levels 1-2, 7-12 until they are frozen.",
    );
    expect(lines).toHaveLength(2 + 12);
    expect(lines[2 + 2]).toMatch(/^\s+3\s+real\s+20\s+6,13,20\s+19\/20/);
    expect(lines[2 + 7]).toMatch(/^\s+8\s+invented\s+20\s+7,14,20\s+20\/20/);
    expect(barsReport({ ...quiet, sources: real.sources }).lines.join("\n")).toContain(lines[0]);
  });
});

describe("a whole run on the real engine", () => {
  it("simulates every cell, runs the fixed sequences and the rule check, and reports", async () => {
    const setup = simSetup();
    const report = await runBars({ children: 40, seeds: [1], fuzzRuns: 20, simulate: async (cells) => cells.map((cell) => runCell(cell, setup)) });
    const text = report.lines.join("\n");
    for (const name of ["descent", "climb", "climb-known-key"]) expect(text).toMatch(new RegExp(`${name}: pass`));
    expect(text).toMatch(/rule check: 20 random children, pass/);
    expect(report.failures.filter((f) => /fixed|rule check|threw|ceiling/.test(f))).toEqual([]);
  });
});
