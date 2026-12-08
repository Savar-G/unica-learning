import { describe, expect, it } from "vitest";
import {
  assessmentFunnel, assessmentOverview, attemptState, gradeCards, minutePair, minutes, orderPlacementKeys, pageOf, parsePage, parseRange, percentile, placementBucketLabel,
  placementKey, placementOf, placementText, rangeStart, readAttemptRow, readWaitlistRow, timeSummary, type AttemptRow, type WaitlistRow,
} from "@/lib/admin-assessment";
import { demoAssessmentRows } from "@/lib/admin-assessment-demo";

// Assessment > Overview: the counts the page shows from the rows of admin_assessment_v2_attempts and
// admin_assessment_v2_waitlist. The SQL probe (supabase/tests/admin_assessment_v2_overview_hosted.sql) checks the rows.

const NOW = new Date("2026-12-08T18:00:00Z");
const MIN = 60_000;
let seq = 0;
function attempt(over: Partial<AttemptRow> = {}): AttemptRow {
  seq++;
  return {
    id: `a-${String(seq).padStart(3, "0")}`, grade: 4, status: "completed", startedAt: "2026-12-07T10:00:00Z", completedAt: "2026-12-07T10:20:00Z",
    resumeUntil: "2026-12-14T10:00:00Z", parentId: `p-${seq}`, childId: `c-${seq}`, parentName: "Parent", childName: "Child", isTest: false,
    reportOnly: false, resultStatus: "placed", startLevelId: "level-4", startTopicId: "4-3", liveLower: 3, questionCount: 24,
    activeMs: 18 * MIN, wallMs: 20 * MIN, rushed: false, waitlistAt: null, waitlistInferred: false, ...over,
  };
}
function join(over: Partial<WaitlistRow> = {}): WaitlistRow {
  seq++;
  return {
    id: `w-${String(seq).padStart(3, "0")}`, createdAt: "2026-12-07T11:00:00Z", parentId: `p-${seq}`, childId: `c-${seq}`, parentName: "Parent",
    childName: "Child", province: "ON", isTest: false, attemptId: `a-${seq}`, inferred: false, grade: 4, resultStatus: "placed", startLevelId: "level-4",
    startTopicId: "4-3", liveLower: 3, ...over,
  };
}

describe("the range switch", () => {
  it("reads only the three ranges and defaults to 30 days", () => {
    expect(parseRange("7d")).toBe("7d");
    expect(parseRange("all")).toBe("all");
    expect(parseRange(["30d", "7d"])).toBe("30d");
    for (const v of [undefined, "", "90d", "ALL", "7"]) expect(parseRange(v)).toBe("30d");
  });

  it("starts 7 or 30 days back, or nowhere for all time", () => {
    expect(rangeStart("7d", NOW)?.toISOString()).toBe("2026-12-01T18:00:00.000Z");
    expect(rangeStart("30d", NOW)?.toISOString()).toBe("2026-11-08T18:00:00.000Z");
    expect(rangeStart("all", NOW)).toBeNull();
  });
});

describe("percentiles, as percentile_cont reads them", () => {
  it("interpolates at (n - 1) * p, the timing probe's numbers", () => {
    expect(percentile([300000, 500000, 700000, 900000], 0.5)).toBe(600000);
    expect(percentile([900000, 300000, 700000, 500000], 0.9)).toBe(840000);
    expect(percentile([60000, 200000, 300000], 0.9)).toBe(280000);
    expect(percentile([5], 0.9)).toBe(5);
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([Number.NaN], 0.5)).toBeNull();
  });

  it("writes times in whole minutes", () => {
    expect(minutes(null)).toBe("-");
    expect(minutes(20_000)).toBe("under 1 min");
    expect(minutes(18 * MIN + 20_000)).toBe("18 min");
    expect(minutes(65 * MIN)).toBe("1 h 05 min");
  });
});

