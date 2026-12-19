import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, NUMERIC_ANSWER_KINDS, readTestRows, type CheckedTestQuestion } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES, type ShapeLibrary } from "@/lib/workbook-v2/shapes";
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { topicCodeParts } from "./level-names";
import { keysOf, ownQuestions } from "./own-questions";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);

export const TEST_RULES = { keyQuestions: 15, otherQuestions: 8, testedTopics: 18, untestedInGroup: 1 } as const;

export const questionsNeeded = (key: boolean): number => (key ? TEST_RULES.keyQuestions : TEST_RULES.otherQuestions);

export interface TopicTest { id: string; code: string; key: boolean; questions: number; tested: boolean }
export interface TestReport { topics: TopicTest[]; problems: string[]; keys: Set<string> }

export interface TestOptions {
  shapes?: ShapeLibrary;
  testedElsewhere?: ReadonlyMap<string, boolean>;
  frozenBelow?: ReadonlySet<string>;
  taken?: ReadonlySet<string>;
}

const keyTopicsOf = (level: Rec): number[] => recs(level.groups).map((group) => Number(group.keyTopic)).filter(Number.isSafeInteger);

const groupOf = (keys: readonly number[], number: number): number => keys.findIndex((key) => number <= key) + 1;

const rowsOf = (side: unknown): Rec[] => (isRec(side) ? recs(side.rows) : []);
const sheetRows = (sheet: Rec): Rec[] => [...rowsOf(sheet.front), ...rowsOf(sheet.back)];

function rowSourceProblems(topic: Rec, sheets: ReadonlyMap<string, Rec>, shapes: ShapeLibrary, place: string): string[] {
  const own = (Array.isArray(topic.sheets) ? topic.sheets : []).map((id) => sheets.get(String(id))).filter(isRec);
  const noSheets = own.length === 0;
  const skills = new Set(own.flatMap(sheetRows).map((row) => String(row.shape)).filter((id) => id !== STORY_SHAPE_ID));
  const expressions = [...skills].filter((id) => { const kind = shapes.get(id)?.answerKind; return kind !== undefined && !NUMERIC_ANSWER_KINDS.has(kind); });
  return recs(topic.test).flatMap((row) => {
    const at = `${place}, test row "${String(row.id)}"`;
    const problems: string[] = [];
    if (typeof row.fromSheet === "string") {
      const source = own.find((sheet) => sheet.id === row.fromSheet);
      if (!source) problems.push(`${at}: it is taken from the sheet "${row.fromSheet}", which is not a sheet of the topic.`);
      else if (sheetRows(source).some((one) => one.shape === STORY_SHAPE_ID)) problems.push(`${at}: it is taken from the word sheet "${row.fromSheet}", and test rows are never taken from word sheets.`);
    }
    if (typeof row.standsFor === "string" && !noSheets && !skills.has(row.standsFor)) problems.push(`${at}: it stands for "${row.standsFor}", which no sheet of the topic teaches.`);
    else if (expressions.length > 0 && typeof row.standsFor !== "string") {
      problems.push(`${at}: the topic teaches an expression skill (${expressions.join(", ")}), so the row names the skill it stands for in standsFor.`);
    }
    return problems;
  });
}

function checkedTopics(draft: Rec, shapes: ShapeLibrary): { questions: CheckedTestQuestion[][]; problems: string[] } {
  const sheets = new Map(recs(draft.sheets).map((sheet) => [String(sheet.id), sheet]));
  const problems: string[] = [];
  const questions = recs(draft.topics).map((topic) => {
    if (!Object.hasOwn(topic, "test")) return [];
    const place = `Topic ${String(topic.code)}`;
    const r = new FieldReader();
    const rows = readTestRows(r, place, topic.test, shapes);
    problems.push(...r.problems);
    if (!rows) return [];
    const sourced = rowSourceProblems(topic, sheets, shapes, place);
    problems.push(...sourced);
    return rows.flatMap((row) => {
      const checked = checkedRow(row, shapes);
      if (checked.ok) return checked.questions;
      problems.push(`${place}, test row "${row.id}": ${checked.problem}.`);
      return [];
    });
  });
  return { questions, problems };
}

const listed = (codes: readonly string[]) => codes.join(", ");

function flagProblems(draft: Rec, topics: readonly TopicTest[], { testedElsewhere = new Map(), frozenBelow = new Set() }: TestOptions): string[] {
  const level = draft.level as Rec;
  const keys = keyTopicsOf(level);
  const problems: string[] = [];
  for (const topic of topics.filter((one) => one.key && !one.tested)) {
    problems.push(`Topic ${topic.code} is a key topic and has ${topic.questions} distinct checked test questions, and a key topic needs at least ${TEST_RULES.keyQuestions}.`);
  }
  const tested = topics.filter((topic) => topic.tested).length;
  if (tested < TEST_RULES.testedTopics) {
    problems.push(`The level has ${tested} tested topics, and a level needs at least ${TEST_RULES.testedTopics}: give more topics ${TEST_RULES.otherQuestions} distinct checked test questions (${TEST_RULES.keyQuestions} for a key topic).`);
  }
  keys.forEach((_, i) => {
    const untested = topics.filter((topic, n) => groupOf(keys, n + 1) === i + 1 && !topic.tested).map((topic) => topic.code);
    if (untested.length > TEST_RULES.untestedInGroup) problems.push(`Group ${i + 1} has ${untested.length} untested topics (${listed(untested)}), and a group may have at most 1.`);
  });
  const byCode = new Map(topics.map((topic) => [topic.code, topic.tested]));
  recs(draft.topics).forEach((topic, i) => {
    for (const link of Array.isArray(topic.buildsOn) ? topic.buildsOn : []) {
      const target = byCode.get(String(link)) ?? testedElsewhere.get(String(link));
      const linkLevel = topicCodeParts(link)?.levelName;
      if (target === false) problems.push(`Topic ${topics[i].code} builds on ${String(link)}, which is not tested: a topic builds only on tested topics.`);
      else if (target === undefined && linkLevel !== undefined && frozenBelow.has(linkLevel)) {
        problems.push(`Topic ${topics[i].code} builds on ${String(link)}, and the frozen Level ${linkLevel} has no such topic: a topic builds only on tested topics.`);
      }
    }
  });
  return problems;
}

