// The public engine: start, next, answer, result. Pure: no database, network, clock or Math.random. The state holds
// the inputs and the answers given; the search in steps.ts runs over those answers. A state from `start` or `answer`
// is deeply frozen, and the run behind it is remembered by identity (run-cache.ts), so the next answer goes on from
// there instead of replaying every answer again. Any other state (one read back from JSON) is replayed in full, with
// the same result.
import { resultRecord } from "./record";
import { answerList, liveRun, prepared, remember, sealLadder, sealRules, sealedLadder, sealedProbeKeys } from "./run-cache";
import { validateRules } from "./rules";
import { Run } from "./run";
import { keyTopicIds } from "./steps";
import type { PlacementInput, PlacementResult, PlacementState, ServedQuestion } from "./types";

export function start(input: PlacementInput): PlacementState {
  if (input.ladder.length === 0) throw new Error("The ladder has no levels.");
  validateRules(input.rules);
  // A ladder an earlier start checked and froze is shared as it is: it cannot have changed. Sealing any other copy
  // throws on a builds-on link that is not to an earlier topic, or on more than two links.
  const shared = sealedLadder(input.ladder);
  if (sealedProbeKeys(input.ladder) !== input.rules.probeKeyTopics) checkKeys(input);
  const ladder = shared ? input.ladder : sealLadder(structuredClone(input.ladder), input.rules.probeKeyTopics);
  const rules = sealRules(input.rules);
  return Object.freeze({ grade: input.grade, ladder, rules, seed: input.seed, answers: answerList([]) });
}

export function next(state: PlacementState): ServedQuestion | "finished" {
  return runOf(state).question ?? "finished";
}

export function answer(state: PlacementState, question: ServedQuestion, right: boolean): PlacementState {
  const run = runOf(state);
  const served = run.question;
  if (!served) throw new Error("The test is finished.");
  if (!sameQuestion(served, { levelId: question.levelId, topicId: question.topicId, questionId: question.question.id })) {
    throw new Error(`Question ${question.question.id} is not the question served (${served.question.id}).`);
  }
  const after = Object.freeze({ ...state, answers: answerList(state.answers, { topicId: served.topicId, questionId: served.question.id, right }) });
  // Go on from this run only once: another answer to the same state replays it. A run that cannot go on (no question
  // left) is not remembered, so the replay of `after` meets the same problem and throws there.
  if (remember.claim(state, run)) {
    try {
      remember.set(after, run.feed(right), true);
    } catch {
      // Thrown again by the replay of `after`.
    }
  }
  return after;
}

export function result(state: PlacementState): PlacementResult {
  const run = runOf(state);
  if (run.question || !run.assessed) throw new Error("The test is not finished.");
  return resultRecord(state.ladder, run.line, run.search, run.assessed, state.answers);
}

/** The run behind a state: remembered, or replayed from the start over every answer. */
function runOf(state: PlacementState): Run {
  const live = liveRun(state);
  if (live) return live;
  const { topics, line } = prepared(state.ladder);
  const run = new Run(state, topics, line);
  for (const [i, past] of state.answers.entries()) {
    if (!run.question) throw new Error("The state has more answers than the test asked.");
    if (!sameQuestion(run.question, past) || typeof past.right !== "boolean") {
      throw new Error(`Answer ${i + 1} does not match the question served.`);
    }
    run.feed(past.right);
  }
  remember.set(state, run);
  return run;
}

/**
 * True when an answer names the question served: its topic and question, and its level when it names one (a saved answer
 * holds no level; a served question and a recorded answer do). One check for live answers and replayed ones.
 */
function sameQuestion(served: ServedQuestion, given: { levelId?: unknown; topicId: unknown; questionId: unknown }): boolean {
  return (
    given.topicId === served.topicId &&
    given.questionId === served.question.id &&
    (given.levelId === undefined || given.levelId === served.levelId)
  );
}

function checkKeys({ ladder, rules }: PlacementInput) {
  for (const rung of ladder) {
    const keys = keyTopicIds(rung).length;
    if (keys !== rules.probeKeyTopics) {
      throw new Error(`Level ${rung.id} has ${keys} key topics; the probe needs ${rules.probeKeyTopics}.`);
    }
    const untestedKey = rung.groups.flatMap((group) => group.topics).find((topic) => topic.key && !topic.tested);
    if (untestedKey) throw new Error(`Level ${rung.id} has an untested key topic, ${untestedKey.id}.`);
  }
}
