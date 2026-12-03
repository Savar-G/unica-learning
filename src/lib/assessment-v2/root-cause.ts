// Step 4 of UNI-305, the root-cause check, and the choice of gap topics. It runs after the start is fixed and never
// changes it: it only asks about the topics the start topic builds on.
import { place } from "./start-topic";
import type { Asking, Search } from "./steps";
import type { TopicLine } from "./topic-line";

export interface Gap {
  /** Line number. */
  at: number;
  source: "hole" | "builds-on";
}

export interface Assessed {
  /** The start topic's line number; `line.end` for a Clear. */
  start: number;
  /** At most `maxGapSlots`: holes first, then builds-on topics, each lowest first. */
  gaps: Gap[];
}

/** Steps 2 to 4: the working level, the start topic with its holes, then the builds-on topics of the start topic. */
export function* assess(search: Search, line: TopicLine, startRung: number): Asking<Assessed> {
  const { start, holes } = yield* place(search, line, startRung);
  const failed = search.rules.runRootCause === false ? [] : yield* rootCause(search, line, start, holes);
  return { start, gaps: chooseGaps(holes, failed, start, search.rules.maxGapSlots) };
}

/**
 * The builds-on topics of the start topic that the child does not know, in link order. Stops once they and the holes
 * fill every slot. A topic with a verdict keeps it, and one answered right the first time it was asked is known;
 * any other gets one question and, if that is wrong, a fresh topic check. None for a Clear.
 */
function* rootCause(search: Search, line: TopicLine, start: number, holes: readonly number[]): Asking<number[]> {
  const failed: number[] = [];
  if (start >= line.end) return failed;
  const gaps = new Set(holes);
  for (const t of line.topics[start].buildsOn) {
    if (gaps.size >= search.rules.maxGapSlots) break;
    if (!line.topics[t].tested || gaps.has(t)) continue;
    const id = line.id(t);
    const verdict = search.verdictOf(id);
    const known = verdict ?? (search.firstAnswerOn(id) || (yield* search.ask(id)) || (yield* search.check(id, true)));
    if (known) continue;
    failed.push(t);
    gaps.add(t);
  }
  return failed;
}

/** Holes, then failed builds-on topics, each lowest first, once each and below the start, in at most `slots`. */
function chooseGaps(holes: readonly number[], buildsOn: readonly number[], start: number, slots: number): Gap[] {
  const seen = new Set<number>();
  const pick = (list: readonly number[], source: Gap["source"]) =>
    [...list]
      .sort((a, b) => a - b)
      .filter((at) => at < start && !seen.has(at) && seen.add(at))
      .map((at) => ({ at, source }));
  return [...pick(holes, "hole"), ...pick(buildsOn, "builds-on")].slice(0, slots);
}
