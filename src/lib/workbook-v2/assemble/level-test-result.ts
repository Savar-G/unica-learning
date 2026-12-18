import type { SnapshotSheet } from "../bank/snapshot";
import type { Side } from "../contract";
import { FIRST_TRIES, MARKED_ENOUGH, type ItemMark } from "../results/sheet-results";
import { readTestMarking, type LevelConfig } from "./level-config";
import { levelOrder } from "./position";
import type { TestBookletGroup } from "./test-booklet-snapshot";

export const LEVEL_TEST_OUTCOMES = ["pass", "fail", "unknown"] as const;
export type LevelTestOutcome = (typeof LEVEL_TEST_OUTCOMES)[number];

export type LevelTestItem = { id: string; sheetId: string; side: Side };

export interface LevelTestInput {
  items: readonly LevelTestItem[];
  marks: readonly ItemMark[];
  groups: readonly Pick<TestBookletGroup, "topic" | "sheetId" | "sides">[];
  studiedTopicIds: readonly string[];
  levelConfig: LevelConfig;
  attempt: number;
  minutesTaken?: number | null;
}

export interface TopicResult {
  topic: TestBookletGroup["topic"];
  studied: boolean;
  items: number;
  right: number;
  wrong: number;
  blank: number;
  unmarked: number;
  maxMistakes: number;
  missed: boolean;
}

export interface LevelTestResult {
  ok: true;
  outcome: LevelTestOutcome;
  attempt: number;
  passPercent: number;
  total: number;
  marked: number;
  right: number;
  mistakes: number;
  topics: TopicResult[];
  missedTopicIds: string[];
  minutesTaken: number | null;
  teamNotices: string[];
}

export type LevelTestMark = LevelTestResult | { ok: false; problems: string[] };

const maxMistakesOf = (items: number, percent: number) => items - Math.ceil((items * percent) / 100);
const listed = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function studiedTopicIds(snapshot: { sheets: ReadonlyMap<string, Pick<SnapshotSheet, "id" | "topic">> }, startSheetId?: string): string[] {
  const order = levelOrder(snapshot);
  const start = startSheetId === undefined ? 0 : Math.max(0, order.findIndex((sheet) => sheet.id === startSheetId));
  return [...new Set(order.slice(start).map((sheet) => sheet.topic.id))];
}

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
