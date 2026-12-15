// The mark of the level test (UNI-255, D-392) with invented marks: the pass mark from the level config, blanks counted as
// wrong, too few marks giving no result, and the missed topics of a failed test (a looser bar below the start sheet).
import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import type { ItemMark } from "../results/sheet-results";
import { lateStartSnapshot, LATE_START_TOPICS } from "../testing/late-start";
import { markLevelTest, studiedTopicIds, type LevelTestInput, type LevelTestItem } from "./level-test-result";
import type { TestBookletGroup } from "./test-booklet-snapshot";

const read = validateSnapshot(lateStartSnapshot());
if (!read.ok) throw new Error(read.problems.join("\n"));
const LEVEL = read.snapshot;
const LEVELS_1_TO_6 = { pagesPerDay: 9, minutesPerPage: 2, masteryPercent: 90 };
const LEVEL_7_ON = { pagesPerDay: 7, minutesPerPage: 3, masteryPercent: 80 };
const topicId = (t: number) => `topic-${t}`;

/** The booklet of the invented level: 20 topics, two to a sheet, one side each, 5 questions a topic: 100 questions. */
const groups: TestBookletGroup[] = Array.from({ length: LATE_START_TOPICS }, (_, i) => ({
  topic: { id: topicId(i + 1), code: `2-${i + 1}`, title: `Invented topic ${i + 1}` },
  sheetId: `test-${Math.floor(i / 2) + 1}`, sides: [i % 2 === 0 ? "front" : "back"], pages: [i + 1], items: 5,
}));
const items: LevelTestItem[] = groups.flatMap((g) => Array.from({ length: 5 }, (_, q) => ({ id: `${g.sheetId}/1/${g.sides[0]}/${q + 1}`, sheetId: g.sheetId, side: g.sides[0] })));
const itemsOf = (t: number) => items.filter((item) => item.sheetId === groups[t - 1].sheetId && item.side === groups[t - 1].sides[0]);

/**
 * Marks every question right, then marks `wrong` questions of each named topic wrong (from its first) or blank (from its last), and leaves `unmarked`
 * questions with no mark at all, from the last topic back.
 */
function marked(wrong: Record<number, number> = {}, more: { blank?: Record<number, number>; unmarked?: number } = {}): ItemMark[] {
  const marks = new Map(items.map((item): [string, ItemMark] => [item.id, { itemId: item.id, firstTry: "right" }]));
  for (const [t, n] of Object.entries(wrong)) for (const item of itemsOf(Number(t)).slice(0, n)) marks.set(item.id, { itemId: item.id, firstTry: "wrong" });
  for (const [t, n] of Object.entries(more.blank ?? {})) for (const item of itemsOf(Number(t)).slice(-n)) marks.set(item.id, { itemId: item.id, firstTry: "blank" });
  for (const item of items.slice(items.length - (more.unmarked ?? 0))) marks.delete(item.id);
  return [...marks.values()];
}

const input = (more: Partial<LevelTestInput> = {}): LevelTestInput => ({
  items, marks: marked(), groups, studiedTopicIds: groups.map((g) => g.topic.id), levelConfig: LEVELS_1_TO_6, attempt: 1, ...more,
});
const ok = (outcome: ReturnType<typeof markLevelTest>) => {
  if (!outcome.ok) throw new Error(outcome.problems.join("\n"));
  return outcome;
};
/** 13 wrong over 13 topics, one each: 87 of 100 right, and no topic missed. */
const thirteenWrong = Object.fromEntries(Array.from({ length: 13 }, (_, t) => [t + 1, 1]));

