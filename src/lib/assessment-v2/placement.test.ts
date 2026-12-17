import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLACEMENT_RULES,
  answer,
  levelAnswerCounts,
  next,
  result,
  start,
  type Ladder,
  type PlacementRules,
  type PlacementState,
  type ServedQuestion,
} from "@/lib/assessment-v2";

// An invented ladder: 12 levels "lv1".."lv12", two groups of three topics each, key topics a1, b1 and b3.
const LEVELS = 12;
// The most questions one topic can take: the probe, its fresh check (7), and the hole rule's second, fresh check (7).
const MOST_ON_ONE_TOPIC = 15;
const QUESTIONS_PER_TOPIC = MOST_ON_ONE_TOPIC + 1;
// On a 12-level ladder: going down from the start takes at most 6 probes of 10 questions, and the safety net (40) lets
// no new check start after it; before 40, an open check ends by question 46.
const MOST_QUESTIONS = 60;
const KEY_TOPICS = ["a1", "b1", "b3"];

function inventedLadder(levels = LEVELS): Ladder {
  return Array.from({ length: levels }, (_, i) => {
    const id = `lv${i + 1}`;
    const group = (name: string) => ({
      id: `${id}.${name}`,
      topics: [1, 2, 3].map((n) => {
        const topicId = `${id}.${name}${n}`;
        return {
          id: topicId,
          key: KEY_TOPICS.includes(`${name}${n}`),
          tested: true,
          buildsOn: [],
          questions: Array.from({ length: QUESTIONS_PER_TOPIC }, (_, q) => ({ id: `${topicId}.q${q}`, prompt: `${topicId} prompt ${q}` })),
        };
      }),
    });
    return { id, name: String(i + 1), groups: [group("a"), group("b")] };
  });
}

const rungOf = (question: ServedQuestion) => Number(question.levelId.slice(2));
const keyIndexOf = (question: ServedQuestion) => KEY_TOPICS.indexOf(question.topicId.split(".")[1]);

type Child = (question: ServedQuestion, asked: ServedQuestion[]) => boolean;

/** A child who knows every level up to `knows` and nothing above it. */
const knowsUpTo = (knows: number): Child => (question) => rungOf(question) <= knows;

function begin(grade: number, seed = 7, ladder = inventedLadder(), rules: PlacementRules = DEFAULT_PLACEMENT_RULES) {
  return start({ grade, ladder, rules, seed });
}

function takeTest(state: PlacementState, child: Child, { roundTrip = false } = {}) {
  const asked: ServedQuestion[] = [];
  for (let step = next(state); step !== "finished"; step = next(state)) {
    if (asked.length >= MOST_QUESTIONS) throw new Error("the test never finished");
    const right = child(step, asked);
    asked.push(step);
    state = answer(state, step, right);
    if (roundTrip) state = JSON.parse(JSON.stringify(state)) as PlacementState;
  }
  return { state, asked, outcome: result(state) };
}

const probedRungs = (outcome: ReturnType<typeof result>) =>
  outcome.levels.filter((level) => level.by === "probe").map((level) => Number(level.levelId.slice(2)));

function workingRung(outcome: ReturnType<typeof result>) {
  return outcome.start ? Number(outcome.start.levelId.slice(2)) : "clear";
}

/** How a scripted topic is answered: always the same, or by how many times the topic was asked before. */
type TopicAnswers = boolean | ((askedBefore: number) => boolean);

/** Answers the listed topics by their script and every other topic by `otherwise`. */
const withTopics = (topics: Record<string, TopicAnswers>, otherwise: Child): Child => (question, asked) => {
  const script = topics[question.topicId];
  if (script === undefined) return otherwise(question, asked);
  return typeof script === "boolean" ? script : script(asked.filter((q) => q.topicId === question.topicId).length);
};

/** Right on the first `n` questions on a topic, wrong after. */
const rightFor = (n: number) => (askedBefore: number) => askedBefore < n;
/** Wrong on the first `n` questions on a topic, right after. */
const wrongFor = (n: number) => (askedBefore: number) => askedBefore >= n;

const holesOf = (outcome: ReturnType<typeof result>) =>
  outcome.gapTopics.filter((gap) => gap.source === "hole").map((gap) => gap.topicId);
const topicOf = (outcome: ReturnType<typeof result>, topicId: string) => outcome.topicStates.find((t) => t.topicId === topicId);
const timesAsked = (asked: ServedQuestion[], topicId: string) => asked.filter((q) => q.topicId === topicId).length;
const mostOnOneTopic = (asked: ServedQuestion[]) => Math.max(0, ...asked.map((q) => timesAsked(asked, q.topicId)));

describe("start", () => {
  it("has the spec rules as versioned data", () => {
    expect(DEFAULT_PLACEMENT_RULES).toEqual({
      version: expect.stringMatching(/\S/),
      startOffset: 1,
      probeKeyTopics: 3,
      probeFailWrong: 2,
      fastClimbAfterPasses: 2,
      fastClimbStep: 2,
      topicCheck: [
        { questions: 3, masteredAt: 3, moreAt: 2, stopAtWrong: 2 },
        { questions: 5, masteredAt: 4, moreAt: 3 },
        { questions: 7, masteredAt: 5 },
      ],
      holeMaxSize: 2,
      maxGapSlots: 2,
      confirmStreak: 5,
      maxConfirmSteps: 2,
      safetyNetQuestions: 40,
    });
  });

  it.each([
    [5, 4],
    [3, 2],
    [1, 1],
    [0, 1],
    [20, 12],
  ])("grade %i probes level %i first, on its first key topic", (grade, rung) => {
    const first = next(begin(grade));
    expect(first).not.toBe("finished");
    expect(rungOf(first as ServedQuestion)).toBe(rung);
    expect(keyIndexOf(first as ServedQuestion)).toBe(0);
  });

  it("refuses a level without exactly the probe's number of key topics", () => {
    const ladder = inventedLadder();
    ladder[3].groups[1].topics[2].key = false;
    expect(() => begin(5, 7, ladder)).toThrow(/key topics/);
  });

  it.each([
    ["a topic id in two levels", (ladder: Ladder) => { ladder[5].groups[0].topics[1].id = ladder[2].groups[0].topics[1].id; }, /Topic id lv3\.a2 is on the ladder twice/],
    ["a topic id twice in one level", (ladder: Ladder) => { ladder[2].groups[1].topics[1].id = ladder[2].groups[0].topics[1].id; }, /Topic id lv3\.a2 is on the ladder twice/],
    ["a level id twice", (ladder: Ladder) => { ladder[6].id = ladder[2].id; }, /Level id lv3 is on the ladder twice/],
  ])("refuses %s", (_case, change, problem) => {
    const ladder = inventedLadder();
    change(ladder);
    expect(() => begin(5, 7, ladder)).toThrow(problem);
  });

  it("refuses an empty ladder", () => {
    expect(() => begin(5, 7, [])).toThrow(/ladder/);
  });

  it("keeps its own copy of the ladder", () => {
    const ladder = inventedLadder();
    const state = begin(5, 7, ladder);
    ladder[3].groups[0].topics[0].questions = [];
    expect(next(state)).not.toBe("finished");
  });
});

describe("answer", () => {
  it("takes right or wrong for the question served and returns a new state", () => {
    const state = begin(5);
    const question = next(state) as ServedQuestion;
    const after = answer(state, question, true);
    expect(after.answers).toEqual([{ topicId: question.topicId, questionId: question.question.id, right: true }]);
    expect(state.answers).toEqual([]);
  });

  it("refuses an answer to a question that is not the one served", () => {
    const state = begin(5);
    const question = next(state) as ServedQuestion;
    const other = { ...question, question: { id: "other", prompt: "other" } };
    expect(() => answer(state, other, true)).toThrow(/not the question served/);
  });

  it.each([
    ["level", (q: ServedQuestion) => ({ ...q, levelId: "lv1" })],
    ["topic", (q: ServedQuestion) => ({ ...q, topicId: "lv1.a1" })],
    ["question", (q: ServedQuestion) => ({ ...q, question: { ...q.question, id: "lv1.a1.q0" } })],
  ])("refuses an answer that names another %s than the question served", (_, tamper) => {
    const state = begin(5);
    expect(() => answer(state, tamper(next(state) as ServedQuestion), true)).toThrow(/not the question served/);
  });

  it.each([
    ["level", (a: Record<string, unknown>, q: ServedQuestion) => ({ ...a, levelId: q.levelId === "lv1" ? "lv2" : "lv1" })],
    ["topic", (a: Record<string, unknown>, q: ServedQuestion) => ({ ...a, topicId: q.topicId === "lv1.a1" ? "lv1.a2" : "lv1.a1" })],
    ["question", (a: Record<string, unknown>) => ({ ...a, questionId: "lv1.a1.q0" })],
    ["answer value", (a: Record<string, unknown>) => ({ ...a, right: "yes" })],
  ])("refuses a saved state whose answer names another %s than the question served", (_, tamper) => {
    const { state, asked } = takeTest(begin(5), knowsUpTo(4));
    const saved = JSON.parse(JSON.stringify(state)) as PlacementState;
    for (const at of [0, 4, asked.length - 1]) {
      const tampered = structuredClone(saved);
      tampered.answers[at] = tamper(tampered.answers[at] as unknown as Record<string, unknown>, asked[at]) as unknown as PlacementState["answers"][number];
      expect(() => result(tampered)).toThrow(`Answer ${at + 1} does not match the question served.`);
    }
    const named = structuredClone(saved);
    named.answers = named.answers.map((a, i) => ({ ...a, levelId: asked[i].levelId }));
    expect(result(named)).toEqual(result(saved));
  });

  it("refuses an answer after the test is finished", () => {
    const { state } = takeTest(begin(5), knowsUpTo(4));
    const question = { levelId: "lv1", topicId: "lv1.a1", question: { id: "lv1.a1.q0", prompt: "" } };
    expect(() => answer(state, question, true)).toThrow(/finished/);
  });
});

describe("rules", () => {
  it.each([
    ["fastClimbStep", 0],
    ["fastClimbStep", -1],
    ["fastClimbStep", 1.5],
    ["fastClimbAfterPasses", -1],
    ["probeFailWrong", 0],
    ["safetyNetQuestions", 0],
    ["confirmStreak", 0],
    ["maxConfirmSteps", -1],
    ["holeMaxSize", 0.5],
    ["maxGapSlots", Number.NaN],
    ["startOffset", "1"],
  ])("refuses %s = %s", (field, value) => {
    const rules = { ...DEFAULT_PLACEMENT_RULES, [field]: value } as PlacementRules;
    expect(() => begin(5, 7, inventedLadder(), rules)).toThrow(`Rule ${field} must be a whole number`);
  });

  it.each([
    ["null", null],
    ["an array", [3, "topic-check"]],
    ["a fractional level", { level: 2.5, crossing: "topic-check" }],
    ["a missing level", { crossing: "topic-check" }],
    ["an unknown crossing", { level: 3, crossing: "skip" }],
    ["a missing crossing", { level: 3 }],
  ])("refuses a lower line with %s before the first question", (_case, lowerLine) => {
    const rules = { ...DEFAULT_PLACEMENT_RULES, lowerLine } as PlacementRules;
    expect(() => begin(3, 7, inventedLadder(), rules)).toThrow("Rule lowerLine needs a level and a known crossing.");
  });

  it.each([
    ["fastClimbStep", 1],
    ["fastClimbAfterPasses", 0],
    ["probeFailWrong", 1],
    ["maxConfirmSteps", 0],
    ["holeMaxSize", 0],
    ["maxGapSlots", 0],
  ])("accepts %s = %s and finishes", (field, value) => {
    const rules = { ...DEFAULT_PLACEMENT_RULES, [field]: value } as PlacementRules;
    expect(takeTest(begin(5, 7, inventedLadder(), rules), knowsUpTo(7)).outcome.start).not.toBeUndefined();
  });
});

describe("result", () => {
  it("refuses a test that is not finished", () => {
    expect(() => result(begin(5))).toThrow(/not finished/);
  });
});

/** Answers each question by the rule for its key-topic slot on one rung; everything else by `otherwise`. */
function probeChild(rung: number, onKeys: boolean[], otherwise: Child, checkAnswers: boolean[] = []): Child {
  return (question, asked) => {
    if (rungOf(question) !== rung) return otherwise(question, asked);
    const onRung = asked.filter((q) => rungOf(q) === rung).length;
    const entry = onRung < onKeys.length ? onKeys[onRung] : checkAnswers[onRung - onKeys.length];
    return entry !== undefined ? entry : otherwise(question, asked);
  };
}

