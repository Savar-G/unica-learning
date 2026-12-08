// How long the Assessment v2 placement test takes, per grade (migration 20261208040000_assessment_v2_timing.sql).
//   * readGradeTimingSummary: completed attempts per (grade, cohort) from assessment_v2_grade_timing_summary. Active time
//     is question time without tab-away time plus the facts step; wall time is start to finish. Rushed attempts are left
//     out and counted. Test families and admins are 'test_account'; everyone else, unclaimed attempts included, is
//     'real_child'.
//   * readBenchmarkTimingSummary: manual human timing runs per (grade, level, source) from
//     assessment_v2_benchmark_timing_summary.
//   * recordTimingBenchmark: stores one manual run in assessment_v2_timing_benchmarks after checkTimingBenchmark.
// Every table and view is service-role only: pass a client with the secret key (scripts/assessment-timing.ts). Rows are
// read as unknown and checked here, so a changed view fails loudly instead of printing wrong numbers. Nothing here reads
// or stores a name, an email or any family detail: a benchmark holds no free text. measuredBy is a team member's short
// lowercase handle (STAFF_ID_PATTERN) and runTag an optional lowercase slug naming the run (RUN_TAG_PATTERN); the
// migration's checks hold the same patterns. CLI problems name the flag or argument position, never the value typed.
import type { SupabaseClient } from "@supabase/supabase-js";
import { findUnknownKeysDeep, type AllowedKeyShape } from "@/lib/input-validation";

/** The one method of a Supabase client the timing store uses. The tables are not in the generated types until applied. */
export type TimingDb = Pick<SupabaseClient, "from">;

export const TIMING_BENCHMARKS_TABLE = "assessment_v2_timing_benchmarks";
export const GRADE_TIMING_VIEW = "assessment_v2_grade_timing_summary";
export const BENCHMARK_TIMING_VIEW = "assessment_v2_benchmark_timing_summary";

export const TIMING_SOURCES = ["team_row_timing", "pilot_child", "full_test_dry_run"] as const;
export type TimingSource = (typeof TIMING_SOURCES)[number];
export const TIMING_DEVICES = ["computer", "phone", "tablet"] as const;
export type TimingDevice = (typeof TIMING_DEVICES)[number];
export const TIMING_COHORTS = ["real_child", "test_account"] as const;
export type TimingCohort = (typeof TIMING_COHORTS)[number];

/** The SQL checks, plus app-side bounds that catch a unit slip (seconds typed as minutes) before it is stored. */
export const TIMING_LIMITS = {
  minGrade: 3,
  maxGrade: 12,
  maxDurationMs: 6 * 60 * 60 * 1000,
  maxQuestions: 500,
  minMeasuredAtMs: Date.parse("2020-01-01T00:00:00Z"),
  futureSkewMs: 5 * 60 * 1000,
} as const;
export const LEVEL_ID_PATTERN = /^level-([1-9]|1[0-2])$/;
/** A team member's handle (savar, cedric): never a full name, an email or free text. Same as the migration's check. */
export const STAFF_ID_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;
/** A slug naming the run (phase1-l3-rows, pilot-computer): never free text. Same as the migration's check. */
export const RUN_TAG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a caller gives to record one manual timing run. Times are whole milliseconds; measuredAt is an ISO time. */
export interface TimingBenchmarkInput {
  grade?: number | null;
  levelId?: string | null;
  source: string;
  durationMs: number;
  activeMs?: number | null;
  questionCount?: number | null;
  device?: string | null;
  attemptId?: string | null;
  measuredBy: string;
  runTag?: string | null;
  measuredAt?: string | null;
}

const BENCHMARK_INPUT_SHAPE: AllowedKeyShape = {
  grade: true, levelId: true, source: true, durationMs: true, activeMs: true, questionCount: true, device: true,
  attemptId: true, measuredBy: true, runTag: true, measuredAt: true,
};

/** The row recordTimingBenchmark inserts. measured_at is left out when not given, so the database stamps now(). */
export interface TimingBenchmarkInsert {
  grade: number | null;
  level_id: string | null;
  source: TimingSource;
  duration_ms: number;
  active_ms: number | null;
  question_count: number | null;
  device: TimingDevice | null;
  attempt_id: string | null;
  measured_by: string;
  run_tag: string | null;
  measured_at?: string;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; problems: string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const absent = (v: unknown) => v === undefined || v === null;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/** Trimmed and lowercased when it is text that matches `pattern`; null otherwise. Never echoes the value back. */
function slugOf(value: unknown, pattern: RegExp): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim().toLowerCase();
  return pattern.test(slug) ? slug : null;
}

