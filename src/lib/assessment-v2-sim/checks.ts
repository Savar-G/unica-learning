// The fixed answer sequences of UNI-305, pinned on the invented ladder, and the random-child rule check (the prototype's
// fuzz) on any simulation ladder, on the real engine.
import { result as resultOf, type PlacementResult, type PlacementState } from "@/lib/assessment-v2";
import { Random } from "./child";
import { LEVELS, MOST_ON_KEY, MOST_ON_OTHER } from "./ladder";
import { MOST_QUESTIONS, takeTest, type Setup, type Taken } from "./simulate";

const F = false;
const T = true;

export interface FixedSequence {
  name: string;
  grade: number;
  /** The answers on a topic by how many questions it had before; a topic with no script is answered right. */
  script: (topicId: string) => readonly boolean[] | undefined;
  expect: {
    status: PlacementResult["status"];
    cutStep: PlacementResult["cutStep"];
    /** The start topic id; null for a Clear. */
    start: string | null;
    questions?: number;
    /** The levels probed, in order. */
    probes?: string[];
    /** Gap topics as "<topic id> <source>". */
    gaps?: string[];
    levelStates?: Record<string, string>;
  };
}

const keySix = (answers: boolean[]) => (id: string) => (id.endsWith(".t6") ? answers : undefined);
const climbKnownKey: Record<string, boolean[]> = { "L11.t19": [F, F, F, F, F, F, F, F], "L11.t13": [T, F, T, T, T, T, T, T] };

/** The three sequences UNI-305 pins the safety net with, and their expected results. */
export const FIXED_SEQUENCES: readonly FixedSequence[] = [
  {
    // Going down always finishes, then the net stops step 3 at once.
    name: "descent",
    grade: 12,
    script: keySix([F, T, T, F, T, F, T, F]),
    expect: { status: "early-sign", cutStep: 3, start: "L1.t0", questions: 60, probes: ["L11", "L9", "L5", "L3", "L2", "L1"] },
  },
  {
    // The net stops a two-level jump at question 40; the start is topic 1 of the skipped level.
    name: "climb",
    grade: 3,
    script: keySix([F, T, T, F, T, T, T, T]),
    expect: {
      status: "early-sign", cutStep: 2, start: "L10.t0", questions: 40, probes: ["L2", "L3", "L5", "L7", "L9"],
      levelStates: { L10: "not-asked", L11: "not-finished" },
    },
  },
  {
    // The net stops the re-climb; the start is topic 1 of the next level, and the hole stays.
    name: "climb-known-key",
    grade: 12,
    script: (id) => climbKnownKey[id] ?? (id.startsWith("L11.") ? [T, F, T, F, T, T, T, T] : undefined),
    expect: { status: "early-sign", cutStep: 3, start: "L12.t0", gaps: ["L11.t19 hole"], levelStates: { L11: "mastered" } },
  },
];

/**
 * One line for each way a sequence's result differs from what is expected. The sequences name invented topics, so they
 * run only on the invented ladder (inventedSetup).
 */