describe("where a child placed", () => {
  it("reads a level start, the floor start, a Clear and an unreadable result", () => {
    expect(placementOf(attempt({ startTopicId: "5-12", startLevelId: "level-5" }))).toEqual({ kind: "level", levelName: "5", topicId: "5-12" });
    expect(placementOf(attempt({ startTopicId: "3-1", startLevelId: "level-3", liveLower: 3 }))).toEqual({ kind: "floor", levelName: "3", topicId: "3-1" });
    // The floor is the lowest live level's first topic: with Levels 4 and up live, 3-1 is not it.
    expect(placementOf(attempt({ startTopicId: "4-1", liveLower: 4 })).kind).toBe("floor");
    expect(placementOf(attempt({ startTopicId: "3-1", liveLower: 2 })).kind).toBe("level");
    expect(placementOf(attempt({ startTopicId: "3-1", liveLower: null })).kind).toBe("level");
    expect(placementOf(attempt({ resultStatus: "clear", startTopicId: null, startLevelId: null }))).toEqual({ kind: "clear" });
    expect(placementOf(attempt({ resultStatus: null }))).toEqual({ kind: "unknown" });
    expect(placementOf(attempt({ startTopicId: null }))).toEqual({ kind: "unknown" });
    expect(placementOf(attempt({ startTopicId: "nonsense", startLevelId: "level-x" }))).toEqual({ kind: "unknown" });
    expect(placementOf(attempt({ startTopicId: "odd", startLevelId: "level-6" }))).toEqual({ kind: "level", levelName: "6", topicId: "odd" });
  });

  it("names placements and orders the columns floor, levels up the ladder, Clear, no result", () => {
    expect(placementText({ kind: "level", levelName: "4", topicId: "4-7" })).toBe("Level 4, topic 4-7");
    expect(placementText({ kind: "floor", levelName: "3", topicId: "3-1" })).toBe("Below Level 3: starts at 3-1");
    expect(placementText({ kind: "clear" })).toBe("Clear");
    expect(placementKey({ kind: "level", levelName: "10", topicId: "10-1" })).toBe("level:10");
    expect(placementKey({ kind: "floor", levelName: "4", topicId: "4-1" })).toBe("floor:4");
    expect(orderPlacementKeys(["clear", "level:10", "unknown", "floor:4", "level:4", "floor:3", "level:4"]))
      .toEqual(["floor:3", "floor:4", "level:4", "level:10", "clear", "unknown"]);
    // Each floor names its own level, as each report does.
    expect(placementBucketLabel("floor:3")).toBe("Below Level 3 (3-1)");
    expect(placementBucketLabel("floor:4")).toBe("Below Level 4 (4-1)");
    expect(placementBucketLabel("level:5")).toBe("Level 5");
    expect(placementBucketLabel("unknown")).toBe("No result");
  });
});

describe("a test's state", () => {
  it("is in progress until its resume time, then abandoned; expired is abandoned", () => {
    expect(attemptState({ status: "in_progress", resumeUntil: "2026-12-09T00:00:00Z" }, NOW)).toBe("in_progress");
    expect(attemptState({ status: "in_progress", resumeUntil: "2026-12-08T17:59:59Z" }, NOW)).toBe("abandoned");
    expect(attemptState({ status: "expired", resumeUntil: "2026-12-09T00:00:00Z" }, NOW)).toBe("abandoned");
    expect(attemptState({ status: "completed", resumeUntil: "2026-12-01T00:00:00Z" }, NOW)).toBe("completed");
  });
});

describe("the times", () => {
  it("leaves rushed and unfinished tests out, as the timing view does", () => {
    const t = timeSummary([
      attempt({ activeMs: 300000, wallMs: 600000 }), attempt({ activeMs: 500000, wallMs: 1200000 }),
      attempt({ activeMs: 700000, wallMs: 1800000 }), attempt({ activeMs: 900000, wallMs: 2400000 }),
      attempt({ activeMs: 10000, wallMs: 20000, rushed: true }),
      attempt({ status: "in_progress", completedAt: null, activeMs: null, wallMs: null }),
    ]);
    expect(t).toEqual({ timed: 4, rushed: 1, medianActiveMs: 600000, p90ActiveMs: 840000, medianWallMs: 1500000, p90WallMs: 2220000 });
    expect(timeSummary([attempt({ rushed: true })])).toEqual({ timed: 0, rushed: 1, medianActiveMs: null, p90ActiveMs: null, medianWallMs: null, p90WallMs: null });
  });
});

