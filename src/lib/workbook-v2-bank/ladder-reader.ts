// The ladder reader (UNI-314): the placement engine's input, read from the frozen bank. It takes the latest snapshot of
// every frozen level that is not retired, in ladder order (bank_levels.position, lowest first, never the level's name, so
// "Calc 1" above Level 12 sorts by its place), and pins the snapshot it used for each level. A level with no snapshot is
// not on the ladder yet. The result is plain JSON, a copy of nothing the store holds: an attempt keeps `versions`, and
// readLadderAtVersions reads that same ladder again however often the levels are frozen later. No two levels' tested
// topics share a question (own-questions.ts), every tested topic keeps the questions the test may ask, and a builds-on
// link to a level on the ladder points to a tested topic of it. The placement engine
// (src/lib/assessment-v2) stays pure: this module is the only place that turns bank snapshots into its ladder.
import type { Ladder, PlacementLevelRange } from "@/lib/assessment-v2";
import { ladderLevelOf, snapshotKeys, type QuestionAnswer, type ReadLevel } from "./ladder-level";
import { levelNumber, topicCodeParts } from "./level-names";
import { sharedKeys } from "./own-questions";
import { readSnapshotGroup } from "./snapshot-read";
import type { BankStore, LevelListing, SnapshotMeta } from "./types";

export type { QuestionAnswer } from "./ladder-level";

/** The snapshot one level of a ladder was read from. Keep it with an attempt to read the same ladder again. */
export interface PinnedLevel { levelId: string; levelName: string; position: number; snapshotId: string; snapshotName: string; version: number; contentHash: string }

/** The engine's ladder, the snapshot each rung came from (lowest first), and the answer of each question by its id. */
export interface LadderInput { ladder: Ladder; versions: PinnedLevel[]; answers: Record<string, QuestionAnswer> }
export type LadderRead = ({ ok: true } & LadderInput) | { ok: false; problems: string[] };

/** One frozen level and its checked content. */
export interface FrozenLevel extends PinnedLevel { snapshot: Record<string, unknown> }
type FrozenRead = { ok: true; levels: FrozenLevel[] } | { ok: false; problems: string[] };

async function readSnapshots(store: BankStore, sources: readonly PinnedLevel[]): Promise<FrozenRead> {
  const problems: string[] = [];
  const levels: FrozenLevel[] = [];
  const reads = await readSnapshotGroup(store, sources.map(source => source.snapshotId));
  for (const [i, source] of sources.entries()) {
    const read = reads[i];
    if (!read.ok) { problems.push(`Level ${source.levelName}: ${read.problem}`); continue; }
    if (read.meta.level_id !== source.levelId || source.version !== read.meta.version || source.contentHash !== read.meta.content_hash) {
      problems.push(`Level ${source.levelName}: the snapshot "${source.snapshotId}" is not the pinned version of level ${source.levelId}.`);
      continue;
    }
    const { levelId, levelName, position, snapshotId, version, contentHash } = source;
    levels.push({ levelId, levelName, position, snapshotId, version, contentHash, snapshot: read.snapshot, snapshotName: read.meta.name });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, levels };
}

/** The latest snapshot of every frozen level that is not retired, but `except`, in ladder order. */
export async function frozenLevels(store: BankStore, except?: string): Promise<FrozenRead> {
  const { sources } = await latestSnapshots(store);
  return readSnapshots(store, sources.filter((source) => source.levelId !== except));
}

/** Each rung read from its snapshot, leaving out of every topic the questions that another level also gives. */
async function readLevels(store: BankStore, sources: readonly PinnedLevel[]): Promise<LadderRead> {
  const read = await readSnapshots(store, sources);
  if (!read.ok) return read;
  const shared = sharedKeys(read.levels.map((level) => snapshotKeys(level.snapshot)));
  const problems: string[] = [];
  const rungs: ReadLevel[] = [];
  const versions: PinnedLevel[] = [];
  for (const { snapshot, ...pinned } of read.levels) {
    const level = ladderLevelOf(snapshot, pinned.levelId, pinned.levelName, undefined, shared);
    if (!level.ok) { problems.push(...level.problems); continue; }
    rungs.push(level.read);
    versions.push(pinned);
  }
  if (problems.length > 0) return { ok: false, problems };
  const linked = linkProblems(rungs);
  if (linked.length > 0) return { ok: false, problems: linked };
  return { ok: true, ladder: rungs.map((rung) => rung.level), versions, answers: Object.assign({}, ...rungs.map((rung) => rung.answers)) };
}

/**
 * Keeps each builds-on link to a topic on the ladder, and drops a link to a level that is not on it (not frozen yet).
 * Gives a problem for two topics with one code, and for a link to a topic that is on the ladder but not below the topic,
 * not tested, or missing from a level that is on the ladder.
 */
