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

export const MOST_QUESTIONS = 60;

export interface Setup {
  ladder: Ladder;
  rules: PlacementRules;
  sim: SimLadder;
}

export function simSetup(rules: PlacementRules = DEFAULT_PLACEMENT_RULES, sim: SimLadder = launchLadder()): Setup {
  const state = start({ grade: 1, ladder: sim.ladder, rules, seed: 0 });
  return { ladder: state.ladder, rules: state.rules, sim };
}

export const inventedSetup = (rules: PlacementRules = DEFAULT_PLACEMENT_RULES): Setup => simSetup(rules, INVENTED);

export interface Taken {
  start: number;
  questions: number;
  onKey: number;
  onOther: number;
  asked: ServedQuestion[];
  state: PlacementState;
  result: PlacementResult;
}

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
  within1: number;
  high3: number;
  low3: number;
  earlySign: number;
  clear: number;
  questions: number[];
  mostOnKey: number;
  mostOnOther: number;
  overCeiling: number;
  errors: number;
  firstError?: string;
}

export const KEY_BANDS: readonly Band[] = Object.keys(BANDS) as Band[];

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
