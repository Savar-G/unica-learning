import type { TopicLine } from "./topic-line";
import type { LadderLevel, LevelOutcome, PlacementRules, TopicCheckStep } from "./types";

export type Asking<T> = Generator<string, T, boolean>;

export type Outcome = boolean | null;

export type Step = 2 | 3 | 4;

export interface AskedQuestion {
  topicId: string;
  step: Step;
  inProbe: boolean;
}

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

export class Search {
  private readonly known = new Map<number, boolean>();
  private readonly counted = new Map<string, boolean[]>();
  private readonly verdicts = new Map<string, boolean>();
  private readonly firsts = new Map<string, boolean>();
  private readonly all = new Map<string, boolean[]>();
  private readonly missed = new Set<string>();
  readonly outcomes: LevelOutcome[] = [];
  readonly asked: AskedQuestion[] = [];
  readonly stoppedRungs = new Set<number>();
  readonly stoppedTopics = new Set<string>();
  step: Step = 2;
  cut: Step | null = null;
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

  answersOn(topicId: string): readonly boolean[] {
    return this.counted.get(topicId) ?? [];
  }

  allAnswersOn(topicId: string): readonly boolean[] {
    return this.all.get(topicId) ?? [];
  }

  firstAnswerOn(topicId: string): boolean | undefined {
    return this.firsts.get(topicId);
  }

  missedOn(topicId: string): boolean {
    return this.missed.has(topicId);
  }

  over(): boolean {
    if (this.exempt || this.asked.length < this.rules.safetyNetQuestions) return false;
    this.cut ??= this.step;
    return true;
  }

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

  private *recheck(missed: readonly string[]): Asking<Outcome> {
    for (const topicId of missed) {
      const mastered = yield* this.check(topicId, true);
      if (mastered !== true) return mastered;
    }
    return true;
  }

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

  private failedIn(low: number, high: number): boolean {
    for (let rung = low; rung <= high; rung++) if (this.known.get(rung) === false) return true;
    return false;
  }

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

const DESCENT = 2;
