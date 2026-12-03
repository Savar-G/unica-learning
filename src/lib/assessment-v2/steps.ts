// The test written as one plain procedure. Each `yield` names the topic of the next question and gets back right or
// wrong. The driver in engine.ts replays the answers so far through it, so the procedure keeps no state of its own
// between calls.
import type { LadderLevel, LevelOutcome, PlacementRules, TopicCheckStep } from "./types";

/** Asks about topics (yields a topic id, receives right or wrong) and returns T. */
export type Asking<T> = Generator<string, T, boolean>;

/** A topic check, with its own fresh questions. */
export function* topicCheck(steps: readonly TopicCheckStep[], topicId: string): Asking<boolean> {
  let asked = 0;
  let right = 0;
  for (const step of steps) {
    let wrongInStep = 0;
    while (asked < step.questions) {
      const ok = yield topicId;
      asked += 1;
      if (ok) right += 1;
      else wrongInStep += 1;
      if (step.stopAtWrong !== undefined && wrongInStep >= step.stopAtWrong) return false;
    }
    if (right >= step.masteredAt) return true;
    if (right !== step.moreAt) return false;
  }
  return false;
}

export const keyTopicIds = (rung: LadderLevel) =>
  rung.groups.flatMap((group) => group.topics).filter((topic) => topic.key).map((topic) => topic.id);

/** One run of the search, over rungs numbered 1..ladder.length. */
export class Search {
  /** Rung number to passed or failed. */
  private readonly known = new Map<number, boolean>();
  readonly outcomes: LevelOutcome[] = [];

  constructor(
    private readonly ladder: readonly LadderLevel[],
    private readonly rules: PlacementRules,
  ) {}

  private record(rung: number, passed: boolean, by: LevelOutcome["by"]) {
    this.known.set(rung, passed);
    this.outcomes.push({ levelId: this.ladder[rung - 1].id, passed, by });
  }

  /** The quick probe: one question on each key topic; a single miss gets a fresh topic check that decides. */
  *probe(rung: number): Asking<boolean> {
    const before = this.known.get(rung);
    if (before !== undefined) return before;
    const missed: string[] = [];
    for (const topicId of keyTopicIds(this.ladder[rung - 1])) {
      if (yield topicId) continue;
      missed.push(topicId);
      if (missed.length >= this.rules.probeFailWrong) {
        this.record(rung, false, "probe");
        return false;
      }
    }
    const passed = missed.length === 0 || (yield* topicCheck(this.rules.topicCheck, missed[0]));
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
}

/** How far the search steps down from a failed start; the step below it then checks the one level skipped. */
const DESCENT = 2;