describe("the overview", () => {
  const rows = [
    attempt({ grade: 3, startTopicId: "3-1", startLevelId: "level-3", completedAt: "2026-12-07T10:20:00Z" }),
    attempt({ grade: 3, startTopicId: "3-6", startLevelId: "level-3", completedAt: "2026-12-07T12:00:00Z", waitlistAt: "2026-12-07T12:05:00Z" }),
    attempt({ grade: 3, status: "in_progress", completedAt: null, activeMs: null, wallMs: null, resultStatus: null, startTopicId: null, resumeUntil: "2026-12-10T00:00:00Z" }),
    attempt({ grade: 5, resultStatus: "clear", startTopicId: null, startLevelId: null, completedAt: "2026-12-06T09:00:00Z", parentId: null, childId: null }),
    attempt({ grade: 5, status: "expired", completedAt: null, activeMs: null, wallMs: null, resultStatus: null, startTopicId: null, parentId: null, childId: null }),
    attempt({ grade: 5, startTopicId: "4-15", startLevelId: "level-4", rushed: true, completedAt: "2026-12-05T09:00:00Z" }),
    attempt({ grade: 4, isTest: true, startTopicId: "4-2", completedAt: "2026-12-08T09:00:00Z", waitlistAt: "2026-12-08T10:00:00Z" }),
  ];
  const joins = [join({ grade: 3, createdAt: "2026-12-07T12:05:00Z" }), join({ grade: 5, createdAt: "2026-12-08T01:00:00Z" }), join({ grade: 4, isTest: true })];

  it("counts starts, finishes, open and abandoned tests, unsaved reports and waitlist joins, without test families", () => {
    const o = assessmentOverview(rows, joins, NOW, false);
    expect({ started: o.started, completed: o.completed, inProgress: o.inProgress, abandoned: o.abandoned, rate: o.completionRate, unsaved: o.unsaved, converted: o.converted, waitlist: o.waitlist })
      .toEqual({ started: 6, completed: 4, inProgress: 1, abandoned: 1, rate: 67, unsaved: 2, converted: 1, waitlist: 2 });
    expect(o.time.timed).toBe(3);
    expect(o.time.rushed).toBe(1);
    expect(o.grades.map((g) => g.grade)).toEqual([3, 5]);
    expect(o.placementKeys).toEqual(["floor:3", "level:3", "level:4", "clear"]);
    expect(o.recent.map((r) => r.completedAt)).toEqual(["2026-12-07T12:00:00Z", "2026-12-07T10:20:00Z", "2026-12-06T09:00:00Z", "2026-12-05T09:00:00Z"]);
    expect(o.joins.map((j) => j.createdAt)).toEqual(["2026-12-08T01:00:00Z", "2026-12-07T12:05:00Z"]);
  });

  it("breaks each grade down: counts, rate, placements of completed tests, times and the tests whose report led to a join", () => {
    const [g3, g5] = assessmentOverview(rows, joins, NOW, false).grades;
    expect(g3).toMatchObject({ grade: 3, label: "Grade 3", started: 3, completed: 2, inProgress: 1, abandoned: 0, completionRate: 67, placements: { "floor:3": 1, "level:3": 1 }, waitlist: 1, timed: 2, rushed: 0 });
    // Grade 5's join by date came from a test outside these rows: it is a sign-up, not one of these tests' conversions.
    expect(g5).toMatchObject({ grade: 5, started: 3, completed: 2, inProgress: 0, abandoned: 1, completionRate: 67, placements: { clear: 1, "level:4": 1 }, waitlist: 0, timed: 1, rushed: 1 });
    expect(g5.medianActiveMs).toBe(18 * MIN);
  });

  it("counts test families only while the switch is on", () => {
    const o = assessmentOverview(rows, joins, NOW, true);
    expect([o.started, o.completed, o.converted, o.waitlist]).toEqual([7, 5, 2, 3]);
    expect(o.grades.map((g) => g.grade)).toEqual([3, 4, 5]);
    expect(o.recent[0].isTest).toBe(true);
  });

  it("is empty and true with no rows", () => {
    const o = assessmentOverview([], [], NOW, false);
    expect([o.started, o.completed, o.waitlist, o.completionRate, o.time.medianActiveMs, o.grades.length]).toEqual([0, 0, 0, null, null, 0]);
  });

  it("gives the demo rows every part of the page", () => {
    const { attempts, waitlist } = demoAssessmentRows(NOW);
    const o = assessmentOverview(attempts, waitlist, NOW, false);
    expect(o.grades.map((g) => g.grade)).toEqual([3, 4, 5, 6]);
    expect(o.placementKeys).toEqual(expect.arrayContaining(["floor:3", "clear", "level:4"]));
    expect(o.inProgress).toBeGreaterThan(0);
    expect(o.abandoned).toBeGreaterThan(0);
    expect(o.time.rushed).toBeGreaterThan(0);
    expect(o.waitlist).toBe(attempts.filter((a) => a.waitlistAt).length);
    expect(o.converted).toBe(o.waitlist);
    expect(waitlist.filter((w) => w.inferred)).toHaveLength(1);
    expect(attempts.every((a) => !a.isTest) && waitlist.every((w) => w.parentId.startsWith("00000000-"))).toBe(true);
  });

  it("keeps the demo inside the range, as the real read does", () => {
    const from = new Date(NOW.getTime() - 7 * 86_400_000);
    const all = demoAssessmentRows(NOW);
    const week = demoAssessmentRows(NOW, from);
    expect(week.attempts.length).toBeLessThan(all.attempts.length);
    expect(week.attempts.every((a) => Date.parse(a.startedAt) >= from.getTime())).toBe(true);
    expect(week.waitlist.every((w) => Date.parse(w.createdAt) >= from.getTime())).toBe(true);
  });
});

