// Assessment > Overview (/admin/assessment): the v2 placement tests and the waitlist joins their reports made. Pure: the
// loader (admin-assessment-server.ts) reads the rows of admin_assessment_v2_attempts and admin_assessment_v2_waitlist
// (migration 20261208181151_admin_assessment_v2_overview.sql), and this file counts them. Test and team families are
// left out of every number unless the "Show test families" switch is on (D-313); the SQL leaves them out too.
import { gradeLabel } from "@/lib/assessment/grades";
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";

/** The range switch: the address's ?range=. */
export const ASSESSMENT_RANGES = ["7d", "30d", "all"] as const;
export type AssessmentRange = (typeof ASSESSMENT_RANGES)[number];
export const DEFAULT_ASSESSMENT_RANGE: AssessmentRange = "30d";
export const RANGE_TEXT: Record<AssessmentRange, string> = { "7d": "Last 7 days", "30d": "Last 30 days", all: "All time" };
const RANGE_DAYS: Record<Exclude<AssessmentRange, "all">, number> = { "7d": 7, "30d": 30 };

export const ADMIN_ASSESSMENT_PATH = "/admin/assessment";

/** The range an address asks for; anything else is the default. */
export function parseRange(value: string | string[] | undefined): AssessmentRange {
  const v = Array.isArray(value) ? value[0] : value;
  return (ASSESSMENT_RANGES as readonly string[]).includes(v ?? "") ? (v as AssessmentRange) : DEFAULT_ASSESSMENT_RANGE;
}

/** The start of the range, or null for all time. */
export function rangeStart(range: AssessmentRange, now: Date): Date | null {
  return range === "all" ? null : new Date(now.getTime() - RANGE_DAYS[range] * 86_400_000);
}

/** One row of admin_assessment_v2_attempts. Times in ms; active and wall are null until the test is completed. */
export interface AttemptRow {
  id: string;
  grade: number;
  status: "in_progress" | "completed" | "expired";
  startedAt: string;
  completedAt: string | null;
  resumeUntil: string;
  parentId: string | null;
  childId: string | null;
  parentName: string | null;
  childName: string | null;
  isTest: boolean;
  reportOnly: boolean;
  resultStatus: string | null;
  startLevelId: string | null;
  startTopicId: string | null;
  /** The lowest live level the attempt ran with (rules.liveLevels.lower); null when the rules do not say. */
  liveLower: number | null;
  questionCount: number;
  activeMs: number | null;
  wallMs: number | null;
  rushed: boolean;
  /** When the v2 waitlist join credited to this attempt's report was made (at any time so far), or null. */
  waitlistAt: string | null;
  /** The credit is inferred (a join made before joins kept their attempt), not recorded with the join. */
  waitlistInferred: boolean;
}

/** One row of admin_assessment_v2_waitlist: a waitlist join made from a v2 report, with that report's attempt. */
export interface WaitlistRow {
  id: string;
  createdAt: string;
  parentId: string;
  childId: string;
  parentName: string | null;
  childName: string | null;
  province: string;
  isTest: boolean;
  attemptId: string;
  /** The attempt was inferred (a join made before joins kept their attempt), not recorded with the join. */
  inferred: boolean;
  grade: number;
  resultStatus: string | null;
  startLevelId: string | null;
  startTopicId: string | null;
  liveLower: number | null;
}

// Where a child placed, as the report reads it.

/**
 * floor: the start is the first topic of the lowest live level (for example 3-1), which the report reads as "below the
 * lowest level, starts at its first topic" (liveFloorOf in assessment-v2-report/view.ts). level: a start in that level.
 * clear: past the top level. unknown: no readable result.
 */
export type Placement =
  | { kind: "floor"; levelName: string; topicId: string }
  | { kind: "level"; levelName: string; topicId: string }
  | { kind: "clear" }
  | { kind: "unknown" };

type Placed = Pick<AttemptRow, "resultStatus" | "startLevelId" | "startTopicId" | "liveLower">;

/** The level name of a start: from the topic code ("3-11"), else from the level id ("level-3"). */
function startLevelName(levelId: string | null, topicId: string | null): string | null {
  const fromTopic = topicCodeParts(topicId);
  if (fromTopic) return fromTopic.levelName;
  const fromId = levelId ? /^level-(.+)$/.exec(levelId)?.[1] ?? null : null;
  return fromId && ladderPosition(fromId) !== null ? fromId : null;
}

