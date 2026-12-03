// Step 3 of UNI-305: the start topic inside the working level, made exact by the hole rule, the boundary check and the
// confirm rule. Topics are line numbers on a TopicLine; `line.end` (past the top) is the start of a Clear.
import type { Asking, Search } from "./steps";
import type { TopicLine } from "./topic-line";

export interface Placed {
  /** None: a Clear. */
  topicId?: string;
  /** Hole candidates below the start, in the order found. */
  holes: string[];
}

/** Steps 2 and 3: the working level, then the start topic and the holes below it. */
export function* place(search: Search, line: TopicLine, startRung: number): Asking<Placed> {
  const holes: number[] = [];
  let rung = yield* search.workingRung(startRung);
  let start = line.end;
  while (rung <= line.rungs) {
    const found = yield* locate(search, line, rung, holes);
    if (found !== undefined) {
      start = found;
      break;
    }
    // Every key topic is mastered: the working level passes after all, and the climb goes on from the level above.
    search.record(rung, true, "key-topics");
    rung = yield* search.climb(rung + 1, 0);
  }
  start = yield* boundary(search, line, rung, start, holes);
  start = yield* confirm(search, line, start, holes);
  if (start < line.end) start = line.walkDownUntested(start);
  return {
    topicId: start < line.end ? line.id(start) : undefined,
    holes: holes.filter((t) => t < start).map((t) => line.id(t)),
  };
}

const check = (search: Search, line: TopicLine, at: number, fresh = false) => search.check(line.id(at), fresh);

/** The first topic that is not mastered, halving over the tested topics from..to (`to` is tested and not mastered). */
function* firstUnmastered(search: Search, line: TopicLine, from: number, to: number): Asking<number> {
  const tested: number[] = [];
  for (let at = from; at <= to; at++) if (line.topics[at].tested) tested.push(at);
  let lo = 0;
  let hi = tested.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (yield* check(search, line, tested[mid])) lo = mid + 1;
    else hi = mid;
  }
  return tested[lo];
}

/**
 * Checks rung's key topics in order. At one not mastered, halving finds the gap below it. A small gap becomes holes when
 * the next key topic is mastered and the key topic gets a second, fresh check; any other gap is the start. None: every
 * key topic is mastered.
 */
function* locate(search: Search, line: TopicLine, rung: number, holes: number[]): Asking<number | undefined> {
  const { holeMaxSize, maxGapSlots } = search.rules;
  const keys = line.keys(rung);
  for (const [i, key] of keys.entries()) {
    if (yield* check(search, line, key)) continue;
    const floor = line.gapFloor(key);
    let gap = yield* firstUnmastered(search, line, floor, key);
    // Untested topics right below the gap belong to it.
    while (gap > floor && !line.topics[gap - 1].tested) gap -= 1;
    const size = key - gap + 1;
    const nextKey = keys[i + 1] ?? (rung < line.rungs ? line.keys(rung + 1)[0] : undefined);
    const fits = size <= holeMaxSize && holes.length + size <= maxGapSlots;
    if (!fits || nextKey === undefined || !(yield* check(search, line, nextKey))) return gap;
    const gapTopics = Array.from({ length: size }, (_, n) => gap + n);
    if (yield* check(search, line, key, true)) {
      holes.push(...gapTopics.filter((t) => t !== key && search.verdictOf(line.id(t)) === false));
    } else holes.push(...gapTopics);
  }
  return undefined;
}

/**
 * Before a Clear, the top level's last key topic gets a full check. A start in the working level's first group (up to
 * its first key topic) gets one on the last key topic of the level below. A probe answer counts; a verdict stands.
 */
function* boundary(search: Search, line: TopicLine, rung: number, start: number, holes: number[]): Asking<number> {
  const recheck = function* (lastKey: number): Asking<number> {
    if (yield* check(search, line, lastKey)) return start;
    return yield* firstUnmastered(search, line, line.gapFloor(lastKey), lastKey);
  };
  if (start >= line.end) return yield* recheck(line.keys(line.rungs).at(-1)!);
  if (rung === 1 || start > line.keys(rung)[0]) return start;
  const lastKey = line.keys(rung - 1).at(-1)!;
  return holes.includes(lastKey) ? start : yield* recheck(lastKey);
}

/** The tested topic below the start must be right `confirmStreak` in a row, or the start moves down to it. */
function* confirm(search: Search, line: TopicLine, start: number, holes: number[]): Asking<number> {
  const { confirmStreak, maxConfirmSteps } = search.rules;
  let at = start;
  for (let step = 0; step < maxConfirmSteps; step++) {
    const below = line.below(at);
    if (below === undefined || holes.includes(below)) break;
    const topicId = line.id(below);
    if (search.verdictOf(topicId) === undefined) yield* search.check(topicId);
    const answers = () => search.answersOn(topicId);
    while (answers().length < confirmStreak && answers().every(Boolean)) yield* search.ask(topicId);
    if (answers().slice(0, confirmStreak).filter(Boolean).length === confirmStreak) break;
    at = below;
  }
  return at;
}