describe("quick probe", () => {
  it("passes a level when all three key topics are right", () => {
    const { asked, outcome } = takeTest(begin(5), knowsUpTo(4));
    expect(asked.slice(0, 3).map((q) => [rungOf(q), keyIndexOf(q)])).toEqual([[4, 0], [4, 1], [4, 2]]);
    expect(outcome.levels[0]).toEqual({ levelId: "lv4", passed: true, by: "probe" });
  });

  it("fails a level at the second wrong answer without asking the third key topic", () => {
    const { asked, outcome } = takeTest(begin(5), probeChild(4, [false, false], knowsUpTo(3)));
    expect(asked.slice(0, 2).map(rungOf)).toEqual([4, 4]);
    expect(rungOf(asked[2])).toBe(2);
    expect(outcome.levels[0]).toEqual({ levelId: "lv4", passed: false, by: "probe" });
  });

  it("gives one missed key topic a fresh topic check that decides the level", () => {
    const { asked, outcome } = takeTest(begin(5), probeChild(4, [true, false, true], knowsUpTo(3), [true, true, true]));
    const check = asked.slice(3, 6);
    expect(check.map((q) => q.topicId)).toEqual(["lv4.b1", "lv4.b1", "lv4.b1"]);
    expect(check.map((q) => q.question.id)).not.toContain(asked[1].question.id);
    expect(rungOf(asked[6])).toBe(5);
    expect(outcome.levels[0]).toEqual({ levelId: "lv4", passed: true, by: "probe" });
  });

  it("fails the level when that topic check is not mastered", () => {
    const { outcome } = takeTest(begin(5), probeChild(4, [false, true, true], knowsUpTo(9), [false, false]));
    expect(outcome.levels[0]).toEqual({ levelId: "lv4", passed: false, by: "probe" });
  });

  it.each([
    ["both checks mastered", [true, true, true, true, true, true], true],
    ["the second missed topic not mastered", [true, true, true, false, false], false],
    ["the first missed topic not mastered", [false, false], false],
  ])("with probeFailWrong 3, two misses each get a fresh check: %s", (_name, checkAnswers, passed) => {
    const rules = { ...DEFAULT_PLACEMENT_RULES, probeFailWrong: 3 };
    const { asked, outcome } = takeTest(begin(5, 7, inventedLadder(), rules), probeChild(4, [false, false, true], knowsUpTo(3), checkAnswers));
    expect(outcome.levels[0]).toEqual({ levelId: "lv4", passed, by: "probe" });
    if (passed) expect(asked.slice(3, 9).map((q) => q.topicId)).toEqual([...Array(3).fill("lv4.a1"), ...Array(3).fill("lv4.b1")]);
  });
});

describe("topic check", () => {
  // The check follows a probe of level 4 with the first key topic missed; it decides that level.
  it.each([
    ["3/3", [true, true, true], 3, true],
    ["2 wrong among the first 3", [false, false], 2, false],
    ["2 wrong among the first 3, late", [true, false, false], 3, false],
    ["4/5", [true, false, true, true, true], 5, true],
    ["2/5", [true, false, true, false, false], 5, false],
    ["5/7 after 3/5", [false, true, true, false, true, true, true], 7, true],
    ["4/7 after 3/5", [false, true, true, true, false, true, false], 7, false],
  ])("%s", (_name, checkAnswers, questions, mastered) => {
    const child = probeChild(4, [false, true, true], knowsUpTo(3), checkAnswers);
    const { asked, outcome } = takeTest(begin(5), child);
    expect(asked.slice(3).filter((q) => q.topicId === "lv4.a1")).toHaveLength(questions);
    expect(outcome.levels[0]).toEqual({ levelId: "lv4", passed: mastered, by: "probe" });
  });
});

describe("working level", () => {
  it("on-track child: start passes, next level fails", () => {
    const outcome = takeTest(begin(5), knowsUpTo(4)).outcome;
    expect(probedRungs(outcome)).toEqual([4, 5]);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a1" });
  });

  it("child far ahead climbs two levels at a time after two passes, counting skipped levels as passed", () => {
    const outcome = takeTest(begin(3), knowsUpTo(10)).outcome;
    expect(probedRungs(outcome)).toEqual([2, 3, 5, 7, 9, 11, 10]);
    expect(outcome.levels.filter((l) => l.by === "jump").map((l) => [l.levelId, l.passed])).toEqual([
      ["lv4", true],
      ["lv6", true],
      ["lv8", true],
    ]);
    expect(workingRung(outcome)).toBe(11);
  });

  it("a failed jump probes the skipped level, which becomes the working level when it fails", () => {
    const outcome = takeTest(begin(3), knowsUpTo(9)).outcome;
    expect(probedRungs(outcome)).toEqual([2, 3, 5, 7, 9, 11, 10]);
    expect(workingRung(outcome)).toBe(10);
  });

  it.each([
    [4, [2, 3, 6, 4, 5], 5],
    [5, [2, 3, 6, 4, 5], 6],
  ])("a failed three-level jump probes each skipped level, lowest first (knows %i)", (knows, probes, working) => {
    const outcome = takeTest(begin(3, 7, inventedLadder(), { ...DEFAULT_PLACEMENT_RULES, fastClimbStep: 3 }), knowsUpTo(knows)).outcome;
    expect(probedRungs(outcome)).toEqual(probes);
    expect(workingRung(outcome)).toBe(working);
  });

  it("never jumps over a level that already failed its probe", () => {
    // Level 10 fails going down; level 5 fails its probe, then its key topics are mastered, so the climb restarts at 6.
    // After 6, 7 and a jump to 9, a jump to 11 would pass over the failed level 10.
    const child = withTopics({ "lv5.a1": wrongFor(1), "lv5.b1": wrongFor(1) }, (q) => ![10, 12].includes(rungOf(q)));
    const outcome = takeTest(begin(13), child).outcome;
    expect(probedRungs(outcome)).toEqual([12, 10, 5, 3, 4, 6, 7, 9]);
    expect(outcome.levels).not.toContainEqual({ levelId: "lv10", passed: true, by: "jump" });
    expect(workingRung(outcome)).toBe(10);
  });

  it("child far behind steps down two levels, then halves", () => {
    const outcome = takeTest(begin(9), knowsUpTo(1)).outcome;
    expect(probedRungs(outcome)).toEqual([8, 6, 3, 2, 1]);
    expect(workingRung(outcome)).toBe(2);
  });

  it("a child who knows nothing works at level 1", () => {
    const outcome = takeTest(begin(9), knowsUpTo(0)).outcome;
    expect(workingRung(outcome)).toBe(1);
    expect(outcome.start).toEqual({ levelId: "lv1", topicId: "lv1.a1" });
  });

  it.each([
    [6, [8, 6, 7], 7],
    [7, [8, 6, 7], 8],
  ])("after a passed step down, only the skipped level is probed (knows %i)", (knows, probes, working) => {
    const outcome = takeTest(begin(9), knowsUpTo(knows)).outcome;
    expect(probedRungs(outcome)).toEqual(probes);
    expect(workingRung(outcome)).toBe(working);
  });

  it("Grade 3 child starts at level 2", () => {
    const outcome = takeTest(begin(3), knowsUpTo(2)).outcome;
    expect(probedRungs(outcome)).toEqual([2, 3]);
    expect(workingRung(outcome)).toBe(3);
  });

  it("a child who passes the top level clears the ladder", () => {
    const outcome = takeTest(begin(9), knowsUpTo(LEVELS)).outcome;
    expect(outcome.status).toBe("clear");
    expect(outcome.rulesVersion).toBe(DEFAULT_PLACEMENT_RULES.version);
  });

  it.each([2, 3, 4])("finds the first level a threshold child does not know, from every grade, with jumps of %i levels", (fastClimbStep) => {
    const rules = { ...DEFAULT_PLACEMENT_RULES, fastClimbStep };
    for (let grade = 0; grade <= 9; grade++) {
      for (let knows = 0; knows <= LEVELS; knows++) {
        const working = workingRung(takeTest(begin(grade, 7, inventedLadder(), rules), knowsUpTo(knows)).outcome);
        expect(working, `grade ${grade}, knows ${knows}`).toBe(knows === LEVELS ? "clear" : knows + 1);
      }
    }
  });
});

describe("determinism and plain data", () => {
  const noisyChild = (seed: number): Child => (question) => (seed + question.question.id.length * 31 + rungOf(question) * 7) % 5 !== 0;

  it("gives the same questions and result for the same start and answers", () => {
    const one = takeTest(begin(6, 42), noisyChild(3));
    const two = takeTest(begin(6, 42), noisyChild(3));
    expect(two.asked).toEqual(one.asked);
    expect(two.outcome).toEqual(one.outcome);
  });

  it("serves the questions in a different order for another seed", () => {
    const ids = (seed: number) => takeTest(begin(6, seed), knowsUpTo(5)).asked.map((q) => q.question.id);
    expect(ids(2)).not.toEqual(ids(1));
  });

  it("round-trips the state through JSON at every step", () => {
    const plain = takeTest(begin(6, 42), noisyChild(3));
    const roundTripped = takeTest(begin(6, 42), noisyChild(3), { roundTrip: true });
    expect(roundTripped.outcome).toEqual(plain.outcome);
    expect(JSON.parse(JSON.stringify(plain.state))).toEqual(plain.state);
  });

  it("returns frozen states, so a state can never change after it is made", () => {
    const state = begin(6, 42);
    const served = next(state) as ServedQuestion;
    const after = answer(state, served, true);
    for (const value of [state, after, state.ladder[2].groups[0].topics[0], state.rules.topicCheck[0], after.answers, after.answers[0], served]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    expect(() => after.answers.push(after.answers[0])).toThrow(TypeError);
  });

  it("gives each result its own copy, so changing one changes no later result", () => {
    const { state } = takeTest(begin(6, 42), noisyChild(3));
    const replayed = () => result(JSON.parse(JSON.stringify(state)) as PlacementState);
    const first = result(state);
    first.levels.splice(0);
    first.answers.splice(0);
    first.gapTopics.splice(0);
    first.levelEvidence.splice(0);
    first.topicStates.splice(0);
    const second = result(state);
    for (const list of [second.levels, second.answers, second.gapTopics, second.levelEvidence, second.topicStates] as object[][]) {
      for (const entry of list) Object.assign(entry, { levelId: "changed", answers: [], right: null, passed: null });
    }
    if (second.start) second.start.topicId = "changed";
    expect(result(state)).toEqual(replayed());
    expect(result(state).levels.length).toBeGreaterThan(0);
  });

  it("answers the same state two ways, each as a replay of its own answers would", () => {
    const fromJson = (state: PlacementState) => JSON.parse(JSON.stringify(state)) as PlacementState;
    let state = begin(6, 42);
    for (let i = 0; i < 5; i++) state = answer(state, next(state) as ServedQuestion, i !== 2);
    const served = next(state) as ServedQuestion;
    const right = takeTest(answer(state, served, true), noisyChild(1));
    const wrong = takeTest(answer(state, served, false), noisyChild(2));
    expect(next(state)).toEqual(served);
    expect(right.outcome).toEqual(result(fromJson(right.state)));
    expect(wrong.outcome).toEqual(result(fromJson(wrong.state)));
    expect(right.state.answers[5].right).toBe(true);
    expect(wrong.state.answers[5].right).toBe(false);
  });

  it("shares a ladder an earlier start checked, and still checks it against the rules", () => {
    const first = begin(6, 42);
    expect(begin(3, 1, first.ladder).ladder).toBe(first.ladder);
    expect(() => begin(3, 1, first.ladder, { ...DEFAULT_PLACEMENT_RULES, probeKeyTopics: 2 })).toThrow(/key topics/);
    const shared = takeTest(begin(6, 42, first.ladder), noisyChild(3));
    expect(shared.outcome).toEqual(takeTest(begin(6, 42), noisyChild(3)).outcome);
  });
});

describe("invariants for any child", () => {
  it("serves no question twice, probes no level twice, and descends with at most 6 probes", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), fc.integer(), fc.array(fc.boolean(), { minLength: 1, maxLength: 60 }), (grade, seed, script) => {
        const child: Child = (_question, asked) => script[asked.length % script.length];
        const { asked, outcome } = takeTest(begin(grade, seed), child);
        expect(new Set(asked.map((q) => q.question.id)).size).toBe(asked.length);
        expect(new Set(asked.map((q) => q.question.prompt)).size).toBe(asked.length);
        const probed = outcome.levels.filter((l) => l.by !== "key-topics").map((l) => l.levelId);
        expect(new Set(probed).size).toBe(probed.length);
        const startRung = Math.min(LEVELS, Math.max(1, grade - 1));
        // Step 2's probes: those before any working level passes on its key topics.
        const firstReclimb = outcome.levels.findIndex((l) => l.by === "key-topics");
        const rungs = probedRungs({ ...outcome, levels: firstReclimb < 0 ? outcome.levels : outcome.levels.slice(0, firstReclimb) });
        if (rungs[0] === startRung && !outcome.levels[0].passed) expect(rungs.length).toBeLessThanOrEqual(6);
        // A start in a failed level sits just above a passed one (or level 1). A start in a passed level, which the
        // boundary check or the confirm rule moved down, sits just below a failed one (or is in the top level).
        const placed = workingRung(outcome);
        const result = new Map(outcome.levels.map((l) => [Number(l.levelId.slice(2)), l.passed]));
        // A start the safety net decided need not sit next to a level result.
        if (outcome.status === "early-sign") return;
        if (placed === "clear") expect(result.get(LEVELS)).toBe(true);
        else if (result.get(placed) === false) {
          if (placed > 1) expect(result.get(placed - 1)).toBe(true);
        } else if (placed < LEVELS) expect(result.get(placed + 1)).toBe(false);
        expect(mostOnOneTopic(asked)).toBeLessThanOrEqual(MOST_ON_ONE_TOPIC);
      }),
      { seed: 305, numRuns: 300 },
    );
  });
});

