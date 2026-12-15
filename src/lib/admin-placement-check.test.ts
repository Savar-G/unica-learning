import { describe, expect, it } from "vitest";
import {
  MIN_MARKED_WEEK_1_SHEETS, PLACEMENT_CHECK_BANDS, PLACEMENT_CHECK_CONFIG, WEEK_1_DAYS, buildPlacementCheck, placementAttributions, placementBand,
  type CheckAnswerRow, type CheckAttemptRow, type PlacementCheckInput,
} from "@/lib/admin-placement-check";

// Assessment > Placement check (UNI-334): the bands, the per-child comparison, the level rollup and the questions whose
// test answers disagree with the Workbook 1 marks. Every test builds its own rows, so the order they run in never matters.

const REAL = "33333333-3333-4333-8333-333333333333";
const TEST = "11111111-1111-4111-8111-111111111111";
const TEAM = "22222222-2222-4222-8222-222222222222";

/** The input with plain arrays, so a test can add rows. */
type Input = { [K in keyof PlacementCheckInput]: PlacementCheckInput[K] extends readonly (infer E)[] ? E[] : PlacementCheckInput[K] };

interface Kid {
  childId: string;
  parentId?: string;
  name: string;
  start?: { levelId: string; topicId: string } | null;
  /**
   * Week 1 first-try results, each on a topic (by code; `key` is the stable topic id, `key-<code>` by default, and
   * `snapshot` the frozen level it was printed from); "unknown" is a sheet without enough marks.
   */
  sheets?: { topic: string; result: "mastered" | "repeat" | "unknown"; day?: number; attempt?: number; key?: string; snapshot?: string }[];
  /** Answers by code; `topicKey` defaults to `key-<code>` and `snapshotName` to the test snapshot. */
  answers?: (Omit<CheckAnswerRow, "attemptId" | "topicKey" | "snapshotName"> & Partial<Pick<CheckAnswerRow, "topicKey" | "snapshotName">>)[];
  noBook?: boolean;
}

/** The rows of a set of children, as the loader would read them. Level ids are "lvl-<level>" from the topic code. */
function rowsOf(kids: Kid[], excluded: string[] = []): Input {
  const input: Input = { excludedParentIds: excluded, children: [], attempts: [], answers: [], workbooks: [], sheets: [], results: [], sheetTopics: [] };
  for (const k of kids) {
    const parentId = k.parentId ?? REAL;
    const attemptId = `att-${k.childId}`;
    const workbookId = `wb-${k.childId}`;
    input.children.push({ childId: k.childId, parentId, name: k.name });
    input.attempts.push({ attemptId, parentId, childId: k.childId, completedAt: "2026-11-20T10:00:00.000Z", start: k.start === undefined ? { levelId: "lvl-3", topicId: "3-4" } : k.start, workingLevel: null, reportOnly: false, committedStart: true });
    for (const a of k.answers ?? []) input.answers.push({ attemptId, topicKey: `key-${a.topicId}`, snapshotName: "level-3-test-v1", ...a });
    if (k.noBook) continue;
    input.workbooks.push({ workbookId, parentId, childId: k.childId, createdAt: "2026-11-22T10:00:00.000Z" });
    (k.sheets ?? []).forEach((s, i) => {
      const sheetId = `${k.childId}-s${i}`;
      const attempt = s.attempt ?? 1;
      const snapshotId = s.snapshot ?? "level-3-v1";
      input.sheets.push({ workbookId, parentId, childId: k.childId, sheetId, attempt, day: s.day ?? 1 + Math.floor(i / 2), snapshotId });
      input.results.push({ workbookId, parentId, childId: k.childId, sheetId, attempt, result: s.result });
      input.sheetTopics.push({ snapshotId, sheetId, levelId: `lvl-${s.topic.split("-")[0]}`, topicId: s.topic, topicKey: s.key ?? `key-${s.topic}` });
    });
  }
  return input;
}

/** `mastered` mastered sheets and `repeat` repeat sheets, all on one topic. */
const sheets = (mastered: number, repeat: number, topic = "3-4") => [
  ...Array.from({ length: mastered }, () => ({ topic, result: "mastered" as const, day: 1 })),
  ...Array.from({ length: repeat }, () => ({ topic, result: "repeat" as const, day: 2 })),
];

const childOf = (input: PlacementCheckInput, childId: string) => buildPlacementCheck(input).children.find((c) => c.childId === childId);

