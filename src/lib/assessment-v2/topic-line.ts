// The whole ladder in teaching order, lowest level first, so a topic is a number. Step 3 walks up and down this line.
import type { LadderLevel } from "./types";

interface LineTopic {
  id: string;
  tested: boolean;
  key: boolean;
  /** Line number of the first topic of this topic's group. */
  groupStart: number;
  /** Line numbers of the earlier topics this one builds on, in the ladder's order of links. */
  buildsOn: number[];
}

/** The most topics one topic may build on. */
const MOST_LINKS = 2;

export class TopicLine {
  readonly topics: LineTopic[] = [];
  /** `firsts[r - 1]` is the line number of rung r's first topic; the last entry is `end`. */
  private readonly firsts: number[] = [];
  /** Topic id to line number. */
  readonly index: ReadonlyMap<string, number>;
  /** `keyLists[r - 1]` holds rung r's key topics, as line numbers and as ids. */
  private readonly keyLists: { at: readonly number[]; ids: readonly string[] }[] = [];

  /**
   * Throws when two levels share an id, when two topics share an id, or when a topic builds on more than two topics or
   * on one that is not earlier on the ladder.
   */
  constructor(ladder: readonly LadderLevel[]) {
    const at = new Map<string, number>();
    const links: string[][] = [];
    const levelIds = new Set<string>();
    for (const rung of ladder) {
      if (levelIds.has(rung.id)) throw new Error(`Level id ${rung.id} is on the ladder twice.`);
      levelIds.add(rung.id);
      this.firsts.push(this.topics.length);
      for (const group of rung.groups) {
        const groupStart = this.topics.length;
        for (const topic of group.topics) {
          if (at.has(topic.id)) throw new Error(`Topic id ${topic.id} is on the ladder twice.`);
          at.set(topic.id, this.topics.length);
          links.push(topic.buildsOn);
          this.topics.push({ id: topic.id, tested: topic.tested, key: topic.key, groupStart, buildsOn: [] });
        }
      }
    }
    this.firsts.push(this.topics.length);
    this.index = at;
    for (let rung = 1; rung <= this.rungs; rung++) {
      const keys: number[] = [];
      for (let t = this.firsts[rung - 1]; t < this.firsts[rung]; t++) if (this.topics[t].key) keys.push(t);
      this.keyLists.push({ at: keys, ids: keys.map((t) => this.topics[t].id) });
    }
    for (const [n, topic] of this.topics.entries()) {
      if (links[n].length > MOST_LINKS) throw new Error(`Topic ${topic.id} builds on ${links[n].length} topics; at most ${MOST_LINKS}.`);
      topic.buildsOn = links[n].map((id) => {
        const earlier = at.get(id);
        if (earlier === undefined || earlier >= n) throw new Error(`Topic ${topic.id} builds on ${id}, which is not an earlier topic.`);
        return earlier;
      });
    }
  }

  /** Just past the last topic of the top level: the start of a Clear. */
  get end(): number {
    return this.topics.length;
  }

  get rungs(): number {
    return this.firsts.length - 1;
  }

  id(at: number): string {
    return this.topics[at].id;
  }

  /** The line number of rung's first topic; `end` past the top. */
  first(rung: number): number {
    return this.firsts[Math.min(rung, this.rungs + 1) - 1];
  }

  /** The line numbers of rung's key topics, in order. */
  keys(rung: number): readonly number[] {
    return this.keyLists[rung - 1].at;
  }

  /** The ids of rung's key topics, in order. */
  keyIds(rung: number): readonly string[] {
    return this.keyLists[rung - 1].ids;
  }

  /** Where a key topic's gap can begin: just after the key topic before it in its level, never before its group. */
  gapFloor(key: number): number {
    let at = key - 1;
    while (at >= this.topics[key].groupStart && !this.topics[at].key) at -= 1;
    return at + 1;
  }

  /** The nearest tested topic below `at`, in this level or a lower one. */
  below(at: number): number | undefined {
    let t = at - 1;
    while (t >= 0 && !this.topics[t].tested) t -= 1;
    return t >= 0 ? t : undefined;
  }

  /** Moves down over untested topics right below `at`, never past its level's first topic. */
  walkDownUntested(at: number): number {
    const first = this.first(this.rungOf(at));
    let t = at;
    while (t > first && !this.topics[t - 1].tested) t -= 1;
    return t;
  }

  rungOf(at: number): number {
    return this.firsts.findIndex((first) => first > at);
  }
}
