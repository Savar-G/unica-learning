// The test written as one plain procedure. Each `yield` names the topic of the next question and gets back right or
// wrong. The driver in engine.ts replays the answers so far through it, so the procedure keeps no state of its own
// between calls.
import type { LadderLevel, LadderTopic, LevelOutcome, PlacementRules, TopicCheckStep } from "./types";

/** Asks about topics (yields a topic id, receives right or wrong) and returns T. */
export type Asking<T> = Generator<string, T, boolean>;

/**
 * A topic check over `answers`, the answers that already count for the topic. `ask` asks one more question and adds
 * its answer to `answers`.
 */
export function* topicCheck(
  steps: readonly TopicCheckStep[],
  answers: readonly boolean[],
  ask: () => Asking<boolean>,
): Asking<boolean> {
  let from = 0;
  for (const step of steps) {
    const wrongInStep = () => answers.slice(from, step.questions).filter((ok) => !ok).length;
    while (answers.length < step.questions && (step.stopAtWrong === undefined || wrongInStep() < step.stopAtWrong)) {
      yield* ask();
    }
    if (answers.length < step.questions) return false;
    const right = answers.slice(0, step.questions).filter(Boolean).length;
    if (right >= step.masteredAt) return true;
    if (right !== step.moreAt) return false;
    from = step.questions;
  }
  return false;
}

export const keyTopicIds = (rung: LadderLevel) =>
  rung.groups.flatMap((group) => group.topics).filter((topic) => topic.key).map((topic) => topic.id);

/** One run of the search, over rungs numbered 1..ladder.length. */
export class Search {
  /** Rung number to passed or failed. */
  private readonly known = new Map<number, boolean>();
  /** Topic id to the answers that count toward its next check. A fresh check starts a new list. */
  private readonly counted = new Map<string, boolean[]>();
  /** Topic id to the result of its topic check, once one has run. */
  private readonly verdicts = new Map<string, boolean>();
  readonly outcomes: LevelOutcome[] = [];

  constructor(
    private readonly ladder: readonly LadderLevel[],
    private readonly rules: PlacementRules,
  ) {}

  private record(rung: number, passed: boolean, by: LevelOutcome["by"]) {
    this.known.set(rung, passed);
    this.outcomes.push({ levelId: this.ladder[rung - 1].id, passed, by });
  }

  /** Asks one question on the topic and counts its answer for the topic's next check. */
  private *ask(topicId: string): Asking<boolean> {
    const right = yield topicId;
    const answers = this.counted.get(topicId) ?? [];
    answers.push(right);
    this.counted.set(topicId, answers);
    return right;
  }

  /** A topic check. Earlier answers on the topic count, and a topic already checked keeps its verdict, unless fresh. */
  *check(topicId: string, fresh = false): Asking<boolean> {
    const before = this.verdicts.get(topicId);
    if (!fresh && before !== undefined) return before;
    const answers: boolean[] = fresh ? [] : (this.counted.get(topicId) ?? []);
    this.counted.set(topicId, answers);
    const mastered = yield* topicCheck(this.rules.topicCheck, answers, () => this.ask(topicId));
    this.verdicts.set(topicId, mastered);
    return mastered;
  }

  /**
   * The quick probe: one question on each key topic; a single miss gets a fresh topic check that decides. A key topic
   * already checked is not asked: its verdict stands in for the answer, and a single miss on it fails the level.
   */
  *probe(rung: number): Asking<boolean> {
    const before = this.known.get(rung);
    if (before !== undefined) return before;
    const missed: string[] = [];
    let knownFail = false;
    for (const topicId of keyTopicIds(this.ladder[rung - 1])) {
      const verdict = this.verdicts.get(topicId);
      if (verdict === false) knownFail = true;
      if (verdict ?? (yield* this.ask(topicId))) continue;
      missed.push(topicId);
      if (missed.length >= this.rules.probeFailWrong) {
        this.record(rung, false, "probe");
        return false;
      }
    }
    const passed = missed.length === 0 || (!knownFail && (yield* this.check(missed[0], true)));
    this.record(rung, passed, "probe");
    return passed;
  }

