// Step 4 of UNI-305, the root-cause check, and the choice of gap topics. It runs after the start is fixed and never
// changes it: it only asks about the topics the start topic builds on. A gap slot goes only to a topic with a recorded
// wrong answer: a hole candidate with none (an untested topic counted into its gap) still counted when step 3 placed
// the start, but takes no slot here, so it never pushes out a gap the test saw.
import { place } from "./start-topic";
import type { Asking, Search } from "./steps";
import type { TopicLine } from "./topic-line";
import type { RootCauseStatus } from "./types";

export interface Gap {
  /** Line number. */
  at: number;
  source: "hole" | "builds-on";
}

export interface Assessed {
  /** The start topic's line number; `line.end` for a Clear. */
  start: number;
  /** At most `maxGapSlots`, each with a recorded wrong answer: holes first, then builds-on topics, each lowest first. */
  gaps: Gap[];
  rootCause: RootCauseStatus;
  /** The working level's rung from step 2 (see `Placed`). */
  workingRung: number;
}

/** Steps 2 to 4: the working level, the start topic with its holes, then the builds-on topics of the start topic. */
export function* assess(search: Search, line: TopicLine, startRung: number): Asking<Assessed> {
  const { start, holes, workingRung } = yield* place(search, line, startRung);
  search.step = 4;
  const missedHoles = holes.filter((t) => search.missedOn(line.id(t)));
  const { failed, status } =
    search.rules.runRootCause === false ? { failed: [], status: "skipped" as const } : yield* rootCause(search, line, start, missedHoles);
  return { start, gaps: chooseGaps(missedHoles, failed, start, search.rules.maxGapSlots), rootCause: status, workingRung };
}

/**
 * The builds-on topics of the start topic that the child does not know, with a recorded wrong answer, in link order.
 * Stops once they and `holes` (only those with a recorded wrong answer) fill every slot. A topic with a verdict keeps
 * it, and one answered right the first time it was asked is known; any other gets one question and, if that is wrong,
 * a fresh topic check. None for a Clear. The safety net stops it before a new question or check (the topics already
 * failed stay), and the placement stands.
 */
function* rootCause(
  search: Search,
  line: TopicLine,
  start: number,
  holes: readonly number[],
): Asking<{ failed: number[]; status: RootCauseStatus }> {
  const failed: number[] = [];
  let status: RootCauseStatus = "not-needed";
  if (start >= line.end) return { failed, status };
  const gaps = new Set(holes);
  for (const t of line.topics[start].buildsOn) {
    if (gaps.size >= search.rules.maxGapSlots) break;
    if (!line.topics[t].tested || gaps.has(t)) continue;
    status = "checked";
    const id = line.id(t);
    const verdict = search.verdictOf(id);
    if (verdict === undefined && !search.firstAnswerOn(id) && search.over()) return { failed, status: "not-checked" };
    const known = verdict ?? (search.firstAnswerOn(id) || (yield* search.ask(id)) || (yield* search.check(id, true)));
    if (known === null) return { failed, status: "not-checked" };
    if (known || !search.missedOn(id)) continue;
    failed.push(t);
    gaps.add(t);
  }
  return { failed, status };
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