/** Checks one manual timing run against the table's rules and the app-side bounds; gives the row to insert. */
export function checkTimingBenchmark(raw: unknown, nowMs: number = Date.now()): Checked<TimingBenchmarkInsert> {
  if (!isRecord(raw)) return { ok: false, problems: ["A benchmark must be an object."] };
  const problems = findUnknownKeysDeep(raw, BENCHMARK_INPUT_SHAPE).map((key) => `Unknown field: ${key}.`);
  const { grade, levelId, source, durationMs, activeMs, questionCount, device, attemptId, measuredBy, runTag, measuredAt } = raw;

  if (!absent(grade) && !(isWhole(grade) && grade >= TIMING_LIMITS.minGrade && grade <= TIMING_LIMITS.maxGrade)) {
    problems.push(`grade must be a whole number from ${TIMING_LIMITS.minGrade} to ${TIMING_LIMITS.maxGrade}.`);
  }
  if (!absent(levelId) && !(typeof levelId === "string" && LEVEL_ID_PATTERN.test(levelId))) {
    problems.push("levelId must be level-1 to level-12.");
  }
  if (absent(grade) && absent(levelId)) problems.push("Give a grade, a level or both.");
  if (!oneOf(TIMING_SOURCES, source)) problems.push(`source must be one of ${TIMING_SOURCES.join(", ")}.`);
  const durationOk = isWhole(durationMs) && durationMs > 0 && durationMs <= TIMING_LIMITS.maxDurationMs;
  if (!durationOk) problems.push(`durationMs must be a whole number of milliseconds above 0 and at most ${TIMING_LIMITS.maxDurationMs} (6 hours).`);
  if (!absent(activeMs)) {
    if (!(isWhole(activeMs) && activeMs > 0)) problems.push("activeMs must be a whole number of milliseconds above 0.");
    else if (durationOk && activeMs > (durationMs as number)) problems.push("activeMs cannot be more than durationMs.");
  }
  if (!absent(questionCount) && !(isWhole(questionCount) && questionCount > 0 && questionCount <= TIMING_LIMITS.maxQuestions)) {
    problems.push(`questionCount must be a whole number from 1 to ${TIMING_LIMITS.maxQuestions}.`);
  }
  if (!absent(device) && !oneOf(TIMING_DEVICES, device)) problems.push(`device must be one of ${TIMING_DEVICES.join(", ")}.`);
  if (!absent(attemptId) && !(typeof attemptId === "string" && UUID_PATTERN.test(attemptId))) problems.push("attemptId must be an attempt UUID.");

  const by = slugOf(measuredBy, STAFF_ID_PATTERN);
  if (by === null) {
    problems.push("measuredBy must be the team member's handle: 2 to 32 lowercase letters, digits, - or _, starting with a letter (such as savar). Never a full name or an email.");
  }

  let tag: string | null = null;
  if (!absent(runTag) && !(typeof runTag === "string" && runTag.trim() === "")) {
    tag = slugOf(runTag, RUN_TAG_PATTERN);
    if (tag === null) {
      problems.push("runTag must be a slug: 1 to 48 lowercase letters, digits, - or _, starting with a letter or digit (such as phase1-l3-rows). Never free text.");
    }
  }

  let measured: string | undefined;
  if (!absent(measuredAt)) {
    const at = typeof measuredAt === "string" && /^\d{4}-\d{2}-\d{2}T/.test(measuredAt) ? Date.parse(measuredAt) : Number.NaN;
    if (!Number.isFinite(at)) problems.push("measuredAt must be an ISO time such as 2026-12-07T18:30:00Z.");
    else if (at < TIMING_LIMITS.minMeasuredAtMs) problems.push("measuredAt must be on or after 2020-01-01.");
    else if (at > nowMs + TIMING_LIMITS.futureSkewMs) problems.push("measuredAt cannot be in the future.");
    else measured = new Date(at).toISOString();
  }

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    value: {
      grade: absent(grade) ? null : (grade as number),
      level_id: absent(levelId) ? null : (levelId as string),
      source: source as TimingSource,
      duration_ms: durationMs as number,
      active_ms: absent(activeMs) ? null : (activeMs as number),
      question_count: absent(questionCount) ? null : (questionCount as number),
      device: absent(device) ? null : (device as TimingDevice),
      attempt_id: absent(attemptId) ? null : (attemptId as string).toLowerCase(),
      measured_by: by as string,
      run_tag: tag,
      ...(measured ? { measured_at: measured } : {}),
    },
  };
}