describe("the bands", () => {
  it("are explicit config, not magic numbers", () => {
    expect(PLACEMENT_CHECK_BANDS).toEqual({ startedRightMinPercent: 60, startedRightMaxPercent: 90 });
    expect(PLACEMENT_CHECK_CONFIG).toMatchObject({ startedRightMinPercent: 60, startedRightMaxPercent: 90, week1Days: WEEK_1_DAYS, minMarkedSheets: MIN_MARKED_WEEK_1_SHEETS });
  });

  it.each([
    [49, 50, "too_low"], // 98%
    [10, 10, "too_low"], // 100%
    [4, 10, "too_high"], // 40%
    [0, 10, "too_high"], // 0% of enough marked sheets
    [3, 4, "started_right"], // 75%
    [6, 10, "started_right"], // 60%, the lower edge
    [9, 10, "started_right"], // 90%, the upper edge
    [59, 100, "too_high"], // just under 60%
    [91, 100, "too_low"], // just over 90%
  ] as const)("%i of %i marked sheets mastered is %s", (mastered, marked, band) => {
    expect(placementBand(mastered, marked)).toBe(band);
  });

  it("never calls a child with no marked Week 1 sheets too high", () => {
    expect(placementBand(0, 0)).toBe("pending");
    expect(placementBand(0, MIN_MARKED_WEEK_1_SHEETS - 1)).toBe("pending");
  });

  it("follow a different config", () => {
    const config = { ...PLACEMENT_CHECK_CONFIG, startedRightMinPercent: 50, startedRightMaxPercent: 80, minMarkedSheets: 2 };
    expect(placementBand(1, 2, config)).toBe("started_right");
    expect(placementBand(9, 10, config)).toBe("too_low");
    expect(placementBand(1, 1, config)).toBe("pending");
  });
});

describe("each child: the start the test chose against the Week 1 first tries", () => {
  it("classifies 98% as too low, 40% as too high and 75%, 60% and 90% as started right", () => {
    const input = rowsOf([
      { childId: "c98", name: "Ninety-eight", sheets: sheets(49, 1) },
      { childId: "c40", name: "Forty", sheets: sheets(4, 6) },
      { childId: "c75", name: "Seventy-five", sheets: sheets(3, 1) },
      { childId: "c60", name: "Sixty", sheets: sheets(6, 4) },
      { childId: "c90", name: "Ninety", sheets: sheets(9, 1) },
    ]);
    const check = buildPlacementCheck(input);
    const band = (id: string) => check.children.find((c) => c.childId === id);
    expect(band("c98")).toMatchObject({ band: "too_low", percent: 98, marked: 50, mastered: 49, pending: null });
    expect(band("c40")).toMatchObject({ band: "too_high", percent: 40 });
    expect(band("c75")).toMatchObject({ band: "started_right", percent: 75 });
    expect(band("c60")).toMatchObject({ band: "started_right", percent: 60 });
    expect(band("c90")).toMatchObject({ band: "started_right", percent: 90 });
    expect(check.totals).toEqual({ children: 5, started_right: 3, too_high: 1, too_low: 1, pending: 0 });
  });

  it("keeps a child with 0 marked Week 1 sheets waiting, never too high", () => {
    const input = rowsOf([
      { childId: "none", name: "No marks", sheets: [{ topic: "3-4", result: "unknown" }, { topic: "3-4", result: "unknown" }, { topic: "3-4", result: "unknown" }, { topic: "3-4", result: "unknown" }] },
      { childId: "empty", name: "Empty book", sheets: [] },
      { childId: "nobook", name: "No book", noBook: true },
      { childId: "few", name: "Few marks", sheets: sheets(0, MIN_MARKED_WEEK_1_SHEETS - 1) },
    ]);
    const check = buildPlacementCheck(input);
    expect(check.totals).toEqual({ children: 4, started_right: 0, too_high: 0, too_low: 0, pending: 4 });
    expect(childOf(input, "none")).toMatchObject({ band: "pending", pending: "few_marks", marked: 0, week1Sheets: 4, percent: null });
    expect(childOf(input, "nobook")).toMatchObject({ band: "pending", pending: "no_workbook", workbookId: null });
    expect(childOf(input, "few")).toMatchObject({ band: "pending", percent: 0 });
  });

  it("counts only first tries in the first week of Workbook 1", () => {
    const input = rowsOf([{ childId: "c", name: "C", sheets: [
      ...sheets(3, 1),
      { topic: "3-4", result: "repeat", day: WEEK_1_DAYS + 1 },
      { topic: "3-4", result: "repeat", day: 1, attempt: 2 },
    ] }]);
    expect(childOf(input, "c")).toMatchObject({ week1Sheets: 4, marked: 4, mastered: 3, band: "started_right" });
  });

  it("leaves out a Clear (no start) and keeps the start the book was built from", () => {
    const input = rowsOf([{ childId: "clear", name: "Clear", start: null, sheets: sheets(4, 0) }, { childId: "c", name: "C", sheets: sheets(4, 0) }]);
    // A retake after Workbook 1 was made does not replace the start the book came from.
    input.attempts.push({ attemptId: "retake", parentId: REAL, childId: "c", completedAt: "2026-12-01T00:00:00.000Z", start: { levelId: "lvl-5", topicId: "5-1" }, workingLevel: null, reportOnly: true, committedStart: false });
    const check = buildPlacementCheck(input);
    expect(check.children.map((c) => c.childId)).toEqual(["c"]);
    expect(check.children[0]).toMatchObject({ attemptId: "att-c", start: { levelId: "lvl-3", topicId: "3-4" }, startLevel: "Level 3" });
  });
});

