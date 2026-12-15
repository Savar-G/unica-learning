import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_FACTS_ELAPSED_MS } from "../assessment-v2/facts";
import { REPORT_RUSH_RULE } from "./report-reliability";
import {
  BENCHMARK_TIMING_VIEW,
  GRADE_TIMING_VIEW,
  RUN_TAG_PATTERN,
  STAFF_ID_PATTERN,
  TIMING_BENCHMARKS_TABLE,
  TIMING_DEVICES,
  TIMING_SOURCES,
  TIMING_USAGE,
  TimingShapeError,
  checkTimingBenchmark,
  formatBenchmarkReport,
  formatDurationMs,
  formatGradeTimingReport,
  formatTable,
  minutesToMs,
  parseBenchmarkTimingRows,
  parseGradeTimingRows,
  parseTimingArgs,
  readBenchmarkTimingSummary,
  readGradeTimingSummary,
  recordTimingBenchmark,
  resolveTimingTarget,
  type TimingDb,
} from "./timing-store";

const MIGRATION = readFileSync(resolve("supabase/migrations/20261208040000_assessment_v2_timing.sql"), "utf8");
const NOW = Date.parse("2026-12-07T20:00:00Z");
const ATTEMPT = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

const valid = { grade: 3, levelId: "level-3", source: "team_row_timing", durationMs: 1_110_000, measuredBy: "savar" };

function gradeRow(over: Record<string, unknown> = {}) {
  return {
    grade: 5, cohort: "real_child", attempt_count: 4, rushed_excluded_count: 1, unclaimed_count: 1,
    avg_active_ms: 600000, median_active_ms: 600000, p90_active_ms: 840000,
    avg_wall_ms: 1500000, median_wall_ms: 1500000, p90_wall_ms: 2220000,
    avg_facts_ms: 25000, avg_away_ms: 25000, avg_questions_asked: 1.3, ...over,
  };
}

function benchmarkRow(over: Record<string, unknown> = {}) {
  return {
    grade: 3, level_id: "level-3", source: "team_row_timing", sample_count: 3, avg_duration_ms: 900000,
    median_duration_ms: 900000, p90_duration_ms: 1140000, avg_active_ms: 600000, avg_question_count: 15,
    latest_measured_at: "2026-12-07T18:30:00+00:00", ...over,
  };
}

type Answer = { data: unknown; error: { code?: string; message: string } | null };

/** The `from` seam of a Supabase client: records each call and answers `answer`. */
function fakeDb(answer: Answer) {
  const calls: unknown[][] = [];
  const db = {
    from(table: string) {
      calls.push(["from", table]);
      return {
        select(columns: string) {
          calls.push(["select", columns]);
          return Promise.resolve(answer);
        },
        insert(row: unknown) {
          calls.push(["insert", row]);
          return {
            select(columns: string) {
              calls.push(["select", columns]);
              return { single: () => Promise.resolve(answer) };
            },
          };
        },
      };
    },
  };
  return { db: db as unknown as TimingDb, calls };
}

