// Step 3 of UNI-305: the start topic inside the working level, made exact by the hole rule, the boundary check and the
// confirm rule. Topics are line numbers on a TopicLine; `line.end` (past the top) is the start of a Clear. When the
// safety net stops step 2 or 3, the first stop decides the start and no other check of those steps runs.
import { lineRung } from "./rules";
import type { Asking, Search } from "./steps";
import type { TopicLine } from "./topic-line";

export interface Placed {
  /** The start topic's line number; `line.end` for a Clear. */
  start: number;
  /** Line numbers of the hole candidates below the start, in the order found. */
  holes: number[];
  /**
   * The working level's rung: the last one step 2 settled on (again after a re-climb when every key topic of a level
   * is mastered), before the boundary and confirm checks move the start down. Capped at the top level, so a Clear
   * candidate that is pulled back keeps the top level.
   */
  workingRung: number;
}

/** Steps 2 and 3: the working level, then the start topic and the holes below it. */
export function* place(search: Search, line: TopicLine, startRung: number): Asking<Placed> {
  const holes: number[] = [];
  let rung = yield* search.workingRung(startRung);
  search.step = 3;
  // Stopped in a climb: topic 1 of the lowest level not yet passed, whatever its key topics already show.
  let start = search.cut === null ? undefined : line.first(rung);
  while (start === undefined && rung <= line.rungs) {
    start = yield* locate(search, line, rung, holes);
    if (start !== undefined) break;
    // Every key topic is mastered: the working level passes after all, and the climb goes on from the level above.
    search.record(rung, true, "key-topics");
    rung = yield* search.climb(rung + 1, 0);
    if (search.cut !== null) start = line.first(rung);
  }
  start ??= line.end;
  // `rung` does not change after this point.
  const workingRung = Math.min(rung, line.rungs);
  if (search.cut === null) start = yield* boundary(search, line, rung, start, holes);
  // Stopped before a Clear is confirmed: the last tested topic of the top level, never a Clear.
  if (search.cut !== null && start >= line.end) start = line.below(line.end)!;
  if (search.cut === null) start = yield* confirm(search, line, start, holes);
  if (search.cut === null) start = yield* basics(search, line, start);
  if (search.cut !== null && search.rules.lowerLine?.crossing === "topic-check") {
    const aboveRung = lineRung(search.rules);
    const above = line.first(aboveRung);
    if (start < above) {
      const lowerRung = line.rungOf(start);
      const lowerTopics = line.topics.slice(line.first(lowerRung), line.first(lowerRung + 1));
      // Quick probe misses do not establish a gap, and a fresh pass replaces the earlier verdict.
      if (!lowerTopics.some(({ id }) => search.verdictOf(id) === false)) {
        return { start: above, holes: [], workingRung: aboveRung };
      }
    }
  }
  if (start < line.end) start = line.walkDownUntested(start);
  // The basics crossing can also lift the start above the working level it found.
  const lifted = search.rules.lowerLine && start < line.end ? Math.max(workingRung, line.rungOf(start)) : workingRung;
  return { start, holes: holes.filter((t) => t < start), workingRung: lifted };
}

const check = (search: Search, line: TopicLine, at: number, fresh = false) => search.check(line.id(at), fresh);

/**
 * The first topic that is not mastered, halving over the tested topics from..to (`to` is tested and not mastered). When
 * the safety net stops a check, the lowest tested topic still in doubt.
 */
function* firstUnmastered(search: Search, line: TopicLine, from: number, to: number): Asking<number> {
  const tested: number[] = [];
  for (let at = from; at <= to; at++) if (line.topics[at].tested) tested.push(at);
  let lo = 0;
  let hi = tested.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const mastered = yield* check(search, line, tested[mid]);
    if (mastered === null) break;
    if (mastered) lo = mid + 1;
    else hi = mid;
  }
  return tested[lo];
}

/**
 * Checks rung's key topics in order. At one not mastered, halving finds the gap below it. A small gap becomes holes when
 * the next key topic is mastered and the key topic gets a second, fresh check; any other gap is the start. None: every
 * key topic is mastered. When the safety net stops a check: after the last key topic passed, the first topic above it;
 * in halving, the lowest topic still in doubt; in the hole rule, the gap, with no hole added.
 */
