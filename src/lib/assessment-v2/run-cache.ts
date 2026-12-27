import type { Run, TopicIndex } from "./run";
import { TopicLine } from "./topic-line";
import type { GivenAnswer, Ladder, PlacementRules, PlacementState } from "./types";

interface Prepared {
  topics: TopicIndex;
  line: TopicLine;
  probeKeys?: number;
}

const ladders = new WeakMap<Ladder, Prepared>();
const shared = new WeakSet<Ladder>();
const sealedRules = new WeakSet<PlacementRules>();

function prepare(ladder: Ladder): Prepared {
  const line = new TopicLine(ladder);
  const topics = new Map<string, { levelId: string; topic: Ladder[number]["groups"][number]["topics"][number] }>();
  for (const rung of ladder) for (const group of rung.groups) for (const topic of group.topics) topics.set(topic.id, { levelId: rung.id, topic });
  return { topics, line };
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function shareLadder(ladder: Ladder): void {
  shared.add(deepFreeze(ladder));
}

export const frozenOrCopy = (ladder: Ladder): Ladder => (shared.has(ladder) ? ladder : structuredClone(ladder));

export const sealedLadder = (ladder: Ladder) => ladders.has(ladder);

export const sealedProbeKeys = (ladder: Ladder) => ladders.get(ladder)?.probeKeys;

export function sealLadder(ladder: Ladder, probeKeys: number): Ladder {
  const ready = prepare(ladder);
  ladders.set(deepFreeze(ladder), { ...ready, probeKeys });
  return ladder;
}

export function sealRules(rules: PlacementRules): PlacementRules {
  if (sealedRules.has(rules)) return rules;
  const copy = deepFreeze(structuredClone(rules));
  sealedRules.add(copy);
  return copy;
}

export const prepared = (ladder: Ladder): Prepared => ladders.get(ladder) ?? prepare(ladder);

let latest: { state: PlacementState; run: Run } | undefined;

export const liveRun = (state: PlacementState): Run | undefined => (latest?.state === state ? latest.run : undefined);

const frozenAnswers = (list: readonly GivenAnswer[]) => latest?.state.answers === list || (Object.isFrozen(list) && list.every(Object.isFrozen));

export function answerList(past: readonly GivenAnswer[], given?: GivenAnswer): GivenAnswer[] {
  const kept = frozenAnswers(past) ? past : past.map((a) => Object.freeze({ topicId: a.topicId, questionId: a.questionId, right: a.right }));
  return Object.freeze(given ? [...kept, Object.freeze({ ...given })] : [...kept]) as readonly GivenAnswer[] as GivenAnswer[];
}

export const remember = {
  set(state: PlacementState, run: Run, made = false) {
    if (Object.isFrozen(state) && ladders.has(state.ladder) && sealedRules.has(state.rules) && (made || frozenAnswers(state.answers))) {
      latest = { state, run };
    }
  },
  claim(state: PlacementState, run: Run): boolean {
    if (liveRun(state) !== run) return false;
    latest = undefined;
    return true;
  },
};
