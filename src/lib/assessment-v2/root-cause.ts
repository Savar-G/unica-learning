import { place } from "./start-topic";
import type { Asking, Search } from "./steps";
import type { TopicLine } from "./topic-line";
import type { RootCauseStatus } from "./types";

export interface Gap {
  at: number;
  source: "hole" | "builds-on";
}

export interface Assessed {
  start: number;
  gaps: Gap[];
  rootCause: RootCauseStatus;
  workingRung: number;
}

export function* assess(search: Search, line: TopicLine, startRung: number): Asking<Assessed> {
  const { start, holes, workingRung } = yield* place(search, line, startRung);
  search.step = 4;
  const missedHoles = holes.filter((t) => search.missedOn(line.id(t)));
  const { failed, status } =
    search.rules.runRootCause === false ? { failed: [], status: "skipped" as const } : yield* rootCause(search, line, start, missedHoles);
  return { start, gaps: chooseGaps(missedHoles, failed, start, search.rules.maxGapSlots), rootCause: status, workingRung };
}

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

function chooseGaps(holes: readonly number[], buildsOn: readonly number[], start: number, slots: number): Gap[] {
  const seen = new Set<number>();
  const pick = (list: readonly number[], source: Gap["source"]) =>
    [...list]
      .sort((a, b) => a - b)
      .filter((at) => at < start && !seen.has(at) && seen.add(at))
      .map((at) => ({ at, source }));
  return [...pick(holes, "hole"), ...pick(buildsOn, "builds-on")].slice(0, slots);
}
