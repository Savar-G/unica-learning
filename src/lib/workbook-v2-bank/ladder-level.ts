// One rung of the placement engine's ladder (UNI-314), from the content of one frozen snapshot: its 3 groups, each
// ending at its key topic, its topics in teaching order with their tested flags and builds-on codes, and the questions
// of each tested topic, materialized from the topic's test rows exactly as the freeze counts them (test-topics.ts): the
// checked questions of each row in order, known by what the child sees, without a question that another topic of the
// level also gives. The engine sees only `{ id, prompt }`; the answer of each question goes to a separate answer key.
// A topic's engine id is its code ("3-7"), the form its builds-on links already use, so links need no lookup table.
import type { LadderLevel, LadderTopic } from "@/lib/assessment-v2";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows, type CheckedTestQuestion, type TestForm } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES, type ShapeLibrary } from "@/lib/workbook-v2/shapes";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);

/** The answer the attempt service marks a question against: the boxes the child must fill, in the question's form. */
export interface QuestionAnswer { levelId: string; topicId: string; form: TestForm; boxes: string[]; lowestTerms: boolean }

/** A rung whose builds-on links are still the snapshot's codes: the reader keeps only links to topics on the ladder. */
export interface ReadLevel { level: LadderLevel; answers: Record<string, QuestionAnswer> }
export type LevelRead = { ok: true; read: ReadLevel } | { ok: false; problems: string[] };

/** The checked questions of each topic of the snapshot (none for a topic with no test rows), or the problems of its rows. */
function checkedQuestions(topics: readonly Rec[], shapes: ShapeLibrary, place: string): { questions: CheckedTestQuestion[][]; problems: string[] } {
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

/** Each topic's questions, once each by what the child sees, without a question that two or more topics give. */
function ownQuestions(all: readonly CheckedTestQuestion[][]): CheckedTestQuestion[][] {
  const owners = new Map<string, number>();
  for (const one of all) for (const key of new Set(one.map((q) => q.key))) owners.set(key, (owners.get(key) ?? 0) + 1);
  return all.map((one) => {
    const seen = new Set<string>();
    return one.filter((q) => owners.get(q.key) === 1 && !seen.has(q.key) && seen.add(q.key));
  });
}

/** The key topics (by number, from 1) of the snapshot's groups, or null when the level has no 3 well-formed groups. */
function keyTopicsOf(level: Rec, topicCount: number): number[] | null {
  const keys = Array.isArray(level.groups) ? level.groups.map((group) => (isRec(group) && Number.isSafeInteger(group.keyTopic) ? Number(group.keyTopic) : Number.NaN)) : [];
  const ordered = keys.every((key, i) => key > (keys[i - 1] ?? 0));
  return keys.length > 0 && ordered && keys[keys.length - 1] === topicCount ? keys : null;
}

/**
 * The rung of the level `levelId`, named `levelName`, from its frozen snapshot, or every reason the placement test cannot
 * use it: no groups, a topic without a tested flag, an untested key topic, a test row that is not checked, or a tested
 * topic with no question of its own.
 */
export function ladderLevelOf(snapshot: Rec, levelId: string, levelName: string, shapes: ShapeLibrary = SHAPES): LevelRead {
  const place = `Level ${levelName} (snapshot ${String(snapshot.id)})`;
  const topics = recs(snapshot.topics);
  const keys = keyTopicsOf(isRec(snapshot.level) ? snapshot.level : {}, topics.length);
  if (topics.length === 0 || !keys) return { ok: false, problems: [`${place} has no groups of topics ending at key topics, so the placement test cannot use it.`] };
  const checked = checkedQuestions(topics, shapes, place);
  const own = ownQuestions(checked.questions);
  const problems = [...checked.problems];
  const answers: Record<string, QuestionAnswer> = {};
  const rungTopics = topics.map((topic, i): LadderTopic => {
    const id = String(topic.code);
    const key = keys.includes(i + 1);
    if (typeof topic.tested !== "boolean") problems.push(`${place}, topic ${id} does not say whether it is tested: freeze the level again.`);
    else if (key && !topic.tested) problems.push(`${place}, topic ${id} is a key topic and is not tested.`);
    const tested = topic.tested === true;
    if (tested && own[i].length === 0) problems.push(`${place}, topic ${id} is tested and has no test question of its own.`);
    const questions = tested ? own[i].map((q) => ({ id: `${id}/${q.id}`, prompt: q.prompt })) : [];
    if (tested) for (const q of own[i]) answers[`${id}/${q.id}`] = { levelId, topicId: id, form: q.form, boxes: [...q.boxes], lowestTerms: q.lowestTerms };
    const buildsOn = Array.isArray(topic.buildsOn) ? topic.buildsOn.map(String) : [];
    return { id, key, tested, buildsOn, questions };
  });
  if (problems.length > 0) return { ok: false, problems };
  const groups = keys.map((keyTopic, g) => ({ id: `${levelId}/group-${g + 1}`, topics: rungTopics.slice(keys[g - 1] ?? 0, keyTopic) }));
  return { ok: true, read: { level: { id: levelId, name: levelName, groups }, answers } };
}