describe("the timing migration", () => {
  it("leaves rushed tests out by the report's own rule", () => {
    expect(MIGRATION).toContain(`x.questions >= ${REPORT_RUSH_RULE.minimumAnswers}`);
    expect(MIGRATION).toContain(`a.time_ms < ${REPORT_RUSH_RULE.fastMs}`);
    expect(MIGRATION).toContain(`x.wrong_fast >= x.questions * ${REPORT_RUSH_RULE.minimumWrongFastShare}`);
    expect(MIGRATION).toContain("t.result->>'status' is distinct from 'clear'");
  });

  it("counts only an object result as a result for the rush rule, as decodeResult does", () => {
    expect(MIGRATION).toContain("(jsonb_typeof(t.result) is not distinct from 'object'\n        and t.result->>'status' is distinct from 'clear'");
  });

  it("counts the facts step only as a whole number of ms within the facts step's own bound", () => {
    expect(MAX_FACTS_ELAPSED_MS).toBe(600_000);
    // The digit check must admit the bound itself, and must stop a cast that overflows integer.
    expect(String(MAX_FACTS_ELAPSED_MS)).toMatch(/^[0-9]{1,7}$/);
    expect(MIGRATION).toContain("jsonb_typeof(t.result) = 'object'");
    expect(MIGRATION).toContain("jsonb_typeof(t.result->'facts') = 'object'");
    expect(MIGRATION).toContain("jsonb_typeof(t.result->'facts'->'elapsedMs') = 'number'");
    expect(MIGRATION).toContain("(t.result->'facts'->>'elapsedMs') ~ '^[0-9]{1,7}$'");
    expect(MIGRATION).toContain(`when (t.result->'facts'->>'elapsedMs')::integer <= ${MAX_FACTS_ELAPSED_MS} then`);
    expect(MIGRATION).not.toContain("::numeric, 0)");
  });

  it("holds no free text: the staff handle and run tag patterns match the app's", () => {
    expect(MIGRATION).toContain(`measured_by text not null check (measured_by ~ '${STAFF_ID_PATTERN.source}')`);
    expect(MIGRATION).toContain(`run_tag text check (run_tag is null or run_tag ~ '${RUN_TAG_PATTERN.source}')`);
    expect(MIGRATION).not.toMatch(/^\s*notes\s/m);
  });

  it("takes tab-away time out of the question time and adds the facts step once", () => {
    expect(MIGRATION).toContain("sum(greatest(a.time_ms - a.away_ms, 0))");
    expect(MIGRATION).toContain("t.result->'facts'->'elapsedMs'");
  });

  it("checks the same sources, devices and levels as the app", () => {
    expect(MIGRATION).toContain(`source in (${TIMING_SOURCES.map((s) => `'${s}'`).join(", ")})`);
    expect(MIGRATION).toContain(`device in (${TIMING_DEVICES.map((d) => `'${d}'`).join(", ")})`);
    expect(MIGRATION).toContain("level_id ~ '^level-([1-9]|1[0-2])$'");
  });

  it("gives the browser roles nothing and the service role read-only views", () => {
    expect(MIGRATION).toContain(`revoke all on public.${TIMING_BENCHMARKS_TABLE} from public, anon, authenticated;`);
    expect(MIGRATION).toContain(`alter table public.${TIMING_BENCHMARKS_TABLE} enable row level security;`);
    for (const view of [GRADE_TIMING_VIEW, BENCHMARK_TIMING_VIEW]) {
      expect(MIGRATION).toContain(`create view public.${view} with (security_invoker = true)`);
      expect(MIGRATION).toContain(`revoke all on public.${view} from public, anon, authenticated, service_role;`);
      expect(MIGRATION).toContain(`grant select on public.${view} to service_role;`);
    }
    expect(MIGRATION).not.toMatch(/security\s+definer/i);
  });
});

