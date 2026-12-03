// The whole ladder in teaching order, lowest level first, so a topic is a number. Step 3 walks up and down this line.
import type { LadderLevel } from "./types";

interface LineTopic {
  id: string;
  tested: boolean;
  key: boolean;
  /** Line number of the first topic of this topic's group. */
  groupStart: number;
}

export class TopicLine {
  readonly topics: LineTopic[] = [];
  /** `firsts[r - 1]` is the line number of rung r's first topic; the last entry is `end`. */
  private readonly firsts: number[] = [];

  constructor(ladder: readonly LadderLevel[]) {
    for (const rung of ladder) {
      this.firsts.push(this.topics.length);
      for (const group of rung.groups) {
        const groupStart = this.topics.length;
        for (const topic of group.topics) this.topics.push({ id: topic.id, tested: topic.tested, key: topic.key, groupStart });
      }
    }
    this.firsts.push(this.topics.length);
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

  /** The line numbers of rung's key topics, in order. */
  keys(rung: number): number[] {
    const out: number[] = [];
    for (let at = this.firsts[rung - 1]; at < this.firsts[rung]; at++) if (this.topics[at].key) out.push(at);
    return out;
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
    const first = this.firsts[this.rungOf(at) - 1];
    let t = at;
    while (t > first && !this.topics[t - 1].tested) t -= 1;
    return t;
  }

  rungOf(at: number): number {
    return this.firsts.findIndex((first) => first > at);
  }
}
