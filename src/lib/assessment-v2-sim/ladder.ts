// The simulation ladder of the launch bars: Levels 1 to 12. The invented ladder of the UNI-305 prototype
// (placement_sim_v15) is 12 levels of 20 topics "L<n>.t<i>" (i from 0), in three groups of 7, 7 and 6 topics that end at
// the key topics 6, 13 and 19, every topic tested. UNI-331 (A26) overlays the real structure of each frozen level in
// real-ladder.json on it: that level's groups, topic codes, tested flags and builds-on links replace the invented ones,
// and every other level stays invented until it is frozen. A topic is a line number, lowest level first.
import type { Ladder, LadderTopic } from "@/lib/assessment-v2";
import committed from "./real-ladder.json";
import { SIM_LEVELS, parseRealLadder, type RealLadder, type RealLevel } from "./real-ladder";

/** The committed manifest (real-ladder.json), checked when the simulation loader loads (never imported by the exporter). */
export const REAL_LADDER: RealLadder = parseRealLadder(committed);

export const LEVELS = SIM_LEVELS;
export const TOPICS_PER_LEVEL = 20;
/** Past the last topic of the invented ladder's top level: the start of a Clear there. */
export const TOP = LEVELS * TOPICS_PER_LEVEL;
export const KEY_INDICES: readonly number[] = [6, 13, 19];
const GROUPS: readonly (readonly [number, number])[] = [[0, 6], [7, 13], [14, 19]];

/** The most questions a test may ask on one key topic, and on any other topic (the question-count ceiling). */
export const MOST_ON_KEY = 15;
export const MOST_ON_OTHER = 8;

/** Topic ids and key topics of the invented ladder, by line number. */
export const topicId = (t: number) => `L${Math.floor(t / TOPICS_PER_LEVEL) + 1}.t${t % TOPICS_PER_LEVEL}`;
export const isKey = (t: number) => KEY_INDICES.includes(t % TOPICS_PER_LEVEL);

/**
 * The topics topic t of the invented ladder builds on, in link order: the same topic one level down, then the key topic
 * of the group before (in the level below for a first group). At most two; none below Level 1.
 */
export function buildsOn(t: number): number[] {
  const index = t % TOPICS_PER_LEVEL;
  const level = Math.floor(t / TOPICS_PER_LEVEL);
  const group = GROUPS.findIndex(([from, to]) => index >= from && index <= to);
  const previousKey = group > 0 ? level * TOPICS_PER_LEVEL + GROUPS[group - 1][1] : (level - 1) * TOPICS_PER_LEVEL + GROUPS[2][1];
  return [t - TOPICS_PER_LEVEL, previousKey].filter((link, i, all) => link >= 0 && all.indexOf(link) === i);
}

/** How one level of the simulation ladder is built, for the report. */
export interface SimLevelSource {
  name: string;
  /** True for the real structure of a frozen level, false for the invented one. */
  real: boolean;
  snapshotHash?: string;
  topics: number;
  /** The key topics' numbers in the level, from 1. */
  keyTopics: number[];
  tested: number;
  links: number;
  /** Links of a real level to a level that is still invented: left out, as the ladder reader leaves out links to a level that is not frozen. */
  droppedLinks: number;
}

interface Layout {
  real?: RealLevel;
  ids: string[];
  tested: boolean[];
  /** Key topic numbers, from 1; the last is the level's topic count. */
  keyTopics: number[];
}

function layoutOf(level: number, real: RealLevel | undefined): Layout {
  if (real) return { real, ids: real.topics.map((t) => t.code), tested: real.topics.map((t) => t.tested), keyTopics: real.groups.map((g) => g.keyTopic) };
  return {
    ids: Array.from({ length: TOPICS_PER_LEVEL }, (_, i) => topicId(level * TOPICS_PER_LEVEL + i)),
    tested: Array.from({ length: TOPICS_PER_LEVEL }, () => true),
    keyTopics: GROUPS.map(([, to]) => to + 1),
  };
}

/**
 * The links of topic i of an invented level, as on the invented ladder: the same topic one level down (the nearest tested
 * topic at or below that place when the level below is real and shorter or untested there), then the key topic of the
 * group before, or for a first group the last key topic of the level below.
 */
function inventedLinks(layouts: readonly Layout[], level: number, i: number): string[] {
  const own = layouts[level];
  const below = layouts[level - 1];
  const links: string[] = [];
  if (below) {
    let j = Math.min(i, below.ids.length - 1);
    while (j >= 0 && !below.tested[j]) j -= 1;
    if (j >= 0) links.push(below.ids[j]);
  }
  const group = own.keyTopics.findIndex((key) => i + 1 <= key);
  if (group > 0) links.push(own.ids[own.keyTopics[group - 1] - 1]);
  else if (below) links.push(below.ids[below.keyTopics.at(-1)! - 1]);
  return links.filter((link, n) => links.indexOf(link) === n);
}