describe("the funnel (option B)", () => {
  it("reads Started -> Completed -> Waitlist of one cohort, each bar a share of the starts and each note a share of the step before", () => {
    const rows = [
      ...Array.from({ length: 5 }, () => attempt()),
      ...Array.from({ length: 3 }, () => attempt({ waitlistAt: "2026-12-07T11:00:00Z" })),
      attempt({ status: "in_progress", completedAt: null, resumeUntil: "2026-12-10T00:00:00Z" }),
      attempt({ status: "expired", completedAt: null }),
    ];
    // Five sign-ups in the range, two of them from tests started before it: they are not this cohort's conversions.
    const o = assessmentOverview(rows, Array.from({ length: 5 }, () => join()), NOW, false);
    expect(o.waitlist).toBe(5);
    expect(assessmentFunnel(o)).toEqual([
      { key: "started", label: "Started", value: 10, bar: 100, note: "every test begun" },
      { key: "completed", label: "Completed", value: 8, bar: 80, note: "80% of started" },
      { key: "waitlist", label: "Joined the waitlist", value: 3, bar: 30, note: "38% of completed" },
    ]);
  });

  it("never divides by zero on an empty range", () => {
    expect(assessmentFunnel({ started: 0, completed: 0, converted: 0 })).toEqual([
      { key: "started", label: "Started", value: 0, bar: 0, note: "no tests begun" },
      { key: "completed", label: "Completed", value: 0, bar: 0, note: "none started" },
      { key: "waitlist", label: "Joined the waitlist", value: 0, bar: 0, note: "none completed" },
    ]);
  });

  it("never reads more than 100% of completed, however many sign-ups the range has by join date", () => {
    // One completed test whose report led to a join, and three joins in the range from older tests (the review's case).
    const rows = [attempt({ waitlistAt: "2026-12-07T11:00:00Z" })];
    const o = assessmentOverview(rows, [join(), join(), join()], NOW, false);
    const [, , w] = assessmentFunnel(o);
    expect(w).toMatchObject({ value: 1, bar: 100, note: "100% of completed" });
    // A join credited to an unfinished attempt never counts (the SQL credits completed attempts only).
    const open = assessmentOverview([attempt({ status: "in_progress", completedAt: null, waitlistAt: "2026-12-07T11:00:00Z", resumeUntil: "2026-12-10T00:00:00Z" })], [], NOW, false);
    expect(open.converted).toBe(0);
  });
});

