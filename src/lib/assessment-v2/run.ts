// One run of the test over a state's inputs: the search procedure, fed one answer at a time.
import { seededShuffle } from "./rng";
import { lineRung } from "./rules";
import { assess, type Assessed } from "./root-cause";
import { Search, type Asking } from "./steps";
import type { TopicLine } from "./topic-line";
import type { LadderTopic, PlacementInput, ServedQuestion, TestQuestion } from "./types";

/** Topic id to its level id and topic. */
export type TopicIndex = ReadonlyMap<string, { levelId: string; topic: LadderTopic }>;

export class Run {
  readonly search: Search;
  /** The question to answer next; undefined once the test is finished. */
  question: ServedQuestion | undefined;
  /** What the finished test found. */
  assessed: Assessed | undefined;
  private readonly steps: Asking<Assessed>;
  private readonly servedIds = new Set<string>();
  private readonly servedPrompts = new Set<string>();
  /** Topic id to its questions in this test's seeded order, shuffled the first time the topic is asked. */
  private readonly orders = new Map<string, readonly TestQuestion[]>();

  constructor(
    private readonly input: PlacementInput,
    private readonly topics: TopicIndex,
    readonly line: TopicLine,
  ) {
    const { ladder, rules, grade } = input;
    this.search = new Search(ladder, rules, line);
    const firstLevel = rules.liveLevels?.lower ?? 1;
    const startRung = Math.min(ladder.length, Math.max(lineRung(rules), grade - rules.startOffset - firstLevel + 1));
    this.steps = assess(this.search, line, startRung);
    this.serve(this.steps.next());
  }

  /** Answers the question served and moves on to the next one. */
  feed(right: boolean): this {
    const served = this.question;
    if (!served) throw new Error("The test is finished.");
    this.servedIds.add(served.question.id);
    this.servedPrompts.add(served.question.prompt);
    this.serve(this.steps.next(right));
    return this;
  }

  private serve(step: IteratorResult<string, Assessed>) {
    if (step.done) {
      this.question = undefined;
      this.assessed = step.value;
      return;
    }
    const found = this.topics.get(step.value);
    if (!found) throw new Error(`Topic ${step.value} is not on the ladder.`);
    let order = this.orders.get(found.topic.id);
    if (!order) this.orders.set(found.topic.id, (order = seededShuffle(found.topic.questions, this.input.seed, found.topic.id)));
    const question = order.find(
      (q) => !this.servedIds.has(q.id) && !this.servedPrompts.has(q.prompt),
    );
    if (!question) throw new Error(`Topic ${found.topic.id} has no question left to serve.`);
    this.question = Object.freeze({ levelId: found.levelId, topicId: found.topic.id, question });
  }
}
