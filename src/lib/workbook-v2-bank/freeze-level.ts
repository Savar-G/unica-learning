// The freeze of a level from the working copy (architecture spec 9.2 and 11.2, UNI-242): every sheet that is not retired
// must be approved at its current revision, and every word problem, scenario and region pack that a live sheet draws on
// counts as approved through those sheets (reviews.ts, UNI-404); one that no live sheet draws on is left out of the
// snapshot (story-uses.ts), so it never blocks the freeze and no book is made from it; the display codes come from the positions; the ladder has 3 groups and links
// only down the ladder (ladder.ts); the placement test can use the level, and each topic carries its tested flag
// (test-topics.ts), read against the other frozen levels in the store: a builds-on link into a frozen level must point
// to a tested topic of a level below on the ladder (by position), and no question may be one another frozen level
// gives, or crowd out a topic of that level (own-questions.ts); a builds-on link of any other frozen level into this
// level must come from a level above it on the ladder (by position) and point to a tested topic of it, and a link into
// another frozen level goes by the places on the ladder, never the level names (links-from-above.ts); no topic code may
// be one that another frozen level already uses (the ladder reader refuses two topics with one code); freezeBank runs
// every check of a full level; and the snapshot is written as insert-only items,
// one per item, with its content only (never `basis`). The write names the other frozen levels the checks read, so it is
// refused when another level was frozen in between.
// freezeTestLevel (UNI-330) freezes only what the placement test reads: the level header with its 3 groups, and its
// topics with their builds-on links, test rows and tested flags, every topic with no sheet. It runs every check of the
// ladder and of the placement test above, but no workbook check: it needs no approved sheet, no default region and no
// drawing, and it leaves the working copy (sheets, word problems, reviews) as it is. Its snapshot has scope "test": the
// level cannot go live on it (bank_write_level), so no book is made from it. A later full freeze writes the next version.
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { contentOf, freezeBank, type FreezeOptions, type SheetCapacity } from "@/lib/workbook-v2/build/freeze-bank";
import { sha256 } from "@/lib/workbook-v2/hash";
import { TEMPLATES } from "@/lib/workbook-v2/layout/templates";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { copyToken } from "./bank-check";
import { draftFromRows } from "./draft";
import { ladderProblems } from "./ladder";
import { shortTopics, snapshotKeys } from "./ladder-level";
import { frozenLevels, type FrozenLevel } from "./ladder-reader";
import { isLevelName, LEVEL_NAME_RULE, levelLabel, topicCodeParts } from "./level-names";
import { frozenHeaderName, frozenNames, linksFromAbove, type FrozenOther } from "./links-from-above";
import { sharedKeys } from "./own-questions";
import { approvalProblems, storyRegionProblem } from "./reviews";
import { assembleSnapshot, hashOf, manifestHash, snapshotItems, testOnlySnapshot, withDisplayCodes } from "./snapshot-items";
import { storyUses, withoutUnused } from "./story-uses";
import { testReport, withTestedFlags, type TestOptions, type TestReport, type TopicTest } from "./test-topics";
import type { BankStore, LevelRows, SnapshotItemRow, SnapshotMeta, SnapshotScope } from "./types";

const SNAPSHOT_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface FreezeLevelOptions extends FreezeTestLevelOptions {
  renderer: Renderer;
  /** Settings of the checks, for tests. A level is always frozen whole: 20 topics of 10 sheets. */
  checks?: Omit<FreezeOptions, "requireFullLevel">;
}

/** The options of a test-only freeze: those of a full freeze with no drawing. */
export interface FreezeTestLevelOptions {
  /** The person who freezes the level. */
  frozenBy: string;
  /**
   * Whether topics of levels with no frozen snapshot in the store are tested, by code, for the builds-on links that point
   * to them (TestOptions). The frozen levels below in the store always say it for their own topics.
   */
  testedElsewhere?: ReadonlyMap<string, boolean>;
  /**
   * The version that the caller showed as the next one. The freeze refuses when the next version is another one, so a
   * retry after a lost answer cannot save a second version. The command line leaves it out.
   */
  expectedVersion?: number;
  /**
   * The token of the working copy that the caller checked (copyToken). The freeze refuses, before it draws anything, when
   * the rows it reads give another token, so it never saves content that was not checked. The command line leaves it out.
   */
  expectedCopy?: string;
  /**
   * The level name (display_name) that the caller confirmed. The freeze refuses, before it draws anything, when the level
   * has another name now, so it never saves a level that the person did not confirm. The command line leaves it out.
   */
  expectedName?: string;
  /** Called with the content hash of the snapshot just before the write, so a caller whose answer is lost can match it. */
  onWrite?: (contentHash: string) => void;
}

