// The full result record of UNI-305: status, start, gap topics, and what the test found about each level and topic.
import type { Assessed } from "./root-cause";
import type { Search } from "./steps";
import type { TopicLine } from "./topic-line";
import type {
  GapTopic,
  GivenAnswer,
  Ladder,
  LevelEvidence,
  LevelEvidenceState,
  PlacementResult,
  TopicEvidence,
  TopicEvidenceState,
} from "./types";

export function resultRecord(ladder: Ladder, line: TopicLine, search: Search, assessed: Assessed, answers: GivenAnswer[]): PlacementResult {
  const ref = (at: number) => ({ levelId: ladder[line.rungOf(at) - 1].id, topicId: line.id(at) });
  const rungOf = (topicId: string) => line.rungOf(line.index.get(topicId)!);
  const { start, gaps, rootCause } = assessed;
  const cutStep = search.cut;
  const status = cutStep === 2 || cutStep === 3 ? "early-sign" : start < line.end ? "placed" : "clear";
  const gapTopics = gaps.map(({ at, source }): GapTopic =>
    source === "hole" ? { ...ref(at), source } : { ...ref(at), source, explains: ref(start) },
  );
  return {
    rulesVersion: search.rules.version,
    status,
    start: start < line.end ? ref(start) : null,
    cutStep,
    rootCauseStatus: rootCause,
    gapTopics,
    levelEvidence: levelEvidence(ladder, line, search, rungOf),
    topicStates: topicStates(line, search, answers, ref),
    // A copy: the search's own list belongs to a run that may be remembered and asked for its result again.
    levels: search.outcomes.map((outcome) => ({ ...outcome })),
    answers: answers.map((given) => ({ ...given, levelId: ladder[rungOf(given.topicId) - 1].id })),
  };
}

/** One state per level. Levels above the highest one the test asked about, probed or tried to probe are not reached. */
function levelEvidence(ladder: Ladder, line: TopicLine, search: Search, rungOf: (topicId: string) => number): LevelEvidence[] {
  const askedSteps = new Map<number, Set<number>>();
  for (const { topicId, step } of search.asked) {
    const rung = rungOf(topicId);
    askedSteps.set(rung, (askedSteps.get(rung) ?? new Set()).add(step));
  }
  const rungOfLevel = new Map(ladder.map((level, i) => [level.id, i + 1]));
  const reached = Math.max(0, ...askedSteps.keys(), ...search.stoppedRungs, ...search.outcomes.map((o) => rungOfLevel.get(o.levelId)!));
  return ladder.map((level, i): LevelEvidence => {
    const rung = i + 1;
    const outcomes = search.outcomes.filter((o) => o.levelId === level.id);
    const keyVerdicts = line.keys(rung).map((at) => search.verdictOf(line.id(at)));
    const steps = askedSteps.get(rung);
    const state = ((): LevelEvidenceState => {
      if (outcomes.some((o) => o.by === "key-topics") || keyVerdicts.every((v) => v === true)) return "mastered";
      if (outcomes.some((o) => !o.passed) || keyVerdicts.includes(false)) return "not-passed";
      if (outcomes.some((o) => o.by === "probe")) return "checked";
      if (search.stoppedRungs.has(rung)) return "not-finished";
      if (steps && [...steps].some((step) => step !== 4)) return "checked";
      if (steps) return "not-assessed";
      return rung <= reached ? "not-asked" : "not-reached";
    })();
    return { levelId: level.id, state };
  });
}

function topicStates(
  line: TopicLine,
  search: Search,
  answers: GivenAnswer[],
  ref: (at: number) => { levelId: string; topicId: string },
): TopicEvidence[] {
  const givenOn = new Map<string, boolean[]>();
  for (const a of answers) {
    const list = givenOn.get(a.topicId);
    if (list) list.push(a.right);
    else givenOn.set(a.topicId, [a.right]);
  }
  const outsideProbe = new Set(search.asked.filter((q) => !q.inProbe).map((q) => q.topicId));
  const out: TopicEvidence[] = [];
  const asked = [...givenOn.keys()].map((id) => line.index.get(id)!).sort((a, b) => a - b);
  for (const at of asked) {
    const topic = line.topics[at];
    const given = givenOn.get(topic.id)!;
    const verdict = search.verdictOf(topic.id) ?? null;
    const inProbeOnly = !outsideProbe.has(topic.id);
    const state: TopicEvidenceState =
      verdict === true
        ? "passed-test-questions"
        : verdict === false
          ? "not-passed"
          : search.stoppedTopics.has(topic.id)
            ? "not-finished"
            : inProbeOnly
              ? "checked-in-probe"
              : "answered";
    out.push({ ...ref(at), state, answers: given, verdict });
  }
  return out;
}

/** The answers the test asked in one level, and how many of them were right. */
export interface LevelAnswerCount {
  correct: number;
  asked: number;
}

/**
 * Level id to its correct and asked counts, from the answers the result stored. A level with no answer has no entry.
 * Null when the result has no usable answer list (an older or damaged record), so a caller never shows made-up numbers.
 */
export function levelAnswerCounts(result: Pick<PlacementResult, "answers">): ReadonlyMap<string, LevelAnswerCount> | null {
  const stored: unknown = result.answers;
  if (!Array.isArray(stored)) return null;
  const answers: readonly unknown[] = stored;
  const counts = new Map<string, LevelAnswerCount>();
  for (const answer of answers) {
    if (typeof answer !== "object" || answer === null) return null;
    const { levelId, right } = answer as Record<string, unknown>;
    if (typeof levelId !== "string" || typeof right !== "boolean") return null;
    const count = counts.get(levelId) ?? { correct: 0, asked: 0 };
    counts.set(levelId, { correct: count.correct + (right ? 1 : 0), asked: count.asked + 1 });
  }
  return counts;
}
