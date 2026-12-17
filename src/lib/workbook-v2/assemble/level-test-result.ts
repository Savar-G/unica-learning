// The mark of a level test booklet (UNI-255, D-392): from the first try of each of its questions, the result of the test
// (pass, fail, or unknown when too few questions are marked) and, on a fail, the topics the child missed. Pure, with no
// decision on a level: the pass mark and the topic bars are numbers of the config, and the place of the start sheet in the
// snapshot says which topics were studied.
import type { SnapshotSheet } from "../bank/snapshot";
import type { Side } from "../contract";
import { FIRST_TRIES, MARKED_ENOUGH, type ItemMark } from "../results/sheet-results";
import { readTestMarking, type LevelConfig } from "./level-config";
import { levelOrder } from "./position";
import type { TestBookletGroup } from "./test-booklet-snapshot";

/** "unknown": under MARKED_ENOUGH percent of the questions have a mark, so the test has no result until more are marked. */
export const LEVEL_TEST_OUTCOMES = ["pass", "fail", "unknown"] as const;
export type LevelTestOutcome = (typeof LEVEL_TEST_OUTCOMES)[number];

/** A printed question of the booklet: its id, and the booklet sheet and side it is on. */
export type LevelTestItem = { id: string; sheetId: string; side: Side };

export interface LevelTestInput {
  /** Every printed question of the booklet. */
  items: readonly LevelTestItem[];
  /** The first try of each marked question. A question with no mark is unmarked (a scan or marking gap), never a blank. */
  marks: readonly ItemMark[];
  /** The item groups of the booklet (`planLevelEnd`): one a topic. */
  groups: readonly Pick<TestBookletGroup, "topic" | "sheetId" | "sides">[];
  /** The topics the child studied in the workbook (`studiedTopicIds`): the others are below the start sheet. */
  studiedTopicIds: readonly string[];
  /** The level config: its pass mark and topic bars (`readTestMarking`). */
  levelConfig: LevelConfig;
  /** The attempt of the booklet: 1, or later for a retest. */
  attempt: number;
  /** The minutes from the start to the finish time of the booklet's first page, or null when they could not be read. */
  minutesTaken?: number | null;
}

export interface TopicResult {
  topic: TestBookletGroup["topic"];
  /** At or after the start sheet; else below it. */
  studied: boolean;
  items: number;
  right: number;
  wrong: number;
  blank: number;
  unmarked: number;
  /** The most wrong and blank first tries that keep the topic from being missed, from its bar. */
  maxMistakes: number;
  /** Only on a failed test: more mistakes than `maxMistakes`. */
  missed: boolean;
}

export interface LevelTestResult {
  ok: true;
  outcome: LevelTestOutcome;
  attempt: number;
  passPercent: number;
  total: number;
  /** The questions with a first try: right, wrong or blank. */
  marked: number;
  right: number;
  /** Wrong and blank first tries. */
  mistakes: number;
  topics: TopicResult[];
  /** The topics a failed test missed, in the order of the booklet; empty on a pass or an unknown. */
  missedTopicIds: string[];
  minutesTaken: number | null;
  /** For the team: a test with no result, and a failed test with its missed topics. */
  teamNotices: string[];
}

export type LevelTestMark = LevelTestResult | { ok: false; problems: string[] };

/** The most mistakes of `items` questions that still have `percent` of them right. */
const maxMistakesOf = (items: number, percent: number) => items - Math.ceil((items * percent) / 100);
const listed = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * The topics a child studied in the workbook: each topic with a sheet at or after the start sheet (the topic of the start
 * sheet too), in the order of the level. With no start sheet, every topic.
 */
export function studiedTopicIds(snapshot: { sheets: ReadonlyMap<string, Pick<SnapshotSheet, "id" | "topic">> }, startSheetId?: string): string[] {
  const order = levelOrder(snapshot);
  const start = startSheetId === undefined ? 0 : Math.max(0, order.findIndex((sheet) => sheet.id === startSheetId));
  return [...new Set(order.slice(start).map((sheet) => sheet.topic.id))];
}