export function fixedSequenceFailures(setup: Setup, sequences: readonly FixedSequence[] = FIXED_SEQUENCES): string[] {
  if (setup.sim.realLevels.length > 0) throw new Error("The fixed answer sequences are pinned on the invented ladder: run them on inventedSetup().");
  const out: string[] = [];
  for (const { name, grade, script, expect } of sequences) {
    let taken: Taken;
    try {
      // A scripted topic is wrong past the end of its script.
      taken = takeTest(setup, grade, 7, (t, before) => {
        const answers = script(setup.sim.topicId(t));
        return answers ? (answers[before] ?? false) : true;
      });
    } catch (error) {
      out.push(`${name}: the test threw: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const { result } = taken;
    const got = {
      status: result.status,
      cutStep: result.cutStep,
      start: result.start?.topicId ?? null,
      questions: taken.questions,
      probes: result.levels.filter((l) => l.by === "probe").map((l) => l.levelId),
      gaps: result.gapTopics.map((g) => `${g.topicId} ${g.source}`),
      levelStates: Object.fromEntries(result.levelEvidence.map((l) => [l.levelId, l.state])),
    };
    const show = (value: unknown) => (Array.isArray(value) ? `[${value.join(", ")}]` : String(value));
    for (const key of ["status", "cutStep", "start", "questions", "probes", "gaps"] as const) {
      const want = expect[key];
      if (want !== undefined && show(want) !== show(got[key])) out.push(`${name}: ${key} ${show(got[key])}, expected ${show(want)}`);
    }
    for (const [level, state] of Object.entries(expect.levelStates ?? {})) {
      if (got.levelStates[level] !== state) out.push(`${name}: ${level} ${got.levelStates[level]}, expected ${state}`);
    }
  }
  return out;
}

/** The rules every test keeps, whatever the child answers. */
export function testProblems(taken: Taken, setup: Setup): string[] {
  const out: string[] = [];
  const { result, asked } = taken;
  if (asked.length > MOST_QUESTIONS) out.push(`${asked.length} questions, more than ${MOST_QUESTIONS}`);
  if (taken.onKey > MOST_ON_KEY) out.push(`${taken.onKey} questions on a key topic, most ${MOST_ON_KEY}`);
  if (taken.onOther > MOST_ON_OTHER) out.push(`${taken.onOther} questions on another topic, most ${MOST_ON_OTHER}`);
  if (new Set(asked.map((q) => q.question.id)).size !== asked.length) out.push("a question served twice");
  if (new Set(asked.map((q) => q.question.prompt)).size !== asked.length) out.push("a prompt served twice");
  const probed = result.levels.filter((l) => l.by === "probe").map((l) => l.levelId);
  if (new Set(probed).size !== probed.length) out.push("a level probed twice");
  if (result.gapTopics.length > setup.rules.maxGapSlots) out.push(`${result.gapTopics.length} gap topics`);
  for (const gap of result.gapTopics) if (setup.sim.topicIndex(gap.topicId) >= taken.start) out.push(`gap ${gap.topicId} is not below the start`);
  if (result.levelEvidence.length !== LEVELS) out.push(`${result.levelEvidence.length} level evidence entries`);
  if (result.status === "early-sign" && result.cutStep !== 2 && result.cutStep !== 3) out.push(`early sign with cut step ${result.cutStep}`);
  if (result.status !== "early-sign" && (result.cutStep === 2 || result.cutStep === 3)) out.push(`a step-${result.cutStep} stop without an early sign`);
  if (result.status === "clear") {
    if (result.start !== null) out.push("a Clear with a start topic");
    const top = result.topicStates.find((s) => s.topicId === setup.sim.topicId(setup.sim.top - 1));
    if (top?.answers.slice(0, setup.rules.confirmStreak).filter(Boolean).length !== setup.rules.confirmStreak) out.push("a Clear without the top topic right 5 of 5");
  }
  return out;
}

/** Every this many random children, the result is checked again from the state read back from JSON. */
const REPLAY_EVERY = 10;

/**
 * Random children on every grade from Kindergarten past the top: each topic has its own right chance, so the answers
 * are uneven. One line for each broken rule, and for each child whose result differs when its answers are replayed
 * from JSON (the engine keeps no hidden state).
 */
export function fuzzFailures(setup: Setup, runs: number, seed: number): string[] {
  const out: string[] = [];
  for (let run = 0; run < runs; run++) {
    const random = Random.stream(seed, `fuzz/${run}`);
    const grade = random.int(0, 14);
    const chance = Array.from({ length: setup.sim.top }, () => Math.min(1, random.next() * 1.3));
    let taken: Taken;
    try {
      taken = takeTest(setup, grade, random.int(0, 0x7fffffff), (t) => random.next() < chance[t]);
    } catch (error) {
      out.push(`rule check run ${run}: the test threw: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    for (const problem of testProblems(taken, setup)) out.push(`rule check run ${run} (grade ${grade}): ${problem}`);
    if (run % REPLAY_EVERY === 0) {
      const replayed = resultOf(JSON.parse(JSON.stringify(taken.state)) as PlacementState);
      if (JSON.stringify(replayed) !== JSON.stringify(taken.result)) out.push(`rule check run ${run}: the result changes when replayed from JSON`);
    }
  }
  return out;
}