// A second invented ladder for the start topic: 12 levels, groups a, b and c of four topics each; the third topic of
// each group (a3, b3, c3) is its key topic. `untested` lists topic ids marked tested: false; `links` gives a topic's
// builds-on topics.
function groupedLadder(untested: string[] = [], links: Record<string, string[]> = {}): Ladder {
  return Array.from({ length: LEVELS }, (_, i) => {
    const id = `lv${i + 1}`;
    return {
      id,
      name: String(i + 1),
      groups: ["a", "b", "c"].map((name) => ({
        id: `${id}.${name}`,
        topics: [1, 2, 3, 4].map((n) => {
          const topicId = `${id}.${name}${n}`;
          return {
            id: topicId,
            key: n === 3,
            tested: !untested.includes(topicId),
            buildsOn: links[topicId] ?? [],
            questions: Array.from({ length: QUESTIONS_PER_TOPIC }, (_, q) => ({ id: `${topicId}.q${q}`, prompt: `${topicId} prompt ${q}` })),
          };
        }),
      })),
    };
  });
}

const TOPIC_ORDER = ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4", "c1", "c2", "c3", "c4"];
const topicIndexOf = (question: ServedQuestion) => TOPIC_ORDER.indexOf(question.topicId.split(".")[1]);

/** A child who knows every level below `rung`, the topics of `rung` before `frontier`, and nothing after. */
const frontierChild = (rung: number, frontier: string): Child => (question) =>
  rungOf(question) < rung || (rungOf(question) === rung && topicIndexOf(question) < TOPIC_ORDER.indexOf(frontier));

/** The topic ids asked after the last question off `rung`, in order (step 3 when the working level was probed first). */
function lastOnRung(asked: ServedQuestion[], rung: number) {
  const offRung = asked.findLastIndex((q) => rungOf(q) !== rung);
  return asked.slice(offRung + 1).map((q) => q.topicId);
}

function placeWith(grade: number, child: Child, untested: string[] = [], links: Record<string, string[]> = {}, rootCause = true) {
  return takeTest(begin(grade, 7, groupedLadder(untested, links), { ...DEFAULT_PLACEMENT_RULES, runRootCause: rootCause }), child);
}

describe("start topic", () => {
  it("refuses a key topic that is not tested", () => {
    expect(() => begin(5, 7, groupedLadder(["lv4.b3"]))).toThrow(/key topic/);
  });

  it("frontier in the first group: halves a1..a3 after its key topic fails", () => {
    const { outcome } = placeWith(6, frontierChild(5, "a2"));
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a2" });
  });

  it("frontier in a middle group: passes the earlier key topic, then halves b1..b3", () => {
    const { asked, outcome } = placeWith(6, frontierChild(5, "b2"));
    expect(probedRungs(outcome)).toEqual([5, 3, 4]);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.b2" });
    // Key topics a3 (needs 2 more right) and b3 (fails at 1 more wrong), then halving checks b2 (fails) and b1 (3/3).
    // The gap b2..b3 is small, so the hole rule checks the next key topic, c3 (fails at 1 more wrong): b2 is the start.
    // The confirm rule asks b1 two more.
    expect(lastOnRung(asked, 5)).toEqual([
      "lv5.a3", "lv5.a3", "lv5.b3", "lv5.b2", "lv5.b2", "lv5.b1", "lv5.b1", "lv5.b1", "lv5.c3", "lv5.b1", "lv5.b1",
    ]);
  });

  it("frontier in the first group: a3's probe answer counts, so one more wrong fails it", () => {
    const { asked } = placeWith(6, frontierChild(5, "a2"));
    const step3 = asked.filter((q) => rungOf(q) === 5).slice(2).map((q) => q.topicId);
    expect(step3.slice(0, 6)).toEqual(["lv5.a3", "lv5.a2", "lv5.a2", "lv5.a1", "lv5.a1", "lv5.a1"]);
  });

  it("frontier in the last group: reuses the probe's fresh check verdict on c3", () => {
    const { asked, outcome } = placeWith(6, frontierChild(5, "c3"));
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.c3" });
    // The probe asks c3 once and its fresh check asks it twice more (2 wrong); step 3 never asks c3 again. The hole rule
    // checks lv6.a3 (not mastered), so c3 is the start, and the confirm rule asks c2 two more.
    expect(asked.slice(0, 5).map((q) => q.topicId)).toEqual(["lv5.a3", "lv5.b3", "lv5.c3", "lv5.c3", "lv5.c3"]);
    const step3 = asked.filter((q) => rungOf(q) === 5).slice(5).map((q) => q.topicId);
    expect(step3).toEqual(["lv5.a3", "lv5.a3", "lv5.b3", "lv5.b3", "lv5.c2", "lv5.c2", "lv5.c2", "lv5.c2", "lv5.c2"]);
    expect(timesAsked(asked, "lv5.c3")).toBe(3);
  });

  it("a fresh check never serves a question already asked on that topic", () => {
    const { asked } = placeWith(6, frontierChild(5, "c3"));
    const onC3 = asked.filter((q) => q.topicId === "lv5.c3").map((q) => q.question.id);
    expect(new Set(onC3).size).toBe(3);
  });

  it("a child who knows nothing of the working level starts at its first topic", () => {
    const { outcome } = placeWith(6, frontierChild(5, "a1"));
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a1" });
  });

  it("never asks an untested topic, and moves the start down over untested topics right below it", () => {
    const untested = ["lv5.a4", "lv5.b1"];
    const { asked, outcome } = placeWith(6, frontierChild(5, "b2"), untested);
    expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
    // Halving over the tested b2, b3 finds b2; b1 and a4 below it are untested, so the start is a4.
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a4" });
  });

  it("the walk down stops at the level's first topic, even when the level below ends untested", () => {
    const untested = ["lv5.a1", "lv5.a2", "lv4.c4"];
    const { asked, outcome } = placeWith(6, frontierChild(5, "a1"), untested);
    expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a1" });
  });
});

/** Knows every level up to `knows` but misses the first two probe questions on `slipRung`; all else from `otherwise`. */
const slipsOnProbe = (slipRung: number, otherwise: Child): Child => (question, asked) =>
  rungOf(question) === slipRung && asked.filter((q) => rungOf(q) === slipRung).length < 2 ? false : otherwise(question, asked);

describe("every key topic mastered", () => {
  it("passes the working level after all and climbs on with probes", () => {
    const { asked, outcome } = placeWith(6, slipsOnProbe(5, knowsUpTo(5)));
    expect(probedRungs(outcome)).toEqual([5, 3, 4, 6]);
    expect(outcome.levels).toContainEqual({ levelId: "lv5", passed: true, by: "key-topics" });
    // a3 and b3 count their probe miss: 2/3 asks to 5 (4/5). c3 has no answer yet: 3/3. The start is lv6.a1, so the
    // confirm rule checks c4 below it (3/3) and asks it to 5 of 5.
    const step3 = asked.filter((q) => rungOf(q) === 5).slice(2).map((q) => q.topicId.split(".")[1]);
    expect(step3).toEqual(["a3", "a3", "a3", "a3", "b3", "b3", "b3", "b3", "c3", "c3", "c3", "c4", "c4", "c4", "c4", "c4"]);
    expect(outcome.start).toEqual({ levelId: "lv6", topicId: "lv6.a1" });
  });

  it("makes a level above that already failed the working level, without a new probe", () => {
    const { asked, outcome } = placeWith(9, slipsOnProbe(7, knowsUpTo(7)));
    expect(probedRungs(outcome)).toEqual([8, 6, 7]);
    expect(outcome.levels).toContainEqual({ levelId: "lv7", passed: true, by: "key-topics" });
    // Level 8 was probed once, first (a3 and b3 wrong); after level 7 passes, step 3 checks a3 and halves a1..a3.
    expect(asked.filter((q) => q.topicId === "lv8.b3")).toHaveLength(1);
    expect(asked.filter((q) => rungOf(q) === 8).slice(2).map((q) => q.topicId)).toEqual(["lv8.a3", "lv8.a2", "lv8.a2", "lv8.a1", "lv8.a1"]);
    // The boundary check reuses lv7.c3's verdict; the confirm rule asks lv7.c4, below the start, to 5 of 5.
    expect(timesAsked(asked, "lv7.c3")).toBe(3);
    expect(timesAsked(asked, "lv7.c4")).toBe(5);
    expect(outcome.start).toEqual({ levelId: "lv8", topicId: "lv8.a1" });
  });

  it("clears the ladder when every key topic of the top level is mastered", () => {
    const { outcome } = placeWith(20, slipsOnProbe(12, knowsUpTo(12)));
    expect(outcome.levels).toContainEqual({ levelId: "lv12", passed: true, by: "key-topics" });
    expect(outcome.status).toBe("clear");
  });
});

describe("start topic invariants for any child", () => {
  it("asks no untested topic, keeps holes below the start, and walks the start down over untested topics only", () => {
    const untested = ["lv3.a1", "lv4.a4", "lv4.b1", "lv5.b2", "lv6.c4", "lv7.a2"];
    const ladder = groupedLadder(untested);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), fc.integer(), fc.array(fc.boolean(), { minLength: 1, maxLength: 60 }), (grade, seed, script) => {
        const child: Child = (_question, asked) => script[asked.length % script.length];
        const { asked, outcome } = takeTest(begin(grade, seed, ladder), child);
        expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
        expect(new Set(asked.map((q) => q.question.id)).size).toBe(asked.length);
        expect(mostOnOneTopic(asked)).toBeLessThanOrEqual(MOST_ON_ONE_TOPIC);
        // Holes sit below the start, and only a topic that was asked, or an untested one, is a hole.
        const order = ladder.flatMap((level) => level.groups.flatMap((group) => group.topics.map((topic) => topic.id)));
        const startAt = outcome.start ? order.indexOf(outcome.start.topicId) : order.length;
        for (const hole of outcome.gapTopics) {
          expect(order.indexOf(hole.topicId)).toBeLessThan(startAt);
          expect(untested.includes(hole.topicId) || asked.some((q) => q.topicId === hole.topicId)).toBe(true);
        }
        expect(outcome.gapTopics.length).toBeLessThanOrEqual(DEFAULT_PLACEMENT_RULES.maxGapSlots);
        if (!outcome.start || outcome.status === "early-sign") return;
        const { levelId, topicId } = outcome.start;
        const topics = ladder.find((level) => level.id === levelId)!.groups.flatMap((group) => group.topics);
        const index = topics.findIndex((topic) => topic.id === topicId);
        expect(index).toBeGreaterThanOrEqual(0);
        // From the start up to the first tested topic, every topic is untested; that tested topic was asked.
        const firstTested = topics.findIndex((topic, i) => i >= index && topic.tested);
        expect(asked.some((q) => q.topicId === topics[firstTested].id)).toBe(true);
        if (index > 0) expect(topics[index - 1].tested).toBe(true);
      }),
      { seed: 307, numRuns: 300 },
    );
  });
});

