// The test written as one plain procedure. Each `yield` names the topic of the next question and gets back right or
// wrong. The driver in engine.ts replays the answers so far through it, so the procedure keeps no state of its own
// between calls.
import type { TopicLine } from "./topic-line";
import type { LadderLevel, LevelOutcome, PlacementRules, TopicCheckStep } from "./types";

/** Asks about topics (yields a topic id, receives right or wrong) and returns T. */
export type Asking<T> = Generator<string, T, boolean>;

/** A check or probe result; null when the safety net stopped it before it started, so it has no result. */
export type Outcome = boolean | null;

/** Step 2 finds the working level, step 3 the start topic, step 4 the topics the start builds on. */
export type Step = 2 | 3 | 4;

/** One question asked: its topic, the step, and whether a probe asked it. */
export interface AskedQuestion {
  topicId: string;
  step: Step;
  inProbe: boolean;
}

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
  /** Topic id to the first answer ever given on it. */
  private readonly firsts = new Map<string, boolean>();
  /** Topic id to every answer given on it, in order. */
  private readonly all = new Map<string, boolean[]>();
  /** Topics with at least one wrong answer, in any step. */
  private readonly missed = new Set<string>();
  readonly outcomes: LevelOutcome[] = [];
  readonly asked: AskedQuestion[] = [];
  /** Rungs whose probe the safety net stopped, and topics whose check it stopped. */
  readonly stoppedRungs = new Set<number>();
  readonly stoppedTopics = new Set<string>();
  step: Step = 2;
  /** The step the safety net first stopped. */
  cut: Step | null = null;
  /** While true (step 2 going down from a failed start), the safety net stops nothing. */
  private exempt = false;
  private probing = false;

  constructor(
    private readonly ladder: readonly LadderLevel[],
    readonly rules: PlacementRules,
    private readonly line: TopicLine,
  ) {}

  record(rung: number, passed: boolean, by: LevelOutcome["by"]) {
    this.known.set(rung, passed);
    this.outcomes.push({ levelId: this.ladder[rung - 1].id, passed, by });
  }

  verdictOf(topicId: string): boolean | undefined {
    return this.verdicts.get(topicId);
  }

  /** The answers that count for the topic: since its last fresh check, or all of them. */
  answersOn(topicId: string): readonly boolean[] {
    return this.counted.get(topicId) ?? [];
  }

  /** Every answer given on the topic, in order, fresh checks included. */
  allAnswersOn(topicId: string): readonly boolean[] {
    return this.all.get(topicId) ?? [];
  }

  firstAnswerOn(topicId: string): boolean | undefined {
    return this.firsts.get(topicId);
  }

  /** True when any answer given on the topic, in any step, was wrong. */
  missedOn(topicId: string): boolean {
    return this.missed.has(topicId);
  }

  /**
   * The safety net: once `safetyNetQuestions` questions are asked, no new probe, check or extra question starts (one
   * already open finishes). Going down in step 2 is exempt. Notes the step it first stopped.
   */
  over(): boolean {
    if (this.exempt || this.asked.length < this.rules.safetyNetQuestions) return false;
    this.cut ??= this.step;
    return true;
  }

  /** Asks one question on the topic and counts its answer for the topic's next check. */
  *ask(topicId: string): Asking<boolean> {
    const right = yield topicId;
    this.asked.push({ topicId, step: this.step, inProbe: this.probing });
    if (!this.firsts.has(topicId)) this.firsts.set(topicId, right);
    this.all.set(topicId, [...this.allAnswersOn(topicId), right]);
    if (!right) this.missed.add(topicId);
    const answers = this.counted.get(topicId) ?? [];
    answers.push(right);
    this.counted.set(topicId, answers);
    return right;
  }

  /**
   * A topic check. Earlier answers on the topic count, and a topic already checked keeps its verdict, unless fresh. Null
   * when the safety net stops it.
   */
  *check(topicId: string, fresh = false): Asking<Outcome> {
    const before = this.verdicts.get(topicId);
    if (!fresh && before !== undefined) return before;
    if (this.over()) {
      this.stoppedTopics.add(topicId);
      return null;
    }
    const answers: boolean[] = fresh ? [] : (this.counted.get(topicId) ?? []);
    this.counted.set(topicId, answers);
    const mastered = yield* topicCheck(this.rules.topicCheck, answers, () => this.ask(topicId));
    this.verdicts.set(topicId, mastered);
    return mastered;
  }

  /**
   * The quick probe: one question on each key topic; fewer misses than `probeFailWrong` get a fresh topic check on
   * each missed topic, and all must pass. A key topic already checked is not asked: its verdict stands in for the
   * answer, and a single miss on it fails the level.
   */
  *probe(rung: number): Asking<Outcome> {
    const before = this.known.get(rung);
    if (before !== undefined) return before;
    if (this.over()) {
      this.stoppedRungs.add(rung);
      return null;
    }
    const missed: string[] = [];
    let knownFail = false;
    for (const topicId of this.line.keyIds(rung)) {
      const verdict = this.verdicts.get(topicId);
      if (verdict === false) knownFail = true;
      this.probing = true;
      const right = verdict ?? (yield* this.ask(topicId));
      this.probing = false;
      if (right) continue;
      missed.push(topicId);
      if (missed.length >= this.rules.probeFailWrong) {
        this.record(rung, false, "probe");
        return false;
      }
    }
    const passed = knownFail ? false : yield* this.recheck(missed);
    if (passed === null) {
      this.stoppedRungs.add(rung);
      return null;
    }
    this.record(rung, passed, "probe");
    return passed;
  }

  /** A fresh topic check on each missed key topic, in order: passes only when every one is mastered. */
  private *recheck(missed: readonly string[]): Asking<Outcome> {
    for (const topicId of missed) {
      const mastered = yield* this.check(topicId, true);
      if (mastered !== true) return mastered;
    }
    return true;
  }

  /**
   * Probes upward from `rung` until one fails; jumps after enough passes in a row. A failed jump probes the levels it
   * skipped, lowest first, and the first one not passed is the working level. Past the top gives top + 1. When the
   * safety net stops a probe, the lowest level not yet passed.
   */
  *climb(from: number, passesSoFar: number): Asking<number> {
    const top = this.ladder.length;
    const step = this.rules.fastClimbStep;
    let rung = from;
    let passes = passesSoFar;
    while (rung <= top) {
      const target = rung + step - 1;
      const jump = passes >= this.rules.fastClimbAfterPasses && target <= top && !this.failedIn(rung, target);
      const probed = jump ? target : rung;
      const passed = yield* this.probe(probed);
      if (passed) {
        if (jump) for (let skipped = rung; skipped < target; skipped++) this.record(skipped, true, "jump");
        passes += 1;
        rung = probed + 1;
        continue;
      }
      if (passed === null || !jump) return rung;
      for (let skipped = rung; skipped < target; skipped++) if ((yield* this.probe(skipped)) !== true) return skipped;
      return target;
    }
    return rung;
  }

  /** True when any rung from `low` to `high` already failed: a jump never passes over a failed rung. */
  private failedIn(low: number, high: number): boolean {
    for (let rung = low; rung <= high; rung++) if (this.known.get(rung) === false) return true;
    return false;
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

  /**
   * Step 2 of UNI-305: the working level's rung, or ladder.length + 1 when the top level passes. Going down always
   * finishes: the safety net never stops it. A start probe that the safety net stopped keeps the start level: only a
   * failed one goes down.
   */
  *workingRung(startRung: number): Asking<number> {
    const started = yield* this.probe(startRung);
    if (started === true) return yield* this.climb(startRung + 1, 1);
    if (started === null) return startRung;
    this.exempt = true;
    const rung = yield* this.descend(startRung);
    this.exempt = false;
    return rung;
  }
}

/** How far the search steps down from a failed start; the step below it then checks the one level skipped. */
const DESCENT = 2;