export type FreezeLevelResult =
  | {
    ok: true; snapshotId: string; version: number; name: string; hash: string; manifestHash: string; snapshot: Record<string, unknown>; capacity: SheetCapacity[];
    warnings: string[];
    /** Each topic's distinct checked test questions and whether it is tested. */
    test: TopicTest[];
  }
  | { ok: false; problems: string[]; test?: TopicTest[] };

/** The name of a version of a level, which is also the id inside its snapshot. */
export function snapshotName(levelId: string, version: number): string {
  const name = `${levelId}-v${version}`;
  if (name.length <= 64) return name;
  // The hash at the end keeps these names distinct from the short form, which ends in the version.
  const suffix = `-v${version}-h${sha256(levelId).slice(0, 24)}`;
  return `${levelId.slice(0, 64 - suffix.length)}${suffix}`;
}

const nextVersion = (snapshots: readonly SnapshotMeta[]): number => snapshots.reduce((top, s) => Math.max(top, s.version), 0) + 1;

type Rec = Record<string, unknown>;
const topicsOf = (level: FrozenLevel): Rec[] => (Array.isArray(level.snapshot.topics) ? (level.snapshot.topics as Rec[]) : []);

/** The level name that a frozen level's topic codes start with ("2" in "2-18"). */
const codeLevelNames = (level: FrozenLevel): string[] => topicsOf(level).flatMap((topic) => topicCodeParts(topic.code)?.levelName ?? []);

/**
 * What the other frozen levels tell the test check: the tested flags below, and the questions every other level gives.
 * `testedElsewhere` counts only for levels with no frozen snapshot: a frozen level's own topics always decide.
 */
function againstFrozen(levels: readonly FrozenLevel[], position: number, testedElsewhere: ReadonlyMap<string, boolean> = new Map()): TestOptions {
  const below = levels.filter((level) => level.position < position);
  const frozenNames = new Set(levels.flatMap((level) => [level.levelName, ...codeLevelNames(level)]));
  const tested = new Map([...testedElsewhere].filter(([code]) => !frozenNames.has(topicCodeParts(code)?.levelName ?? "")));
  for (const topic of below.flatMap(topicsOf)) tested.set(String(topic.code), topic.tested === true);
  const frozenBelow = new Set(below.flatMap((level) => [level.levelName, ...codeLevelNames(level)]));
  return { testedElsewhere: tested, frozenBelow, taken: new Set(levels.flatMap((level) => [...snapshotKeys(level.snapshot)])) };
}

/**
 * The builds-on links of the draft into a frozen level that is not below `position` on the ladder, in plain words: such
 * a level may be named lower, but it is moved to this level's place or above it, so a link into it would point up.
 */
function linksNotBelow(draft: Rec, levelName: string, levels: readonly FrozenLevel[], position: number): string[] {
  const notBelow = new Map(levels.filter((level) => level.position >= position)
    .flatMap((level) => [level.levelName, ...codeLevelNames(level)].map((name) => [name, level.levelName] as const)));
  notBelow.delete(levelName);
  return (Array.isArray(draft.topics) ? (draft.topics as Rec[]) : []).flatMap((topic) =>
    (Array.isArray(topic.buildsOn) ? topic.buildsOn : []).flatMap((link) => {
      const target = notBelow.get(topicCodeParts(link)?.levelName ?? "");
      return target === undefined ? [] : [`Topic ${String(topic.code)} builds on ${String(link)}, and the frozen ${levelLabel(target)} is not below this level on the ladder: a topic builds only on topics of the levels below.`];
    }));
}