export function placementOf(row: Placed): Placement {
  if (row.resultStatus === "clear") return { kind: "clear" };
  if (!row.resultStatus || !row.startTopicId) return { kind: "unknown" };
  const levelName = startLevelName(row.startLevelId, row.startTopicId);
  if (!levelName) return { kind: "unknown" };
  if (row.liveLower !== null && row.startTopicId === `${row.liveLower}-1`) return { kind: "floor", levelName, topicId: row.startTopicId };
  return { kind: "level", levelName, topicId: row.startTopicId };
}

/**
 * The key a placement is counted under: "floor:3" (below Level 3, starting at 3-1; each floor its own, as each report
 * names its own), "level:4", "clear" or "unknown".
 */
export function placementKey(p: Placement): string {
  if (p.kind === "level") return `level:${p.levelName}`;
  if (p.kind === "floor") return `floor:${p.levelName}`;
  return p.kind;
}

/** How the page names a placement: "Level 4, topic 4-7", "Below Level 3: starts at 3-1", "Clear" or "No result". */
export function placementText(p: Placement): string {
  switch (p.kind) {
    case "level": return `${levelLabel(p.levelName)}, topic ${p.topicId}`;
    case "floor": return `Below ${levelLabel(p.levelName)}: starts at ${p.topicId}`;
    case "clear": return "Clear";
    case "unknown": return "No result";
  }
}

/** A placement bucket's name: "Level 4", "Below Level 3 (3-1)", "Clear", "No result". */
export function placementBucketLabel(key: string): string {
  if (key.startsWith("level:")) return levelLabel(key.slice(6));
  if (key.startsWith("floor:")) return `Below ${levelLabel(key.slice(6))} (${key.slice(6)}-1)`;
  return key === "clear" ? "Clear" : "No result";
}

/** Placement keys in reading order: the floors, then the levels up the ladder, then Clear, then no result. */
export function orderPlacementKeys(keys: Iterable<string>): string[] {
  const rank = (k: string) => {
    if (k.startsWith("floor:")) return -1000 + (ladderPosition(k.slice(6)) ?? 999);
    if (k === "clear") return 1000;
    if (k === "unknown") return 1001;
    return ladderPosition(k.slice(6)) ?? 999;
  };
  return [...new Set(keys)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// Numbers.

/** percentile_cont: linear interpolation at (n - 1) * p of the sorted values, rounded to a whole ms; null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo));
}

/** A whole percent of part in whole; null when whole is 0. */
export const percentOf = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part * 100) / whole) : null);

