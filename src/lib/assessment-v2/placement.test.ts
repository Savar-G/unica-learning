import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLACEMENT_RULES,
  answer,
  next,
  result,
  start,
  type Ladder,
  type PlacementState,
  type ServedQuestion,
} from "@/lib/assessment-v2";

// An invented ladder: 12 levels "lv1".."lv12", two groups of three topics each, key topics a1, b1 and b3.
const LEVELS = 12;
const QUESTIONS_PER_TOPIC = 10;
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

function begin(grade: number, seed = 7, ladder = inventedLadder()) {
  return start({ grade, ladder, rules: DEFAULT_PLACEMENT_RULES, seed });
}

function takeTest(state: PlacementState, child: Child, { roundTrip = false } = {}) {
  const asked: ServedQuestion[] = [];
  for (let step = next(state); step !== "finished"; step = next(state)) {
    if (asked.length > 200) throw new Error("the test never finished");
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
        // The working level failed (or is past the top) and the level below it passed (or is level 1).
        const working = workingRung(outcome);
        const result = new Map(outcome.levels.map((l) => [Number(l.levelId.slice(2)), l.passed]));
        if (working === "clear") expect(result.get(LEVELS)).toBe(true);
        else {
          expect(result.get(working)).toBe(false);
          if (working > 1) expect(result.get(working - 1)).toBe(true);
        }
      }),
      { seed: 305, numRuns: 300 },
    );
  });
});

// A second invented ladder for the start topic: 12 levels, groups a, b and c of four topics each; the third topic of
// each group (a3, b3, c3) is its key topic. `untested` lists topic ids marked tested: false.
function groupedLadder(untested: string[] = []): Ladder {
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
            buildsOn: [],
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

function placeWith(grade: number, child: Child, untested: string[] = []) {
  return takeTest(begin(grade, 7, groupedLadder(untested)), child);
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
    expect(lastOnRung(asked, 5)).toEqual(["lv5.a3", "lv5.a3", "lv5.b3", "lv5.b2", "lv5.b2", "lv5.b1", "lv5.b1", "lv5.b1"]);
  });

  it("frontier in the first group: a3's probe answer counts, so one more wrong fails it", () => {
    const { asked } = placeWith(6, frontierChild(5, "a2"));
    expect(lastOnRung(asked, 5)).toEqual(["lv5.a3", "lv5.a2", "lv5.a2", "lv5.a1", "lv5.a1", "lv5.a1"]);
  });

  it("frontier in the last group: reuses the probe's fresh check verdict on c3", () => {
    const { asked, outcome } = placeWith(6, frontierChild(5, "c3"));
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv5", topicId: "lv5.c3" });
    // The probe asks c3 once and its fresh check asks it twice more (2 wrong); step 3 never asks c3 again.
    expect(asked.slice(0, 5).map((q) => q.topicId)).toEqual(["lv5.a3", "lv5.b3", "lv5.c3", "lv5.c3", "lv5.c3"]);
    expect(lastOnRung(asked, 5)).toEqual(["lv5.a3", "lv5.a3", "lv5.b3", "lv5.b3", "lv5.c2", "lv5.c2", "lv5.c2"]);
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
    // a3 and b3 count their probe miss: 2/3 asks to 5 (4/5). c3 has no answer yet: 3/3.
    const step3 = asked.filter((q) => rungOf(q) === 5).slice(2).map((q) => q.topicId.split(".")[1]);
    expect(step3).toEqual(["a3", "a3", "a3", "a3", "b3", "b3", "b3", "b3", "c3", "c3", "c3"]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv6", topicId: "lv6.a1" });
  });

  it("makes a level above that already failed the working level, without a new probe", () => {
    const { asked, outcome } = placeWith(9, slipsOnProbe(7, knowsUpTo(7)));
    expect(probedRungs(outcome)).toEqual([8, 6, 7]);
    expect(outcome.levels).toContainEqual({ levelId: "lv7", passed: true, by: "key-topics" });
    // Level 8 was probed once, first (a3 and b3 wrong); after level 7 passes, step 3 checks a3 and halves a1..a3.
    expect(asked.filter((q) => q.topicId === "lv8.b3")).toHaveLength(1);
    expect(lastOnRung(asked, 8)).toEqual(["lv8.a3", "lv8.a2", "lv8.a2", "lv8.a1", "lv8.a1"]);
    expect(outcome.placement).toEqual({ kind: "topic", levelId: "lv8", topicId: "lv8.a1" });
  });

  it("clears the ladder when every key topic of the top level is mastered", () => {
    const { outcome } = placeWith(20, slipsOnProbe(12, knowsUpTo(12)));
    expect(outcome.levels).toContainEqual({ levelId: "lv12", passed: true, by: "key-topics" });
    expect(outcome.placement).toEqual({ kind: "clear", topLevelId: "lv12" });
  });
});

describe("start topic invariants for any child", () => {
  it("asks no untested topic and places on a topic of the working level with only untested topics walked over", () => {
    const untested = ["lv3.a1", "lv4.a4", "lv4.b1", "lv5.b2", "lv6.c4", "lv7.a2"];
    const ladder = groupedLadder(untested);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), fc.integer(), fc.array(fc.boolean(), { minLength: 1, maxLength: 60 }), (grade, seed, script) => {
        const child: Child = (_question, asked) => script[asked.length % script.length];
        const { asked, outcome } = takeTest(begin(grade, seed, ladder), child);
        expect(asked.some((q) => untested.includes(q.topicId))).toBe(false);
        expect(new Set(asked.map((q) => q.question.id)).size).toBe(asked.length);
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