/** A grade summary row: completed, non-rushed attempts of one grade and cohort. Times are whole milliseconds. */
export interface GradeTimingRow {
  grade: number;
  cohort: TimingCohort;
  attemptCount: number;
  rushedExcludedCount: number;
  unclaimedCount: number;
  avgActiveMs: number | null;
  medianActiveMs: number | null;
  p90ActiveMs: number | null;
  avgWallMs: number | null;
  medianWallMs: number | null;
  p90WallMs: number | null;
  avgFactsMs: number | null;
  avgAwayMs: number | null;
  avgQuestionsAsked: number | null;
}

/** A benchmark summary row: the manual runs of one (grade, level, source). */
export interface BenchmarkTimingRow {
  grade: number | null;
  levelId: string | null;
  source: TimingSource;
  sampleCount: number;
  avgDurationMs: number | null;
  medianDurationMs: number | null;
  p90DurationMs: number | null;
  avgActiveMs: number | null;
  avgQuestionCount: number | null;
  latestMeasuredAt: string;
}

const GRADE_COLUMNS = "grade, cohort, attempt_count, rushed_excluded_count, unclaimed_count, avg_active_ms, median_active_ms, p90_active_ms, avg_wall_ms, median_wall_ms, p90_wall_ms, avg_facts_ms, avg_away_ms, avg_questions_asked";
const BENCHMARK_COLUMNS = "grade, level_id, source, sample_count, avg_duration_ms, median_duration_ms, p90_duration_ms, avg_active_ms, avg_question_count, latest_measured_at";

/** A view answered with a shape this code does not know. */
export class TimingShapeError extends Error {
  constructor(where: string, detail: string) {
    super(`${where} answered an unexpected row: ${detail}`);
    this.name = "TimingShapeError";
  }
}

/** A Postgres number as PostgREST sends it: a JSON number, or a numeric string. */
function num(row: Record<string, unknown>, key: string, where: string, nullable: boolean): number | null {
  const v = row[key];
  if (v === null && nullable) return null;
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : Number.NaN;
  if (!Number.isFinite(n) || n < 0) throw new TimingShapeError(where, `${key} is not a number of 0 or more`);
  return n;
}
const count = (row: Record<string, unknown>, key: string, where: string): number => {
  const n = num(row, key, where, false) as number;
  if (!Number.isInteger(n)) throw new TimingShapeError(where, `${key} is not a whole number`);
  return n;
};
const ms = (row: Record<string, unknown>, key: string, where: string) => num(row, key, where, true);

function rowsOf(data: unknown, where: string): Record<string, unknown>[] {
  if (!Array.isArray(data)) throw new TimingShapeError(where, "the answer is not a list");
  return data.map((row) => {
    if (!isRecord(row)) throw new TimingShapeError(where, "a row is not an object");
    return row;
  });
}

const gradeOf = (row: Record<string, unknown>, where: string, nullable: boolean): number | null => {
  const g = row.grade;
  if (g === null && nullable) return null;
  if (!isWhole(g) || g < TIMING_LIMITS.minGrade || g > TIMING_LIMITS.maxGrade) throw new TimingShapeError(where, "grade is not 3 to 12");
  return g;
};

const cohortRank = (c: TimingCohort) => TIMING_COHORTS.indexOf(c);
const levelNumber = (id: string | null) => (id === null ? Number.POSITIVE_INFINITY : Number(id.slice("level-".length)));
const nullsLast = (n: number | null) => (n === null ? Number.POSITIVE_INFINITY : n);

