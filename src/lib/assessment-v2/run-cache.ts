// Memory by identity, so a test of 40 answers costs 40 steps and not 40 replays, and many tests share one checked
// ladder. It changes no result: a remembered run is the run a full replay would build. Only deeply frozen values are
// remembered, so nothing remembered can change after; anything else (a state read back from JSON) is simply replayed.
import type { Run, TopicIndex } from "./run";
import { TopicLine } from "./topic-line";
import type { GivenAnswer, Ladder, PlacementRules, PlacementState } from "./types";

interface Prepared {
  topics: TopicIndex;
  line: TopicLine;
  /** The probe's number of key topics that every level of a sealed ladder was checked to have. */
  probeKeys?: number;
}

const ladders = new WeakMap<Ladder, Prepared>();
const sealedRules = new WeakSet<PlacementRules>();

function prepare(ladder: Ladder): Prepared {
  const line = new TopicLine(ladder);
  const topics = new Map<string, { levelId: string; topic: Ladder[number]["groups"][number]["topics"][number] }>();
  for (const rung of ladder) for (const group of rung.groups) for (const topic of group.topics) topics.set(topic.id, { levelId: rung.id, topic });
  return { topics, line };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** True for a ladder that `start` checked and froze. */
export const sealedLadder = (ladder: Ladder) => ladders.has(ladder);

/** For a sealed ladder, the probe's number of key topics its levels were checked to have. */
export const sealedProbeKeys = (ladder: Ladder) => ladders.get(ladder)?.probeKeys;

/**
 * Prepares a ladder (throwing on a bad builds-on link), freezes it and remembers it as sealed, with every level checked
 * to have `probeKeys` key topics.
 */
export function sealLadder(ladder: Ladder, probeKeys: number): Ladder {
  const ready = prepare(ladder);
  ladders.set(deepFreeze(ladder), { ...ready, probeKeys });
  return ladder;
}

/** Rules an earlier start froze are shared as they are; any other rules are copied and frozen. */
export function sealRules(rules: PlacementRules): PlacementRules {
  if (sealedRules.has(rules)) return rules;
  const copy = deepFreeze(structuredClone(rules));
  sealedRules.add(copy);
  return copy;
}

/** The topic index and topic line of a ladder: shared for a sealed ladder, built afresh for any other. */
export const prepared = (ladder: Ladder): Prepared => ladders.get(ladder) ?? prepare(ladder);

/**
 * The run of the latest state that `start`, `next`, `answer` or `result` met, if it can go on. One test taken answer by
 * answer meets each state in turn, so one slot is enough, and it holds nothing alive past the next test.
 */
let latest: { state: PlacementState; run: Run } | undefined;

/** The remembered run of this exact state, if any. */
export const liveRun = (state: PlacementState): Run | undefined => (latest?.state === state ? latest.run : undefined);

const frozenAnswers = (list: readonly GivenAnswer[]) => latest?.state.answers === list || (Object.isFrozen(list) && list.every(Object.isFrozen));

/** A frozen list of frozen answers: `past` (its answers reused when they are frozen) and then `given`. */
export function answerList(past: readonly GivenAnswer[], given?: GivenAnswer): GivenAnswer[] {
  const kept = frozenAnswers(past) ? past : past.map((a) => Object.freeze({ topicId: a.topicId, questionId: a.questionId, right: a.right }));
  return Object.freeze(given ? [...kept, Object.freeze({ ...given })] : [...kept]) as readonly GivenAnswer[] as GivenAnswer[];
}

export const remember = {
  /**
   * Remembers the run of a frozen state whose ladder and rules are sealed and whose answers are frozen, so it cannot
   * change. `made`: `answerList` made its answers.
   */
  set(state: PlacementState, run: Run, made = false) {
    if (Object.isFrozen(state) && ladders.has(state.ladder) && sealedRules.has(state.rules) && (made || frozenAnswers(state.answers))) {
      latest = { state, run };
    }
  },
  /** Takes the run of `state` to go on from, so no other answer to `state` can go on from it too. */
  claim(state: PlacementState, run: Run): boolean {
    if (liveRun(state) !== run) return false;
    latest = undefined;
    return true;
  },
};