describe("hole rule", () => {
  it("keeps a two-topic gap as holes when its key topic fails a second, fresh check, and searches on above it", () => {
    const child = withTopics({ "lv5.a2": false, "lv5.a3": false, "lv5.c1": false, "lv5.c2": false, "lv5.c3": false }, knowsUpTo(5));
    const { asked, outcome } = placeWith(6, child);
    expect(outcome.gapTopics).toEqual([
      { levelId: "lv5", topicId: "lv5.a2", source: "hole" },
      { levelId: "lv5", topicId: "lv5.a3", source: "hole" },
    ]);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.c1" });
    // a3: the probe, one more wrong for its check, then two wrong in the fresh second check.
    expect(timesAsked(asked, "lv5.a3")).toBe(4);
  });

  it("keeps the lower gap topics that failed their own check when the key topic passes its second check", () => {
    const child = withTopics({ "lv5.a2": false, "lv5.a3": wrongFor(2), "lv5.c1": false, "lv5.c2": false, "lv5.c3": false }, knowsUpTo(5));
    const { outcome } = placeWith(6, child);
    expect(holesOf(outcome)).toEqual(["lv5.a2"]);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.c1" });
  });

  it("makes a gap of three topics the start, without checking the next key topic", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.a1": false, "lv5.a2": false, "lv5.a3": false }, knowsUpTo(5)));
    expect(holesOf(outcome)).toEqual([]);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a1" });
    expect(timesAsked(asked, "lv5.b3")).toBe(1);
  });

  it("makes a hole the start when the list of holes has no room for it", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.a2": false, "lv5.a3": false, "lv5.c3": false }, knowsUpTo(5)));
    expect(holesOf(outcome)).toEqual(["lv5.a2", "lv5.a3"]);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.c3" });
    expect(asked.some((q) => rungOf(q) === 6)).toBe(false);
  });

  it("checks the first key topic of the level above after a level's last key topic; its probe then reuses that verdict", () => {
    const child = withTopics({ "lv5.c3": false, "lv6.a1": true, "lv6.a2": true, "lv6.a3": true, "lv6.a4": true }, knowsUpTo(5));
    const { asked, outcome } = placeWith(6, child);
    expect(holesOf(outcome)).toEqual(["lv5.c3"]);
    // The hole rule checks lv6.a3 (3/3); the probe of level 6 then asks only b3 and c3, and fails at two misses.
    expect(asked.filter((q) => rungOf(q) === 6).slice(0, 5).map((q) => q.topicId)).toEqual(["lv6.a3", "lv6.a3", "lv6.a3", "lv6.b3", "lv6.c3"]);
    expect(timesAsked(asked, "lv6.a3")).toBe(3);
    expect(outcome.levels).toContainEqual({ levelId: "lv5", passed: true, by: "key-topics" });
    expect(outcome.levels).toContainEqual({ levelId: "lv6", passed: false, by: "probe" });
    expect(outcome.start).toEqual({ levelId: "lv6", topicId: "lv6.b1" });
  });

  it("still gives a fresh check when the one miss of a probe that reused a verdict is a probe answer", () => {
    const lv6ab = Object.fromEntries(["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"].map((t) => [`lv6.${t}`, true]));
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.c3": false, ...lv6ab }, knowsUpTo(5)));
    expect(asked.filter((q) => rungOf(q) === 6).slice(0, 7).map((q) => q.topicId.split(".")[1])).toEqual(["a3", "a3", "a3", "b3", "c3", "c3", "c3"]);
    expect(outcome.levels).toContainEqual({ levelId: "lv6", passed: false, by: "probe" });
    expect(outcome.start).toEqual({ levelId: "lv6", topicId: "lv6.c1" });
  });

  it("has no next key topic after the top level's last key topic, so a gap there is the start", () => {
    const { outcome } = placeWith(20, withTopics({ "lv12.c3": false }, knowsUpTo(12)));
    expect(holesOf(outcome)).toEqual([]);
    expect(outcome.start).toEqual({ levelId: "lv12", topicId: "lv12.c3" });
  });

  it("counts untested topics right below a gap toward its size, but gives a gap slot only to the topic answered wrong", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.a3": false }, knowsUpTo(5)), ["lv5.a2"]);
    expect(timesAsked(asked, "lv5.a2")).toBe(0);
    expect(holesOf(outcome)).toEqual(["lv5.a3"]);
    expect(outcome.start).toEqual({ levelId: "lv6", topicId: "lv6.a1" });
  });

  it("makes a gap the start when the untested topics below it bring it to three topics", () => {
    const { outcome } = placeWith(6, withTopics({ "lv5.a3": false }, knowsUpTo(5)), ["lv5.a1", "lv5.a2"]);
    expect(holesOf(outcome)).toEqual([]);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a1" });
  });
});

describe("boundary check", () => {
  it("gives the last key topic of the level below a full check when the start is in the working level's first group", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv4.c3": rightFor(1) }, knowsUpTo(4)));
    expect(outcome.levels).toContainEqual({ levelId: "lv4", passed: true, by: "probe" });
    // Its probe answer counts as the first answer of the check: two more questions, both wrong.
    expect(timesAsked(asked, "lv4.c3")).toBe(3);
    expect(outcome.start).toEqual({ levelId: "lv4", topicId: "lv4.c3" });
  });

  it("gives the top level's last key topic a full check before a Clear", () => {
    const { asked, outcome } = placeWith(20, withTopics({ "lv12.c3": rightFor(1) }, knowsUpTo(12)));
    expect(timesAsked(asked, "lv12.c3")).toBe(3);
    expect(outcome.start).toEqual({ levelId: "lv12", topicId: "lv12.c3" });
  });
});

describe("confirm rule", () => {
  it("moves the start down to the tested topic below it when that topic is not right 5 of 5", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.b1": rightFor(3) }, frontierChild(5, "b2")));
    expect(timesAsked(asked, "lv5.b1")).toBe(4);
    // The second step checks a4 (5 of 5), so the start stays at b1.
    expect(timesAsked(asked, "lv5.a4")).toBe(5);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.b1" });
  });

  it("moves the start down at most twice", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.b1": rightFor(3), "lv5.a4": rightFor(3) }, frontierChild(5, "b2")));
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a4" });
    // a3 is never confirmed: its probe answer and the two more of its check.
    expect(timesAsked(asked, "lv5.a3")).toBe(3);
  });

  it("crosses into the level below", () => {
    const { outcome } = placeWith(6, withTopics({ "lv4.c4": rightFor(3) }, frontierChild(5, "a1")));
    expect(outcome.start).toEqual({ levelId: "lv4", topicId: "lv4.c4" });
  });

  it("stops at a hole, then walks the start down over untested topics but not into the level below", () => {
    const untested = ["lv6.a1", "lv6.a2", "lv6.a4", "lv5.c4"];
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.c3": false, "lv6.a3": rightFor(3) }, knowsUpTo(5)), untested);
    expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
    // c3: the probe, two in its fresh check, two in the hole rule's second check; never confirmed.
    expect(timesAsked(asked, "lv5.c3")).toBe(5);
    expect(holesOf(outcome)).toEqual(["lv5.c3"]);
    expect(outcome.start).toEqual({ levelId: "lv6", topicId: "lv6.a1" });
  });
});

describe("crossing from Level 3 into Level 2", () => {
  // The third group ends with a tested topic after its key topic. The boundary checks c3 first; confirmation checks c4.
  const ladder = groupedLadder().slice(1, 4);
  const base: PlacementRules = {
    ...DEFAULT_PLACEMENT_RULES,
    liveLevels: { lower: 2, upper: 4 },
    runRootCause: false,
  };
  const topicCheck: PlacementRules = {
    ...base, version: "test-topic-check", lowerLine: { level: 3, crossing: "topic-check" },
  };
  const upperStart = { levelId: "lv3", topicId: "lv3.a1" };
  const lowerStart = { levelId: "lv2", topicId: "lv2.c4" };
  const oneSlip = withTopics({ "lv2.c4": wrongFor(1) }, knowsUpTo(2));

  it.each([
    ["four of five correct", wrongFor(1), 5, upperStart],
    ["a failed check", rightFor(1), 3, lowerStart],
  ] as const)("starts the Grade 3 test in Level 3 and decides with %s", (_case, lastTopic, count, expected) => {
    const child = withTopics({ "lv2.c4": lastTopic }, knowsUpTo(2));
    const { asked, outcome } = takeTest(begin(3, 7, ladder, topicCheck), child);
    expect(asked[0].levelId).toBe("lv3");
    expect(timesAsked(asked, "lv2.c4")).toBe(count);
    expect(outcome).toMatchObject({ start: expected, cutStep: null });
  });

  it("keeps the Level 3 start if the safety net stops the crossing check", () => {
    const child = knowsUpTo(2);
    const { asked } = takeTest(begin(3, 7, ladder, topicCheck), child);
    const beforeCrossing = asked.findIndex(({ topicId }) => topicId === "lv2.c4");
    expect(beforeCrossing).toBeGreaterThan(0);
    const stopped = takeTest(begin(3, 7, ladder, { ...topicCheck, safetyNetQuestions: beforeCrossing }), child);
    expect(timesAsked(stopped.asked, "lv2.c4")).toBe(0);
    expect(stopped.outcome).toMatchObject({ start: upperStart, status: "early-sign", cutStep: 3 });
  });

  it("resumes an older pinned attempt with its streak rule after the topic-check rule is used", () => {
    // Older Grade 4 attempts started in Level 3 because their stored rules start one level below school grade.
    const before = begin(4, 7, ladder, base);
    const first = next(before);
    if (first === "finished") throw new Error("Expected the first question");
    expect(first.levelId).toBe("lv3");
    const saved = JSON.parse(JSON.stringify(answer(before, first, oneSlip(first, [])))) as PlacementState;
    const current = takeTest(begin(3, 7, ladder, topicCheck), oneSlip);
    const resumed = takeTest(saved, oneSlip, { roundTrip: true });
    expect(current.outcome.start).toEqual(upperStart);
    expect(resumed.outcome).toMatchObject({ rulesVersion: base.version, start: lowerStart });
  });

  describe("the stored basics rule", () => {
    const basics: PlacementRules = {
      ...base, version: "test-basics", lowerLine: { level: 3, crossing: "basics" },
    };
    const firstLowerTopic = { levelId: "lv2", topicId: "lv2.a1" };
    // The child fails the Level 2 probe and the first key-topic check, but answers the first two questions on a3 right.
    const withBasicsAnswers = (secondKey: TopicAnswers) => withTopics({ "lv2.a3": rightFor(2), "lv2.b3": secondKey }, () => false);

    it.each([
      ["three of four correct", wrongFor(1), upperStart],
      ["two of four correct", false, firstLowerTopic],
    ] as const)("uses first answers and asks only the missing basics question with %s", (_case, secondKey, expected) => {
      const { asked, outcome } = takeTest(begin(3, 7, ladder, basics), withBasicsAnswers(secondKey));
      expect(timesAsked(asked, "lv2.b3")).toBe(2);
      expect(outcome).toMatchObject({ start: expected, cutStep: null });
    });

    it("keeps the lower start when the safety net stops the missing basics question", () => {
      const child = withBasicsAnswers(wrongFor(1));
      const full = takeTest(begin(3, 7, ladder, basics), child);
      expect(full.asked.at(-1)?.topicId).toBe("lv2.b3");
      const stopped = takeTest(begin(3, 7, ladder, { ...basics, safetyNetQuestions: full.asked.length - 1 }), child);
      expect(timesAsked(stopped.asked, "lv2.b3")).toBe(1);
      expect(stopped.outcome).toMatchObject({ start: firstLowerTopic, status: "early-sign", cutStep: 3 });
    });
  });
});