/** Checks the grade view's rows; sorted by grade, then real children before test accounts. */
export function parseGradeTimingRows(data: unknown): GradeTimingRow[] {
  const where = GRADE_TIMING_VIEW;
  return rowsOf(data, where).map((row) => {
    if (!oneOf(TIMING_COHORTS, row.cohort)) throw new TimingShapeError(where, "cohort is not real_child or test_account");
    return {
      grade: gradeOf(row, where, false) as number,
      cohort: row.cohort,
      attemptCount: count(row, "attempt_count", where),
      rushedExcludedCount: count(row, "rushed_excluded_count", where),
      unclaimedCount: count(row, "unclaimed_count", where),
      avgActiveMs: ms(row, "avg_active_ms", where),
      medianActiveMs: ms(row, "median_active_ms", where),
      p90ActiveMs: ms(row, "p90_active_ms", where),
      avgWallMs: ms(row, "avg_wall_ms", where),
      medianWallMs: ms(row, "median_wall_ms", where),
      p90WallMs: ms(row, "p90_wall_ms", where),
      avgFactsMs: ms(row, "avg_facts_ms", where),
      avgAwayMs: ms(row, "avg_away_ms", where),
      avgQuestionsAsked: ms(row, "avg_questions_asked", where),
    };
  }).sort((a, b) => a.grade - b.grade || cohortRank(a.cohort) - cohortRank(b.cohort));
}

/** Checks the benchmark view's rows; sorted by grade, then level, then source (unset grade or level last). */
export function parseBenchmarkTimingRows(data: unknown): BenchmarkTimingRow[] {
  const where = BENCHMARK_TIMING_VIEW;
  return rowsOf(data, where).map((row) => {
    const levelId = row.level_id;
    if (levelId !== null && !(typeof levelId === "string" && LEVEL_ID_PATTERN.test(levelId))) throw new TimingShapeError(where, "level_id is not level-1 to level-12");
    if (!oneOf(TIMING_SOURCES, row.source)) throw new TimingShapeError(where, "source is not a known source");
    const latest = row.latest_measured_at;
    if (typeof latest !== "string" || !Number.isFinite(Date.parse(latest))) throw new TimingShapeError(where, "latest_measured_at is not a time");
    return {
      grade: gradeOf(row, where, true),
      levelId,
      source: row.source,
      sampleCount: count(row, "sample_count", where),
      avgDurationMs: ms(row, "avg_duration_ms", where),
      medianDurationMs: ms(row, "median_duration_ms", where),
      p90DurationMs: ms(row, "p90_duration_ms", where),
      avgActiveMs: ms(row, "avg_active_ms", where),
      avgQuestionCount: ms(row, "avg_question_count", where),
      latestMeasuredAt: latest,
    };
  }).sort((a, b) => nullsLast(a.grade) - nullsLast(b.grade) || levelNumber(a.levelId) - levelNumber(b.levelId)
    || TIMING_SOURCES.indexOf(a.source) - TIMING_SOURCES.indexOf(b.source));
}

const DB_CODE_PATTERN = /^[0-9A-Z]{5}$|^PGRST\d{3}$/;
function safeDbCode(error: { code?: unknown } | null | undefined): string {
  return typeof error?.code === "string" && DB_CODE_PATTERN.test(error.code) ? ` (${error.code})` : "";
}

export async function readGradeTimingSummary(db: TimingDb): Promise<GradeTimingRow[]> {
  const { data, error } = await db.from(GRADE_TIMING_VIEW).select(GRADE_COLUMNS);
  if (error) throw new Error(`Could not read ${GRADE_TIMING_VIEW}${safeDbCode(error)}.`);
  return parseGradeTimingRows(data);
}

export async function readBenchmarkTimingSummary(db: TimingDb): Promise<BenchmarkTimingRow[]> {
  const { data, error } = await db.from(BENCHMARK_TIMING_VIEW).select(BENCHMARK_COLUMNS);
  if (error) throw new Error(`Could not read ${BENCHMARK_TIMING_VIEW}${safeDbCode(error)}.`);
  return parseBenchmarkTimingRows(data);
}

export type RecordedBenchmark = { ok: true; id: string; row: TimingBenchmarkInsert } | { ok: false; problems: string[] };

