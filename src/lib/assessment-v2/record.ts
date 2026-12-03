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
  const rungOf = new Map(line.topics.map((topic, at) => [topic.id, line.rungOf(at)]));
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
    levels: search.outcomes,
    answers: answers.map((given) => ({ ...given, levelId: ladder[rungOf.get(given.topicId)! - 1].id })),
  };
}

/** One state per level. Levels above the highest one the test asked about, probed or tried to probe are not reached. */
function levelEvidence(ladder: Ladder, line: TopicLine, search: Search, rungOf: Map<string, number>): LevelEvidence[] {
  const askedSteps = new Map<number, Set<number>>();
  for (const { topicId, step } of search.asked) {
    const rung = rungOf.get(topicId)!;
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
  const out: TopicEvidence[] = [];
  for (const [at, topic] of line.topics.entries()) {
    const given = answers.filter((a) => a.topicId === topic.id).map((a) => a.right);
    if (given.length === 0) continue;
    const verdict = search.verdictOf(topic.id) ?? null;
    const inProbeOnly = search.asked.filter((q) => q.topicId === topic.id).every((q) => q.inProbe);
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