/** The tested topics of other frozen levels that the questions in `added` would leave with too few questions of their own. */
function crowdedOut(levels: readonly FrozenLevel[], added: ReadonlySet<string>): string[] {
  const keys = levels.map((level) => snapshotKeys(level.snapshot));
  const [before, after] = [sharedKeys(keys), sharedKeys([...keys, added])];
  return levels.flatMap((level) => {
    const was = shortTopics(level.snapshot, level.levelName, before);
    return [...shortTopics(level.snapshot, level.levelName, after)].filter(([code]) => !was.has(code)).map(([, problem]) => `${problem} This level gives the same questions.`);
  });
}

/** The other frozen levels as the direction rule reads them (links-from-above.ts). */
const asOthers = (levels: readonly FrozenLevel[]): FrozenOther[] =>
  levels.map((level) => ({ levelName: level.levelName, names: [level.levelName, ...codeLevelNames(level)], position: level.position, topics: topicsOf(level) }));

/**
 * The links of every other frozen level that this level at `position`, with the tested flags of `topics`, would break, in
 * plain words. Links into the level's new name and into the name of its latest snapshot (a level renamed since) count.
 */
function brokenFromOthers(levels: readonly FrozenLevel[], levelNames: readonly string[], position: number, topics: readonly TopicTest[]): string[] {
  return linksFromAbove(asOthers(levels), levelNames, position, topics).map(({ levelName: name, code, link, why }) => why === "order"
    ? `Topic ${code} of the frozen ${levelLabel(name)} builds on ${link}, and the frozen ${levelLabel(name)} is not above this level on the ladder: a topic builds only on topics of the levels below.`
    : `Topic ${code} of the frozen ${levelLabel(name)} builds on ${link}, which this level ${why === "missing" ? "would no longer have" : "would leave untested"}: a topic builds only on tested topics.`);
}

/**
 * The topic codes of the draft that another frozen level (its latest snapshot, not retired) already uses, one sentence a
 * level. The ladder reader refuses two topics with one code, so such a freeze would leave the placement test no ladder.
 */
function takenCodes(draft: Rec, levels: readonly FrozenLevel[]): string[] {
  const mine = new Set((Array.isArray(draft.topics) ? (draft.topics as Rec[]) : []).map((topic) => String(topic.code)));
  return levels.flatMap((level) => {
    const codes = [...new Set(topicsOf(level).map((topic) => String(topic.code)).filter((code) => mine.has(code)))].sort();
    return codes.length === 0 ? [] : [`these topic codes are already used by another frozen level, ${levelLabel(level.levelName)} (${level.levelId}): ${codes.join(", ")}. Two topics of the ladder cannot share a code: rename this level, or retire the other one.`];
  });
}

/** The level name in the header of the level's latest snapshot, if it has one. */
async function frozenNameOf(store: BankStore, snapshots: readonly SnapshotMeta[]): Promise<string[]> {
  const latest = snapshots.reduce<SnapshotMeta | undefined>((top, s) => (!top || s.version > top.version ? s : top), undefined);
  if (!latest) return [];
  const header = (await store.readSnapshotItems(latest.id, [])).find((item) => item.kind === "level");
  return frozenHeaderName(header?.content);
}

type Refusal = Extract<FreezeLevelResult, { ok: false }>;
const refuse = (problems: string[], test?: TopicTest[]): Refusal => ({ ok: false, problems, ...(test ? { test } : {}) });

/** What the checks of both freezes read and found: the rows, the next version and its name, the coded draft, the report. */
interface Checked { person: string; rows: LevelRows & { version: string }; version: number; name: string; coded: Rec; others: FrozenLevel[]; report: TestReport }

/**
 * The checks of a freeze, full or test-only: the person, the level and what the caller confirmed (name, working copy,
 * version), the level name, `beforeDraft` (the checks of one kind of freeze only), then the ladder and the placement test
 * against every other frozen level.
 */
