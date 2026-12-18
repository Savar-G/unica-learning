import type { Ladder, LadderTopic } from "@/lib/assessment-v2";
import committed from "./real-ladder.json";
import { SIM_LEVELS, parseRealLadder, type RealLadder, type RealLevel } from "./real-ladder";

export const REAL_LADDER: RealLadder = parseRealLadder(committed);

export const LEVELS = SIM_LEVELS;
export const TOPICS_PER_LEVEL = 20;
export const TOP = LEVELS * TOPICS_PER_LEVEL;
export const KEY_INDICES: readonly number[] = [6, 13, 19];
const GROUPS: readonly (readonly [number, number])[] = [[0, 6], [7, 13], [14, 19]];

export const MOST_ON_KEY = 15;
export const MOST_ON_OTHER = 8;

export const topicId = (t: number) => `L${Math.floor(t / TOPICS_PER_LEVEL) + 1}.t${t % TOPICS_PER_LEVEL}`;
export const isKey = (t: number) => KEY_INDICES.includes(t % TOPICS_PER_LEVEL);

export function buildsOn(t: number): number[] {
  const index = t % TOPICS_PER_LEVEL;
  const level = Math.floor(t / TOPICS_PER_LEVEL);
  const group = GROUPS.findIndex(([from, to]) => index >= from && index <= to);
  const previousKey = group > 0 ? level * TOPICS_PER_LEVEL + GROUPS[group - 1][1] : (level - 1) * TOPICS_PER_LEVEL + GROUPS[2][1];
  return [t - TOPICS_PER_LEVEL, previousKey].filter((link, i, all) => link >= 0 && all.indexOf(link) === i);
}

export interface SimLevelSource {
  name: string;
  real: boolean;
  snapshotHash?: string;
  topics: number;
  keyTopics: number[];
  tested: number;
  links: number;
  droppedLinks: number;
}

interface Layout {
  real?: RealLevel;
  ids: string[];
  tested: boolean[];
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

export class SimLadder {
  readonly ladder: Ladder;
  readonly sources: readonly SimLevelSource[];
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

  get realLevels(): string[] {
    return this.sources.filter((s) => s.real).map((s) => s.name);
  }

  topicId(t: number): string {
    return this.ids[t];
  }

  isKey(t: number): boolean {
    return this.keys[t];
  }

  levelOf(t: number): number {
    return this.levels[t] ?? LEVELS;
  }

  first(level: number): number {
    return this.firsts[level];
  }

  topicsIn(level: number): number {
    return this.firsts[level + 1] - this.firsts[level];
  }

  topicIndex(id: string): number {
    const t = this.index.get(id);
    if (t === undefined) throw new Error(`Topic ${id} is not on the simulation ladder.`);
    return t;
  }
}

export const INVENTED = new SimLadder({ version: 1, levels: [] });

let launch: SimLadder | undefined;
export function launchLadder(): SimLadder {
  launch ??= new SimLadder(REAL_LADDER);
  return launch;
}

export function inventedLadder(): Ladder {
  return structuredClone(INVENTED.ladder);
}

export function topicIndex(id: string): number {
  return INVENTED.topicIndex(id);
}
