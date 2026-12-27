import { issuedPageLayout } from "@/lib/workbook-v2-publish/page-layout";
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
  checks?: Omit<FreezeOptions, "requireFullLevel" | "pageLayout">;
}

export interface FreezeTestLevelOptions {
  frozenBy: string;
  testedElsewhere?: ReadonlyMap<string, boolean>;
  expectedVersion?: number;
  expectedCopy?: string;
  expectedName?: string;
  onWrite?: (contentHash: string) => void;
}

export type FreezeLevelResult =
  | {
    ok: true; snapshotId: string; version: number; name: string; hash: string; manifestHash: string; snapshot: Record<string, unknown>; capacity: SheetCapacity[];
    warnings: string[];
    test: TopicTest[];
  }
  | { ok: false; problems: string[]; test?: TopicTest[] };

export function snapshotName(levelId: string, version: number): string {
  const name = `${levelId}-v${version}`;
  if (name.length <= 64) return name;
  const suffix = `-v${version}-h${sha256(levelId).slice(0, 24)}`;
  return `${levelId.slice(0, 64 - suffix.length)}${suffix}`;
}

const nextVersion = (snapshots: readonly SnapshotMeta[]): number => snapshots.reduce((top, s) => Math.max(top, s.version), 0) + 1;

type Rec = Record<string, unknown>;
const topicsOf = (level: FrozenLevel): Rec[] => (Array.isArray(level.snapshot.topics) ? (level.snapshot.topics as Rec[]) : []);

const codeLevelNames = (level: FrozenLevel): string[] => topicsOf(level).flatMap((topic) => topicCodeParts(topic.code)?.levelName ?? []);

function againstFrozen(levels: readonly FrozenLevel[], position: number, testedElsewhere: ReadonlyMap<string, boolean> = new Map()): TestOptions {
  const below = levels.filter((level) => level.position < position);
  const frozenNames = new Set(levels.flatMap((level) => [level.levelName, ...codeLevelNames(level)]));
  const tested = new Map([...testedElsewhere].filter(([code]) => !frozenNames.has(topicCodeParts(code)?.levelName ?? "")));
  for (const topic of below.flatMap(topicsOf)) tested.set(String(topic.code), topic.tested === true);
  const frozenBelow = new Set(below.flatMap((level) => [level.levelName, ...codeLevelNames(level)]));
  return { testedElsewhere: tested, frozenBelow, taken: new Set(levels.flatMap((level) => [...snapshotKeys(level.snapshot)])) };
}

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

function crowdedOut(levels: readonly FrozenLevel[], added: ReadonlySet<string>): string[] {
  const keys = levels.map((level) => snapshotKeys(level.snapshot));
  const [before, after] = [sharedKeys(keys), sharedKeys([...keys, added])];
  return levels.flatMap((level) => {
    const was = shortTopics(level.snapshot, level.levelName, before);
    return [...shortTopics(level.snapshot, level.levelName, after)].filter(([code]) => !was.has(code)).map(([, problem]) => `${problem} This level gives the same questions.`);
  });
}

const asOthers = (levels: readonly FrozenLevel[]): FrozenOther[] =>
  levels.map((level) => ({ levelName: level.levelName, names: [level.levelName, ...codeLevelNames(level)], position: level.position, topics: topicsOf(level) }));

function brokenFromOthers(levels: readonly FrozenLevel[], levelNames: readonly string[], position: number, topics: readonly TopicTest[]): string[] {
  return linksFromAbove(asOthers(levels), levelNames, position, topics).map(({ levelName: name, code, link, why }) => why === "order"
    ? `Topic ${code} of the frozen ${levelLabel(name)} builds on ${link}, and the frozen ${levelLabel(name)} is not above this level on the ladder: a topic builds only on topics of the levels below.`
    : `Topic ${code} of the frozen ${levelLabel(name)} builds on ${link}, which this level ${why === "missing" ? "would no longer have" : "would leave untested"}: a topic builds only on tested topics.`);
}

function takenCodes(draft: Rec, levels: readonly FrozenLevel[]): string[] {
  const mine = new Set((Array.isArray(draft.topics) ? (draft.topics as Rec[]) : []).map((topic) => String(topic.code)));
  return levels.flatMap((level) => {
    const codes = [...new Set(topicsOf(level).map((topic) => String(topic.code)).filter((code) => mine.has(code)))].sort();
    return codes.length === 0 ? [] : [`these topic codes are already used by another frozen level, ${levelLabel(level.levelName)} (${level.levelId}): ${codes.join(", ")}. Two topics of the ladder cannot share a code: rename this level, or retire the other one.`];
  });
}

async function frozenNameOf(store: BankStore, snapshots: readonly SnapshotMeta[]): Promise<string[]> {
  const latest = snapshots.reduce<SnapshotMeta | undefined>((top, s) => (!top || s.version > top.version ? s : top), undefined);
  if (!latest) return [];
  const header = (await store.readSnapshotItems(latest.id, [])).find((item) => item.kind === "level");
  return frozenHeaderName(header?.content);
}

type Refusal = Extract<FreezeLevelResult, { ok: false }>;
const refuse = (problems: string[], test?: TopicTest[]): Refusal => ({ ok: false, problems, ...(test ? { test } : {}) });

interface Checked { person: string; rows: LevelRows & { version: string }; version: number; name: string; levelName: string; coded: Rec; others: FrozenLevel[]; report: TestReport }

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
  return { ok: true, checked: { person, rows: { ...rows, version: rows.version }, version, name, levelName, coded, others: others.levels, report } };
}

async function writeChecked(store: BankStore, levelId: string, checked: Checked, scope: SnapshotScope, snapshot: Rec, hash: string, onWrite?: (contentHash: string) => void):
  Promise<{ ok: true; snapshotId: string; version: number; manifestHash: string } | Refusal> {
  const { person, rows, version, name, others } = checked;
  const items: SnapshotItemRow[] = snapshotItems(snapshot);
  const manifest = manifestHash(items);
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

export async function freezeLevel(store: BankStore, levelId: string, options: FreezeLevelOptions): Promise<FreezeLevelResult> {
  const { renderer, checks = {}, onWrite } = options;
  const result = await checkFreeze(store, levelId, options, async (rows) => {
    const regionProblem = storyRegionProblem(rows);
    if (regionProblem) return [regionProblem];
    return approvalProblems(rows, await store.readReviews(levelId));
  });
  if (!result.ok) return result;
  const { checked } = result;
  const frozen = await freezeBank(withTestedFlags(checked.coded, checked.report), renderer, { ...checks, requireFullLevel: true, pageLayout: issuedPageLayout(checked.levelName) });
  if (!frozen.ok) return frozen;
  const written = await writeChecked(store, levelId, checked, "full", frozen.snapshot, frozen.hash, onWrite);
  if (!written.ok) return written;
  return {
    ok: true, snapshotId: written.snapshotId, version: written.version, name: checked.name, hash: frozen.hash, manifestHash: written.manifestHash, snapshot: frozen.snapshot,
    capacity: frozen.capacity, warnings: [...frozen.warnings, ...frozen.capacity.flatMap((sheet) => sheet.warnings)], test: checked.report.topics,
  };
}

export async function freezeTestLevel(store: BankStore, levelId: string, options: FreezeTestLevelOptions): Promise<FreezeLevelResult> {
  const result = await checkFreeze(store, levelId, options, async (rows) => (rows.level?.status === "live"
    ? [`Level "${levelId}" is live: its books are made from its full freeze, so it cannot take a test-only freeze. Run a full freeze instead.`]
    : []));
  if (!result.ok) return result;
  const { checked } = result;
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