/** Checks and stores one manual timing run. A refused check or a refused insert answers its problems; nothing is half-stored. */
export async function recordTimingBenchmark(db: TimingDb, input: unknown, nowMs: number = Date.now()): Promise<RecordedBenchmark> {
  const checked = checkTimingBenchmark(input, nowMs);
  if (!checked.ok) return checked;
  const { data, error } = await db.from(TIMING_BENCHMARKS_TABLE).insert(checked.value).select("id").single();
  if (error) return { ok: false, problems: [`Supabase refused the benchmark${safeDbCode(error)}.`] };
  const id = isRecord(data) ? data.id : undefined;
  if (typeof id !== "string" || !UUID_PATTERN.test(id)) throw new TimingShapeError(TIMING_BENCHMARKS_TABLE, "the insert gave no id");
  return { ok: true, id, row: checked.value };
}

/** A duration for people: 45s, 18m 30s, 1h 02m; a dash when there is no value. */
export function formatDurationMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "-";
  const seconds = Math.max(0, Math.round(value / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** Left-aligned plain-text columns, two spaces apart, with a rule under the header. */
export function formatTable(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: readonly string[]) => cells.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd();
  return [line(header), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)];
}

const trio = (avg: number | null, median: number | null, p90: number | null) =>
  `${formatDurationMs(avg)} / ${formatDurationMs(median)} / ${formatDurationMs(p90)}`;
const decimal = (n: number | null) => (n === null ? "-" : n.toFixed(1));

/** The grade summary as text lines (avg / median / p90 for active and wall time). */
export function formatGradeTimingReport(rows: readonly GradeTimingRow[]): string[] {
  if (rows.length === 0) return ["No completed Assessment v2 attempts yet."];
  return formatTable(
    ["Grade", "Cohort", "Tests", "Rushed out", "Active avg / median / p90", "Wall avg / median / p90", "Facts avg", "Away avg", "Questions"],
    rows.map((r) => [
      String(r.grade), r.cohort, String(r.attemptCount), String(r.rushedExcludedCount),
      trio(r.avgActiveMs, r.medianActiveMs, r.p90ActiveMs), trio(r.avgWallMs, r.medianWallMs, r.p90WallMs),
      formatDurationMs(r.avgFactsMs), formatDurationMs(r.avgAwayMs), decimal(r.avgQuestionsAsked),
    ]),
  );
}

/** The benchmark summary as text lines. */
export function formatBenchmarkReport(rows: readonly BenchmarkTimingRow[]): string[] {
  if (rows.length === 0) return ["No manual timing benchmarks yet. Record one with --record (see --help)."];
  return formatTable(
    ["Grade", "Level", "Source", "Runs", "Duration avg / median / p90", "Active avg", "Questions", "Latest"],
    rows.map((r) => [
      r.grade === null ? "-" : String(r.grade), r.levelId ?? "-", r.source, String(r.sampleCount),
      trio(r.avgDurationMs, r.medianDurationMs, r.p90DurationMs), formatDurationMs(r.avgActiveMs), decimal(r.avgQuestionCount),
      r.latestMeasuredAt.slice(0, 10),
    ]),
  );
}

/** What `npm run assessment:timing` was asked to do. */
export type TimingCommand =
  | { mode: "summary" }
  | { mode: "help" }
  | { mode: "record"; input: TimingBenchmarkInput }
  | { mode: "error"; problems: string[] };

const RECORD_FLAGS = ["grade", "level", "source", "minutes", "active-minutes", "questions", "device", "attempt", "by", "tag", "at"] as const;
type RecordFlag = (typeof RECORD_FLAGS)[number];

/** Minutes as typed (18 or 18.5) to whole milliseconds; null when it is not a plain positive number. */
export function minutesToMs(text: string): number | null {
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Math.round(Number(text) * 60_000);
  return value > 0 && Number.isSafeInteger(value) ? value : null;
}

/**
 * Reads the CLI arguments: no flags prints the summaries, --record stores one run, --help prints the usage. A problem
 * names a known flag or an argument's position, never what was typed: a mistyped argument may hold a family detail.
 */