describe("checkTimingBenchmark", () => {
  it("accepts a run with a grade, a level or both, and leaves measured_at to the database", () => {
    expect(checkTimingBenchmark(valid, NOW)).toEqual({
      ok: true,
      value: {
        grade: 3, level_id: "level-3", source: "team_row_timing", duration_ms: 1_110_000, active_ms: null, question_count: null,
        device: null, attempt_id: null, measured_by: "savar", run_tag: null,
      },
    });
    expect(checkTimingBenchmark({ ...valid, grade: null }, NOW).ok).toBe(true);
    expect(checkTimingBenchmark({ ...valid, levelId: undefined }, NOW).ok).toBe(true);
    expect(checkTimingBenchmark({ ...valid, grade: 12, levelId: "level-12" }, NOW).ok).toBe(true);
  });

  it("trims and lowercases the handle and tag, lowercases the attempt id and normalizes the time", () => {
    const checked = checkTimingBenchmark({
      ...valid, activeMs: 900_000, questionCount: 24, device: "tablet", attemptId: ATTEMPT.toUpperCase(),
      measuredBy: "  Savar ", runTag: " Phase1-L3-Rows ", measuredAt: "2026-12-07T10:30:00-08:00",
    }, NOW);
    expect(checked).toEqual({
      ok: true,
      value: {
        grade: 3, level_id: "level-3", source: "team_row_timing", duration_ms: 1_110_000, active_ms: 900_000, question_count: 24,
        device: "tablet", attempt_id: ATTEMPT, measured_by: "savar", run_tag: "phase1-l3-rows", measured_at: "2026-12-07T18:30:00.000Z",
      },
    });
    expect(checkTimingBenchmark({ ...valid, runTag: "   " }, NOW)).toMatchObject({ ok: true, value: { run_tag: null } });
    expect(checkTimingBenchmark({ ...valid, runTag: "" }, NOW)).toMatchObject({ ok: true, value: { run_tag: null } });
    expect(checkTimingBenchmark({ ...valid, measuredBy: "cedric_2", runTag: "7" }, NOW)).toMatchObject({ ok: true, value: { measured_by: "cedric_2", run_tag: "7" } });
    expect(checkTimingBenchmark({ ...valid, measuredBy: `a${"b".repeat(31)}`, runTag: "x".repeat(48) }, NOW).ok).toBe(true);
  });

  it.each([
    ["grade below 3", { grade: 2 }, "grade must be"],
    ["grade above 12", { grade: 13 }, "grade must be"],
    ["fractional grade", { grade: 3.5 }, "grade must be"],
    ["grade as text", { grade: "3" }, "grade must be"],
    ["level 0", { levelId: "level-0" }, "levelId must be"],
    ["level 13", { levelId: "level-13" }, "levelId must be"],
    ["zero-padded level", { levelId: "level-03" }, "levelId must be"],
    ["capitalized level", { levelId: "Level-3" }, "levelId must be"],
    ["no grade or level", { grade: null, levelId: null }, "Give a grade, a level or both."],
    ["unknown source", { source: "manual" }, "source must be one of"],
    ["zero duration", { durationMs: 0 }, "durationMs must be"],
    ["negative duration", { durationMs: -1 }, "durationMs must be"],
    ["fractional duration", { durationMs: 1.5 }, "durationMs must be"],
    ["duration over 6 hours", { durationMs: 6 * 3_600_000 + 1 }, "durationMs must be"],
    ["zero active time", { activeMs: 0 }, "activeMs must be"],
    ["active time over the duration", { activeMs: 1_110_001 }, "activeMs cannot be more than durationMs."],
    ["zero questions", { questionCount: 0 }, "questionCount must be"],
    ["too many questions", { questionCount: 501 }, "questionCount must be"],
    ["unknown device", { device: "watch" }, "device must be one of"],
    ["attempt id that is not a UUID", { attemptId: "attempt-1" }, "attemptId must be"],
    ["blank measuredBy", { measuredBy: "   " }, "measuredBy must be the team member's handle"],
    ["one-letter measuredBy", { measuredBy: "s" }, "measuredBy must be the team member's handle"],
    ["long measuredBy", { measuredBy: `a${"b".repeat(32)}`, }, "measuredBy must be the team member's handle"],
    ["full name as measuredBy", { measuredBy: "Savar Gupta" }, "measuredBy must be the team member's handle"],
    ["email as measuredBy", { measuredBy: "someone@example.com" }, "measuredBy must be the team member's handle"],
    ["measuredBy starting with a digit", { measuredBy: "1savar" }, "measuredBy must be the team member's handle"],
    ["measuredBy with a tab inside", { measuredBy: "sa\tvar" }, "measuredBy must be the team member's handle"],
    ["measuredBy that is not text", { measuredBy: 5 }, "measuredBy must be the team member's handle"],
    ["free text as runTag", { runTag: "Kai's mum watched, quiet room" }, "runTag must be a slug"],
    ["email as runTag", { runTag: "parent@example.com" }, "runTag must be a slug"],
    ["runTag starting with a dash", { runTag: "-pilot" }, "runTag must be a slug"],
    ["long runTag", { runTag: "x".repeat(49) }, "runTag must be a slug"],
    ["runTag that is not text", { runTag: 5 }, "runTag must be a slug"],
    ["the old notes field", { notes: "anything" }, "Unknown field: notes."],
    ["measuredAt that is not ISO", { measuredAt: "yesterday" }, "measuredAt must be an ISO time"],
    ["measuredAt before 2020 (e.g. year 0000 rejected by Postgres)", { measuredAt: "0000-01-01T00:00:00.000Z" }, "measuredAt must be on or after 2020-01-01."],
    ["measuredAt in the future", { measuredAt: "2026-12-07T20:10:00Z" }, "measuredAt cannot be in the future."],
    ["unknown field", { childName: "Kai" }, "Unknown field: childName."],
  ])("refuses %s", (_, change, problem) => {
    const checked = checkTimingBenchmark({ ...valid, ...change }, NOW);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.problems.some((p) => p.includes(problem))).toBe(true);
  });

  it("refuses something that is not an object", () => {
    expect(checkTimingBenchmark(null, NOW)).toEqual({ ok: false, problems: ["A benchmark must be an object."] });
    expect(checkTimingBenchmark([valid], NOW).ok).toBe(false);
  });

  it("never echoes a refused handle or tag back in its problems", () => {
    const checked = checkTimingBenchmark({ ...valid, measuredBy: "Kai Example", runTag: "parent@example.com" }, NOW);
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.problems.join("\n")).not.toContain("Kai");
      expect(checked.problems.join("\n")).not.toContain("parent@example.com");
    }
  });

  it("holds patterns that refuse whitespace, emails and capitals", () => {
    for (const bad of ["savar gupta", "savar\n", "a@b.co", "Savar", "s", "savar.gupta"]) expect(STAFF_ID_PATTERN.test(bad)).toBe(false);
    for (const bad of ["two words", "pilot\n", "a@b.co", "Pilot", "", "_x"]) expect(RUN_TAG_PATTERN.test(bad)).toBe(false);
  });
});