describe("the question limit at the Level 3 line", () => {
  // Level 2 uses the same topic numbers and key positions as its placement bank. Other levels use the grouped fixture.
  const ladder = groupedLadder().slice(1, 8);
  ladder[0].groups = [7, 14, 20].map((last, group) => ({
    id: `lv2.group-${group + 1}`,
    topics: Array.from({ length: last - group * 7 }, (_, i) => {
      const n = group * 7 + i + 1;
      const id = `2-${n}`;
      return {
        id, key: n === last, tested: true, buildsOn: [],
        questions: Array.from({ length: QUESTIONS_PER_TOPIC }, (_, q) => ({ id: `${id}.q${q}`, prompt: `${id} prompt ${q}` })),
      };
    }),
  }));
  const base: PlacementRules = {
    ...DEFAULT_PLACEMENT_RULES, liveLevels: { lower: 2, upper: 8 }, runRootCause: false,
  };
  const topicCheck: PlacementRules = { ...base, lowerLine: { level: 3, crossing: "topic-check" } };
  const upperStart = { levelId: "lv3", topicId: "lv3.a1" };
  const rightIn = (script: string): TopicAnswers => (askedBefore) => script[askedBefore] === "R";
  const longPass = "RRWRWRR";
  const longPassAfterMiss = "WRRRWRR";
  const longFailAfterMiss = "WRRRWRW";
  // Two correct probe answers and one miss, then four right out of seven in the fresh check. Ten questions per level.
  const failHigherProbe: Child = (question, asked) =>
    rungOf(question) > 2 && "RRWRRWRWRW"[asked.filter((q) => q.levelId === question.levelId).length] === "R";
  const laterKeyStop = withTopics({ "2-7": rightIn(longPassAfterMiss), "2-14": true, "2-20": false }, failHigherProbe);

  function take(grade: number, child: Child, rules = topicCheck) {
    return takeTest(begin(grade, 7, ladder, rules), child);
  }

  it("keeps a Grade 8 child at Level 3 when the third Level 2 key check cannot start", () => {
    const { asked, outcome } = take(8, laterKeyStop);
    expect(probedRungs(outcome)).toEqual([7, 5, 3, 2]);
    expect(asked).toHaveLength(41);
    expect(outcome).toMatchObject({ start: upperStart, workingLevel: "lv3", status: "early-sign", cutStep: 3, gapTopics: [] });
    expect(topicOf(outcome, "2-20")).toMatchObject({ state: "not-finished", answers: [false], verdict: null });
    // The failed quick probes remain evidence. They do not turn a topic's missing verdict into a failure.
    expect(outcome.levelEvidence.slice(0, 2)).toEqual([
      { levelId: "lv2", state: "not-passed" },
      { levelId: "lv3", state: "not-passed" },
    ]);
  });

  it("keeps a Grade 8 child in Level 2 when a fresh check failed before the limit", () => {
    // The only probe miss is 2-14. Its seven fresh questions leave no time to start the check on 2-7.
    const child = withTopics({ "2-7": true, "2-14": rightIn("WRRWRWRW"), "2-20": true }, failHigherProbe);
    const { asked, outcome } = take(8, child);
    expect(asked).toHaveLength(40);
    expect(outcome).toMatchObject({
      start: { levelId: "lv2", topicId: "2-1" }, workingLevel: "lv2", status: "early-sign", cutStep: 3,
    });
    expect(topicOf(outcome, "2-14")?.verdict).toBe(false);
    expect(topicOf(outcome, "2-7")?.state).toBe("not-finished");
    expect(outcome.levelEvidence[0]).toEqual({ levelId: "lv2", state: "not-passed" });
  });

  it("still starts the third Level 2 check after 35 questions in Grade 6's longest path without retesting a failed key", () => {
    const child = withTopics({
      "2-7": rightIn(longPassAfterMiss), "2-14": rightIn(longPass), "2-20": rightIn(longPassAfterMiss),
    }, failHigherProbe);
    const { asked, outcome } = take(6, child);
    expect(probedRungs(outcome)).toEqual([5, 3, 2]);
    expect(asked[35].topicId).toBe("2-20");
    expect(timesAsked(asked, "2-20")).toBe(7);
    expect(outcome).toMatchObject({ start: upperStart, workingLevel: "lv3", status: "early-sign", cutStep: 3 });
    expect(outcome).toEqual(take(6, child, base).outcome);
  });

  it.each([3, 4, 5, 6])("ignores an earlier failed check that passed on a fresh check in Grade %i", (grade) => {
    // The hole search first finds a gap at 2-7. Passing the fresh check clears it after the budget is spent.
    const midway = grade === 6 ? true : rightIn(longPass);
    const child = withTopics({
      "2-4": midway, "2-6": midway, "2-7": rightIn(`${longFailAfterMiss}RRR`),
      "2-14": grade === 6 ? true : rightIn(longPass), "2-20": false,
    }, failHigherProbe);
    const { asked, outcome } = take(grade, child);
    expect(asked).toHaveLength(grade === 6 ? 40 : 42);
    expect(outcome).toMatchObject({ start: upperStart, workingLevel: "lv3", status: "early-sign", cutStep: 3, gapTopics: [] });
    expect(topicOf(outcome, "2-7")).toMatchObject({ verdict: true, state: "passed-test-questions" });
    expect(topicOf(outcome, "2-20")?.state).toBe("not-finished");
  });

  it("keeps the start above the line when locate cannot start the first key check", () => {
    const { asked, outcome } = take(8, laterKeyStop, { ...topicCheck, safetyNetQuestions: 33 });
    expect(asked).toHaveLength(33);
    expect(outcome).toMatchObject({ start: upperStart, workingLevel: "lv3", status: "early-sign", cutStep: 3, gapTopics: [] });
    expect(topicOf(outcome, "2-7")).toMatchObject({ state: "not-finished", answers: [false], verdict: null });
  });

  it("keeps the early sign and the level where the limit stopped the step 2 climb", () => {
    const rules = { ...topicCheck, safetyNetQuestions: 3 };
    const { outcome } = take(3, () => true, rules);
    expect(outcome).toMatchObject({
      start: { levelId: "lv4", topicId: "lv4.a1" }, workingLevel: "lv4", status: "early-sign", cutStep: 2, gapTopics: [],
    });
    expect(outcome.levelEvidence.slice(0, 3)).toEqual([
      { levelId: "lv2", state: "not-asked" },
      { levelId: "lv3", state: "checked" },
      { levelId: "lv4", state: "not-finished" },
    ]);
  });

  it.each([undefined, "streak", "basics"] as const)("keeps the stopped start for the saved crossing %s", (crossing) => {
    const rules: PlacementRules = crossing ? { ...base, lowerLine: { level: 3, crossing } } : base;
    for (const [safetyNetQuestions, lowerTopic] of [[33, "2-1"], [40, "2-15"]] as const) {
      const { outcome } = take(8, laterKeyStop, { ...rules, safetyNetQuestions });
      expect(outcome).toMatchObject({
        start: { levelId: "lv2", topicId: lowerTopic }, workingLevel: "lv2", status: "early-sign", cutStep: 3, gapTopics: [],
      });
    }
  });
});

describe("Clear", () => {
  it("needs the top level's last topic right 5 of 5", () => {
    const clear = placeWith(20, knowsUpTo(12));
    expect(clear.outcome.status).toBe("clear");
    expect(timesAsked(clear.asked, "lv12.c4")).toBe(5);
    const slip = placeWith(20, withTopics({ "lv12.c4": rightFor(3) }, knowsUpTo(12)));
    expect(slip.outcome.start).toEqual({ levelId: "lv12", topicId: "lv12.c4" });
  });

  it("can come with a level that was never asked", () => {
    const { asked, outcome } = placeWith(10, knowsUpTo(12));
    expect(outcome.levels).toContainEqual({ levelId: "lv11", passed: true, by: "jump" });
    expect(asked.some((q) => rungOf(q) === 11)).toBe(false);
    expect(outcome.status).toBe("clear");
  });

  it("keeps every hole", () => {
    const { outcome } = placeWith(12, withTopics({ "lv11.c3": false }, knowsUpTo(12)));
    expect(outcome.status).toBe("clear");
    expect(holesOf(outcome)).toEqual(["lv11.c3"]);
  });
});

/** True when the result records a wrong answer on the topic. */
const missedIn = (outcome: ReturnType<typeof result>, topicId: string) =>
  outcome.topicStates.find((t) => t.topicId === topicId)?.answers.includes(false) === true;

const gapsOf = (outcome: ReturnType<typeof result>) =>
  outcome.gapTopics.map((gap) => (gap.source === "hole" ? gap.topicId : `${gap.topicId} for ${gap.explains?.topicId}`));

describe("builds-on links", () => {
  it.each([
    ["a topic not on the ladder", { "lv5.b2": ["lv0.a1"] }],
    ["the topic itself", { "lv5.b2": ["lv5.b2"] }],
    ["a later topic", { "lv5.b2": ["lv5.b3"] }],
  ])("refuses a link to %s", (_name, links) => {
    expect(() => begin(6, 7, groupedLadder([], links))).toThrow(/builds on/);
  });

  it("refuses more than two links on one topic", () => {
    expect(() => begin(6, 7, groupedLadder([], { "lv5.b2": ["lv3.a1", "lv3.a2", "lv3.a3"] }))).toThrow(/builds on 3/);
  });
});

describe("root-cause check", () => {
  const onB2 = (child: Child) => placeWith(6, child, [], { "lv5.b2": ["lv3.b2"] });

  it("makes a builds-on topic in a lower level a gap when it misses one question and a fresh check", () => {
    const { asked, outcome } = onB2(withTopics({ "lv3.b2": false }, frontierChild(5, "b2")));
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.b2" });
    // One question, then a fresh check that stops at two wrong.
    expect(asked.slice(-3).map((q) => q.topicId)).toEqual(["lv3.b2", "lv3.b2", "lv3.b2"]);
    expect(outcome.gapTopics).toEqual([
      { levelId: "lv3", topicId: "lv3.b2", source: "builds-on", explains: { levelId: "lv5", topicId: "lv5.b2" } },
    ]);
  });

  it("asks a builds-on topic once and moves on when it is right", () => {
    const { asked, outcome } = onB2(frontierChild(5, "b2"));
    expect(timesAsked(asked, "lv3.b2")).toBe(1);
    expect(asked.at(-1)!.topicId).toBe("lv3.b2");
    expect(outcome.gapTopics).toEqual([]);
  });

  it("is no gap when the fresh check after one miss is mastered", () => {
    const { asked, outcome } = onB2(withTopics({ "lv3.b2": wrongFor(1) }, frontierChild(5, "b2")));
    expect(timesAsked(asked, "lv3.b2")).toBe(4);
    expect(outcome.gapTopics).toEqual([]);
  });

  it("asks nothing about a builds-on topic already mastered in a check or answered right in a probe", () => {
    // Step 3 checked lv5.a3 (mastered); the probe of level 3 asked lv3.b3 once, right.
    const child = frontierChild(5, "b2");
    const plain = placeWith(6, child);
    const linked = placeWith(6, child, [], { "lv5.b2": ["lv5.a3", "lv3.b3"] });
    expect(linked.asked).toEqual(plain.asked);
    expect(linked.outcome.gapTopics).toEqual([]);
  });

  it("does not ask a builds-on topic that is already a hole, and keeps it once, as a hole", () => {
    // Holes: a2 (failed its check). Start: c1.
    const child = withTopics({ "lv5.a2": false, "lv5.a3": wrongFor(2), "lv5.c1": false, "lv5.c2": false, "lv5.c3": false }, knowsUpTo(5));
    const plain = placeWith(6, child);
    const linked = placeWith(6, withTopics({ "lv4.b2": false }, child), [], { "lv5.c1": ["lv5.a2", "lv4.b2"] });
    expect(timesAsked(linked.asked, "lv5.a2")).toBe(timesAsked(plain.asked, "lv5.a2"));
    expect(gapsOf(linked.outcome)).toEqual(["lv5.a2", "lv4.b2 for lv5.c1"]);
  });

  it("asks a topic linked twice only once", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv3.b2": false }, frontierChild(5, "c1")), [], { "lv5.c1": ["lv3.b2", "lv3.b2"] });
    expect(timesAsked(asked, "lv3.b2")).toBe(3);
    expect(gapsOf(outcome)).toEqual(["lv3.b2 for lv5.c1"]);
  });

  it("asks no builds-on topic when two holes fill the list", () => {
    const child = withTopics({ "lv5.a2": false, "lv5.a3": false, "lv5.c1": false, "lv5.c2": false, "lv5.c3": false, "lv3.b2": false }, knowsUpTo(5));
    const { asked, outcome } = placeWith(6, child, [], { "lv5.c1": ["lv3.b2"] });
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.c1" });
    expect(timesAsked(asked, "lv3.b2")).toBe(0);
    expect(gapsOf(outcome)).toEqual(["lv5.a2", "lv5.a3"]);
  });

  it("stops asking once a hole and a failed builds-on topic fill the list, and lists holes first", () => {
    const child = withTopics(
      { "lv5.a2": false, "lv5.a3": wrongFor(2), "lv5.c1": false, "lv5.c2": false, "lv5.c3": false, "lv3.b2": false, "lv4.b2": false },
      knowsUpTo(5),
    );
    const { asked, outcome } = placeWith(6, child, [], { "lv5.c1": ["lv3.b2", "lv4.b2"] });
    expect(timesAsked(asked, "lv4.b2")).toBe(0);
    // lv3.b2 is lower than the hole lv5.a2, but holes come first.
    expect(gapsOf(outcome)).toEqual(["lv5.a2", "lv3.b2 for lv5.c1"]);
  });

  it("lists failed builds-on topics lowest first, whatever the order of the links", () => {
    const child = withTopics({ "lv3.b2": false, "lv4.b2": false }, frontierChild(5, "c1"));
    const { asked, outcome } = placeWith(6, child, [], { "lv5.c1": ["lv4.b2", "lv3.b2"] });
    expect(asked.slice(-6).map((q) => q.topicId.split(".")[0])).toEqual(["lv4", "lv4", "lv4", "lv3", "lv3", "lv3"]);
    expect(gapsOf(outcome)).toEqual(["lv3.b2 for lv5.c1", "lv4.b2 for lv5.c1"]);
  });

  it("skips a builds-on topic that is not tested", () => {
    const { asked, outcome } = placeWith(6, frontierChild(5, "b2"), ["lv3.b2"], { "lv5.b2": ["lv3.b2"] });
    expect(timesAsked(asked, "lv3.b2")).toBe(0);
    expect(outcome.gapTopics).toEqual([]);
  });

  it("can be turned off, and then asks no builds-on topic", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv3.b2": false }, frontierChild(5, "b2")), [], { "lv5.b2": ["lv3.b2"] }, false);
    expect(timesAsked(asked, "lv3.b2")).toBe(0);
    expect(outcome.gapTopics).toEqual([]);
  });

  it("asks nothing on a Clear and keeps its holes", () => {
    const links = { "lv12.c4": ["lv11.b2"], "lv12.a1": ["lv11.b1"] };
    const child = withTopics({ "lv11.c3": false, "lv11.b2": false, "lv11.b1": false }, knowsUpTo(12));
    const on = placeWith(12, child, [], links);
    const off = placeWith(12, child, [], links, false);
    expect(on.outcome.status).toBe("clear");
    expect(on.outcome.rootCauseStatus).toBe("not-needed");
    expect(on.asked).toEqual(off.asked);
    expect(gapsOf(on.outcome)).toEqual(["lv11.c3"]);
  });
});