describe("the grade cards (option B)", () => {
  it("writes each grade's funnel, times and placement split, the floor first and Clear last", () => {
    const rows = [
      attempt({ grade: 3, startTopicId: "3-1", startLevelId: "level-3", activeMs: 15 * MIN, wallMs: 18 * MIN, waitlistAt: "2026-12-07T11:00:00Z" }),
      attempt({ grade: 3, startTopicId: "3-6", startLevelId: "level-3", activeMs: 19 * MIN, wallMs: 24 * MIN }),
      attempt({ grade: 3, startTopicId: "3-1", startLevelId: "level-3", activeMs: 17 * MIN, wallMs: 21 * MIN }),
      attempt({ grade: 3, resultStatus: "clear", startTopicId: null, startLevelId: null, activeMs: 25 * MIN, wallMs: 30 * MIN }),
      attempt({ grade: 3, status: "in_progress", completedAt: null, resumeUntil: "2026-12-10T00:00:00Z" }),
      attempt({ grade: 3, status: "expired", completedAt: null }),
    ];
    const [card] = gradeCards(assessmentOverview(rows, [join({ grade: 3 }), join({ grade: 3 })], NOW, false));
    expect(card).toEqual({
      grade: 3, label: "Grade 3", finished: "4 of 6 finished", active: "18 / 23 min", wall: "23 / 28 min",
      waitlist: "1 joined", open: "1 open, 1 abandoned",
      segments: [
        { key: "floor:3", label: "Below Level 3 (3-1)", count: 2, percent: 50 },
        { key: "level:3", label: "Level 3", count: 1, percent: 25 },
        { key: "clear", label: "Clear", count: 1, percent: 25 },
      ],
    });
  });

  it("shows a grade with no completions without a split or times; a sign-up alone makes no card", () => {
    const rows = [attempt({ grade: 4 }), attempt({ grade: 5, status: "in_progress", completedAt: null, resumeUntil: "2026-12-10T00:00:00Z" })];
    const cards = gradeCards(assessmentOverview(rows, [join({ grade: 6 })], NOW, false));
    expect(cards.map((c) => c.grade)).toEqual([4, 5]);
    expect(cards[1]).toEqual({ grade: 5, label: "Grade 5", finished: "0 of 1 finished", active: "-", wall: "-", waitlist: "0 joined", open: "1 open, 0 abandoned", segments: [] });
  });

  it("splits floors by their own level, as each report names its own", () => {
    const rows = [
      attempt({ grade: 4, startTopicId: "3-1", startLevelId: "level-3", liveLower: 3 }),
      attempt({ grade: 4, startTopicId: "4-1", startLevelId: "level-4", liveLower: 4 }),
    ];
    const [card] = gradeCards(assessmentOverview(rows, [], NOW, false));
    expect(card.segments.map((s) => s.label)).toEqual(["Below Level 3 (3-1)", "Below Level 4 (4-1)"]);
  });

  it("has no cards for an empty range", () => {
    expect(gradeCards(assessmentOverview([], [], NOW, false))).toEqual([]);
  });

  it("writes a median and p90 pair in one unit, or each in full past an hour", () => {
    expect(minutePair(17 * MIN, 24 * MIN)).toBe("17 / 24 min");
    expect(minutePair(50 * MIN, 65 * MIN)).toBe("50 min / 1 h 05 min");
    expect(minutePair(20_000, 2 * MIN)).toBe("under 1 min / 2 min");
    expect(minutePair(null, null)).toBe("-");
  });
});

describe("list pages", () => {
  it("pages a list and reads only a sane page number", () => {
    const list = Array.from({ length: 5 }, (_, i) => i);
    expect(pageOf(list, 1, 2)).toEqual({ rows: [0, 1], page: 1, more: true });
    expect(pageOf(list, 3, 2)).toEqual({ rows: [4], page: 3, more: false });
    expect(pageOf(list, 0, 2).page).toBe(1);
    expect([parsePage("2"), parsePage(undefined), parsePage("-1"), parsePage("1.5"), parsePage("99999999")]).toEqual([2, 1, 1, 1, 1]);
  });
});

describe("reading the rows", () => {
  it("reads an attempt row, with bigint columns as numbers or text, and refuses a broken one", () => {
    const row = readAttemptRow({
      id: "a", grade: 4, status: "completed", started_at: "2026-12-07T10:00:00Z", completed_at: "2026-12-07T10:20:00Z", resume_until: "2026-12-14T10:00:00Z",
      parent_id: "p", child_id: "c", parent_name: "P", child_name: "C", is_test: false, report_only: false, result_status: "placed",
      start_level_id: "level-4", start_topic_id: "4-3", live_lower: 3, question_count: 24, active_ms: "1080000", wall_ms: 1200000, rushed: false, waitlist_at: "2026-12-07T11:00:00Z",
      waitlist_inferred: true,
    });
    expect(row).toMatchObject({ activeMs: 1080000, wallMs: 1200000, liveLower: 3, waitlistAt: "2026-12-07T11:00:00Z", waitlistInferred: true, isTest: false });
    expect(readAttemptRow({ id: "a", grade: 4, status: "paused", started_at: "x", resume_until: "y" })).toBeNull();
    expect(readAttemptRow({ id: null })).toBeNull();
  });

  it("reads a waitlist row and refuses one without its attempt", () => {
    const base = { id: "w", created_at: "2026-12-07T11:00:00Z", parent_id: "p", child_id: "c", parent_name: "P", child_name: "C", province: "ON", is_test: true, attempt_id: "a", inferred: false, grade: 5, result_status: "placed", start_level_id: "level-5", start_topic_id: "5-2", live_lower: 3 };
    expect(readWaitlistRow(base)).toMatchObject({ isTest: true, grade: 5, resultStatus: "placed", inferred: false });
    expect(readWaitlistRow({ ...base, inferred: true })?.inferred).toBe(true);
    expect(readWaitlistRow({ ...base, attempt_id: null })).toBeNull();
  });
});