describe("the level rollup", () => {
  it("counts each start level's children by band, lowest level first", () => {
    const check = buildPlacementCheck(rowsOf([
      { childId: "a", name: "A", start: { levelId: "lvl-12", topicId: "12-3" }, sheets: sheets(10, 0, "12-3") },
      { childId: "b", name: "B", start: { levelId: "lvl-4", topicId: "4-2" }, sheets: sheets(3, 1, "4-2") },
      { childId: "c", name: "C", start: { levelId: "lvl-4", topicId: "4-7" }, sheets: sheets(1, 3, "4-7") },
      { childId: "d", name: "D", start: { levelId: "lvl-4", topicId: "4-1" }, noBook: true },
    ]));
    expect(check.levels).toEqual([
      { levelId: "lvl-4", label: "Level 4", started_right: 1, too_high: 1, too_low: 0, pending: 1, total: 3 },
      { levelId: "lvl-12", label: "Level 12", started_right: 0, too_high: 0, too_low: 1, pending: 0, total: 1 },
    ]);
  });
});

describe("test families", () => {
  it("leaves a test_accounts family and an admin's own family out of counts, child rows and question disagreements", () => {
    const disagreeing = [{ questionId: "q-shared", levelId: "lvl-3", topicId: "3-4", right: false }, { questionId: "q-only-tests", levelId: "lvl-3", topicId: "3-4", right: false }];
    const input = rowsOf([
      { childId: "real", name: "Real child", sheets: sheets(3, 1), answers: [{ questionId: "q-shared", levelId: "lvl-3", topicId: "3-4", right: true }] },
      { childId: "test", parentId: TEST, name: "Test child", start: { levelId: "lvl-9", topicId: "9-1" }, sheets: sheets(4, 0, "3-4"), answers: disagreeing },
      { childId: "team", parentId: TEAM, name: "Team child", sheets: sheets(0, 4), answers: disagreeing },
    ], [TEST, TEAM]);
    const check = buildPlacementCheck(input);
    expect(check.totals).toEqual({ children: 1, started_right: 1, too_high: 0, too_low: 0, pending: 0 });
    expect(check.children.map((c) => c.name)).toEqual(["Real child"]);
    expect(check.levels.map((l) => [l.levelId, l.total])).toEqual([["lvl-3", 1]]);
    expect(check.questions).toEqual([]);
  });

  it("leaves out a test family's rows even when they name a real child", () => {
    const input = rowsOf([{ childId: "real", name: "Real child", sheets: sheets(3, 1) }], [TEST]);
    // Rows that belong to a test family but point at the real child never move its numbers.
    input.results.push({ workbookId: "wb-real", parentId: TEST, childId: "real", sheetId: "real-s3", attempt: 1, result: "mastered" });
    input.attempts.push({ attemptId: "fake", parentId: TEST, childId: "real", completedAt: "2026-11-19T00:00:00.000Z", start: { levelId: "lvl-8", topicId: "8-1" }, workingLevel: null, reportOnly: false, committedStart: true });
    expect(childOf(input, "real")).toMatchObject({ attemptId: "att-real", mastered: 3, marked: 4, band: "started_right" });
  });
});

