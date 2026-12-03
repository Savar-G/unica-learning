import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLACEMENT_RULES,
  answer,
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
    // No cap on length yet (the safety net comes later): a child who fails every probe and then passes every level on
    // its key topics takes over 200 questions on 12 levels.
    if (asked.length > 400) throw new Error("the test never finished");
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
  return outcome.placement.kind === "topic" ? Number(outcome.placement.levelId.slice(2)) : "clear";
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

  it("refuses an answer after the test is finished", () => {
    const { state } = takeTest(begin(5), knowsUpTo(4));
    const question = { levelId: "lv1", topicId: "lv1.a1", question: { id: "lv1.a1.q0", prompt: "" } };
    expect(() => answer(state, question, true)).toThrow(/finished/);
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
    return onRung < onKeys.length ? onKeys[onRung] : checkAnswers[onRung - onKeys.length];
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a1" });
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

  it("child far behind steps down two levels, then halves", () => {
    const outcome = takeTest(begin(9), knowsUpTo(1)).outcome;
    expect(probedRungs(outcome)).toEqual([8, 6, 3, 2, 1]);
    expect(workingRung(outcome)).toBe(2);
  });

  it("a child who knows nothing works at level 1", () => {
    const outcome = takeTest(begin(9), knowsUpTo(0)).outcome;
    expect(workingRung(outcome)).toBe(1);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv1", topicId: "lv1.a1" });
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
    expect(outcome.placement).toEqual({ kind: "clear", topLevelId: "lv12" });
    expect(outcome.rulesVersion).toBe(DEFAULT_PLACEMENT_RULES.version);
  });

  it("finds the first level a threshold child does not know, from every grade", () => {
    for (let grade = 0; grade <= 9; grade++) {
      for (let knows = 0; knows <= LEVELS; knows++) {
        const working = workingRung(takeTest(begin(grade), knowsUpTo(knows)).outcome);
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a2" });
  });

  it("frontier in a middle group: passes the earlier key topic, then halves b1..b3", () => {
    const { asked, outcome } = placeWith(6, frontierChild(5, "b2"));
    expect(probedRungs(outcome)).toEqual([5, 3, 4]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.b2" });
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.c3" });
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a1" });
  });

  it("never asks an untested topic, and moves the start down over untested topics right below it", () => {
    const untested = ["lv5.a4", "lv5.b1"];
    const { asked, outcome } = placeWith(6, frontierChild(5, "b2"), untested);
    expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
    // Halving over the tested b2, b3 finds b2; b1 and a4 below it are untested, so the start is a4.
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a4" });
  });

  it("the walk down stops at the level's first topic, even when the level below ends untested", () => {
    const untested = ["lv5.a1", "lv5.a2", "lv4.c4"];
    const { asked, outcome } = placeWith(6, frontierChild(5, "a1"), untested);
    expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a1" });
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv6", topicId: "lv6.a1" });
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv8", topicId: "lv8.a1" });
  });

  it("clears the ladder when every key topic of the top level is mastered", () => {
    const { outcome } = placeWith(20, slipsOnProbe(12, knowsUpTo(12)));
    expect(outcome.levels).toContainEqual({ levelId: "lv12", passed: true, by: "key-topics" });
    expect(outcome.placement).toEqual({ kind: "clear", topLevelId: "lv12" });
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
        const startAt = outcome.placement.kind === "topic" ? order.indexOf(outcome.placement.topicId) : order.length;
        for (const hole of outcome.gapTopics) {
          expect(order.indexOf(hole.topicId)).toBeLessThan(startAt);
          expect(untested.includes(hole.topicId) || asked.some((q) => q.topicId === hole.topicId)).toBe(true);
        }
        expect(outcome.gapTopics.length).toBeLessThanOrEqual(DEFAULT_PLACEMENT_RULES.maxGapSlots);
        if (outcome.placement.kind !== "topic") return;
        const { levelId, topicId } = outcome.placement;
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.c1" });
    // a3: the probe, one more wrong for its check, then two wrong in the fresh second check.
    expect(timesAsked(asked, "lv5.a3")).toBe(4);
  });

  it("keeps the lower gap topics that failed their own check when the key topic passes its second check", () => {
    const child = withTopics({ "lv5.a2": false, "lv5.a3": wrongFor(2), "lv5.c1": false, "lv5.c2": false, "lv5.c3": false }, knowsUpTo(5));
    const { outcome } = placeWith(6, child);
    expect(holesOf(outcome)).toEqual(["lv5.a2"]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.c1" });
  });

  it("makes a gap of three topics the start, without checking the next key topic", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.a1": false, "lv5.a2": false, "lv5.a3": false }, knowsUpTo(5)));
    expect(holesOf(outcome)).toEqual([]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a1" });
    expect(timesAsked(asked, "lv5.b3")).toBe(1);
  });

  it("makes a hole the start when the list of holes has no room for it", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.a2": false, "lv5.a3": false, "lv5.c3": false }, knowsUpTo(5)));
    expect(holesOf(outcome)).toEqual(["lv5.a2", "lv5.a3"]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.c3" });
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv6", topicId: "lv6.b1" });
  });

  it("still gives a fresh check when the one miss of a probe that reused a verdict is a probe answer", () => {
    const lv6ab = Object.fromEntries(["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"].map((t) => [`lv6.${t}`, true]));
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.c3": false, ...lv6ab }, knowsUpTo(5)));
    expect(asked.filter((q) => rungOf(q) === 6).slice(0, 7).map((q) => q.topicId.split(".")[1])).toEqual(["a3", "a3", "a3", "b3", "c3", "c3", "c3"]);
    expect(outcome.levels).toContainEqual({ levelId: "lv6", passed: false, by: "probe" });
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv6", topicId: "lv6.c1" });
  });

  it("has no next key topic after the top level's last key topic, so a gap there is the start", () => {
    const { outcome } = placeWith(20, withTopics({ "lv12.c3": false }, knowsUpTo(12)));
    expect(holesOf(outcome)).toEqual([]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv12", topicId: "lv12.c3" });
  });

  it("counts untested topics right below a gap toward its size", () => {
    const { outcome } = placeWith(6, withTopics({ "lv5.a3": false }, knowsUpTo(5)), ["lv5.a2"]);
    expect(holesOf(outcome)).toEqual(["lv5.a2", "lv5.a3"]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv6", topicId: "lv6.a1" });
  });

  it("makes a gap the start when the untested topics below it bring it to three topics", () => {
    const { outcome } = placeWith(6, withTopics({ "lv5.a3": false }, knowsUpTo(5)), ["lv5.a1", "lv5.a2"]);
    expect(holesOf(outcome)).toEqual([]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a1" });
  });
});

describe("boundary check", () => {
  it("gives the last key topic of the level below a full check when the start is in the working level's first group", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv4.c3": rightFor(1) }, knowsUpTo(4)));
    expect(outcome.levels).toContainEqual({ levelId: "lv4", passed: true, by: "probe" });
    // Its probe answer counts as the first answer of the check: two more questions, both wrong.
    expect(timesAsked(asked, "lv4.c3")).toBe(3);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv4", topicId: "lv4.c3" });
  });

  it("gives the top level's last key topic a full check before a Clear", () => {
    const { asked, outcome } = placeWith(20, withTopics({ "lv12.c3": rightFor(1) }, knowsUpTo(12)));
    expect(timesAsked(asked, "lv12.c3")).toBe(3);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv12", topicId: "lv12.c3" });
  });
});

describe("confirm rule", () => {
  it("moves the start down to the tested topic below it when that topic is not right 5 of 5", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.b1": rightFor(3) }, frontierChild(5, "b2")));
    expect(timesAsked(asked, "lv5.b1")).toBe(4);
    // The second step checks a4 (5 of 5), so the start stays at b1.
    expect(timesAsked(asked, "lv5.a4")).toBe(5);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.b1" });
  });

  it("moves the start down at most twice", () => {
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.b1": rightFor(3), "lv5.a4": rightFor(3) }, frontierChild(5, "b2")));
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.a4" });
    // a3 is never confirmed: its probe answer and the two more of its check.
    expect(timesAsked(asked, "lv5.a3")).toBe(3);
  });

  it("crosses into the level below", () => {
    const { outcome } = placeWith(6, withTopics({ "lv4.c4": rightFor(3) }, frontierChild(5, "a1")));
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv4", topicId: "lv4.c4" });
  });

  it("stops at a hole, then walks the start down over untested topics but not into the level below", () => {
    const untested = ["lv6.a1", "lv6.a2", "lv6.a4", "lv5.c4"];
    const { asked, outcome } = placeWith(6, withTopics({ "lv5.c3": false, "lv6.a3": rightFor(3) }, knowsUpTo(5)), untested);
    expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
    // c3: the probe, two in its fresh check, two in the hole rule's second check; never confirmed.
    expect(timesAsked(asked, "lv5.c3")).toBe(5);
    expect(holesOf(outcome)).toEqual(["lv5.c3"]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv6", topicId: "lv6.a1" });
  });
});

describe("Clear", () => {
  it("needs the top level's last topic right 5 of 5", () => {
    const clear = placeWith(20, knowsUpTo(12));
    expect(clear.outcome.placement).toEqual({ kind: "clear", topLevelId: "lv12" });
    expect(timesAsked(clear.asked, "lv12.c4")).toBe(5);
    const slip = placeWith(20, withTopics({ "lv12.c4": rightFor(3) }, knowsUpTo(12)));
    expect(slip.outcome.placement).toEqual({ kind: "topic", levelId: "lv12", topicId: "lv12.c4" });
  });

  it("can come with a level that was never asked", () => {
    const { asked, outcome } = placeWith(10, knowsUpTo(12));
    expect(outcome.levels).toContainEqual({ levelId: "lv11", passed: true, by: "jump" });
    expect(asked.some((q) => rungOf(q) === 11)).toBe(false);
    expect(outcome.placement).toEqual({ kind: "clear", topLevelId: "lv12" });
  });

  it("keeps every hole", () => {
    const { outcome } = placeWith(6, withTopics({ "lv5.c3": false }, knowsUpTo(12)));
    expect(outcome.placement).toEqual({ kind: "clear", topLevelId: "lv12" });
    expect(holesOf(outcome)).toEqual(["lv5.c3"]);
  });
});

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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.b2" });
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
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.c1" });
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
    const links = { "lv12.c4": ["lv5.b2"], "lv12.a1": ["lv5.b1"] };
    const child = withTopics({ "lv5.c3": false, "lv5.b2": false, "lv5.b1": false }, knowsUpTo(12));
    const on = placeWith(6, child, [], links);
    const off = placeWith(6, child, [], links, false);
    expect(on.outcome.placement).toEqual({ kind: "clear", topLevelId: "lv12" });
    expect(on.asked).toEqual(off.asked);
    expect(gapsOf(on.outcome)).toEqual(["lv5.c3"]);
  });
});

describe("gap topics for any child", () => {
  it("keep the same start with the root-cause check on or off, and fill at most two slots, holes first, lowest first", () => {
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
        expect(on.outcome.placement).toEqual(off.outcome.placement);
        expect(on.asked.slice(0, off.asked.length)).toEqual(off.asked);
        expect(off.outcome.gapTopics.every((gap) => gap.source === "hole")).toBe(true);
        expect(mostOnOneTopic(on.asked)).toBeLessThanOrEqual(MOST_ON_ONE_TOPIC);

        const gaps = on.outcome.gapTopics;
        sources.add(gaps.map((gap) => gap.source).join(" "));
        const { placement } = on.outcome;
        const startAt = placement.kind === "topic" ? order.indexOf(placement.topicId) : order.length;
        expect(gaps.length).toBeLessThanOrEqual(DEFAULT_PLACEMENT_RULES.maxGapSlots);
        expect(new Set(gaps.map((gap) => gap.topicId)).size).toBe(gaps.length);
        const ranks = gaps.map((gap) => (gap.source === "hole" ? 0 : order.length) + order.indexOf(gap.topicId));
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
        for (const gap of gaps) {
          expect(order.indexOf(gap.topicId)).toBeLessThan(startAt);
          if (gap.source === "hole") expect("explains" in gap).toBe(false);
          else {
            expect(placement.kind).toBe("topic");
            expect(gap.explains).toEqual(placement.kind === "topic" ? { levelId: placement.levelId, topicId: placement.topicId } : undefined);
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