describe("parsing the summary views", () => {
  it("reads grade rows, numeric strings included, sorted by grade then real children first", () => {
    const rows = parseGradeTimingRows([
      gradeRow({ grade: 7, cohort: "test_account" }),
      gradeRow({ grade: 7, avg_questions_asked: "10.3", avg_active_ms: "76333" }),
      gradeRow({ grade: 4, attempt_count: 0, avg_active_ms: null, median_active_ms: null, p90_active_ms: null, avg_questions_asked: null }),
    ]);
    expect(rows.map((r) => [r.grade, r.cohort])).toEqual([[4, "real_child"], [7, "real_child"], [7, "test_account"]]);
    expect(rows[1]).toMatchObject({ avgActiveMs: 76333, avgQuestionsAsked: 10.3, rushedExcludedCount: 1, unclaimedCount: 1 });
    expect(rows[0]).toMatchObject({ attemptCount: 0, avgActiveMs: null, avgQuestionsAsked: null });
  });

  it.each([
    ["a list that is not a list", { rows: "nope" }],
    ["an unknown cohort", [gradeRow({ cohort: "team" })]],
    ["a grade out of range", [gradeRow({ grade: 2 })]],
    ["a negative time", [gradeRow({ avg_wall_ms: -1 })]],
    ["a time that is not a number", [gradeRow({ p90_wall_ms: "soon" })]],
    ["a fractional count", [gradeRow({ attempt_count: 1.5 })]],
    ["a missing count", [gradeRow({ attempt_count: null })]],
  ])("refuses grade rows with %s", (_, data) => {
    expect(() => parseGradeTimingRows(data)).toThrow(TimingShapeError);
  });

  it("reads benchmark rows with unset grades and levels last", () => {
    const rows = parseBenchmarkTimingRows([
      benchmarkRow({ grade: null, level_id: "level-7", source: "pilot_child" }),
      benchmarkRow({ grade: 3, level_id: null, source: "full_test_dry_run", avg_active_ms: null, avg_question_count: null }),
      benchmarkRow({ grade: 3, level_id: "level-10" }),
      benchmarkRow(),
      benchmarkRow({ source: "pilot_child" }),
    ]);
    expect(rows.map((r) => [r.grade, r.levelId, r.source])).toEqual([
      [3, "level-3", "team_row_timing"], [3, "level-3", "pilot_child"], [3, "level-10", "team_row_timing"],
      [3, null, "full_test_dry_run"], [null, "level-7", "pilot_child"],
    ]);
  });

  it.each([
    ["an unknown source", [benchmarkRow({ source: "manual" })]],
    ["a bad level", [benchmarkRow({ level_id: "level-0" })]],
    ["no latest time", [benchmarkRow({ latest_measured_at: null })]],
  ])("refuses benchmark rows with %s", (_, data) => {
    expect(() => parseBenchmarkTimingRows(data)).toThrow(TimingShapeError);
  });
});

