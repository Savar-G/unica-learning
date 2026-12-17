// One rung of the placement engine's ladder (UNI-314), from the content of one frozen snapshot: its 3 groups, each
// ending at its key topic, its topics in teaching order with their tested flags and builds-on codes, and the questions
// of each tested topic, materialized from the topic's test rows exactly as the freeze counts them (test-topics.ts): the
// checked questions of each row in order, known by what the child sees, without a question that another topic of the
// level, or another level of the ladder, also gives (own-questions.ts). The engine sees only `{ id, prompt }`; the answer of each question goes to a separate answer key.
// A topic's engine id is its code ("3-7"), the form its builds-on links already use, so links need no lookup table.
import type { LadderLevel, LadderTopic } from "@/lib/assessment-v2";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows, type CheckedTestQuestion, type TestForm } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES, type ShapeLibrary } from "@/lib/workbook-v2/shapes";
import { keysOf, ownQuestions } from "./own-questions";
import { questionsNeeded } from "./test-topics";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);

/** The answer the attempt service marks a question against: the boxes the child must fill, in the question's form. */
export interface QuestionAnswer { levelId: string; topicId: string; form: TestForm; boxes: string[]; lowestTerms: boolean; allowFactoredPolynomial?: true; presentation?: "story" }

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

/** Every question key that the topics of a snapshot give, for the check of shared questions across the ladder. */
export const snapshotKeys = (snapshot: Rec, shapes: ShapeLibrary = SHAPES): Set<string> =>
  keysOf(checkedQuestions(recs(snapshot.topics), shapes, "").questions);

/**
 * The tested topics of a snapshot (by code) with fewer questions of their own than the placement test needs, once the
 * questions in `shared` (given by another level of the ladder) are left out, each with its sentence.
 */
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

/** The key topics (by number, from 1) of the snapshot's groups, or null when the level has no 3 well-formed groups. */
function keyTopicsOf(level: Rec, topicCount: number): number[] | null {
  const keys = Array.isArray(level.groups) ? level.groups.map((group) => (isRec(group) && Number.isSafeInteger(group.keyTopic) ? Number(group.keyTopic) : Number.NaN)) : [];
  const ordered = keys.every((key, i) => key > (keys[i - 1] ?? 0));
  return keys.length > 0 && ordered && keys[keys.length - 1] === topicCount ? keys : null;
}

/**
 * The rung of the level `levelId`, named `levelName`, from its frozen snapshot, or every reason the placement test cannot
 * use it: no groups, a topic without a tested flag, an untested key topic, a test row that is not checked, or a tested
 * topic with fewer questions of its own than the test may ask (15 for a key topic, 8 for another), leaving out every
 * question in `shared`, which another level of the ladder gives.
 */
export function ladderLevelOf(snapshot: Rec, levelId: string, levelName: string, shapes: ShapeLibrary = SHAPES, shared: ReadonlySet<string> = new Set()): LevelRead {
  const place = placeOf(snapshot, levelName);
  const topics = recs(snapshot.topics);
  const keys = keyTopicsOf(isRec(snapshot.level) ? snapshot.level : {}, topics.length);
  if (topics.length === 0 || !keys) return { ok: false, problems: [`${place} has no groups of topics ending at key topics, so the placement test cannot use it.`] };
  const checked = checkedQuestions(topics, shapes, place);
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