/** A time taken as "18 min" or "1 h 05 min" (whole minutes; under a minute "under 1 min"); "-" for none. */
export function minutes(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "-";
  const m = Math.round(ms / 60_000);
  if (m < 1) return "under 1 min";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

export interface TimeSummary {
  /** Completed tests timed (not rushed). */
  timed: number;
  /** Completed tests left out of the times because they were clearly rushed. */
  rushed: number;
  medianActiveMs: number | null;
  p90ActiveMs: number | null;
  medianWallMs: number | null;
  p90WallMs: number | null;
}

/** The times of completed tests, rushed ones left out, as assessment_v2_grade_timing summarizes them. */
export function timeSummary(rows: readonly AttemptRow[]): TimeSummary {
  const done = rows.filter((r) => r.status === "completed");
  const timed = done.filter((r) => !r.rushed);
  const active = timed.flatMap((r) => (r.activeMs === null ? [] : [r.activeMs]));
  const wall = timed.flatMap((r) => (r.wallMs === null ? [] : [r.wallMs]));
  return {
    timed: timed.length,
    rushed: done.length - timed.length,
    medianActiveMs: percentile(active, 0.5),
    p90ActiveMs: percentile(active, 0.9),
    medianWallMs: percentile(wall, 0.5),
    p90WallMs: percentile(wall, 0.9),
  };
}

/** in_progress: can still be resumed. abandoned: expired, or past its resume time without finishing. */
export function attemptState(row: Pick<AttemptRow, "status" | "resumeUntil">, now: Date): "completed" | "in_progress" | "abandoned" {
  if (row.status === "completed") return "completed";
  if (row.status === "expired") return "abandoned";
  return Date.parse(row.resumeUntil) > now.getTime() ? "in_progress" : "abandoned";
}

export interface GradeRow extends TimeSummary {
  grade: number;
  label: string;
  started: number;
  completed: number;
  inProgress: number;
  abandoned: number;
  completionRate: number | null;
  /** Completed tests by placement key (placementKey). */
  placements: Record<string, number>;
  /** Completed tests in this grade whose report led to a waitlist join (at any time so far). */
  waitlist: number;
}

export interface AssessmentOverview {
  started: number;
  completed: number;
  inProgress: number;
  abandoned: number;
  completionRate: number | null;
  /** Tests whose report was never saved to a family (they are deleted after seven days). */
  unsaved: number;
  /** Completed tests in the range whose report led to a waitlist join (at any time so far): the funnel's last step. */
  converted: number;
  /** Waitlist joins made in the range (by join date, whichever test they came from): the sign-ups list. */
  waitlist: number;
  time: TimeSummary;
  grades: GradeRow[];
  /** Every placement key seen, in reading order: the by-grade placement columns. */
  placementKeys: string[];
  /** Completed tests, newest first. */
  recent: AttemptRow[];
  /** Waitlist joins, newest first. */
  joins: WaitlistRow[];
}

/** The rows the page counts: test families only while the switch is on. */
export function countedRows<R extends { isTest: boolean }>(rows: readonly R[], withTests: boolean): R[] {
  return withTests ? [...rows] : rows.filter((r) => !r.isTest);
}

/** Every number on the page, from the rows of one load. */
export function assessmentOverview(attemptRows: readonly AttemptRow[], waitlistRows: readonly WaitlistRow[], now: Date, withTests: boolean): AssessmentOverview {
  const attempts = countedRows(attemptRows, withTests);
  const joins = countedRows(waitlistRows, withTests).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  const states = attempts.map((r) => attemptState(r, now));
  const count = (s: string) => states.filter((x) => x === s).length;
  const keys = new Set<string>();
  const converted = (r: AttemptRow, state: string) => state === "completed" && r.waitlistAt !== null;

  const grades = [...new Set(attempts.map((r) => r.grade))].sort((a, b) => a - b).map((grade): GradeRow => {
    const rows = attempts.filter((r) => r.grade === grade);
    const rowStates = rows.map((r) => attemptState(r, now));
    const placements: Record<string, number> = {};
    for (const r of rows) {
      if (r.status !== "completed") continue;
      const key = placementKey(placementOf(r));
      keys.add(key);
      placements[key] = (placements[key] ?? 0) + 1;
    }
    const completed = rowStates.filter((s) => s === "completed").length;
    return {
      grade, label: gradeLabel(grade), started: rows.length, completed,
      inProgress: rowStates.filter((s) => s === "in_progress").length,
      abandoned: rowStates.filter((s) => s === "abandoned").length,
      completionRate: percentOf(completed, rows.length),
      placements, waitlist: rows.filter((r, i) => converted(r, rowStates[i])).length,
      ...timeSummary(rows),
    };
  });

  return {
    started: attempts.length,
    completed: count("completed"),
    inProgress: count("in_progress"),
    abandoned: count("abandoned"),
    completionRate: percentOf(count("completed"), attempts.length),
    unsaved: attempts.filter((r) => r.parentId === null).length,
    converted: attempts.filter((r, i) => converted(r, states[i])).length,
    waitlist: joins.length,
    time: timeSummary(attempts),
    grades,
    placementKeys: orderPlacementKeys(keys),
    recent: attempts.filter((r) => r.status === "completed" && r.completedAt)
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "") || a.id.localeCompare(b.id)),
    joins,
  };
}

// The page's parts (option B, "Funnel first"): the Started -> Completed -> Waitlist funnel, then one card per grade.

/** A median and p90 as "17 / 24 min" (or "1 h 05 min / 1 h 20 min" past an hour); "-" when there is no time. */
export function minutePair(median: number | null, p90: number | null): string {
  if (median === null && p90 === null) return "-";
  const short = (ms: number | null) => (ms === null ? null : Math.round(ms / 60_000));
  const a = short(median);
  const b = short(p90);
  if (a !== null && b !== null && a >= 1 && b >= 1 && a < 60 && b < 60) return `${a} / ${b} min`;
  return `${minutes(median)} / ${minutes(p90)}`;
}

export interface FunnelStep {
  key: "started" | "completed" | "waitlist";
  label: string;
  value: number;
  /** The bar's length: this step as a share of the tests started, 0 to 100. */
  bar: number;
  /** The line under the number: the step's share of the step before it. */
  note: string;
}

/**
 * Started -> Completed -> Joined the waitlist, all of one cohort: the tests started in the range. The last step counts
 * the completed ones whose report led to a waitlist join (at any time so far), so it never passes the step before.
 * Each bar is its share of the tests started; each note is the share of the step before.
 */
export function assessmentFunnel(o: Pick<AssessmentOverview, "started" | "completed" | "converted">): FunnelStep[] {
  const bar = (v: number) => (o.started > 0 ? Math.min(100, Math.round((v * 1000) / o.started) / 10) : 0);
  const share = (part: number, whole: number, of: string, none: string) => {
    const p = percentOf(part, whole);
    return p === null ? none : `${p}% of ${of}`;
  };
  return [
    { key: "started", label: "Started", value: o.started, bar: o.started > 0 ? 100 : 0, note: o.started > 0 ? "every test begun" : "no tests begun" },
    { key: "completed", label: "Completed", value: o.completed, bar: bar(o.completed), note: share(o.completed, o.started, "started", "none started") },
    { key: "waitlist", label: "Joined the waitlist", value: o.converted, bar: bar(o.converted), note: share(o.converted, o.completed, "completed", "none completed") },
  ];
}