describe("gap topics for any child", () => {
  it("keep the same start with the root-cause check on or off, fill at most two slots, holes first, lowest first, each answered wrong", () => {
    const untested = ["lv3.a1", "lv4.b1", "lv6.c4"];
    // Every topic of levels 4 to 9 builds on the same topic one and two levels down.
    const links: Record<string, string[]> = {};
    for (let rung = 4; rung <= 9; rung++) {
      for (const t of TOPIC_ORDER) links[`lv${rung}.${t}`] = [`lv${rung - 2}.${t}`, `lv${rung - 1}.${t}`];
    }
    const ladder = groupedLadder(untested, links);
    const order = ladder.flatMap((level) => level.groups.flatMap((group) => group.topics.map((topic) => topic.id)));
    const sources = new Set<string>();
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), fc.integer(), fc.array(fc.boolean(), { minLength: 1, maxLength: 60 }), (grade, seed, script) => {
        const child: Child = (_question, asked) => script[asked.length % script.length];
        const run = (runRootCause: boolean) =>
          takeTest(begin(grade, seed, ladder, { ...DEFAULT_PLACEMENT_RULES, runRootCause }), child);
        const on = run(true);
        const off = run(false);
        expect(on.outcome.start).toEqual(off.outcome.start);
        expect(on.asked.slice(0, off.asked.length)).toEqual(off.asked);
        expect(off.outcome.gapTopics.every((gap) => gap.source === "hole")).toBe(true);
        expect(mostOnOneTopic(on.asked)).toBeLessThanOrEqual(MOST_ON_ONE_TOPIC);

        const gaps = on.outcome.gapTopics;
        sources.add(gaps.map((gap) => gap.source).join(" "));
        const placement = on.outcome.start;
        const startAt = placement ? order.indexOf(placement.topicId) : order.length;
        expect(gaps.length).toBeLessThanOrEqual(DEFAULT_PLACEMENT_RULES.maxGapSlots);
        expect(new Set(gaps.map((gap) => gap.topicId)).size).toBe(gaps.length);
        const ranks = gaps.map((gap) => (gap.source === "hole" ? 0 : order.length) + order.indexOf(gap.topicId));
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
        for (const gap of gaps) {
          expect(order.indexOf(gap.topicId)).toBeLessThan(startAt);
          expect(missedIn(on.outcome, gap.topicId)).toBe(true);
          if (gap.source === "hole") expect("explains" in gap).toBe(false);
          else {
            expect(gap.explains).toEqual(placement);
            expect(links[gap.explains.topicId]).toContain(gap.topicId);
          }
        }
      }),
      { seed: 309, numRuns: 300 },
    );
    // The children reach a builds-on gap and a list full of holes.
    expect([...sources]).toEqual(expect.arrayContaining(["builds-on", "hole hole"]));
  });
});

// The UNI-305 prototype ladder (placement_sim_v15): 12 levels of 20 topics, "L<n>.t<i>" (i from 0), in three groups
// that end at the key topics 6, 13 and 19.
const SIM_KEYS = [6, 13, 19];
function simLadder({ untested = [] as string[], questions = (key: boolean) => (key ? 15 : 8) } = {}): Ladder {
  return Array.from({ length: LEVELS }, (_, i) => {
    const id = `L${i + 1}`;
    const group = (from: number, to: number) => ({
      id: `${id}.g${from}`,
      topics: Array.from({ length: to - from + 1 }, (_, n) => {
        const topicId = `${id}.t${from + n}`;
        const key = SIM_KEYS.includes(from + n);
        return {
          id: topicId,
          key,
          tested: key || !untested.includes(topicId),
          buildsOn: [],
          questions: Array.from({ length: questions(key) }, (_, q) => ({ id: `${topicId}.q${q}`, prompt: `${topicId} prompt ${q}` })),
        };
      }),
    });
    return { id, name: String(i + 1), groups: [group(0, 6), group(7, 13), group(14, 19)] };
  });
}

const simRung = (question: ServedQuestion) => Number(question.levelId.slice(1));
const F = false;
const T = true;
/** Answers each topic by the n-th entry of its script, n counting earlier questions on it; the rest right. */
const scripted = (scriptOf: (topicId: string) => boolean[] | undefined): Child => (question, asked) => {
  const script = scriptOf(question.topicId);
  return script ? script[timesAsked(asked, question.topicId)] : true;
};
const simTest = (grade: number, child: Child, rules: Partial<PlacementRules> = {}) =>
  takeTest(begin(grade, 7, simLadder(), { ...DEFAULT_PLACEMENT_RULES, ...rules }), child);

describe("safety net: the fixed answer sequences of UNI-305", () => {
  it("descent: going down always finishes, then the net stops step 3 at once", () => {
    for (const runRootCause of [true, false]) {
      const { asked, outcome } = simTest(12, scripted((t) => (t.endsWith(".t6") ? [F, T, T, F, T, F, T, F] : undefined)), { runRootCause });
      expect(outcome.levels.filter((l) => l.by === "probe").map((l) => l.levelId)).toEqual(["L11", "L9", "L5", "L3", "L2", "L1"]);
      expect(asked).toHaveLength(60);
      expect(outcome.status).toBe("early-sign");
      expect(outcome.cutStep).toBe(3);
      expect(outcome.start).toEqual({ levelId: "L1", topicId: "L1.t0" });
    }
  });

  it("climb: the net stops a two-level jump at question 40; the start is topic 1 of the skipped level", () => {
    const { asked, outcome } = simTest(3, scripted((t) => (t.endsWith(".t6") ? [F, T, T, F, T, T, T, T] : undefined)));
    expect(asked).toHaveLength(40);
    expect(outcome.levels.filter((l) => l.by === "probe").map((l) => l.levelId)).toEqual(["L2", "L3", "L5", "L7", "L9"]);
    expect(outcome.status).toBe("early-sign");
    expect(outcome.cutStep).toBe(2);
    expect(outcome.start).toEqual({ levelId: "L10", topicId: "L10.t0" });
    expect(outcome.levelEvidence.find((l) => l.levelId === "L10")?.state).toBe("not-asked");
    expect(outcome.levelEvidence.find((l) => l.levelId === "L11")?.state).toBe("not-finished");
  });

  it("climb-known-key: the net stops the re-climb; the start is topic 1 of the next level, and the hole stays", () => {
    const scripts: Record<string, boolean[]> = { "L11.t19": [F, F, F, F, F, F, F, F], "L11.t13": [T, F, T, T, T, T, T, T] };
    const { outcome } = simTest(12, scripted((t) => scripts[t] ?? (t.startsWith("L11.") ? [T, F, T, F, T, T, T, T] : undefined)));
    expect(outcome.status).toBe("early-sign");
    expect(outcome.cutStep).toBe(3);
    expect(outcome.start).toEqual({ levelId: "L12", topicId: "L12.t0" });
    expect(outcome.gapTopics).toEqual([{ levelId: "L11", topicId: "L11.t19", source: "hole" }]);
    expect(outcome.levelEvidence.find((l) => l.levelId === "L11")?.state).toBe("mastered");
  });
});

/** The grouped ladder with the safety net at `net` questions. */
const placeNetAt = (net: number, grade: number, child: Child, links: Record<string, string[]> = {}) =>
  takeTest(begin(grade, 7, groupedLadder([], links), { ...DEFAULT_PLACEMENT_RULES, safetyNetQuestions: net }), child);