describe("reading and recording through Supabase", () => {
  it("reads each view by name and checks what comes back", async () => {
    const grade = fakeDb({ data: [gradeRow()], error: null });
    expect(await readGradeTimingSummary(grade.db)).toHaveLength(1);
    expect(grade.calls[0]).toEqual(["from", GRADE_TIMING_VIEW]);
    expect(String(grade.calls[1][1])).toContain("median_active_ms");

    const bench = fakeDb({ data: [benchmarkRow()], error: null });
    expect(await readBenchmarkTimingSummary(bench.db)).toHaveLength(1);
    expect(bench.calls[0]).toEqual(["from", BENCHMARK_TIMING_VIEW]);
  });

  it("throws on a failed read instead of printing nothing, without echoing raw DB error text", async () => {
    await expect(readGradeTimingSummary(fakeDb({ data: null, error: { code: "42501", message: "permission denied" } }).db)).rejects.toThrow("Could not read assessment_v2_grade_timing_summary (42501).");
    await expect(readBenchmarkTimingSummary(fakeDb({ data: { not: "a list" }, error: null }).db)).rejects.toThrow(TimingShapeError);
  });

  it("stores a checked run and gives its id", async () => {
    const { db, calls } = fakeDb({ data: { id: ATTEMPT }, error: null });
    const saved = await recordTimingBenchmark(db, { ...valid, questionCount: 24 }, NOW);
    expect(saved).toMatchObject({ ok: true, id: ATTEMPT, row: { grade: 3, question_count: 24 } });
    expect(calls[0]).toEqual(["from", TIMING_BENCHMARKS_TABLE]);
    expect(calls[1]).toEqual(["insert", expect.objectContaining({ duration_ms: 1_110_000, measured_by: "savar", run_tag: null })]);
    expect(Object.keys(calls[1][1] as object)).not.toContain("notes");
  });

  it("never writes a run that fails the check", async () => {
    const { db, calls } = fakeDb({ data: { id: ATTEMPT }, error: null });
    const saved = await recordTimingBenchmark(db, { ...valid, source: "guess" }, NOW);
    expect(saved.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("answers a refused insert with only an allowlisted database code (never raw DB error text), and an answer with no id as a shape error", async () => {
    const withCode = await recordTimingBenchmark(fakeDb({ data: null, error: { code: "23503", message: "violates foreign key constraint with value 0000-01-01" } }).db, valid, NOW);
    expect(withCode).toEqual({ ok: false, problems: ["Supabase refused the benchmark (23503)."] });
    const withoutCode = await recordTimingBenchmark(fakeDb({ data: null, error: { code: "not-a-code", message: "raw secret value leaked here" } }).db, valid, NOW);
    expect(withoutCode).toEqual({ ok: false, problems: ["Supabase refused the benchmark."] });
    await expect(readGradeTimingSummary(fakeDb({ data: null, error: { code: "42501", message: "raw postgres detail" } }).db)).rejects.toThrow("Could not read assessment_v2_grade_timing_summary (42501).");
    await expect(recordTimingBenchmark(fakeDb({ data: {}, error: null }).db, valid, NOW)).rejects.toThrow(TimingShapeError);
  });
});

describe("formatting", () => {
  it.each([
    [null, "-"],
    [0, "0s"],
    [44_600, "45s"],
    [1_110_000, "18m 30s"],
    [3_599_400, "59m 59s"],
    [3_720_000, "1h 02m"],
  ])("formats %s ms as %s", (value, text) => {
    expect(formatDurationMs(value)).toBe(text);
  });

  it("lines up columns under a rule", () => {
    expect(formatTable(["A", "Long"], [["wide cell", "x"]])).toEqual(["A          Long", "---------  ----", "wide cell  x"]);
  });

  it("prints avg / median / p90 per grade and cohort, with no email or family detail", () => {
    const lines = formatGradeTimingReport(parseGradeTimingRows([gradeRow(), gradeRow({ cohort: "test_account" })]));
    expect(lines[0]).toContain("Active avg / median / p90");
    expect(lines[2]).toContain("10m 00s / 10m 00s / 14m 00s");
    expect(lines[2]).toContain("25m 00s / 25m 00s / 37m 00s");
    expect(lines[3]).toContain("test_account");
    expect(lines.join("\n")).not.toContain("@");
    expect(formatGradeTimingReport([])).toEqual(["No completed Assessment v2 attempts yet."]);
  });

  it("prints the benchmarks with unset grades and levels as dashes", () => {
    const lines = formatBenchmarkReport(parseBenchmarkTimingRows([benchmarkRow({ grade: null, avg_active_ms: null, avg_question_count: null })]));
    expect(lines[2]).toMatch(/^-\s+level-3\s+team_row_timing\s+3\s+15m 00s \/ 15m 00s \/ 19m 00s\s+-\s+-\s+2026-12-07$/);
    expect(formatBenchmarkReport([])[0]).toContain("No manual timing benchmarks yet.");
  });
});

describe("parseTimingArgs", () => {
  it("prints the summaries with no options, and the usage with --help", () => {
    expect(parseTimingArgs([])).toEqual({ mode: "summary" });
    expect(parseTimingArgs(["--help"])).toEqual({ mode: "help" });
    expect(parseTimingArgs(["--record", "-h"])).toEqual({ mode: "help" });
  });

  it("reads a record command into whole milliseconds", () => {
    const command = parseTimingArgs([
      "--record", "--grade=3", "--level=level-3", "--source=team_row_timing", "--minutes=18.5", "--questions=24", "--by=savar",
      "--tag=phase1-l3-rows", "--active-minutes=16", "--device=computer", `--attempt=${ATTEMPT}`, "--at=2026-12-07T18:30:00Z",
    ]);
    expect(command).toEqual({
      mode: "record",
      input: {
        grade: 3, levelId: "level-3", source: "team_row_timing", durationMs: 1_110_000, activeMs: 960_000, questionCount: 24,
        device: "computer", attemptId: ATTEMPT, measuredBy: "savar", runTag: "phase1-l3-rows", measuredAt: "2026-12-07T18:30:00Z",
      },
    });
  });

  it("takes a bare level number as that level", () => {
    const command = parseTimingArgs(["--record", "--level=7", "--source=pilot_child", "--minutes=20", "--by=team"]);
    expect(command).toMatchObject({ mode: "record", input: { levelId: "level-7", grade: undefined } });
  });

  it.each([
    [["--grade=3"], "Timing fields go with --record."],
    [["--record", "--verbose"], "Argument 2 is not a known option"],
    [["--record", "--grade=3", "--grade=4", "--source=pilot_child", "--minutes=1", "--by=tm"], "--grade is given twice."],
    [["--record", "--grade=3", "--source=pilot_child", "--by=tm"], "--minutes is required."],
    [["--record", "--grade=3", "--minutes=5", "--by=tm"], "--source is required"],
    [["--record", "--grade=3", "--minutes=5", "--source=pilot_child"], "--by is required"],
    [["--record", "--grade=three", "--minutes=5", "--source=pilot_child", "--by=tm"], "--grade must be a whole number."],
    [["--record", "--grade=3", "--minutes=-5", "--source=pilot_child", "--by=tm"], "--minutes must be a number of minutes"],
    [["--record", "--grade=3", "--minutes=0", "--source=pilot_child", "--by=tm"], "--minutes must be a number of minutes"],
    [["--record", "--grade=20", "--minutes=5", "--source=pilot_child", "--by=tm"], "grade must be a whole number from 3 to 12."],
    [["--record", "--grade=3", "--minutes=5", "--source=pilot_child", "--by=a@b.co"], "measuredBy must be the team member's handle"],
    [["--record", "--grade=3", "--minutes=5", "--source=pilot_child", "--by=tm", "--tag=two words"], "runTag must be a slug"],
    [["--record", "--grade=3", "--minutes=5", "--source=pilot_child", "--by=tm", "--notes=x"], "Argument 6 is not a known option"],
  ])("refuses %j", (argv, problem) => {
    const command = parseTimingArgs(argv);
    expect(command.mode).toBe("error");
    if (command.mode === "error") expect(command.problems.some((p) => p.includes(problem))).toBe(true);
  });

  it("never echoes a mistyped argument or a refused value back", () => {
    const secrets = ["Kai Example", "--Kai=Example", "--kai-example=private bank row", "parent@example.com"];
    const command = parseTimingArgs(["--record", ...secrets, "--by=Kai Example", "--tag=private bank row", "--grade=x9q", "--minutes=1"]);
    expect(command.mode).toBe("error");
    const text = command.mode === "error" ? command.problems.join("\n") : "";
    expect(text).toContain("Argument 2 is not a known option");
    expect(text).toContain("Argument 5 is not a known option");
    for (const secret of ["Kai", "Example", "kai-example", "private", "parent@example.com", "x9q"]) expect(text).not.toContain(secret);
    expect(TIMING_USAGE.join("\n")).toContain("--tag=");
    expect(TIMING_USAGE.join("\n")).not.toContain("--notes");
  });

  it("converts minutes exactly and refuses anything else", () => {
    expect(minutesToMs("18.5")).toBe(1_110_000);
    expect(minutesToMs("0.01")).toBe(600);
    expect(minutesToMs("1e3")).toBeNull();
    expect(minutesToMs("")).toBeNull();
  });
});

describe("resolveTimingTarget", () => {
  const FILE = { SUPABASE_URL: "https://file-project.supabase.co", NEXT_PUBLIC_SUPABASE_URL: "https://file-public.supabase.co", SUPABASE_SECRET_KEY: "file-key" };

  it("keeps the shell's NEXT_PUBLIC_SUPABASE_URL even when .env.local sets SUPABASE_URL", () => {
    expect(resolveTimingTarget({ NEXT_PUBLIC_SUPABASE_URL: "https://shell.supabase.co", SUPABASE_SECRET_KEY: "shell-key" }, FILE))
      .toEqual({ ok: true, url: "https://shell.supabase.co", key: "shell-key" });
    expect(resolveTimingTarget({ NEXT_PUBLIC_SUPABASE_URL: "https://shell.supabase.co" }, { SUPABASE_URL: "https://file-project.supabase.co", SUPABASE_SECRET_KEY: "file-key" }))
      .toEqual({ ok: true, url: "https://shell.supabase.co", key: "file-key" });
  });

  it("prefers the shell's SUPABASE_URL, and falls back to .env.local only when the shell sets no URL", () => {
    expect(resolveTimingTarget({ SUPABASE_URL: "https://shell.supabase.co", NEXT_PUBLIC_SUPABASE_URL: "https://shell-public.supabase.co" }, FILE))
      .toMatchObject({ ok: true, url: "https://shell.supabase.co" });
    expect(resolveTimingTarget({ SUPABASE_URL: "", SUPABASE_SECRET_KEY: "shell-key" }, FILE)).toEqual({ ok: true, url: "https://file-project.supabase.co", key: "shell-key" });
    expect(resolveTimingTarget({}, { NEXT_PUBLIC_SUPABASE_URL: "https://file-public.supabase.co", SUPABASE_SECRET_KEY: "file-key" }))
      .toEqual({ ok: true, url: "https://file-public.supabase.co", key: "file-key" });
  });

  it("refuses when a URL or the key is missing, without printing either", () => {
    const missing = resolveTimingTarget({ SUPABASE_URL: "https://shell.supabase.co" }, null);
    expect(missing).toMatchObject({ ok: false });
    expect(JSON.stringify(missing)).not.toContain("shell.supabase.co");
    expect(resolveTimingTarget({ SUPABASE_SECRET_KEY: "k" }, null).ok).toBe(false);
  });
});