/** Every problem of the input, each one time. */
function problemsOf(input: LevelTestInput, groupOf: ReadonlyMap<string, number>): string[] {
  const problems: string[] = [];
  const tell = (text: string) => { if (!problems.includes(text)) problems.push(text); };
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 1) tell("The attempt of the level test must be a whole number, 1 or more.");
  const minutes = input.minutesTaken;
  if (minutes !== undefined && minutes !== null && !(Number.isSafeInteger(minutes) && minutes > 0)) tell("The minutes taken must be a whole number more than 0, or null.");
  if (input.items.length === 0) tell("A level test with no questions has no result.");
  const known = new Set<string>();
  for (const item of input.items) {
    if (known.has(item.id)) tell(`The question ${JSON.stringify(item.id)} is in the level test more than once.`);
    known.add(item.id);
    if (!groupOf.has(item.id)) tell(`The question ${JSON.stringify(item.id)} is in no item group of the level test.`);
  }
  const marked = new Set<string>();
  for (const { itemId, firstTry } of input.marks) {
    if (!known.has(itemId)) tell(`The mark of ${JSON.stringify(itemId)} is for no question of the level test.`);
    else if (marked.has(itemId)) tell(`The question ${JSON.stringify(itemId)} has more than one mark.`);
    if (!FIRST_TRIES.includes(firstTry)) tell(`The first try of ${JSON.stringify(itemId)} must be right, wrong or blank.`);
    marked.add(itemId);
  }
  input.groups.forEach((group, g) => {
    if (![...groupOf.values()].includes(g)) tell(`The item group of topic ${group.topic.code} has no question.`);
  });
  return problems;
}

/**
 * The mark of a level test. A blank first try counts as wrong; a question with no mark is unmarked. Under MARKED_ENOUGH
 * percent of the questions marked, the test is "unknown", with a notice for the team: no move and no practice. Else it is
 * "pass" when the right first tries are at least the pass mark of the marked ones, as a sheet is mastered, and "fail" when
 * not. On a fail, a topic is missed when its mistakes are more than its bar allows: the studied topic bar (80%: 2 wrong of 5)
 * at or after the start sheet, the below-start bar (60%: 3 wrong of 5) before it. An unmarked question is never a mistake.
 */
export function markLevelTest(input: LevelTestInput): LevelTestMark {
  const config = readTestMarking(input.levelConfig);
  if (!config.ok) return config;
  const { passPercent, studiedTopicPercent, belowStartTopicPercent } = config.marking;
  const groupOf = new Map<string, number>();
  for (const item of input.items) {
    const g = input.groups.findIndex((group) => group.sheetId === item.sheetId && group.sides.includes(item.side));
    if (g >= 0) groupOf.set(item.id, g);
  }
  const problems = problemsOf(input, groupOf);
  if (problems.length > 0) return { ok: false, problems };

  const firstTry = new Map(input.marks.map((mark) => [mark.itemId, mark.firstTry]));
  const studied = new Set(input.studiedTopicIds);
  const total = input.items.length;
  const marked = input.marks.length;
  const right = input.marks.filter((mark) => mark.firstTry === "right").length;
  const outcome: LevelTestOutcome = marked * 100 < total * MARKED_ENOUGH ? "unknown" : right * 100 >= marked * passPercent ? "pass" : "fail";
  const topics = input.groups.map((group, g): TopicResult => {
    const own = input.items.filter((item) => groupOf.get(item.id) === g).map((item) => firstTry.get(item.id));
    const count = (kind: string | undefined) => own.filter((t) => t === kind).length;
    const isStudied = studied.has(group.topic.id);
    const maxMistakes = maxMistakesOf(own.length, isStudied ? studiedTopicPercent : belowStartTopicPercent);
    const [wrong, blank] = [count("wrong"), count("blank")];
    return {
      topic: group.topic, studied: isStudied, items: own.length, right: count("right"), wrong, blank, unmarked: count(undefined),
      maxMistakes, missed: outcome === "fail" && wrong + blank > maxMistakes,
    };
  });
  const missed = topics.filter((t) => t.missed);
  const at = `The level test (attempt ${input.attempt})`;
  const teamNotices = outcome === "unknown"
    ? [`${at} has ${marked} of its ${total} questions marked, under ${MARKED_ENOUGH}%: it has no result until more are marked, so the child neither moves up nor practises.`]
    : outcome === "fail"
      ? [`${at} failed with ${right} of ${marked} marked questions right (the pass mark is ${passPercent}%): missed topics ${listed(missed.map((t) => t.topic.code)) || "none"}.`]
      : [];
  return {
    ok: true, outcome, attempt: input.attempt, passPercent, total, marked, right, mistakes: marked - right, topics,
    missedTopicIds: missed.map((t) => t.topic.id), minutesTaken: input.minutesTaken ?? null, teamNotices,
  };
}