describe("test questions that disagree with Workbook 1", () => {
  it("finds wrong answers on breezed topics and right answers on struggled topics, most disagreements first", () => {
    // Topic 3-4: 2 of 2 mastered (breezed). Topic 3-5: 0 of 2 mastered (struggled). Topic 3-6: 1 of 2 (started right).
    const week1 = [...sheets(2, 0, "3-4"), ...sheets(0, 2, "3-5"), ...sheets(1, 1, "3-6")];
    const input = rowsOf([
      { childId: "a", name: "A", sheets: week1, answers: [
        { questionId: "q-wrong-breezed", levelId: "lvl-3", topicId: "3-4", right: false },
        { questionId: "q-right-struggled", levelId: "lvl-3", topicId: "3-5", right: true },
        { questionId: "q-agrees", levelId: "lvl-3", topicId: "3-6", right: false },
        { questionId: "q-not-in-week-1", levelId: "lvl-3", topicId: "3-9", right: false },
      ] },
      { childId: "b", name: "B", sheets: week1, answers: [
        { questionId: "q-wrong-breezed", levelId: "lvl-3", topicId: "3-4", right: false },
        { questionId: "q-right-struggled", levelId: "lvl-3", topicId: "3-5", right: false },
      ] },
    ]);
    const { questions } = buildPlacementCheck(input);
    expect(questions).toEqual([
      { questionId: "q-wrong-breezed", levelId: "lvl-3", topicId: "3-4", topicKey: "key-3-4", compared: 2, disagreements: 2, wrongButBreezed: 2, rightButStruggled: 0, rate: 100 },
      { questionId: "q-right-struggled", levelId: "lvl-3", topicId: "3-5", topicKey: "key-3-5", compared: 2, disagreements: 1, wrongButBreezed: 0, rightButStruggled: 1, rate: 50 },
    ]);
    // Ids and counts only: no question words reach the page.
    for (const q of questions) expect(Object.keys(q).sort()).toEqual(["compared", "disagreements", "levelId", "questionId", "rate", "rightButStruggled", "topicId", "topicKey", "wrongButBreezed"]);
  });

  it("compares only the answers of the attempt that chose the start", () => {
    const input = rowsOf([{ childId: "a", name: "A", sheets: sheets(4, 0), answers: [{ questionId: "q1", levelId: "lvl-3", topicId: "3-4", right: true }] }]);
    input.answers.push({ attemptId: "another-attempt", questionId: "q1", levelId: "lvl-3", topicId: "3-4", right: false, topicKey: "key-3-4", snapshotName: "level-3-test-v1" });
    expect(buildPlacementCheck(input).questions).toEqual([]);
  });
});