export function testReport(draft: Rec, options: TestOptions = {}): TestReport {
  const { shapes = SHAPES, taken = new Set() } = options;
  const keys = new Set(keyTopicsOf(draft.level as Rec));
  const checked = checkedTopics(draft, shapes);
  const own = ownQuestions(checked.questions, taken);
  const inLevel = ownQuestions(checked.questions);
  const topics = recs(draft.topics).map((topic, i): TopicTest => {
    const questions = own[i].length;
    const key = keys.has(i + 1);
    return { id: String(topic.id), code: String(topic.code), key, questions, tested: questions >= questionsNeeded(key) };
  });
  const problems = checked.problems.length > 0 ? checked.problems : flagProblems(draft, topics, options);
  const crowded = topics.filter((topic, i) => own[i].length < inLevel[i].length).map((topic) => topic.code);
  if (problems.length > 0 && checked.problems.length === 0 && crowded.length > 0) {
    problems.push(`Topics ${listed(crowded)} give test questions that another frozen level already gives, and such a question counts for no topic.`);
  }
  return { topics, problems, keys: keysOf(checked.questions) };
}

export function withTestedFlags(draft: Rec, report: TestReport): Rec {
  return { ...draft, topics: recs(draft.topics).map((topic, i) => ({ ...topic, tested: report.topics[i]?.tested === true })) };
}

export function withoutTested(content: Rec): Rec {
  return Object.fromEntries(Object.entries(content).filter(([key]) => key !== "tested"));
}

function twoAlike(row: Rec): boolean {
  const list: unknown[] = Array.isArray(row.entries) ? row.entries : [];
  if (!list.every(isRec)) return false;
  const entries = list as Rec[];
  const named = entries.every((entry) => typeof entry.by === "string" && entry.by.trim() !== "");
  const answered = entries.every((entry) => Array.isArray(entry.answer) && entry.answer.length >= 1);
  const people = new Set(entries.map((entry) => String(entry.by).trim().toLowerCase()));
  return entries.length >= 2 && named && answered && people.size === entries.length && new Set(entries.map((entry) => JSON.stringify(entry.answer))).size === 1;
}

export function testStoreProblem(levelId: string, groups: unknown, topics: readonly Rec[], wordSheets: ReadonlySet<string>, requireFlags = false): string | null {
  const rowsWhere = (bad: (row: Rec) => boolean) => topics.flatMap((topic) => recs(topic.test).filter(bad).map((row) => `${String(topic.code)}/${String(row.id)}`));
  const words = rowsWhere((row) => row.shape === STORY_SHAPE_ID || (typeof row.fromSheet === "string" && wordSheets.has(row.fromSheet)));
  if (words.length > 0) return `bank level ${levelId}: these test rows are word problems or come from word sheets: ${words.join(", ")}`;
  const unchecked = rowsWhere((row) => !Object.hasOwn(row, "shape") && !twoAlike(row));
  if (unchecked.length > 0) return `bank level ${levelId}: these test rows have no answer that two people entered alike: ${unchecked.join(", ")}`;
  if (!requireFlags && !topics.some((topic) => Object.hasOwn(topic, "tested"))) return null;
  if (!topics.every((topic) => typeof topic.tested === "boolean")) return `bank level ${levelId}: every topic must say whether it is tested`;
  const codes = (list: readonly Rec[]) => list.map((topic) => String(topic.code)).join(", ");
  const empty = topics.filter((topic) => topic.tested === true && recs(topic.test).length === 0);
  if (empty.length > 0) return `bank level ${levelId}: these topics are tested and have no test rows: ${codes(empty)}`;
  const keys = recs(groups).map((group) => Number(group.keyTopic));
  const untestedKeys = topics.filter((topic, i) => keys.includes(i + 1) && topic.tested !== true);
  if (untestedKeys.length > 0) return `bank level ${levelId}: these key topics are not tested: ${codes(untestedKeys)}`;
  const tested = topics.filter((topic) => topic.tested === true).length;
  if (tested < TEST_RULES.testedTopics) return `bank level ${levelId}: it has ${tested} tested topics, and a level needs at least ${TEST_RULES.testedTopics}`;
  const crowded = keys.map((_, g) => g + 1).filter((g) => topics.filter((topic, i) => groupOf(keys, i + 1) === g && topic.tested !== true).length > TEST_RULES.untestedInGroup);
  if (crowded.length > 0) return `bank level ${levelId}: these groups have more than 1 untested topic: ${crowded.join(", ")}`;
  const untested = new Set(topics.filter((topic) => topic.tested !== true).map((topic) => String(topic.code)));
  const wrong = topics.flatMap((topic) => (Array.isArray(topic.buildsOn) ? topic.buildsOn : []).filter((link) => untested.has(String(link))).map((link) => `${String(topic.code)} -> ${String(link)}`));
  if (wrong.length > 0) return `bank level ${levelId}: these builds-on links point to an untested topic: ${wrong.join(", ")}`;
  return null;
}