export interface PlacementSegment {
  key: string;
  label: string;
  count: number;
  /** The share of the grade's completed tests, 0 to 100, for the bar's width. */
  percent: number;
}

export interface GradeCard {
  grade: number;
  label: string;
  /** "11 of 14 finished". */
  finished: string;
  /** Active time, median / p90. */
  active: string;
  /** Wall clock, median / p90. */
  wall: string;
  waitlist: string;
  /** "1 open, 2 abandoned". */
  open: string;
  /** Where the completed tests placed, in reading order; empty when none finished. */
  segments: PlacementSegment[];
}

/** One card per grade: its funnel in words, its times and where its finished tests placed. */
export function gradeCards(o: Pick<AssessmentOverview, "grades" | "placementKeys">): GradeCard[] {
  return o.grades.map((g) => ({
    grade: g.grade,
    label: g.label,
    finished: `${g.completed} of ${g.started} finished`,
    active: minutePair(g.medianActiveMs, g.p90ActiveMs),
    wall: minutePair(g.medianWallMs, g.p90WallMs),
    waitlist: `${g.waitlist} joined`,
    open: `${g.inProgress} open, ${g.abandoned} abandoned`,
    segments: o.placementKeys.flatMap((key) => {
      const count = g.placements[key] ?? 0;
      return count > 0 && g.completed > 0
        ? [{ key, label: placementBucketLabel(key), count, percent: Math.round((count * 1000) / g.completed) / 10 }]
        : [];
    }),
  }));
}

/** One page of a newest-first list: `page` from 1. */
export function pageOf<T>(rows: readonly T[], page: number, size: number): { rows: T[]; page: number; more: boolean } {
  const p = Number.isSafeInteger(page) && page >= 1 ? page : 1;
  const from = (p - 1) * size;
  return { rows: rows.slice(from, from + size), page: p, more: rows.length > from + size };
}

/** A ?page= value as a whole number from 1. */
export function parsePage(value: string | string[] | undefined): number {
  const v = Number(Array.isArray(value) ? value[0] : value);
  return Number.isSafeInteger(v) && v >= 1 && v <= 10_000 ? v : 1;
}

// Reading the rows. PostgREST returns bigint columns as numbers and times as ISO strings; anything unexpected reads as
// missing rather than breaking the page.

const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const STATUSES = new Set(["in_progress", "completed", "expired"]);

export function readAttemptRow(r: Record<string, unknown>): AttemptRow | null {
  const id = text(r.id);
  const grade = num(r.grade);
  const status = text(r.status);
  const startedAt = text(r.started_at);
  const resumeUntil = text(r.resume_until);
  if (!id || grade === null || !status || !STATUSES.has(status) || !startedAt || !resumeUntil) return null;
  return {
    id, grade, status: status as AttemptRow["status"], startedAt, completedAt: text(r.completed_at), resumeUntil,
    parentId: text(r.parent_id), childId: text(r.child_id), parentName: text(r.parent_name), childName: text(r.child_name),
    isTest: r.is_test === true, reportOnly: r.report_only === true, resultStatus: text(r.result_status),
    startLevelId: text(r.start_level_id), startTopicId: text(r.start_topic_id), liveLower: num(r.live_lower),
    questionCount: num(r.question_count) ?? 0, activeMs: num(r.active_ms), wallMs: num(r.wall_ms), rushed: r.rushed === true,
    waitlistAt: text(r.waitlist_at), waitlistInferred: r.waitlist_inferred === true,
  };
}

export function readWaitlistRow(r: Record<string, unknown>): WaitlistRow | null {
  const id = text(r.id);
  const createdAt = text(r.created_at);
  const parentId = text(r.parent_id);
  const childId = text(r.child_id);
  const attemptId = text(r.attempt_id);
  const grade = num(r.grade);
  if (!id || !createdAt || !parentId || !childId || !attemptId || grade === null) return null;
  return {
    id, createdAt, parentId, childId, parentName: text(r.parent_name), childName: text(r.child_name), province: text(r.province) ?? "other",
    isTest: r.is_test === true, attemptId, inferred: r.inferred === true, grade, resultStatus: text(r.result_status), startLevelId: text(r.start_level_id),
    startTopicId: text(r.start_topic_id), liveLower: num(r.live_lower),
  };
}