describe("which attempt placed Workbook 1 (the persisted start decision)", () => {
  const BOOK_AT = "2026-11-22T10:00:00.000Z";
  const attempt = (attemptId: string, childId: string, completedAt: string, extra: Partial<CheckAttemptRow>): CheckAttemptRow => ({
    attemptId, parentId: REAL, childId, completedAt, start: { levelId: "lvl-5", topicId: "5-1" }, workingLevel: null, reportOnly: false, committedStart: false, ...extra,
  });
  const answer = (attemptId: string, right: boolean): CheckAnswerRow => ({ attemptId, questionId: "q-steal", levelId: "lvl-3", topicId: "3-4", right, topicKey: "key-3-4", snapshotName: "level-3-test-v1" });

  it("never lets a report-only retake finished before the book take credit for it", () => {
    const input = rowsOf([{ childId: "c", name: "C", sheets: sheets(4, 0) }]);
    // Newer than the committed attempt and still before the book: the old newest-before-the-book rule would pick it.
    input.attempts.push(attempt("retake", "c", "2026-11-21T10:00:00.000Z", { reportOnly: true, committedStart: true }));
    input.answers.push(answer("retake", false));
    const check = buildPlacementCheck(input);
    expect(check.children).toEqual([expect.objectContaining({ childId: "c", attemptId: "att-c", start: { levelId: "lvl-3", topicId: "3-4" } })]);
    expect(check.levels.map((l) => l.levelId)).toEqual(["lvl-3"]);
    expect(check.questions).toEqual([]);
  });

  it("never lets an undecided or later attempt finished before the book take credit for it", () => {
    const input = rowsOf([{ childId: "c", name: "C", sheets: sheets(4, 0) }]);
    input.attempts.push(attempt("has-start", "c", "2026-11-21T10:00:00.000Z", { committedStart: false }));
    input.attempts.push(attempt("undecided", "c", "2026-11-21T11:00:00.000Z", { committedStart: null }));
    expect(childOf(input, "c")).toMatchObject({ attemptId: "att-c", startLevel: "Level 3" });
  });

  it("never credits an attempt finished after the book was made, and leaves that book out", () => {
    const input = rowsOf([{ childId: "late", name: "Late", sheets: sheets(4, 0), answers: [{ questionId: "q-late", levelId: "lvl-3", topicId: "3-4", right: false }] }]);
    input.attempts[0] = { ...input.attempts[0], completedAt: "2026-11-23T10:00:00.000Z" };
    expect(input.workbooks[0].createdAt).toBe(BOOK_AT);
    const check = buildPlacementCheck(input);
    expect(check.children).toEqual([]);
    expect(check.levels).toEqual([]);
    expect(check.questions).toEqual([]);
    expect(check.totals.children).toBe(0);
  });

  it("leaves an unlinked workbook (no committed attempt) out of the bands and the question counts", () => {
    const input = rowsOf([
      { childId: "linked", name: "Linked", sheets: sheets(3, 1), answers: [{ questionId: "q1", levelId: "lvl-3", topicId: "3-4", right: false }] },
      // A legacy start (UNI-264 map) or a report: the book exists, no attempt wrote its start.
      { childId: "legacy", name: "Legacy", sheets: sheets(4, 0), answers: [{ questionId: "q1", levelId: "lvl-3", topicId: "3-4", right: false }] },
      { childId: "report", name: "Report", sheets: sheets(0, 4), answers: [{ questionId: "q1", levelId: "lvl-3", topicId: "3-4", right: true }] },
    ]);
    input.attempts = input.attempts.map((a) => (a.childId === "legacy" ? { ...a, committedStart: null } : a.childId === "report" ? { ...a, reportOnly: true } : a));
    const check = buildPlacementCheck(input);
    expect(check.children.map((c) => c.childId)).toEqual(["linked"]);
    expect(check.totals).toEqual({ children: 1, started_right: 1, too_high: 0, too_low: 0, pending: 0 });
    expect(check.levels).toEqual([{ levelId: "lvl-3", label: "Level 3", started_right: 1, too_high: 0, too_low: 0, pending: 0, total: 1 }]);
    // Only the linked child's answer was compared; it agrees (wrong on a started-right topic is not a disagreement).
    expect(check.questions).toEqual([]);
  });

  it("keeps a committed start waiting for its Workbook 1, and compares no answers for it", () => {
    const input = rowsOf([{ childId: "w", name: "Waiting", noBook: true, answers: [{ questionId: "q1", levelId: "lvl-3", topicId: "3-4", right: false }] }]);
    const check = buildPlacementCheck(input);
    expect(check.children).toEqual([expect.objectContaining({ childId: "w", band: "pending", pending: "no_workbook", workbookId: null })]);
    expect(check.questions).toEqual([]);
  });

  it("gives the loader the same links it counts", () => {
    const input = rowsOf([{ childId: "a", name: "A", sheets: sheets(4, 0) }, { childId: "b", name: "B", noBook: true }, { childId: "t", parentId: TEST, name: "T", sheets: sheets(4, 0) }], [TEST]);
    input.attempts.push(attempt("retake", "a", "2026-11-21T10:00:00.000Z", { reportOnly: true, committedStart: true }));
    const links = placementAttributions(input);
    expect([...links].map(([childId, l]) => [childId, l.attempt.attemptId, l.book?.workbookId ?? null])).toEqual([["a", "att-a", "wb-a"], ["b", "att-b", null]]);
  });
});