/** The ladder the launch bars simulate on, with the line number arithmetic the child model and the checks use. */
export class SimLadder {
  /** The engine's ladder: every tested topic holds one question more than the ceiling allows, so a test that breaks the ceiling is served the extra question and counted, instead of stopping on an empty bank. */
  readonly ladder: Ladder;
  readonly sources: readonly SimLevelSource[];
  /** Past the last topic of the top level: the start of a Clear. */
  readonly top: number;
  private readonly firsts: number[] = [];
  private readonly ids: string[] = [];
  private readonly keys: boolean[] = [];
  private readonly levels: number[] = [];
  private readonly index = new Map<string, number>();

  constructor(manifest: RealLadder) {
    const real = new Map(manifest.levels.map((level) => [level.name, level]));
    const layouts = Array.from({ length: LEVELS }, (_, level) => layoutOf(level, real.get(String(level + 1))));
    for (const [level, layout] of layouts.entries()) {
      this.firsts.push(this.ids.length);
      layout.ids.forEach((id, i) => {
        this.index.set(id, this.ids.length);
        this.ids.push(id);
        this.keys.push(layout.keyTopics.includes(i + 1));
        this.levels.push(level);
      });
    }
    this.top = this.ids.length;
    this.firsts.push(this.top);
    const sources: SimLevelSource[] = [];
    this.ladder = layouts.map((layout, level) => {
      const id = `L${level + 1}`;
      let links = 0;
      let droppedLinks = 0;
      const topics = layout.ids.map((code, i): LadderTopic => {
        const wanted = layout.real ? layout.real.topics[i].buildsOn : inventedLinks(layouts, level, i);
        const kept = wanted.filter((link) => this.index.has(link));
        links += kept.length;
        droppedLinks += wanted.length - kept.length;
        const key = layout.keyTopics.includes(i + 1);
        const count = layout.tested[i] ? (key ? MOST_ON_KEY : MOST_ON_OTHER) + 1 : 0;
        return {
          id: code, key, tested: layout.tested[i], buildsOn: kept,
          questions: Array.from({ length: count }, (_, q) => ({ id: `${code}.q${q}`, prompt: `${code} prompt ${q}` })),
        };
      });
      sources.push({
        name: String(level + 1), real: layout.real !== undefined, ...(layout.real?.snapshotHash ? { snapshotHash: layout.real.snapshotHash } : {}),
        topics: topics.length, keyTopics: [...layout.keyTopics], tested: layout.tested.filter(Boolean).length, links, droppedLinks,
      });
      return {
        id, name: String(level + 1),
        groups: layout.keyTopics.map((keyTopic, g) => {
          const from = layout.keyTopics[g - 1] ?? 0;
          return { id: `${id}.g${from}`, topics: topics.slice(from, keyTopic) };
        }),
      };
    });
    this.sources = sources;
  }

  /** The names of the levels with real structure, lowest first. */
  get realLevels(): string[] {
    return this.sources.filter((s) => s.real).map((s) => s.name);
  }

  topicId(t: number): string {
    return this.ids[t];
  }

  isKey(t: number): boolean {
    return this.keys[t];
  }

  /** The level (from 0) of a topic; LEVELS past the top. */
  levelOf(t: number): number {
    return this.levels[t] ?? LEVELS;
  }

  /** The line number of a level's first topic (level from 0); `top` for LEVELS. */
  first(level: number): number {
    return this.firsts[level];
  }

  topicsIn(level: number): number {
    return this.firsts[level + 1] - this.firsts[level];
  }

  /** The line number of a topic id on the ladder. */
  topicIndex(id: string): number {
    const t = this.index.get(id);
    if (t === undefined) throw new Error(`Topic ${id} is not on the simulation ladder.`);
    return t;
  }
}

/** The invented ladder alone: the fixed answer sequences of UNI-305 are pinned on it. */
export const INVENTED = new SimLadder({ version: 1, levels: [] });

let launch: SimLadder | undefined;
/** The ladder the launch bars run on: the real structure of every level in real-ladder.json, invented elsewhere. */
export function launchLadder(): SimLadder {
  launch ??= new SimLadder(REAL_LADDER);
  return launch;
}

/** The invented ladder for the engine. */
export function inventedLadder(): Ladder {
  return structuredClone(INVENTED.ladder);
}

/** The line number of a topic id on the invented ladder. */
export function topicIndex(id: string): number {
  return INVENTED.topicIndex(id);
}