describe("safety net: stop paths", () => {
  it("lets a check already open finish, and starts no new one", () => {
    // Halving a1..a3 checks a2 from question 11 (two wrong, to question 12); a1's check would start at question 13.
    const child = withTopics({ "lv5.a2": false, "lv5.a3": false, "lv5.c1": false, "lv5.c2": false, "lv5.c3": false }, knowsUpTo(5));
    const { asked, outcome } = placeNetAt(11, 6, child);
    expect(asked).toHaveLength(12);
    expect(timesAsked(asked, "lv5.a1")).toBe(0);
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a1" });
  });

  it("never stops going down from a failed start", () => {
    const { asked, outcome } = placeNetAt(1, 9, knowsUpTo(1));
    expect(probedRungs(outcome)).toEqual([8, 6, 3, 2, 1]);
    expect(asked).toHaveLength(11);
    expect(outcome.cutStep).toBe(3);
    expect(outcome.start).toEqual({ levelId: "lv2", topicId: "lv2.a1" });
  });

  it("stopped in the start probe's check: the start level stays, and nothing goes down", () => {
    // Grade 5 starts at level 4: right on a3 and b3, wrong on c3; the fresh check of c3 would start at question 4.
    const { asked, outcome } = placeNetAt(3, 5, withTopics({ "lv4.c3": false }, knowsUpTo(10)));
    expect(asked.map((q) => q.topicId)).toEqual(["lv4.a3", "lv4.b3", "lv4.c3"]);
    expect(probedRungs(outcome)).toEqual([]);
    expect(outcome).toMatchObject({ status: "early-sign", cutStep: 2, start: { levelId: "lv4", topicId: "lv4.a1" } });
  });

  it("stopped in the climb: topic 1 of the lowest level not yet passed, and nothing more is asked", () => {
    const { asked, outcome } = placeNetAt(3, 6, knowsUpTo(8));
    expect(asked).toHaveLength(3);
    expect(outcome).toMatchObject({ status: "early-sign", cutStep: 2, start: { levelId: "lv6", topicId: "lv6.a1" } });
    expect(outcome.levelEvidence.slice(4, 7).map((l) => l.state)).toEqual(["checked", "not-finished", "not-reached"]);
  });

  it("stopped checking the level a failed jump skipped: topic 1 of that level", () => {
    // Levels 2 and 3 pass (6), the jump to level 5 fails (8); the probe of level 4 would start next.
    const { asked, outcome } = placeNetAt(8, 3, knowsUpTo(4));
    expect(asked).toHaveLength(8);
    expect(outcome).toMatchObject({ status: "early-sign", cutStep: 2, start: { levelId: "lv4", topicId: "lv4.a1" } });
    expect(outcome.levelEvidence.slice(3, 5).map((l) => l.state)).toEqual(["not-finished", "not-passed"]);
  });

  it.each([
    ["the first key topic: the level's first topic", 8, "lv5.a1"],
    ["a later key topic: the topic after the last key topic passed", 12, "lv5.a4"],
  ])("stopped in the key-topic checks, at %s", (_name, net, topicId) => {
    // Probe 5 fails (2), levels 3 and 4 pass (8); a3's check asks to 5 (12), then b3's would start.
    const { asked, outcome } = placeNetAt(net, 6, slipsOnProbe(5, knowsUpTo(5)));
    expect(asked).toHaveLength(net);
    expect(outcome).toMatchObject({ status: "early-sign", cutStep: 3, start: { levelId: "lv5", topicId } });
  });

  it("stopped in halving: the lowest tested topic still in doubt", () => {
    // Sim ladder, level 5 known below t3: t6 fails (9), halving checks t3 (fails, 11), t1 (mastered, 14), then t2 stops.
    const child: Child = (q) => simRung(q) < 5 || (simRung(q) === 5 && Number(q.topicId.split(".t")[1]) < 3);
    const { asked, outcome } = takeTest(begin(6, 7, simLadder(), { ...DEFAULT_PLACEMENT_RULES, safetyNetQuestions: 14 }), child);
    expect(asked).toHaveLength(14);
    expect(outcome).toMatchObject({ status: "early-sign", cutStep: 3, start: { levelId: "L5", topicId: "L5.t2" } });
  });

  it.each([
    ["checking the next key topic", 18],
    ["the key topic's second, fresh check", 21],
  ])("stopped in the hole rule at %s: the gap is the start, with no hole", (_name, net) => {
    const child = withTopics({ "lv5.c3": false, "lv6.a1": true, "lv6.a2": true, "lv6.a3": true, "lv6.a4": true }, knowsUpTo(5));
    const { asked, outcome } = placeNetAt(net, 6, child);
    expect(asked).toHaveLength(net);
    expect(outcome).toMatchObject({ status: "early-sign", cutStep: 3, start: { levelId: "lv5", topicId: "lv5.c3" }, gapTopics: [] });
  });

  it("stopped before the boundary check: the start stays and the confirm rule does not run", () => {
    const { asked, outcome } = placeNetAt(13, 6, withTopics({ "lv4.c3": rightFor(1) }, knowsUpTo(4)));
    expect(asked).toHaveLength(13);
    expect(outcome).toMatchObject({ status: "early-sign", start: { levelId: "lv5", topicId: "lv5.a1" } });
  });

  it.each([
    ["before the boundary check", 3],
    ["in the confirm rule's check", 5],
    ["before the confirm rule's extra questions", 8],
  ])("stopped at the top %s: the last tested topic of the top level, never a Clear", (_name, net) => {
    const { asked, outcome } = placeNetAt(net, 20, knowsUpTo(12));
    expect(asked).toHaveLength(net);
    expect(outcome).toMatchObject({ status: "early-sign", start: { levelId: "lv12", topicId: "lv12.c4" } });
  });

  it("stopped while halving after the boundary check failed: halving sets the start, and no confirm runs", () => {
    const { asked, outcome } = placeNetAt(5, 20, withTopics({ "lv12.c3": rightFor(1) }, knowsUpTo(12)));
    expect(asked).toHaveLength(5);
    expect(outcome).toMatchObject({ status: "early-sign", start: { levelId: "lv12", topicId: "lv12.c1" } });
  });

  it.each([
    ["before its check", 15],
    ["before its extra questions", 18],
    ["after its first extra question", 19],
  ])("stopped in the confirm rule %s: the start moves down to the topic not confirmed", (_name, net) => {
    const { asked, outcome } = placeNetAt(net, 6, knowsUpTo(4));
    expect(asked).toHaveLength(net);
    expect(outcome).toMatchObject({ status: "early-sign", cutStep: 3, start: { levelId: "lv4", topicId: "lv4.c4" } });
  });

  it("stopped only in step 4: the placement stands, a builds-on topic already failed stays, and step 4 is not checked", () => {
    const links = { "lv5.c1": ["lv2.b2", "lv3.b2"] };
    const child = withTopics({ "lv3.b2": false, "lv2.b2": false }, frontierChild(5, "c1"));
    const full = placeNetAt(40, 6, child, links);
    expect(full.outcome).toMatchObject({ status: "placed", cutStep: null, rootCauseStatus: "checked" });
    expect(gapsOf(full.outcome)).toEqual(["lv2.b2 for lv5.c1", "lv3.b2 for lv5.c1"]);
    const cut = placeNetAt(27, 6, child, links);
    expect(timesAsked(cut.asked, "lv3.b2")).toBe(0);
    expect(cut.outcome).toMatchObject({ status: "placed", cutStep: 4, rootCauseStatus: "not-checked", start: full.outcome.start });
    expect(gapsOf(cut.outcome)).toEqual(["lv2.b2 for lv5.c1"]);
  });
});

describe("result record", () => {
  const stateOf = (outcome: ReturnType<typeof result>, levelId: string) => outcome.levelEvidence.find((l) => l.levelId === levelId)?.state;

  it("gives every level one evidence state, lowest first", () => {
    // Probe 5 fails, levels 3 and 4 pass; the confirm rule moves the start down into level 4. lv2.b2 is asked only in step 4.
    const child = withTopics({ "lv4.c4": rightFor(3) }, frontierChild(5, "a1"));
    const { outcome } = placeWith(6, child, [], { "lv4.c4": ["lv2.b2"] });
    expect(outcome.start).toEqual({ levelId: "lv4", topicId: "lv4.c4" });
    expect(outcome.levelEvidence.map((l) => l.levelId)).toEqual(Array.from({ length: LEVELS }, (_, i) => `lv${i + 1}`));
    expect(outcome.levelEvidence.slice(0, 6).map((l) => l.state)).toEqual([
      "not-asked", "not-assessed", "checked", "checked", "not-passed", "not-reached",
    ]);
  });

  it("reads mastered for a level whose probe failed but whose key topics all passed, with a hole", () => {
    const { outcome } = placeWith(6, withTopics({ "lv5.c3": false, "lv6.a1": true, "lv6.a2": true, "lv6.a3": true, "lv6.a4": true }, knowsUpTo(5)));
    expect(stateOf(outcome, "lv5")).toBe("mastered");
    expect(stateOf(outcome, "lv6")).toBe("not-passed");
  });

  it("gives each asked topic its state, its answers and its verdict", () => {
    const { outcome } = placeNetAt(12, 6, slipsOnProbe(5, knowsUpTo(5)), { "lv5.a4": ["lv2.b2"] });
    expect(topicOf(outcome, "lv5.a3")).toEqual({ levelId: "lv5", topicId: "lv5.a3", state: "passed-test-questions", answers: [F, T, T, T, T], verdict: true });
    expect(topicOf(outcome, "lv5.b3")).toMatchObject({ state: "not-finished", answers: [F], verdict: null });
    expect(topicOf(outcome, "lv3.a3")).toMatchObject({ state: "checked-in-probe", answers: [T], verdict: null });
    expect(topicOf(outcome, "lv2.b2")).toBeUndefined();
    const failed = placeWith(6, frontierChild(5, "b2")).outcome;
    expect(topicOf(failed, "lv5.b2")).toMatchObject({ state: "not-passed", verdict: false });
    const once = placeWith(6, frontierChild(5, "b2"), [], { "lv5.b2": ["lv2.b2"] }).outcome;
    expect(topicOf(once, "lv2.b2")).toMatchObject({ state: "answered", answers: [T], verdict: null });
  });

  it("records every answer with its level, and the rules version", () => {
    const { asked, outcome } = placeWith(6, frontierChild(5, "b2"));
    expect(outcome.answers).toHaveLength(asked.length);
    expect(outcome.answers[0]).toEqual({ levelId: "lv5", topicId: asked[0].topicId, questionId: asked[0].question.id, right: true });
    expect(outcome).toMatchObject({ rulesVersion: DEFAULT_PLACEMENT_RULES.version, status: "placed", cutStep: null, rootCauseStatus: "not-needed" });
  });

  it("counts each level's right and asked answers from the answers it stored, with no count where nothing was asked", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), fc.integer(), fc.array(fc.boolean(), { minLength: 1, maxLength: 60 }), (grade, seed, script) => {
        const given: { levelId: string; right: boolean }[] = [];
        const child: Child = (question, asked) => {
          const right = script[asked.length % script.length];
          given.push({ levelId: question.levelId, right });
          return right;
        };
        const { outcome } = takeTest(begin(grade, seed), child);
        const counts = levelAnswerCounts(JSON.parse(JSON.stringify(outcome)) as typeof outcome);
        expect(counts).not.toBeNull();
        for (const { levelId, state } of outcome.levelEvidence) {
          const mine = given.filter((g) => g.levelId === levelId);
          expect(counts!.get(levelId)).toEqual(mine.length > 0 ? { correct: mine.filter((g) => g.right).length, asked: mine.length } : undefined);
          if (state === "not-asked" || state === "not-reached") expect(counts!.has(levelId)).toBe(false);
        }
        expect([...counts!.values()].reduce((sum, c) => sum + c.asked, 0)).toBe(given.length);
      }),
      { seed: 343, numRuns: 150 },
    );
  });

  describe("counts from a damaged record (P9b)", () => {
    type Stored = Parameters<typeof levelAnswerCounts>[0];
    const levelEvidence = [{ levelId: "lv1", state: "checked" }, { levelId: "lv2", state: "not-passed" }] as const;
    const VALID = { questionId: "q-ok", topicId: "lv1.a1", levelId: "lv1", right: true };
    const counts = (answers: unknown) => levelAnswerCounts({ answers, levelEvidence } as unknown as Stored);
    const without = (a: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== key));

    it("counts a valid list, and gives an empty map for no answers", () => {
      expect(counts([VALID, { ...VALID, questionId: "q-2", levelId: "lv2", right: false }])).toEqual(new Map([["lv1", { correct: 1, asked: 1 }], ["lv2", { correct: 0, asked: 1 }]]));
      expect(counts([])).toEqual(new Map());
    });

    it.each([
      ["no answer list", undefined],
      ["an answer list that is not a list", "lv1"],
      ["an entry that is not an object", [VALID, null]],
      ["an entry that is a list", [VALID, ["lv1", true]]],
      ["an entry missing both ids", [VALID, { levelId: "lv1", right: true }]],
      ["a missing question id", [VALID, { topicId: "lv1.a1", levelId: "lv1", right: true }]],
      ["an empty question id", [VALID, { ...VALID, questionId: "" }]],
      ["a question id that is not text", [VALID, { ...VALID, questionId: 7 }]],
      ["a missing topic id", [VALID, { questionId: "q-2", levelId: "lv1", right: true }]],
      ["an empty topic id", [VALID, { ...VALID, questionId: "q-2", topicId: "" }]],
      ["a missing level", [VALID, { questionId: "q-2", topicId: "lv1.a1", right: true }]],
      ["a level that is not text", [VALID, { ...VALID, questionId: "q-2", levelId: 4 }]],
      ["an unknown level", [VALID, { ...VALID, questionId: "q-2", levelId: "wrong" }]],
      ["a right/wrong that is not true or false", [VALID, { ...VALID, questionId: "q-2", right: "yes" }]],
      ["a missing right/wrong", [VALID, { questionId: "q-2", topicId: "lv1.a1", levelId: "lv1" }]],
      ["a repeated question id", [VALID, VALID]],
      ["a repeated question id on another level", [VALID, { ...VALID, levelId: "lv2", right: false }]],
    ])("gives no counts for any level with %s beside a valid entry", (_, answers) => {
      expect(counts(answers)).toBeNull();
    });

    it("gives no counts when the result has no level list to check levels against", () => {
      expect(levelAnswerCounts({ answers: [VALID], levelEvidence: undefined } as unknown as Stored)).toBeNull();
    });

    it("gives no counts for any valid list with one damaged entry anywhere in it", () => {
      const valid = fc.uniqueArray(
        fc.record({ questionId: fc.string({ minLength: 1 }), topicId: fc.string({ minLength: 1 }), levelId: fc.constantFrom("lv1", "lv2"), right: fc.boolean() }),
        { selector: (a) => a.questionId, maxLength: 20 },
      );
      const damage = fc.constantFrom<(a: Record<string, unknown>) => unknown>(
        () => null,
        () => 3,
        (a) => without(a, "questionId"),
        (a) => without(a, "topicId"),
        (a) => without(a, "levelId"),
        (a) => without(a, "right"),
        (a) => ({ ...a, questionId: "" }),
        (a) => ({ ...a, topicId: "" }),
        (a) => ({ ...a, levelId: "wrong" }),
        (a) => ({ ...a, right: 1 }),
      );
      fc.assert(fc.property(valid, fc.nat(), damage, fc.boolean(), (list, at, harm, repeat) => {
        expect(counts(list)).not.toBeNull();
        const i = list.length === 0 ? 0 : at % list.length;
        const broken: unknown[] = [...list];
        if (repeat && list.length > 0) broken.splice(at % (list.length + 1), 0, { ...list[i] });
        else broken.splice(i, list.length === 0 ? 0 : 1, harm(list[i] ?? VALID));
        expect(counts(broken)).toBeNull();
      }));
    });
  });

  it("says when step 4 is turned off", () => {
    expect(placeWith(6, frontierChild(5, "b2"), [], {}, false).outcome.rootCauseStatus).toBe("skipped");
  });
});