function* locate(search: Search, line: TopicLine, rung: number, holes: number[]): Asking<number | undefined> {
  const { holeMaxSize, maxGapSlots } = search.rules;
  const keys = line.keys(rung);
  for (const [i, key] of keys.entries()) {
    const mastered = yield* check(search, line, key);
    if (mastered === null) return i === 0 ? line.first(rung) : keys[i - 1] + 1;
    if (mastered) continue;
    const floor = line.gapFloor(key);
    let gap = yield* firstUnmastered(search, line, floor, key);
    // Untested topics right below the gap belong to it.
    while (gap > floor && !line.topics[gap - 1].tested) gap -= 1;
    if (search.cut !== null) return gap;
    const size = key - gap + 1;
    const nextKey = keys[i + 1] ?? (rung < line.rungs ? line.keys(rung + 1)[0] : undefined);
    const fits = size <= holeMaxSize && holes.length + size <= maxGapSlots;
    if (!fits || nextKey === undefined || !(yield* check(search, line, nextKey))) return gap;
    const again = yield* check(search, line, key, true);
    if (again === null) return gap;
    const gapTopics = Array.from({ length: size }, (_, n) => gap + n);
    if (again) holes.push(...gapTopics.filter((t) => t !== key && search.verdictOf(line.id(t)) === false));
    else holes.push(...gapTopics);
  }
  return undefined;
}

/**
 * Before a Clear, the top level's last key topic gets a full check. A start in the working level's first group (up to
 * its first key topic) gets one on the last key topic of the level below. A probe answer counts; a verdict stands.
 */
function* boundary(search: Search, line: TopicLine, rung: number, start: number, holes: number[]): Asking<number> {
  const recheck = function* (lastKey: number): Asking<number> {
    // Mastered, or stopped by the safety net: the start stays.
    if ((yield* check(search, line, lastKey)) !== false) return start;
    return yield* firstUnmastered(search, line, line.gapFloor(lastKey), lastKey);
  };
  if (start >= line.end) return yield* recheck(line.keys(line.rungs).at(-1)!);
  if (rung === 1 || start > line.keys(rung)[0]) return start;
  const lastKey = line.keys(rung - 1).at(-1)!;
  return holes.includes(lastKey) ? start : yield* recheck(lastKey);
}

/**
 * The tested topic below the start must be right `confirmStreak` in a row, or the start moves down to it. When the
 * safety net stops its check or its extra questions, the start moves down to it too.
 */
function* confirm(search: Search, line: TopicLine, start: number, holes: number[]): Asking<number> {
  const { confirmStreak, maxConfirmSteps, lowerLine } = search.rules;
  const above = line.first(lineRung(search.rules));
  let at = start;
  for (let step = 0; step < maxConfirmSteps; step++) {
    const below = line.below(at);
    if (below === undefined || holes.includes(below)) break;
    const topicId = line.id(below);
    if (lowerLine && lowerLine.crossing !== "streak" && at >= above && below < above) {
      // Over the line only a failed check moves the start, never a broken streak or a check that was stopped.
      if ((yield* search.check(topicId)) !== false) break;
      at = below;
      continue;
    }
    if (search.verdictOf(topicId) === undefined && (yield* search.check(topicId)) === null) return below;
    const answers = () => search.answersOn(topicId);
    const more = () => answers().length < confirmStreak && answers().every(Boolean);
    while (more()) {
      // The safety net may stop any extra question, not only the first.
      if (search.over()) return below;
      yield* search.ask(topicId);
    }
    if (answers().slice(0, confirmStreak).filter(Boolean).length === confirmStreak) break;
    at = below;
  }
  return at;
}

/** The adding and subtracting questions of the basics rule: two on each of the first two key topics below the line. */
const BASICS = { topics: 2, questionsEach: 2, most: 3 } as const;

/**
 * The "basics" crossing: a start below the line goes back to the first topic above it when the child has most of the
 * adding and subtracting right (3 of 4). The first answers given on the two topics count; only missing ones are asked.
 */
function* basics(search: Search, line: TopicLine, start: number): Asking<number> {
  const rung = lineRung(search.rules);
  const above = line.first(rung);
  if (search.rules.lowerLine?.crossing !== "basics" || rung === 1 || start >= above) return start;
  let right = 0;
  for (const topicId of line.keyIds(rung - 1).slice(0, BASICS.topics)) {
    while (search.allAnswersOn(topicId).length < BASICS.questionsEach) {
      if (search.over()) return start;
      yield* search.ask(topicId);
    }
    right += search.allAnswersOn(topicId).slice(0, BASICS.questionsEach).filter(Boolean).length;
  }
  return right >= BASICS.most ? above : start;
}