  /** Probes upward from `rung` until one fails; jumps after enough passes in a row. Past the top gives top + 1. */
  *climb(from: number, passesSoFar: number): Asking<number> {
    const top = this.ladder.length;
    const step = this.rules.fastClimbStep;
    let rung = from;
    let passes = passesSoFar;
    while (rung <= top) {
      const target = rung + step - 1;
      const jump = passes >= this.rules.fastClimbAfterPasses && target <= top && this.known.get(target) !== false;
      const probed = jump ? target : rung;
      if (yield* this.probe(probed)) {
        if (jump) for (let skipped = rung; skipped < target; skipped++) this.record(skipped, true, "jump");
        passes += 1;
        rung = probed + 1;
        continue;
      }
      if (!jump) return rung;
      return (yield* this.probe(rung)) ? target : rung;
    }
    return rung;
  }

  /** Steps down two levels from a failed start, then halves the range below if that fails too. */
  *descend(from: number): Asking<number> {
    const low = Math.max(1, from - DESCENT);
    if (yield* this.probe(low)) {
      if (low + 1 === from) return from;
      return (yield* this.probe(low + 1)) ? from : low + 1;
    }
    let lo = 1;
    let failed = low;
    while (lo < failed) {
      const mid = Math.floor((lo + failed) / 2);
      if (yield* this.probe(mid)) lo = mid + 1;
      else failed = mid;
    }
    return failed;
  }

  /** Step 2 of UNI-305: the working level's rung, or ladder.length + 1 when the top level passes. */
  *workingRung(startRung: number): Asking<number> {
    if (yield* this.probe(startRung)) return yield* this.climb(startRung + 1, 1);
    return yield* this.descend(startRung);
  }

  /** The first topic that is not mastered, halving over `topicIds` (tested topics, the last one not mastered). */
  private *firstUnmastered(topicIds: readonly string[]): Asking<string> {
    let lo = 0;
    let hi = topicIds.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (yield* this.check(topicIds[mid])) lo = mid + 1;
      else hi = mid;
    }
    return topicIds[lo];
  }

  /** Checks the key topics in order; at the first not mastered, halves its group up to it. None: every key passed. */
  private *startTopic(rung: number): Asking<string | undefined> {
    for (const group of this.ladder[rung - 1].groups) {
      for (const [index, topic] of group.topics.entries()) {
        if (!topic.key || (yield* this.check(topic.id))) continue;
        const tested = group.topics.slice(0, index + 1).filter((t) => t.tested);
        return yield* this.firstUnmastered(tested.map((t) => t.id));
      }
    }
    return undefined;
  }

  /**
   * Steps 2 and 3 of UNI-305 so far: the working level and the start topic inside it. A working level whose key topics
   * are all mastered passes after all, and the climb goes on from the level above. Past the top gives no topic.
   */
  *place(startRung: number): Asking<{ rung: number; topicId?: string }> {
    let rung = yield* this.workingRung(startRung);
    while (rung <= this.ladder.length) {
      const found = yield* this.startTopic(rung);
      if (found !== undefined) return { rung, topicId: walkDownUntested(this.ladder[rung - 1], found) };
      this.record(rung, true, "key-topics");
      rung = yield* this.climb(rung + 1, 0);
    }
    return { rung };
  }
}

/** Moves the start down over untested topics right below it, never past the level's first topic. */
function walkDownUntested(rung: LadderLevel, topicId: string): string {
  const topics: LadderTopic[] = rung.groups.flatMap((group) => group.topics);
  let index = topics.findIndex((topic) => topic.id === topicId);
  while (index > 0 && !topics[index - 1].tested) index -= 1;
  return topics[index].id;
}

/** How far the search steps down from a failed start; the step below it then checks the one level skipped. */
const DESCENT = 2;