async function checkFreeze(store: BankStore, levelId: string, options: FreezeTestLevelOptions, beforeDraft: (rows: LevelRows) => Promise<string[]>): Promise<{ ok: true; checked: Checked } | Refusal> {
  const { frozenBy, testedElsewhere, expectedVersion, expectedCopy, expectedName } = options;
  const person = frozenBy.trim();
  if (person.length === 0 || person.length > 200) return refuse(["A freeze names the person who freezes the level, in 1 to 200 characters."]);
  const rows = await store.readLevel(levelId);
  if (!rows.level || rows.version === null) return refuse([`There is no bank level "${levelId}".`]);
  if (expectedName !== undefined && rows.level.display_name !== expectedName) {
    return refuse([`You confirmed a freeze of ${levelLabel(expectedName)}, and this level is ${levelLabel(rows.level.display_name)} now. Reload the page, check the level again, and then freeze.`]);
  }
  if (expectedCopy !== undefined && copyToken(rows) !== expectedCopy) {
    return refuse(["The level changed since the page read it, so this freeze would save content that was not checked. Reload the page, run the check again, and then freeze."]);
  }
  const snapshots = await store.readSnapshots(levelId);
  const version = nextVersion(snapshots);
  if (expectedVersion !== undefined && version !== expectedVersion) {
    return refuse([`The next version of this level is ${version}, not version ${expectedVersion}: ${version > expectedVersion ? `version ${expectedVersion} is frozen already` : "the versions changed"}. Reload the page before you freeze again.`]);
  }
  const levelName = rows.level.display_name;
  if (!isLevelName(levelName)) return refuse([`Level "${levelId}" is named "${levelName}", and a level name must be ${LEVEL_NAME_RULE}.`]);
  const before = await beforeDraft(rows);
  if (before.length > 0) return refuse(before);

  const name = snapshotName(levelId, version);
  if (!SNAPSHOT_NAME.test(name)) return refuse([`The level id "${levelId}" is too long to name its snapshot "${name}" (64 characters at most).`]);
  const draft = draftFromRows(rows);
  if (!draft) return refuse([`There is no bank level "${levelId}".`]);
  // Only the word problems, scenarios and region packs that a live sheet draws on are frozen (UNI-404).
  const coded = withDisplayCodes({ ...withoutUnused(draft, storyUses(rows)), id: name }, levelName);
  const others = await frozenLevels(store, levelId);
  if (!others.ok) return refuse(others.problems.map((problem) => `${problem} The freeze checks this level against every frozen level.`));
  const ladder = ladderProblems(coded, frozenNames(asOthers(others.levels), levelName));
  if (ladder.length > 0) return refuse(ladder);
  const upward = linksNotBelow(coded, levelName, others.levels, rows.level.position);
  if (upward.length > 0) return refuse(upward);
  const report = testReport(coded, againstFrozen(others.levels, rows.level.position, testedElsewhere));
  if (report.problems.length > 0) return refuse(report.problems, report.topics);
  const crowded = crowdedOut(others.levels, report.keys);
  if (crowded.length > 0) return refuse(crowded, report.topics);
  const names = [levelName, ...(await frozenNameOf(store, snapshots))];
  const broken = brokenFromOthers(others.levels, names, rows.level.position, report.topics);
  if (broken.length > 0) return refuse(broken, report.topics);
  const taken = takenCodes(coded, others.levels);
  if (taken.length > 0) return refuse([`bank level ${levelId}: ${taken.join(" ")}`], report.topics);
  return { ok: true, checked: { person, rows: { ...rows, version: rows.version }, version, name, coded, others: others.levels, report } };
}

/** Writes the checked snapshot as items, after checking that the items give back exactly that snapshot. */
async function writeChecked(store: BankStore, levelId: string, checked: Checked, scope: SnapshotScope, snapshot: Rec, hash: string, onWrite?: (contentHash: string) => void):
  Promise<{ ok: true; snapshotId: string; version: number; manifestHash: string } | Refusal> {
  const { person, rows, version, name, others } = checked;
  const items: SnapshotItemRow[] = snapshotItems(snapshot);
  const manifest = manifestHash(items);
  // The items must give back exactly the snapshot that was checked, or nothing is written.
  const meta: SnapshotMeta = {
    id: "", level_id: levelId, version, name, content_hash: hash, manifest_hash: manifest, min_engine_version: ENGINE_VERSION,
    item_count: items.length, frozen_by: person, frozen_at: "", scope,
  };
  const again = assembleSnapshot(meta, items);
  if (!again.ok) throw new Error(`freeze ${levelId}: ${again.problem}`);

  onWrite?.(hash);
  const written = await store.writeSnapshot({
    levelId, expected: rows.version, version, name, scope, frozenBy: person, minEngineVersion: ENGINE_VERSION, contentHash: hash, manifestHash: manifest, items,
    expectedOtherSnapshots: others.map(({ levelId: id, snapshotId, position }) => ({ levelId: id, snapshotId, position })).sort((a, b) => (a.levelId < b.levelId ? -1 : a.levelId > b.levelId ? 1 : 0)),
  });
  return written.ok ? { ok: true, snapshotId: written.snapshotId, version: written.version, manifestHash: manifest } : refuse([written.problem]);
}