/** A child with its own accuracy on each topic, from a seed: the same seed, topic and count give the same answer. */
function randomChild(seed: number): Child {
  const unit = (text: string) => {
    let h = 2166136261 ^ seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0) / 4294967296;
  };
  return (question, asked) => unit(`${question.topicId}#${timesAsked(asked, question.topicId)}`) < unit(question.topicId) * 1.3;
}

const levelNumber = (levelId: string) => Number(levelId.replace(/^\D+/, ""));

describe("working level in the result record", () => {
  it("is the level step 2 settled on when the start stays in it", () => {
    const { outcome } = takeTest(begin(5), knowsUpTo(4));
    expect(outcome.start).toEqual({ levelId: "lv5", topicId: "lv5.a1" });
    expect(outcome.workingLevel).toBe("lv5");
  });

  it.each([
    ["the boundary check", withTopics({ "lv4.c3": rightFor(1) }, knowsUpTo(4)), "lv4.c3"],
    ["the confirm rule", withTopics({ "lv4.c4": rightFor(3) }, frontierChild(5, "a1")), "lv4.c4"],
  ])("stays at the level step 2 settled on when %s moves the start into the level below", (_name, child, topicId) => {
    const { outcome } = placeWith(6, child);
    expect(outcome.start).toEqual({ levelId: "lv4", topicId });
    expect(outcome.workingLevel).toBe("lv5");
  });

  it("is the level a fast climb settled on, never a level it jumped over", () => {
    // Jumps pass levels 4, 6 and 8; the jump to 11 fails, and the skipped level 10 fails too.
    const failed = takeTest(begin(3), knowsUpTo(9)).outcome;
    expect(failed.levels.filter((l) => l.by === "jump").map((l) => l.levelId)).toEqual(["lv4", "lv6", "lv8"]);
    expect(failed.workingLevel).toBe("lv10");
    // The jump to 11 fails, the skipped level 10 passes: 11.
    const passed = takeTest(begin(3), knowsUpTo(10)).outcome;
    expect(probedRungs(passed)).toEqual([2, 3, 5, 7, 9, 11, 10]);
    expect(passed.workingLevel).toBe("lv11");
  });

  it.each([
    ["probes the level above", 6, 5, "lv6"],
    ["reuses a level above that already failed", 9, 7, "lv8"],
  ])("is the higher level when every key topic of the first one is mastered and the climb %s", (_name, grade, slips, level) => {
    const { outcome } = placeWith(grade, slipsOnProbe(slips, knowsUpTo(slips)));
    expect(outcome.levels).toContainEqual({ levelId: `lv${slips}`, passed: true, by: "key-topics" });
    expect(outcome.start?.levelId).toBe(level);
    expect(outcome.workingLevel).toBe(level);
  });

  it("is null for a Clear", () => {
    const { outcome } = placeWith(20, knowsUpTo(12));
    expect(outcome.status).toBe("clear");
    expect(outcome.workingLevel).toBeNull();
  });

  it.each([
    ["the boundary check", { "lv12.c3": rightFor(1) }, "lv12.c3"],
    ["the confirm rule", { "lv12.c4": rightFor(3) }, "lv12.c4"],
  ])("keeps the top level for a Clear candidate that %s pulls back", (_name, topics, topicId) => {
    const { outcome } = placeWith(20, withTopics(topics, knowsUpTo(12)));
    expect(outcome.status).toBe("placed");
    expect(outcome.start).toEqual({ levelId: "lv12", topicId });
    expect(outcome.workingLevel).toBe("lv12");
  });

  it.each([
    ["in the climb", 3, 6, knowsUpTo(8), "lv6"],
    ["checking the level a failed jump skipped", 8, 3, knowsUpTo(4), "lv4"],
    ["in the start probe's check", 3, 5, withTopics({ "lv4.c3": false }, knowsUpTo(10)), "lv4"],
  ])("is the start topic's level when the safety net stopped step 2 %s", (_name, net, grade, child, level) => {
    const { outcome } = placeNetAt(net, grade, child);
    expect(outcome.cutStep).toBe(2);
    expect(outcome.start?.levelId).toBe(level);
    expect(outcome.workingLevel).toBe(level);
  });

  it("is the level of the re-climb when the safety net stops it in step 3", () => {
    const scripts: Record<string, boolean[]> = { "L11.t19": [F, F, F, F, F, F, F, F], "L11.t13": [T, F, T, T, T, T, T, T] };
    const { outcome } = simTest(12, scripted((t) => scripts[t] ?? (t.startsWith("L11.") ? [T, F, T, F, T, T, T, T] : undefined)));
    expect(outcome.cutStep).toBe(3);
    expect(outcome.workingLevel).toBe("L12");
  });

  it("survives a round trip through JSON", () => {
    const { outcome } = placeWith(6, withTopics({ "lv4.c4": rightFor(3) }, frontierChild(5, "a1")));
    expect(JSON.parse(JSON.stringify(outcome)).workingLevel).toBe("lv5");
  });
});

describe("gap evidence", () => {
  it("never lets an untested topic in a gap push out a builds-on gap the test saw, and the start does not move", () => {
    // lv5.a2 is untested and counts toward lv5.a3's gap. It takes no slot, so step 4 still checks lv4.b2.
    const child = withTopics({ "lv5.a3": false, "lv4.b2": false }, knowsUpTo(5));
    const on = placeWith(6, child, ["lv5.a2"], { "lv6.a1": ["lv4.b2"] });
    const off = placeWith(6, child, ["lv5.a2"], { "lv6.a1": ["lv4.b2"] }, false);
    expect(on.outcome.start).toEqual({ levelId: "lv6", topicId: "lv6.a1" });
    expect(off.outcome.start).toEqual(on.outcome.start);
    expect(on.outcome.rootCauseStatus).toBe("checked");
    expect(gapsOf(on.outcome)).toEqual(["lv5.a3", "lv4.b2 for lv6.a1"]);
    for (const gap of on.outcome.gapTopics) expect(missedIn(on.outcome, gap.topicId)).toBe(true);
  });

  it("keeps two holes the test saw, and then asks no builds-on topic", () => {
    const child = withTopics({ "lv5.a2": false, "lv5.a3": false, "lv5.c1": false, "lv5.c2": false, "lv5.c3": false, "lv3.b2": false }, knowsUpTo(5));
    const { asked, outcome } = placeWith(6, child, [], { "lv5.c1": ["lv3.b2"] });
    expect(gapsOf(outcome)).toEqual(["lv5.a2", "lv5.a3"]);
    expect(outcome.gapTopics.every((gap) => missedIn(outcome, gap.topicId))).toBe(true);
    expect(timesAsked(asked, "lv3.b2")).toBe(0);
  });
});

describe("safety net invariants for any child", () => {
  // Every topic builds on the same topic one level down; some topics are untested. Banks hold exactly 15 questions per
  // key topic and 8 per other topic, so running out of questions would throw.
  const untested = ["L3.t2", "L4.t5", "L5.t10", "L6.t0", "L7.t18", "L8.t12", "L9.t1", "L10.t16"];
  const ladder = simLadder({ untested });
  for (const [i, level] of ladder.entries()) {
    if (i === 0) continue;
    for (const topic of level.groups.flatMap((g) => g.topics)) topic.buildsOn = [topic.id.replace(level.id, ladder[i - 1].id)];
  }
  const order = ladder.flatMap((level) => level.groups.flatMap((group) => group.topics));
  const isKey = new Map(order.map((topic) => [topic.id, topic.key]));

  it("ends within 60 questions, at most 15 on a key topic and 8 on another, nothing served twice, gaps below the start", () => {
    const statuses = new Set<string>();
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 14 }), fc.integer(), fc.integer(), (grade, seed, childSeed) => {
        const { asked, outcome } = takeTest(begin(grade, seed, ladder), randomChild(childSeed));
        statuses.add(outcome.status);
        expect(asked.length).toBeLessThanOrEqual(MOST_QUESTIONS);
        for (const q of asked) expect(timesAsked(asked, q.topicId)).toBeLessThanOrEqual(isKey.get(q.topicId) ? 15 : 8);
        expect(new Set(asked.map((q) => q.question.id)).size).toBe(asked.length);
        expect(new Set(asked.map((q) => q.question.prompt)).size).toBe(asked.length);
        const probed = outcome.levels.filter((l) => l.by === "probe").map((l) => l.levelId);
        expect(new Set(probed).size).toBe(probed.length);
        const startAt = outcome.start ? order.findIndex((t) => t.id === outcome.start!.topicId) : order.length;
        for (const gap of outcome.gapTopics) {
          expect(order.findIndex((t) => t.id === gap.topicId)).toBeLessThan(startAt);
          expect(missedIn(outcome, gap.topicId)).toBe(true);
        }
        expect(outcome.workingLevel === null).toBe(outcome.status === "clear");
        if (outcome.start) {
          expect(levelNumber(outcome.workingLevel!)).toBeGreaterThanOrEqual(levelNumber(outcome.start.levelId));
          if (outcome.cutStep === 2) expect(outcome.workingLevel).toBe(outcome.start.levelId);
        }
        expect(outcome.levelEvidence).toHaveLength(LEVELS);
        if (outcome.status === "early-sign") expect([2, 3]).toContain(outcome.cutStep);
        if (outcome.status !== "clear") return;
        expect(outcome.start).toBeNull();
        const lastTested = order.findLast((t) => t.tested)!;
        expect(outcome.topicStates.find((t) => t.topicId === lastTested.id)?.answers.slice(0, 5)).toEqual([T, T, T, T, T]);
      }),
      { seed: 310, numRuns: 300 },
    );
    expect([...statuses].sort()).toEqual(["clear", "early-sign", "placed"]);
  });

  it("never serves one visible prompt twice when two topics share questions", () => {
    // In every level, t1 and t2 share four prompts (with their own ids) on top of eight of their own.
    const shared = simLadder();
    for (const level of shared) {
      const [t1, t2] = [1, 2].map((n) => level.groups[0].topics[n]);
      for (const topic of [t1, t2]) {
        for (let q = 0; q < 4; q++) topic.questions.push({ id: `${topic.id}.shared${q}`, prompt: `${level.id} shared prompt ${q}` });
      }
    }
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 14 }), fc.integer(), fc.integer(), (grade, seed, childSeed) => {
        const { asked } = takeTest(begin(grade, seed, shared), randomChild(childSeed));
        expect(new Set(asked.map((q) => q.question.prompt)).size).toBe(asked.length);
      }),
      { seed: 311, numRuns: 200 },
    );
  });
});
