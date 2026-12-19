import { isTopicCheckCrossing, lineRung } from "./rules";
import type { Asking, Search } from "./steps";
import type { TopicLine } from "./topic-line";

export interface Placed {
  start: number;
  holes: number[];
  workingRung: number;
}

export function* place(search: Search, line: TopicLine, startRung: number): Asking<Placed> {
  const holes: number[] = [];
  let rung = yield* search.workingRung(startRung);
  search.step = 3;
  let start = search.cut === null ? undefined : line.first(rung);
  while (start === undefined && rung <= line.rungs) {
    start = yield* locate(search, line, rung, holes);
    if (start !== undefined) break;
    search.record(rung, true, "key-topics");
    rung = yield* search.climb(rung + 1, 0);
    if (search.cut !== null) start = line.first(rung);
  }
  start ??= line.end;
  const workingRung = Math.min(rung, line.rungs);
  if (search.cut === null) {
    const checked = yield* boundary(search, line, rung, start, holes);
    start = checked.start;
    if (checked.addingGap) {
      return { start, holes: holes.filter((t) => t < checked.start), workingRung: line.rungOf(start) };
    }
  }
  if (search.cut !== null && start >= line.end) start = line.below(line.end)!;
  if (search.cut === null) start = yield* confirm(search, line, start, holes);
  if (search.cut === null) start = yield* basics(search, line, start);
  if (search.cut !== null && isTopicCheckCrossing(search.rules.lowerLine?.crossing)) {
    const aboveRung = lineRung(search.rules);
    const above = line.first(aboveRung);
    if (start < above) {
      const lowerRung = line.rungOf(start);
      const lowerTopics = line.topics.slice(line.first(lowerRung), line.first(lowerRung + 1));
      if (!lowerTopics.some(({ id }) => search.verdictOf(id) === false)) {
        return { start: above, holes: [], workingRung: aboveRung };
      }
    }
  }
  if (start < line.end) start = line.walkDownUntested(start);
  const lifted = search.rules.lowerLine && start < line.end ? Math.max(workingRung, line.rungOf(start)) : workingRung;
  return { start, holes: holes.filter((t) => t < start), workingRung: lifted };
}

const check = (search: Search, line: TopicLine, at: number, fresh = false) => search.check(line.id(at), fresh);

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

function* locate(search: Search, line: TopicLine, rung: number, holes: number[]): Asking<number | undefined> {
  const { holeMaxSize, maxGapSlots } = search.rules;
  const keys = line.keys(rung);
  for (const [i, key] of keys.entries()) {
    const mastered = yield* check(search, line, key);
    if (mastered === null) return i === 0 ? line.first(rung) : keys[i - 1] + 1;
    if (mastered) continue;
    const floor = line.gapFloor(key);
    let gap = yield* firstUnmastered(search, line, floor, key);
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

function* boundary(
  search: Search, line: TopicLine, rung: number, start: number, holes: number[],
): Asking<{ start: number; addingGap?: true }> {
  const recheck = function* (lastKey: number): Asking<number> {
    if ((yield* check(search, line, lastKey)) !== false) return start;
    return yield* firstUnmastered(search, line, line.gapFloor(lastKey), lastKey);
  };
  if (start >= line.end) return { start: yield* recheck(line.keys(line.rungs).at(-1)!) };
  if (rung === 1 || start > line.keys(rung)[0]) return { start };
  const lastKey = line.keys(rung - 1).at(-1)!;
  const checked = holes.includes(lastKey) ? start : yield* recheck(lastKey);
  if (checked !== start || search.cut !== null) return { start: checked };
  const gap = yield* addingGap(search, line, rung);
  return gap === undefined ? { start } : { start: gap, addingGap: true };
}

function* addingGap(search: Search, line: TopicLine, rung: number): Asking<number | undefined> {
  const { level2AddingGap, liveLevels, lowerLine } = search.rules;
  if (level2AddingGap !== "e2" || liveLevels?.lower !== 2 || lowerLine?.level !== 3
    || !isTopicCheckCrossing(lowerLine.crossing) || rung !== lineRung(search.rules) || line.id(line.first(rung)) !== "3-1"
    || search.asked.length >= search.rules.safetyNetQuestions) return;

  const floor = line.index.get("2-8");
  const middle = line.index.get("2-9");
  const target = line.index.get("2-10");
  if (floor === undefined || middle !== floor + 1 || target !== middle + 1
    || line.rungOf(floor) !== rung - 1 || line.rungOf(target) !== rung - 1
    || ![floor, middle, target].every((at) => line.topics[at].tested)) return;

  if ((yield* check(search, line, target)) !== false || (yield* check(search, line, target, true)) !== false) return;
  if ((yield* check(search, line, middle)) !== false) return target;
  const earlier = yield* check(search, line, floor);
  return earlier === null ? target : earlier ? middle : floor;
}

function* confirm(search: Search, line: TopicLine, start: number, holes: number[]): Asking<number> {
  const { confirmStreak, maxConfirmSteps, lowerLine } = search.rules;
  const above = line.first(lineRung(search.rules));
  let at = start;
  for (let step = 0; step < maxConfirmSteps; step++) {
    const below = line.below(at);
    if (below === undefined || holes.includes(below)) break;
    const topicId = line.id(below);
    if (lowerLine && lowerLine.crossing !== "streak" && at >= above && below < above) {
      if ((yield* search.check(topicId)) !== false) break;
      at = below;
      continue;
    }
    if (search.verdictOf(topicId) === undefined && (yield* search.check(topicId)) === null) return below;
    const answers = () => search.answersOn(topicId);
    const more = () => answers().length < confirmStreak && answers().every(Boolean);
    while (more()) {
      if (search.over()) return below;
      yield* search.ask(topicId);
    }
    if (answers().slice(0, confirmStreak).filter(Boolean).length === confirmStreak) break;
    at = below;
  }
  return at;
}

const BASICS = { topics: 2, questionsEach: 2, most: 3 } as const;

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
