import type { LadderLevel, LadderTopic } from "@/lib/assessment-v2";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows, type CheckedTestQuestion, type TestForm } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES, type ShapeLibrary } from "@/lib/workbook-v2/shapes";
import { keysOf, ownQuestions } from "./own-questions";
import { questionsNeeded } from "./test-topics";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);

export interface QuestionAnswer { levelId: string; topicId: string; form: TestForm; boxes: string[]; lowestTerms: boolean; allowFactoredPolynomial?: true; presentation?: "story" }

export interface ReadLevel { level: LadderLevel; answers: Record<string, QuestionAnswer> }
export type LevelRead = { ok: true; read: ReadLevel } | { ok: false; problems: string[] };

interface CheckedLevel { questions: CheckedTestQuestion[][]; problems: string[] }

function checkedQuestions(topics: readonly Rec[], shapes: ShapeLibrary, place: string): CheckedLevel {
  const problems: string[] = [];
  const questions = topics.map((topic) => {
    if (!Object.hasOwn(topic, "test")) return [];
    const at = `${place}, topic ${String(topic.code)}`;
    const r = new FieldReader();
    const rows = readTestRows(r, at, topic.test, shapes) ?? [];
    problems.push(...r.problems);
    return rows.flatMap((row) => {
      const checked = checkedRow(row, shapes);
      if (checked.ok) return checked.questions;
      problems.push(`${at}, test row "${row.id}": ${checked.problem}.`);
      return [];
    });
  });
  return { questions, problems };
}

export const checkedLevel = (snapshot: Rec, levelName: string, shapes: ShapeLibrary = SHAPES): CheckedLevel =>
  checkedQuestions(recs(snapshot.topics), shapes, placeOf(snapshot, levelName));

export const snapshotKeys = (snapshot: Rec, shapes: ShapeLibrary = SHAPES): Set<string> =>
  keysOf(checkedQuestions(recs(snapshot.topics), shapes, "").questions);

export function shortTopics(snapshot: Rec, levelName: string, shared: ReadonlySet<string>, shapes: ShapeLibrary = SHAPES): Map<string, string> {
  const place = placeOf(snapshot, levelName);
  const topics = recs(snapshot.topics);
  const keys = keyTopicsOf(isRec(snapshot.level) ? snapshot.level : {}, topics.length) ?? [];
  return shortOf(place, topics, keys, ownQuestions(checkedQuestions(topics, shapes, place).questions, shared));
}

const placeOf = (snapshot: Rec, levelName: string) => `Level ${levelName} (snapshot ${String(snapshot.id)})`;

function shortOf(place: string, topics: readonly Rec[], keys: readonly number[], own: readonly CheckedTestQuestion[][]): Map<string, string> {
  const short = new Map<string, string>();
  topics.forEach((topic, i) => {
    const needed = questionsNeeded(keys.includes(i + 1));
    if (topic.tested !== true || own[i].length >= needed) return;
    const code = String(topic.code);
    short.set(code, `${place}, topic ${code} is tested and has ${own[i].length} test questions that no other topic of the ladder gives, and it needs at least ${needed}.`);
  });
  return short;
}

function keyTopicsOf(level: Rec, topicCount: number): number[] | null {
  const keys = Array.isArray(level.groups) ? level.groups.map((group) => (isRec(group) && Number.isSafeInteger(group.keyTopic) ? Number(group.keyTopic) : Number.NaN)) : [];
  const ordered = keys.every((key, i) => key > (keys[i - 1] ?? 0));
  return keys.length > 0 && ordered && keys[keys.length - 1] === topicCount ? keys : null;
}

export function ladderLevelOf(
  snapshot: Rec, levelId: string, levelName: string, shapes: ShapeLibrary = SHAPES, shared: ReadonlySet<string> = new Set(),
  checked: CheckedLevel = checkedLevel(snapshot, levelName, shapes),
): LevelRead {
  const place = placeOf(snapshot, levelName);
  const topics = recs(snapshot.topics);
  const keys = keyTopicsOf(isRec(snapshot.level) ? snapshot.level : {}, topics.length);
  if (topics.length === 0 || !keys) return { ok: false, problems: [`${place} has no groups of topics ending at key topics, so the placement test cannot use it.`] };
  const own = ownQuestions(checked.questions, shared);
  const short = shortOf(place, topics, keys, own);
  const problems = [...checked.problems];
  const answers: Record<string, QuestionAnswer> = {};
  const rungTopics = topics.map((topic, i): LadderTopic => {
    const id = String(topic.code);
    const key = keys.includes(i + 1);
    if (typeof topic.tested !== "boolean") problems.push(`${place}, topic ${id} does not say whether it is tested: freeze the level again.`);
    else if (key && !topic.tested) problems.push(`${place}, topic ${id} is a key topic and is not tested.`);
    const tested = topic.tested === true;
    const tooFew = short.get(id);
    if (tooFew) problems.push(tooFew);
    const questions = tested ? own[i].map((q) => ({ id: `${id}/${q.id}`, prompt: q.prompt })) : [];
    if (tested) for (const q of own[i]) answers[`${id}/${q.id}`] = {
      levelId, topicId: id, form: q.form, boxes: [...q.boxes], lowestTerms: q.lowestTerms,
      ...(id === "10-7" && /^reduce-algebraic-fractions-\d+$/.test(q.id) && { allowFactoredPolynomial: true as const }),
      ...(q.presentation && { presentation: q.presentation }),
    };
    const buildsOn = Array.isArray(topic.buildsOn) ? topic.buildsOn.map(String) : [];
    return { id, key, tested, buildsOn, questions };
  });
  if (problems.length > 0) return { ok: false, problems };
  const groups = keys.map((keyTopic, g) => ({ id: `${levelId}/group-${g + 1}`, topics: rungTopics.slice(keys[g - 1] ?? 0, keyTopic) }));
  return { ok: true, read: { level: { id: levelId, name: levelName, groups }, answers } };
}