describe("topics compared by their stable id across freezes", () => {
  // The test pinned level-3-test-v1, where "fractions" was topic 3-4 and "decimals" 3-5. A later freeze (level-3-v2)
  // put decimals first, so the book's sheets call decimals 3-4 and fractions 3-5. The child breezed fractions and
  // struggled with decimals.
  const week1 = [
    ...sheets(2, 0, "3-5").map((s) => ({ ...s, key: "fractions", snapshot: "level-3-v2" })),
    ...sheets(0, 2, "3-4").map((s) => ({ ...s, key: "decimals", snapshot: "level-3-v2" })),
  ];

  it("matches answers to Week 1 sheets by topic id, so a renumbered topic makes no false disagreement", () => {
    const input = rowsOf([{ childId: "a", name: "A", sheets: week1, answers: [
      { questionId: "q-fractions", levelId: "lvl-3", topicId: "3-4", topicKey: "fractions", right: true },
      { questionId: "q-decimals", levelId: "lvl-3", topicId: "3-5", topicKey: "decimals", right: false },
    ] }]);
    // By code alone, q-fractions (3-4) would meet the struggled decimals sheets and q-decimals (3-5) the breezed fractions.
    expect(buildPlacementCheck(input).questions).toEqual([]);
  });

  it("still finds a real disagreement on the renumbered topic, by its id", () => {
    const input = rowsOf([{ childId: "a", name: "A", sheets: week1, answers: [
      { questionId: "q-fractions", levelId: "lvl-3", topicId: "3-4", topicKey: "fractions", right: false },
    ] }]);
    expect(buildPlacementCheck(input).questions).toEqual([
      { questionId: "q-fractions", levelId: "lvl-3", topicId: "3-4", topicKey: "fractions", compared: 1, disagreements: 1, wrongButBreezed: 1, rightButStruggled: 0, rate: 100 },
    ]);
  });

  it("falls back to the code only against sheets of the very snapshot the test pinned", () => {
    const sameSnapshot = rowsOf([{ childId: "a", name: "A", sheets: sheets(2, 0, "3-4").map((s) => ({ ...s, snapshot: "level-3-v1" })), answers: [
      { questionId: "q-same", levelId: "lvl-3", topicId: "3-4", topicKey: null, snapshotName: "level-3-v1", right: false },
    ] }]);
    expect(buildPlacementCheck(sameSnapshot).questions).toEqual([expect.objectContaining({ questionId: "q-same", topicKey: null, wrongButBreezed: 1 })]);

    const otherSnapshot = rowsOf([{ childId: "a", name: "A", sheets: week1, answers: [
      { questionId: "q-unresolved", levelId: "lvl-3", topicId: "3-5", topicKey: null, snapshotName: "level-3-test-v1", right: false },
      { questionId: "q-no-pin", levelId: "lvl-3", topicId: "3-5", topicKey: null, snapshotName: null, right: false },
    ] }]);
    expect(buildPlacementCheck(otherSnapshot).questions).toEqual([]);
  });
});

describe("order", () => {
  it("gives the same check whatever order the rows come in", () => {
    const input = rowsOf([
      { childId: "a", name: "Ava", sheets: [...sheets(3, 0, "3-4"), ...sheets(0, 1, "3-5")], answers: [{ questionId: "q1", levelId: "lvl-3", topicId: "3-4", right: false }, { questionId: "q2", levelId: "lvl-3", topicId: "3-5", right: true }] },
      { childId: "b", name: "Ben", start: { levelId: "lvl-5", topicId: "5-2" }, sheets: sheets(5, 0, "5-2"), answers: [{ questionId: "q3", levelId: "lvl-5", topicId: "5-2", right: false }] },
      { childId: "c", name: "Cy", sheets: sheets(1, 4) },
      { childId: "d", name: "Di", noBook: true },
    ]);
    const reversed: PlacementCheckInput = {
      ...input,
      children: [...input.children].reverse(), attempts: [...input.attempts].reverse(), answers: [...input.answers].reverse(), workbooks: [...input.workbooks].reverse(),
      sheets: [...input.sheets].reverse(), results: [...input.results].reverse(), sheetTopics: [...input.sheetTopics].reverse(),
    };
    expect(buildPlacementCheck(reversed)).toEqual(buildPlacementCheck(input));
    expect(buildPlacementCheck(input).children.map((c) => c.band)).toEqual(["too_high", "too_low", "started_right", "pending"]);
  });

  it("has a clean empty check on day 1", () => {
    expect(buildPlacementCheck(rowsOf([]))).toEqual({
      config: PLACEMENT_CHECK_CONFIG, totals: { children: 0, started_right: 0, too_high: 0, too_low: 0, pending: 0 }, levels: [], children: [], questions: [],
    });
  });
});