function linkProblems(rungs: readonly ReadLevel[]): string[] {
  const at = new Map<string, number>();
  const problems: string[] = [];
  const topics = rungs.flatMap((rung) => rung.level.groups.flatMap((group) => group.topics));
  const onLadder = new Set(topics.map((topic) => topicCodeParts(topic.id)?.levelName));
  topics.forEach((topic, n) => {
    if (at.has(topic.id)) problems.push(`Two topics of the ladder have the code ${topic.id}.`);
    at.set(topic.id, n);
  });
  topics.forEach((topic, n) => {
    for (const link of topic.buildsOn) {
      const target = at.get(link);
      if (target !== undefined && target >= n) problems.push(`Topic ${topic.id} builds on ${link}, which is not below it on the ladder.`);
      else if (target !== undefined && !topics[target].tested) problems.push(`Topic ${topic.id} builds on ${link}, which is not tested: a topic builds only on tested topics.`);
      else if (target === undefined && onLadder.has(topicCodeParts(link)?.levelName)) problems.push(`Topic ${topic.id} builds on ${link}, which no level of the ladder has.`);
    }
    topic.buildsOn = topic.buildsOn.filter((link) => at.has(link));
  });
  return problems;
}

/** The latest snapshot of every frozen level that is not retired, in ladder order; the levels with no snapshot apart. */
async function latestSnapshots(store: BankStore, range?: PlacementLevelRange): Promise<{ sources: PinnedLevel[]; unfrozen: LevelListing[] }> {
  const sources: PinnedLevel[] = [];
  const unfrozen: LevelListing[] = [];
  const levels = (await store.readLevels()).filter(level => {
    const number = levelNumber(level.display_name);
    return level.status !== "retired" && (!range || (number !== null && number >= range.lower && number <= range.upper));
  });
  const metadata = store.readSnapshotsForLevels
    ? await store.readSnapshotsForLevels(levels.map(level => level.id))
    : (await Promise.all(levels.map(level => store.readSnapshots(level.id)))).flat();
  const latest = new Map<string, SnapshotMeta>();
  for (const row of metadata) {
    const prior = latest.get(row.level_id);
    if (!prior || row.version > prior.version) latest.set(row.level_id, row);
  }
  for (const level of levels) {
    const meta = latest.get(level.id);
    if (meta) sources.push({ levelId: level.id, levelName: level.display_name, position: level.position,
      snapshotId: meta.id, snapshotName: meta.name, version: meta.version, contentHash: meta.content_hash });
    else unfrozen.push(level);
  }
  return { sources, unfrozen };
}

/** The latest frozen ladder. A configured numbered range must be complete and in teaching order. */
export async function readLadder(store: BankStore, range?: PlacementLevelRange): Promise<LadderRead> {
  const { sources, unfrozen } = await latestSnapshots(store, range);
  if (range) {
    const expected = Array.from({ length: range.upper - range.lower + 1 }, (_, i) => String(range.lower + i));
    const available = new Set(sources.map((source) => source.levelName));
    const missing = expected.filter((name) => !available.has(name));
    if (missing.length > 0) return { ok: false, problems: [`The live placement range is missing frozen levels: ${missing.join(", ")}.`] };
    if (sources.length !== expected.length || sources.some((source, i) => source.levelName !== expected[i])) {
      return { ok: false, problems: ["The frozen levels are out of order for the live placement range."] };
    }
  }
  if (sources.length === 0) {
    const waiting = unfrozen.length > 0 ? ` (levels not frozen: ${unfrozen.map((level) => level.id).join(", ")})` : "";
    return { ok: false, problems: [`No level is frozen yet, so there is no ladder to place a child on${waiting}.`] };
  }
  const read = await readLadderAtVersions(store, sources);
  if (range && read.ok && read.ladder[0]?.groups[0]?.topics[0]?.id !== `${range.lower}-1`) {
    return { ok: false, problems: [`The live placement ladder must start at topic ${range.lower}-1.`] };
  }
  return read;
}

// Cache the verified placement data only. The live level list, access and each attempt stay fresh.
// One service client per warm process. Retain a few previous freezes for attempts still in progress.
const pinnedLadders = new WeakMap<object, Map<string, Promise<LadderRead>>>();
const MAX_LADDERS = 8;

/** The ladder that `versions` pinned, from exactly those snapshots, however the levels have been frozen since. */
export async function readLadderAtVersions(store: BankStore, versions: readonly PinnedLevel[]): Promise<LadderRead> {
  if (versions.length === 0) return { ok: false, problems: ["The pinned ladder has no levels."] };
  const scope = store.snapshotCacheScope;
  if (!scope) return readLevels(store, versions);
  // Postgres JSONB can reorder object fields. Include every pin field and preserve rung order.
  const key = JSON.stringify(versions.map(v => [v.levelId, v.levelName, v.position, v.snapshotId, v.snapshotName, v.version, v.contentHash]));
  let cache = pinnedLadders.get(scope);
  if (!cache) {
    cache = new Map();
    pinnedLadders.set(scope, cache);
  }
  let pending = cache.get(key);
  if (!pending) {
    pending = readLevels(store, versions);
    if (cache.size >= MAX_LADDERS) cache.delete(cache.keys().next().value!);
    cache.set(key, pending);
  }
  let read: LadderRead | undefined;
  try {
    read = await pending;
    return structuredClone(read);
  } finally {
    if (!read?.ok && cache.get(key) === pending) cache.delete(key);
  }
}
