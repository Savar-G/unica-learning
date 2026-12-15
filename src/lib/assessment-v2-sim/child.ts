// The simulated child of the UNI-305 prototype (placement_sim_v15): a sharp frontier on the simulation ladder, with a
// right chance that depends only on where a topic sits against it. Seeded, so every run gives the same children. On a
// level with real structure (ladder.ts), a type's topic range is scaled to the level's topic count; on an invented
// level of 20 topics it is the prototype's range, so the invented ladder draws exactly the prototype's children.
import { INVENTED, LEVELS, TOPICS_PER_LEVEL, type SimLadder } from "./ladder";

/** What the child model reads from a ladder: where each level starts and how many topics it has. */
type LadderShape = Pick<SimLadder, "top" | "levelOf" | "first" | "topicsIn">;

export interface SimChild {
  grade: number;
  /** The first topic the child has not mastered, 0..TOP-1. */
  frontier: number;
  /** Taken off the right chance of every mastered topic. */
  slip: number;
}

/** Below the frontier a child is right 93% of the time in Levels 1-6 and 87% from Level 7. */
const MASTERED = 0.93;
const MASTERED_FROM_LEVEL_7 = 0.87;
/** The frontier and the two topics above it. */
const LEARNING = 0.55;
const LEARNING_WIDTH = 3;
const UNKNOWN = 0.1;
/** The true start is the first topic a child gets right less often than this. */
const START_BELOW = 0.75;

export function rightChance(child: SimChild, t: number, ladder: LadderShape = INVENTED): number {
  if (t < child.frontier) return (ladder.levelOf(t) < 6 ? MASTERED : MASTERED_FROM_LEVEL_7) - child.slip;
  return t < child.frontier + LEARNING_WIDTH ? LEARNING : UNKNOWN;
}

/** The first topic whose right chance is below 75%; the top (a Clear) when there is none. */
export function trueStart(chance: (t: number) => number, top: number = INVENTED.top): number {
  for (let t = 0; t < top; t++) if (chance(t) < START_BELOW) return t;
  return top;
}

interface TypeShape {
  /** Levels from the school grade's level (Level g for Grade g), inclusive. */
  levels: readonly [number, number];
  /** Topic inside that level, inclusive (0 is the first). */
  topics: readonly [number, number];
  slip: number;
}

/** The eight child types the launch bars are set for (UNI-305 `BAR`). */
export const TYPE_SHAPES = {
  "on-track": { levels: [0, 0], topics: [0, 8], slip: 0 },
  "on-track-mid": { levels: [0, 0], topics: [8, 14], slip: 0 },
  "on-track-late": { levels: [0, 0], topics: [13, 19], slip: 0 },
  "behind-1": { levels: [-1, -1], topics: [0, 19], slip: 0 },
  "behind-2-3": { levels: [-3, -2], topics: [0, 19], slip: 0 },
  "behind-4+": { levels: [-6, -4], topics: [0, 19], slip: 0 },
  "ahead-1-3": { levels: [1, 3], topics: [0, 19], slip: 0 },
  "slip-prone": { levels: [-1, 0], topics: [0, 19], slip: 0.03 },
} as const satisfies Record<string, TypeShape>;

export type ChildType = keyof typeof TYPE_SHAPES;
export const CHILD_TYPES = Object.keys(TYPE_SHAPES) as ChildType[];

/** School grades, inclusive. */
export const BANDS = { "G3-7": [3, 7], "G8-12": [8, 12], G12: [12, 12] } as const satisfies Record<string, readonly [number, number]>;
export type Band = keyof typeof BANDS;

/** True when some grade of the band can hold the type on the ladder. */
export function fitsBand(type: ChildType, band: Band): boolean {
  const [low, high] = BANDS[band];
  const { levels } = TYPE_SHAPES[type];
  const levelOf = (grade: number, offset: number) => grade - 1 + offset;
  return levelOf(high, levels[1]) >= 0 && levelOf(low, levels[0]) < LEVELS;
}

/** The levels (from 1) a type's children of a band can have their frontier on, clipped to the ladder. */
export function levelsOf(type: ChildType, band: Band): [number, number] {
  const [low, high] = BANDS[band];
  const { levels } = TYPE_SHAPES[type];
  return [Math.max(1, low + levels[0]), Math.min(LEVELS, high + levels[1])];
}

/**
 * A type's topic range (from 0, of 20) on a level of `count` topics: the same share of the level. For 20 topics it is
 * the range itself.
 */
export function scaledTopics([from, to]: readonly [number, number], count: number): [number, number] {
  const low = Math.floor((from * count) / TOPICS_PER_LEVEL);
  return [low, Math.max(low, Math.floor(((to + 1) * count) / TOPICS_PER_LEVEL) - 1)];
}

/** A child of the type in the band. A frontier off the ladder is drawn again (grade, level and topic), never clipped. */
export function drawChild(type: ChildType, band: Band, random: Random, ladder: LadderShape = INVENTED): SimChild {
  if (!fitsBand(type, band)) throw new Error(`Every ${type} child of ${band} is off the ladder.`);
  const { levels, topics, slip } = TYPE_SHAPES[type];
  const [low, high] = BANDS[band];
  for (;;) {
    const grade = random.int(low, high);
    const level = grade - 1 + random.int(levels[0], levels[1]);
    const on = level >= 0 && level < LEVELS;
    // The topic is drawn even for a level off the ladder, so a child takes as many numbers whatever the ladder.
    const topic = random.int(...scaledTopics(topics, on ? ladder.topicsIn(level) : TOPICS_PER_LEVEL));
    if (on) return { grade, frontier: ladder.first(level) + topic, slip };
  }
}

/** sfc32, seeded through splitmix32: a small, fast generator with a long period. */
export class Random {
  private a: number;
  private b: number;
  private c: number;
  private d = 1;

  constructor(seed: number) {
    let s = seed >>> 0;
    const mix = () => {
      s = (s + 0x9e3779b9) | 0;
      let z = s;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.a = mix();
    this.b = mix();
    this.c = mix();
    for (let i = 0; i < 12; i++) this.next();
  }

  /** A generator for one named part of a seeded run, apart from every other part. */
  static stream(seed: number, label: string): Random {
    let h = 0x811c9dc5 ^ seed;
    for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 0x01000193);
    return new Random(h);
  }

  /** In [0, 1). */
  next(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  /** A whole number in [low, high]. */
  int(low: number, high: number): number {
    return low + Math.floor(this.next() * (high - low + 1));
  }
}
