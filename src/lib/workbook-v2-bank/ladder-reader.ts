// The ladder reader (UNI-314): the placement engine's input, read from the frozen bank. It takes the latest snapshot of
// every frozen level that is not retired, in ladder order (bank_levels.position, lowest first, never the level's name, so
// "Calc 1" above Level 12 sorts by its place), and pins the snapshot it used for each level. A level with no snapshot is
// not on the ladder yet. The result is plain JSON, a copy of nothing the store holds: an attempt keeps `versions`, and
// readLadderAtVersions reads that same ladder again however often the levels are frozen later. The placement engine
// (src/lib/assessment-v2) stays pure: this module is the only place that turns bank snapshots into its ladder.
import type { Ladder } from "@/lib/assessment-v2";
import { ladderLevelOf, type QuestionAnswer, type ReadLevel } from "./ladder-level";
import { readSnapshot } from "./snapshot-read";
import type { BankStore, LevelListing } from "./types";

export type { QuestionAnswer } from "./ladder-level";

/** The snapshot one level of a ladder was read from. Keep it with an attempt to read the same ladder again. */
export interface PinnedLevel { levelId: string; levelName: string; position: number; snapshotId: string; snapshotName: string; version: number; contentHash: string }

/** The engine's ladder, the snapshot each rung came from (lowest first), and the answer of each question by its id. */
export interface LadderInput { ladder: Ladder; versions: PinnedLevel[]; answers: Record<string, QuestionAnswer> }
export type LadderRead = ({ ok: true } & LadderInput) | { ok: false; problems: string[] };

type LevelSource = Pick<PinnedLevel, "levelId" | "levelName" | "position" | "snapshotId">;

/** Each rung read from its snapshot, checked against the level and version that pin it when there is a pin. */
async function readLevels(store: BankStore, sources: readonly LevelSource[], pins?: readonly PinnedLevel[]): Promise<LadderRead> {
  const problems: string[] = [];
  const rungs: ReadLevel[] = [];
  const versions: PinnedLevel[] = [];
  for (const [i, source] of sources.entries()) {
    const read = await readSnapshot(store, source.snapshotId);
    if (!read.ok) { problems.push(`Level ${source.levelName}: ${read.problem}`); continue; }
    const pin = pins?.[i];
    if (read.meta.level_id !== source.levelId || (pin && (pin.version !== read.meta.version || pin.contentHash !== read.meta.content_hash))) {
      problems.push(`Level ${source.levelName}: the snapshot "${source.snapshotId}" is not the pinned version of level ${source.levelId}.`);
      continue;
    }
    const level = ladderLevelOf(read.snapshot, source.levelId, source.levelName);
    if (!level.ok) { problems.push(...level.problems); continue; }
    rungs.push(level.read);
    versions.push({ ...source, snapshotName: read.meta.name, version: read.meta.version, contentHash: read.meta.content_hash });
  }
  if (problems.length > 0) return { ok: false, problems };
  const linked = linkProblems(rungs);
  if (linked.length > 0) return { ok: false, problems: linked };
  return { ok: true, ladder: rungs.map((rung) => rung.level), versions, answers: Object.assign({}, ...rungs.map((rung) => rung.answers)) };
}

/**
 * Keeps each builds-on link to a topic on the ladder, and drops a link to a level that is not on it (not frozen yet).
 * Gives a problem for two topics with one code, and for a link to a topic that is on the ladder but not below the topic.
 */
function linkProblems(rungs: readonly ReadLevel[]): string[] {
  const at = new Map<string, number>();
  const problems: string[] = [];
  const topics = rungs.flatMap((rung) => rung.level.groups.flatMap((group) => group.topics));
  topics.forEach((topic, n) => {
    if (at.has(topic.id)) problems.push(`Two topics of the ladder have the code ${topic.id}.`);
    at.set(topic.id, n);
  });
  topics.forEach((topic, n) => {
    for (const link of topic.buildsOn) {
      const target = at.get(link);
      if (target !== undefined && target >= n) problems.push(`Topic ${topic.id} builds on ${link}, which is not below it on the ladder.`);
    }
    topic.buildsOn = topic.buildsOn.filter((link) => at.has(link));
  });
  return problems;
}

/** The latest snapshot of every frozen level that is not retired, in ladder order; the levels with no snapshot apart. */
async function latestSnapshots(store: BankStore): Promise<{ sources: LevelSource[]; unfrozen: LevelListing[] }> {
  const sources: LevelSource[] = [];
  const unfrozen: LevelListing[] = [];
  for (const level of (await store.readLevels()).filter((one) => one.status !== "retired")) {
    const latest = (await store.readSnapshots(level.id)).reduce<{ id: string; version: number } | null>((top, s) => (!top || s.version > top.version ? s : top), null);
    if (latest) sources.push({ levelId: level.id, levelName: level.display_name, position: level.position, snapshotId: latest.id });
    else unfrozen.push(level);
  }
  return { sources, unfrozen };
}

/** The placement ladder from the latest snapshot of every frozen level, or every reason it cannot be read. */
export async function readLadder(store: BankStore): Promise<LadderRead> {
  const { sources, unfrozen } = await latestSnapshots(store);
  if (sources.length === 0) {
    const waiting = unfrozen.length > 0 ? ` (levels not frozen: ${unfrozen.map((level) => level.id).join(", ")})` : "";
    return { ok: false, problems: [`No level is frozen yet, so there is no ladder to place a child on${waiting}.`] };
  }
  return readLevels(store, sources);
}

/** The ladder that `versions` pinned, from exactly those snapshots, however the levels have been frozen since. */
export async function readLadderAtVersions(store: BankStore, versions: readonly PinnedLevel[]): Promise<LadderRead> {
  if (versions.length === 0) return { ok: false, problems: ["The pinned ladder has no levels."] };
  return readLevels(store, versions, versions);
}
