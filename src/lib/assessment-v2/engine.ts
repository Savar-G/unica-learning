// The public engine: start, next, answer, result. Pure: no database, network, clock or Math.random. The state holds
// the inputs and the answers given; each call replays those answers through the search in steps.ts.
import { seededShuffle } from "./rng";
import { assess, type Assessed } from "./root-cause";
import { Search, keyTopicIds } from "./steps";
import { TopicLine } from "./topic-line";
import type {
  GapTopic,
  GivenAnswer,
  LadderTopic,
  PlacementInput,
  PlacementResult,
  PlacementState,
  ServedQuestion,
} from "./types";

export function start(input: PlacementInput): PlacementState {
  if (input.ladder.length === 0) throw new Error("The ladder has no levels.");
  for (const rung of input.ladder) {
    const keys = keyTopicIds(rung).length;
    if (keys !== input.rules.probeKeyTopics) {
      throw new Error(`Level ${rung.id} has ${keys} key topics; the probe needs ${input.rules.probeKeyTopics}.`);
    }
    const untestedKey = rung.groups.flatMap((group) => group.topics).find((topic) => topic.key && !topic.tested);
    if (untestedKey) throw new Error(`Level ${rung.id} has an untested key topic, ${untestedKey.id}.`);
  }
  // Throws on a builds-on link that is not to an earlier topic, or on more than two links.
  new TopicLine(input.ladder);
  const { grade, ladder, rules, seed } = structuredClone(input);
  return { grade, ladder, rules, seed, answers: [] };
}

export function next(state: PlacementState): ServedQuestion | "finished" {
  const run = replay(state);
  return run.kind === "ask" ? run.question : "finished";
}

export function answer(state: PlacementState, question: ServedQuestion, right: boolean): PlacementState {
  const served = next(state);
  if (served === "finished") throw new Error("The test is finished.");
  if (served.topicId !== question.topicId || served.question.id !== question.question.id) {
    throw new Error(`Question ${question.question.id} is not the question served (${served.question.id}).`);
  }
  const given: GivenAnswer = { topicId: served.topicId, questionId: served.question.id, right };
  return { ...state, answers: [...state.answers, given] };
}

export function result(state: PlacementState): PlacementResult {
  const run = replay(state);
  if (run.kind === "ask") throw new Error("The test is not finished.");
  const { ladder, rules } = state;
  const line = new TopicLine(ladder);
  const ref = (at: number) => ({ levelId: ladder[line.rungOf(at) - 1].id, topicId: line.id(at) });
  const { start, gaps } = run.assessed;
  const placement: PlacementResult["placement"] =
    start < line.end ? { kind: "topic", ...ref(start) } : { kind: "clear", topLevelId: ladder[ladder.length - 1].id };
  const gapTopics = gaps.map(({ at, source }): GapTopic =>
    source === "hole" ? { ...ref(at), source } : { ...ref(at), source, explains: ref(start) },
  );
  return { rulesVersion: rules.version, placement, gapTopics, levels: run.levels, answers: state.answers };
}

type Replay =
  | { kind: "ask"; question: ServedQuestion }
  | { kind: "done"; assessed: Assessed; levels: PlacementResult["levels"] };

function replay(state: PlacementState): Replay {
  const { ladder, rules, grade, answers } = state;
  const topics = new Map<string, { levelId: string; topic: LadderTopic }>();
  for (const rung of ladder) for (const group of rung.groups) for (const topic of group.topics) topics.set(topic.id, { levelId: rung.id, topic });

  const search = new Search(ladder, rules);
  const startRung = Math.min(ladder.length, Math.max(1, grade - rules.startOffset));
  const steps = assess(search, new TopicLine(ladder), startRung);
  const servedIds = new Set<string>();
  const servedPrompts = new Set<string>();
  let step = steps.next();
  let given = 0;
  while (!step.done) {
    const found = topics.get(step.value);
    if (!found) throw new Error(`Topic ${step.value} is not on the ladder.`);
    const question = seededShuffle(found.topic.questions, state.seed, found.topic.id).find(
      (q) => !servedIds.has(q.id) && !servedPrompts.has(q.prompt),
    );
    if (!question) throw new Error(`Topic ${found.topic.id} has no question left to serve.`);
    const served = { levelId: found.levelId, topicId: found.topic.id, question };
    if (given === answers.length) return { kind: "ask", question: served };
    const past = answers[given];
    if (past.questionId !== question.id) throw new Error(`Answer ${given + 1} does not match the question served.`);
    servedIds.add(question.id);
    servedPrompts.add(question.prompt);
    given += 1;
    step = steps.next(past.right);
  }
  if (given !== answers.length) throw new Error("The state has more answers than the test asked.");
  return { kind: "done", assessed: step.value, levels: search.outcomes };
}
