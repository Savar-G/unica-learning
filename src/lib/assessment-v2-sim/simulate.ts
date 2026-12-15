// Runs simulated children through the real placement engine (start, next, answer, result) on the simulation ladder (the
// real structure of every frozen level, invented elsewhere: ladder.ts) and counts what the launch bars read. One cell is
// one (band, child type, seed); every cell is checked on its own.
import {
  DEFAULT_PLACEMENT_RULES,
  answer,
  next,
  result,
  start,
  type Ladder,
  type PlacementResult,
  type PlacementRules,
  type PlacementState,
  type ServedQuestion,
} from "@/lib/assessment-v2";
import { BANDS, CHILD_TYPES, Random, drawChild, fitsBand, rightChance, trueStart, type Band, type ChildType, type SimChild } from "./child";
import { INVENTED, MOST_ON_KEY, MOST_ON_OTHER, launchLadder, type SimLadder } from "./ladder";

/** A test that has not finished after this many questions is broken. */
export const MOST_QUESTIONS = 60;

/** The ladder and rules sealed by one start, so every simulated test shares them, and the ladder's line numbers. */
export interface Setup {
  ladder: Ladder;
  rules: PlacementRules;
  sim: SimLadder;
}

/** The launch-bar setup: the real structure of every level in real-ladder.json, invented elsewhere. */
export function simSetup(rules: PlacementRules = DEFAULT_PLACEMENT_RULES, sim: SimLadder = launchLadder()): Setup {
  const state = start({ grade: 1, ladder: sim.ladder, rules, seed: 0 });
  return { ladder: state.ladder, rules: state.rules, sim };
}

/** The invented ladder alone, which the fixed answer sequences are pinned on. */
export const inventedSetup = (rules: PlacementRules = DEFAULT_PLACEMENT_RULES): Setup => simSetup(rules, INVENTED);

export interface Taken {
  /** The start topic's line number; the ladder's top for a Clear. */
  start: number;
  questions: number;
  /** The most questions on one key topic, and on one other topic. */
  onKey: number;
  onOther: number;
  asked: ServedQuestion[];
  state: PlacementState;
  result: PlacementResult;
}

/** One whole test. `answerOf` gets the topic's line number and how many questions it had before. */
export function takeTest(setup: Setup, grade: number, seed: number, answerOf: (t: number, before: number) => boolean): Taken {
  let state = start({ grade, ladder: setup.ladder, rules: setup.rules, seed });
  const times = new Map<number, number>();
  const asked: ServedQuestion[] = [];
  for (let step = next(state); step !== "finished"; step = next(state)) {
    if (asked.length >= MOST_QUESTIONS) throw new Error(`The test did not finish in ${MOST_QUESTIONS} questions.`);
    const t = setup.sim.topicIndex(step.topicId);
    const before = times.get(t) ?? 0;
    times.set(t, before + 1);
    asked.push(step);
    state = answer(state, step, answerOf(t, before));
  }
  let onKey = 0;
  let onOther = 0;
  for (const [t, n] of times) {
    if (setup.sim.isKey(t)) onKey = Math.max(onKey, n);
    else onOther = Math.max(onOther, n);
  }
  const outcome = result(state);
  return { start: outcome.start ? setup.sim.topicIndex(outcome.start.topicId) : setup.sim.top, questions: asked.length, onKey, onOther, asked, state, result: outcome };
}

/** The UNI-305 Clear-in-error check: Grade 12 children whose frontier is 1 to 3 topics short of the top. */
export const CLEAR_IN_ERROR = "clear-in-error";
export type CellKind = ChildType | typeof CLEAR_IN_ERROR;

export interface Cell {
  band: Band;
  kind: CellKind;
  seed: number;
  children: number;
}

export interface CellStats {
  cell: Cell;
  /** Children whose start is at most 1 topic above the true start, at least 3 above, and at most 3 below. */
  within1: number;
  high3: number;
  low3: number;
  earlySign: number;
  clear: number;
  /** `questions[n]` children took n questions. */
  questions: number[];
  mostOnKey: number;
  mostOnOther: number;
  /** Children with a 16th question on a key topic or a 9th on another topic. */
  overCeiling: number;
  /** Children whose test threw, and the first message. */
  errors: number;
  firstError?: string;
}

export const KEY_BANDS: readonly Band[] = Object.keys(BANDS) as Band[];

/** Every cell of a run: each band and child type that fits it, then the Clear-in-error check, for every seed. */
export function cellsFor(children: number, seeds: readonly number[]): Cell[] {
  const cells: Cell[] = [];
  for (const seed of seeds) {
    for (const band of KEY_BANDS) for (const kind of CHILD_TYPES) if (fitsBand(kind, band)) cells.push({ band, kind, seed, children });
    cells.push({ band: "G12", kind: CLEAR_IN_ERROR, seed, children });
  }
  return cells;
}

function drawCellChild(cell: Cell, random: Random, sim: SimLadder): SimChild {
  if (cell.kind !== CLEAR_IN_ERROR) return drawChild(cell.kind, cell.band, random, sim);
  return { grade: BANDS.G12[0], frontier: sim.top - random.int(1, 3), slip: 0 };
}

export function runCell(cell: Cell, setup: Setup): CellStats {
  const random = Random.stream(cell.seed, `${cell.band}/${cell.kind}`);
  const stats: CellStats = {
    cell, within1: 0, high3: 0, low3: 0, earlySign: 0, clear: 0, questions: [], mostOnKey: 0, mostOnOther: 0, overCeiling: 0, errors: 0,
  };
  for (let i = 0; i < cell.children; i++) {
    const child = drawCellChild(cell, random, setup.sim);
    const engineSeed = random.int(0, 0x7fffffff);
    try {
      const taken = takeTest(setup, child.grade, engineSeed, (t) => random.next() < rightChance(child, t, setup.sim));
      const off = taken.start - trueStart((t) => rightChance(child, t, setup.sim), setup.sim.top);
      if (off <= 1) stats.within1 += 1;
      if (off >= 3) stats.high3 += 1;
      if (off >= -3) stats.low3 += 1;
      if (taken.result.status === "early-sign") stats.earlySign += 1;
      if (taken.result.status === "clear") stats.clear += 1;
      stats.questions[taken.questions] = (stats.questions[taken.questions] ?? 0) + 1;
      stats.mostOnKey = Math.max(stats.mostOnKey, taken.onKey);
      stats.mostOnOther = Math.max(stats.mostOnOther, taken.onOther);
      if (taken.onKey > MOST_ON_KEY || taken.onOther > MOST_ON_OTHER) stats.overCeiling += 1;
    } catch (error) {
      stats.errors += 1;
      stats.firstError ??= error instanceof Error ? error.message : String(error);
    }
  }
  stats.questions = Array.from(stats.questions, (n) => n ?? 0);
  return stats;
}