describe("the mark of the level test (UNI-255, D-392)", () => {
  it("takes its pass mark from the level config: 87% fails at Levels 1 to 6 (90%) and passes from Level 7 (80%)", () => {
    const at90 = ok(markLevelTest(input({ marks: marked(thirteenWrong) })));
    expect(at90).toMatchObject({ outcome: "fail", passPercent: 90, total: 100, marked: 100, right: 87, mistakes: 13 });
    const at80 = ok(markLevelTest(input({ marks: marked(thirteenWrong), levelConfig: LEVEL_7_ON })));
    expect(at80).toMatchObject({ outcome: "pass", passPercent: 80, right: 87, missedTopicIds: [] });
    expect(ok(markLevelTest(input({ marks: marked({ 1: 5, 2: 5 }) }))).outcome).toBe("pass");
    // A pass mark the config gives replaces the mastery line.
    expect(ok(markLevelTest(input({ marks: marked(thirteenWrong), levelConfig: { ...LEVELS_1_TO_6, testPassPercent: 85 } }))).outcome).toBe("pass");
  });

  it("counts a blank as wrong", () => {
    const blanks = ok(markLevelTest(input({ marks: marked({}, { blank: thirteenWrong }) })));
    expect(blanks).toMatchObject({ outcome: "fail", marked: 100, right: 87, mistakes: 13 });
    expect(blanks.topics[0]).toMatchObject({ right: 4, wrong: 0, blank: 1, unmarked: 0 });
  });

  it("gives no result when under 80% of the questions are marked, with a notice for the team and the time taken", () => {
    const outcome = ok(markLevelTest(input({ marks: marked({ 1: 5, 2: 5, 3: 5 }, { unmarked: 21 }), minutesTaken: 64 })));
    expect(outcome).toMatchObject({ outcome: "unknown", marked: 79, missedTopicIds: [], minutesTaken: 64 });
    expect(outcome.teamNotices).toEqual([expect.stringMatching(/79 of its 100 questions marked, under 80%/)]);
    // 80 marked is enough: the unmarked questions are scanner gaps, never the child's blanks.
    expect(ok(markLevelTest(input({ marks: marked({}, { unmarked: 20 }) })))).toMatchObject({ outcome: "pass", marked: 80, right: 80, mistakes: 0 });
  });

  it("on a fail, misses a studied topic with 2 wrong of 5 and not with 1, and a topic below the start sheet with 3 wrong and not 2", () => {
    const studied = groups.slice(10).map((g) => g.topic.id);
    const outcome = ok(markLevelTest(input({ studiedTopicIds: studied, marks: marked({ 1: 2, 2: 3, 3: 4, 11: 1, 12: 2, 13: 1, 14: 1, 15: 1, 16: 1 }, { blank: { 13: 1 } }) })));
    expect(outcome.outcome).toBe("fail");
    expect(outcome.missedTopicIds).toEqual([topicId(2), topicId(3), topicId(12), topicId(13)]);
    expect(outcome.topics.find((t) => t.topic.id === topicId(1))).toMatchObject({ studied: false, wrong: 2, missed: false, maxMistakes: 2 });
    expect(outcome.topics.find((t) => t.topic.id === topicId(11))).toMatchObject({ studied: true, wrong: 1, missed: false, maxMistakes: 1 });
    // A blank on a studied topic is its second mistake.
    expect(outcome.topics.find((t) => t.topic.id === topicId(13))).toMatchObject({ studied: true, wrong: 1, blank: 1, missed: true });
    expect(outcome.teamNotices).toEqual([expect.stringMatching(/failed .* missed topics 2-2, 2-3, 2-12 and 2-13/)]);
  });

  it("takes the topic bars from the config", () => {
    const outcome = ok(markLevelTest(input({
      studiedTopicIds: [topicId(20)], levelConfig: { ...LEVELS_1_TO_6, testPassPercent: 95, testStudiedTopicPercent: 100, testBelowStartTopicPercent: 40 },
      marks: marked({ 1: 3, 2: 4, 20: 1 }),
    })));
    expect(outcome.missedTopicIds).toEqual([topicId(2), topicId(20)]);
  });

  it("names the studied topics: every topic with a sheet at or after the start sheet", () => {
    expect(studiedTopicIds(LEVEL, "topic-12-sheet-4")).toEqual(Array.from({ length: 9 }, (_, i) => topicId(12 + i)));
    expect(studiedTopicIds(LEVEL)).toHaveLength(LATE_START_TOPICS);
  });

  it("refuses marks of no question, a question with two marks and a question outside every item group", () => {
    const stray: ItemMark = { itemId: "test-1/1/front/9", firstTry: "right" };
    expect(markLevelTest(input({ marks: [...marked(), stray, marked()[0]] }))).toEqual({ ok: false, problems: [
      'The mark of "test-1/1/front/9" is for no question of the level test.',
      `The question ${JSON.stringify(items[0].id)} has more than one mark.`,
    ] });
    expect(markLevelTest(input({ items: [...items, { id: "test-11/1/front/1", sheetId: "test-11", side: "front" }] }))).toEqual({ ok: false, problems: [
      'The question "test-11/1/front/1" is in no item group of the level test.',
    ] });
  });
});