/** Freezes the level, or gives every problem in plain words and writes nothing. */
export async function freezeLevel(store: BankStore, levelId: string, options: FreezeLevelOptions): Promise<FreezeLevelResult> {
  const { renderer, checks = {}, onWrite } = options;
  const result = await checkFreeze(store, levelId, options, async (rows) => {
    const regionProblem = storyRegionProblem(rows);
    if (regionProblem) return [regionProblem];
    return approvalProblems(rows, await store.readReviews(levelId));
  });
  if (!result.ok) return result;
  const { checked } = result;
  const frozen = await freezeBank(withTestedFlags(checked.coded, checked.report), renderer, { ...checks, requireFullLevel: true });
  if (!frozen.ok) return frozen;
  const written = await writeChecked(store, levelId, checked, "full", frozen.snapshot, frozen.hash, onWrite);
  if (!written.ok) return written;
  return {
    ok: true, snapshotId: written.snapshotId, version: written.version, name: checked.name, hash: frozen.hash, manifestHash: written.manifestHash, snapshot: frozen.snapshot,
    capacity: frozen.capacity, warnings: [...frozen.warnings, ...frozen.capacity.flatMap((sheet) => sheet.warnings)], test: checked.report.topics,
  };
}

/**
 * Freezes only what the placement test reads (UNI-330), as a snapshot with scope "test": the level header with its 3
 * groups and its topics with their links, test rows and tested flags, every topic with no sheet, and no word problem.
 * The working copy's sheets, word problems and reviews stay as they are, approved or not. A live level is refused: only
 * a full freeze changes what its books are made from. Gives every problem in plain words and writes nothing on a refusal.
 */
export async function freezeTestLevel(store: BankStore, levelId: string, options: FreezeTestLevelOptions): Promise<FreezeLevelResult> {
  const result = await checkFreeze(store, levelId, options, async (rows) => (rows.level?.status === "live"
    ? [`Level "${levelId}" is live: its books are made from its full freeze, so it cannot take a test-only freeze. Run a full freeze instead.`]
    : []));
  if (!result.ok) return result;
  const { checked } = result;
  // ladderProblems refuses a level with no groups; the test-only snapshot is read only by the placement test, which needs them.
  if (!Array.isArray((checked.coded.level as Rec | undefined)?.groups)) return refuse(["The level has no groups: give it 3 groups of 6 to 8 topics in a row, each ending at its key topic."]);
  const plain = plainCopy("The snapshot", withTestedFlags(checked.coded, checked.report));
  if (!plain.ok) return refuse(plain.problems, checked.report.topics);
  const snapshot = testOnlySnapshot(contentOf(plain.value as Rec));
  const valid = validateSnapshot(snapshot, SHAPES, TEMPLATES, { allowEmptySheets: true });
  if (!valid.ok) return refuse(valid.problems, checked.report.topics);
  if (valid.hash !== hashOf(snapshot)) throw new Error(`freeze ${levelId}: the test-only snapshot does not hash as it is read`);
  const written = await writeChecked(store, levelId, checked, "test", snapshot, valid.hash, options.onWrite);
  if (!written.ok) return written;
  return {
    ok: true, snapshotId: written.snapshotId, version: written.version, name: checked.name, hash: valid.hash, manifestHash: written.manifestHash, snapshot,
    capacity: [], warnings: [], test: checked.report.topics,
  };
}