export function parseTimingArgs(argv: readonly string[]): TimingCommand {
  const problems: string[] = [];
  const values = new Map<RecordFlag, string>();
  let record = false;
  let help = false;
  argv.forEach((arg, index) => {
    if (arg === "--record") record = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else {
      const match = /^--([a-z-]+)=([\s\S]*)$/.exec(arg);
      const flag = match?.[1] as RecordFlag | undefined;
      if (!match || !flag || !(RECORD_FLAGS as readonly string[]).includes(flag)) {
        problems.push(`Argument ${index + 1} is not a known option: expected --record, --help or --<field>=<value> with a field from --help.`);
      } else if (values.has(flag)) problems.push(`--${flag} is given twice.`);
      else values.set(flag, match[2]);
    }
  });
  if (help) return { mode: "help" };
  if (!record && values.size > 0) problems.push("Timing fields go with --record.");
  if (problems.length > 0) return { mode: "error", problems };
  if (!record) return { mode: "summary" };

  const whole = (flag: RecordFlag): number | null | undefined => {
    const text = values.get(flag);
    if (text === undefined) return undefined;
    if (!/^\d+$/.test(text)) {
      problems.push(`--${flag} must be a whole number.`);
      return null;
    }
    return Number(text);
  };
  const minutes = (flag: RecordFlag): number | undefined => {
    const text = values.get(flag);
    if (text === undefined) return undefined;
    const value = minutesToMs(text);
    if (value === null) problems.push(`--${flag} must be a number of minutes above 0, such as 18.5.`);
    return value ?? undefined;
  };
  const level = values.get("level");
  const durationMs = minutes("minutes");
  if (!values.has("minutes")) problems.push("--minutes is required.");
  if (!values.has("source")) problems.push(`--source is required (${TIMING_SOURCES.join(", ")}).`);
  if (!values.has("by")) problems.push("--by is required: the handle of the team member who measured the run (such as savar).");
  const input: TimingBenchmarkInput = {
    grade: whole("grade"),
    levelId: level === undefined ? undefined : /^\d+$/.test(level) ? `level-${Number(level)}` : level,
    source: values.get("source") ?? "",
    durationMs: durationMs ?? 0,
    activeMs: minutes("active-minutes"),
    questionCount: whole("questions"),
    device: values.get("device"),
    attemptId: values.get("attempt"),
    measuredBy: values.get("by") ?? "",
    runTag: values.get("tag"),
    measuredAt: values.get("at"),
  };
  if (problems.length > 0) return { mode: "error", problems };
  const checked = checkTimingBenchmark(input);
  return checked.ok ? { mode: "record", input } : { mode: "error", problems: checked.problems };
}

/** The environment the CLI reads: the shell's own variables, or a parsed .env.local. */
export type TimingEnv = Readonly<Record<string, string | undefined>>;

/**
 * Where the CLI connects. The Supabase URL comes from the shell when the shell sets either SUPABASE_URL or
 * NEXT_PUBLIC_SUPABASE_URL; .env.local supplies a URL only when the shell sets neither, so a .env.local can never
 * point a write at another project than the one the shell named. The secret key comes from the shell, else .env.local.
 */
export function resolveTimingTarget(shell: TimingEnv, file: TimingEnv | null): { ok: true; url: string; key: string } | { ok: false; problem: string } {
  const url = shell.SUPABASE_URL || shell.NEXT_PUBLIC_SUPABASE_URL || file?.SUPABASE_URL || file?.NEXT_PUBLIC_SUPABASE_URL;
  const key = shell.SUPABASE_SECRET_KEY || file?.SUPABASE_SECRET_KEY;
  if (!url || !key) return { ok: false, problem: "Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SECRET_KEY, or put them in .env.local." };
  return { ok: true, url, key };
}

export const TIMING_USAGE = [
  "Usage:",
  "  npm run assessment:timing                      average / median / p90 test time per grade, and the manual benchmarks",
  "  npm run assessment:timing -- --record --grade=3 --level=level-3 --source=team_row_timing --minutes=18.5 \\",
  "      --questions=24 --by=<team member> [--active-minutes=16] [--device=computer|phone|tablet] [--attempt=<uuid>] \\",
  "      [--at=2026-12-07T18:30:00Z] [--tag=phase1-l3-rows]",
  `  Sources: ${TIMING_SOURCES.join(", ")}. Give --grade, --level or both.`,
  "  --by is the team member's lowercase handle (savar); --tag is an optional lowercase slug naming the run. Neither takes",
  "  free text, a name or an email: no child or family detail is ever stored.",
  "  SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) from the shell wins over .env.local; .env.local fills in only what the shell",
  "  leaves unset. SUPABASE_SECRET_KEY comes from the shell, else from .env.local.",
];
