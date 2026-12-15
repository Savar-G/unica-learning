// Reviews and snapshots in memory, with the rules of migrations 20261127205833_bank_freeze_snapshots,
// 20261127224116_bank_freeze_review_repair, 20261127231335_bank_freeze_integrity, 20261203120000_bank_freeze_ladder,
// 20261203121000_bank_freeze_test_rows and 20261203190000_calc_level_names: every table is insert only, a
// snapshot item never holds `basis`, a review names the current revision of a live item, and a snapshot write is refused
// (and writes nothing) for a stale read, a version that is not the next one, an item that is not approved at its current
// revision, a ladder that breaks a rule, a test row or tested flag that breaks a rule (test-topics.ts), items that are
// not exactly the items of the working copy (a topic's tested flag aside), or a hash that is not the hash of the content.
// With 20261203211500_bank_freeze_hardening and 20261203230000_bank_freeze_hardening_v2 it is also refused when the other
// frozen levels are not the ones the write names, at the places it names (expectedOtherSnapshots), or, with
// 20261203235000_bank_freeze_hardening_v3, when a builds-on link of any other frozen level (wherever it is on the
// ladder), into the level's name now or the name of its latest snapshot, would point to a topic that the snapshot leaves
// untested or does not have (links-from-above.ts), and, with 20261204001500_bank_freeze_hardening_v4, when a builds-on
// link between this level and another frozen level, either way, does not point down the ladder by position to a tested
// topic. With 20261207200000_bank_test_only_freeze a write has a scope: a "test" write (freezeTestLevel) holds only the
// level header and its topics (frozenTestItems), needs no approval and no default region, is refused for a live level,
// and must give the level 3 groups and every topic its tested flag; every other check runs as for a "full" write. A
// "full" write must hold at least one sheet, and no write may give a topic a code that the latest snapshot of another
// frozen level that is not retired already uses (the ladder reader refuses two topics with one code). With UNI-404
// (bank_freeze_level_v2, writeSnapshot) a full write copies only the word problems, scenarios and region packs that a
// live sheet draws on (frozenItems), and one of them counts as approved through the sheets that draw on it
// (unapprovedInStore). writeSnapshotV1 keeps the rules of bank_freeze_level, which deployed code from before UNI-404
// calls: every live item approved and copied (everyLiveItem).
// Each write checks and writes with no await
// in between, as the lock of bank_freeze_level does, so two concurrent writes cannot both take one version or both pass
// the checks against the other levels. A page decision (20261205230126_bank_sheet_review) is refused when the level has
// another version than the one its hash was checked against, and a second decision with the same request key stores
// nothing: it answers the stored decision when it is that decision in full, and is refused when it is not.
import { ladderStoreProblem } from "./ladder";
import { isLevelName, LEVEL_NAME_RULE } from "./level-names";
import { frozenHeaderName, frozenNames, linksFromAbove, linksIntoFrozen, type FrozenOther } from "./links-from-above";
import { freezeItems, isSameDecision, latestReviewOf, liveItems, REQUEST_USED, storyRegionProblem, unapprovedInStore } from "./reviews";
import { everyLiveItem, frozenItems, frozenSnapshot, frozenTestItems, holdsBasis, itemsThatDiffer, snapshotWriteProblem } from "./snapshot-items";
import { testStoreProblem, withoutTested } from "./test-topics";
import { SNAPSHOT_SCOPES, type BankStore, type LevelRow, type LevelRows, type NewReview, type OtherSnapshot, type ReviewKind, type ReviewResult, type ReviewRow, type SnapshotItemRow, type SnapshotMeta, type SnapshotWrite, type SnapshotWriteResult } from "./types";

export interface MemorySnapshotTables {
  reviews: ReviewRow[];
  /** The request key of each page decision, to its review id (bank_sheet_decisions.request_key is unique). */
  decisionKeys: Map<string, number>;
  snapshots: Map<string, SnapshotMeta>;
  snapshotItems: Map<string, readonly SnapshotItemRow[]>;
}

type SnapshotMethods = Pick<BankStore, "readReviews" | "addReview" | "readSnapshots" | "readSnapshotMeta" | "readSnapshotItems" | "readSnapshotManifest" | "writeSnapshot"> & {
  /**
   * The write of bank_freeze_level, which deployed code from before UNI-404 still calls: every live item must be approved
   * at its current revision and a full snapshot holds every live item. writeSnapshot is bank_freeze_level_v2.
   */
  writeSnapshotV1: BankStore["writeSnapshot"];
};

/** The rules of a full freeze: bank_freeze_level ("v1") or bank_freeze_level_v2 ("v2", UNI-404). */
type FreezeRules = "v1" | "v2";

const copy = <T>(value: T): T => structuredClone(value);
/** A frozen copy: what goes into an insert-only table can never change. */
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const one of Object.values(value)) frozen(one);
    Object.freeze(value);
  }
  return value;
}
const NON_SHEET = new Set(["level", "topic", "question", "scenario", "region_pack"]);

/** Reads of the working copy that answer at once (no await), so each write checks the rows it writes against. */
export interface WorkingCopyReads {
  rowsOf: (levelId: string) => LevelRows;
  /** The row of every level. */
  levelRows: () => readonly LevelRow[];
  versionOf: (levelId: string) => string | null;
  /** The current revision of an item that is not retired, or null. */
  liveRevision: (levelId: string, kind: ReviewKind, key: string) => number | null;
}

/** The latest snapshot of a level, if it has one. */
export const latestSnapshotOf = (tables: MemorySnapshotTables, levelId: string): SnapshotMeta | undefined =>
  [...tables.snapshots.values()].filter((s) => s.level_id === levelId).reduce<SnapshotMeta | undefined>((top, s) => (!top || s.version > top.version ? s : top), undefined);

/** The content of each item of one kind in a snapshot. */
export const snapshotContents = (tables: MemorySnapshotTables, snapshotId: string, kind: string): Record<string, unknown>[] =>
  (tables.snapshotItems.get(snapshotId) ?? []).filter((item) => item.kind === kind).map((item) => item.content as Record<string, unknown>);

/** Every level other than `levelId` that is not retired and has a snapshot, as the direction rule reads it (links-from-above.ts). */
export function frozenOthersOf(tables: MemorySnapshotTables, levels: readonly LevelRow[], levelId: string): FrozenOther[] {
  return levels.filter((level) => level.id !== levelId && level.status !== "retired").flatMap((level) => {
    const latest = latestSnapshotOf(tables, level.id);
    return latest
      ? [{ levelName: level.display_name, names: [level.display_name, ...frozenHeaderName(snapshotContents(tables, latest.id, "level")[0])], position: level.position, topics: snapshotContents(tables, latest.id, "topic") }]
      : [];
  }).sort((a, b) => a.position - b.position);
}

/**
 * The topic codes of `items` that the latest snapshot of another frozen level that is not retired already uses, and those
 * levels' ids, each sorted as bank_freeze_level sorts them; null when there are none. The ladder reader refuses two
 * topics with one code, so such a freeze would leave the placement test with no ladder.
 */
function takenTopicCodes(tables: MemorySnapshotTables, others: readonly { level: LevelRow; latest: SnapshotMeta | undefined }[], items: readonly SnapshotItemRow[]): { codes: string[]; levels: string[] } | null {
  const mine = new Set(items.filter((item) => item.kind === "topic").map((item) => String(item.content.code)));
  const hits = others.flatMap(({ level, latest }) => (latest ? snapshotContents(tables, latest.id, "topic") : [])
    .filter((topic) => mine.has(String(topic.code))).map((topic) => ({ code: String(topic.code), level: level.id })));
  if (hits.length === 0) return null;
  const sorted = (values: readonly string[]) => [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { codes: sorted(hits.map((hit) => hit.code)), levels: sorted(hits.map((hit) => hit.level)) };
}

export function memorySnapshotStore(tables: MemorySnapshotTables, { rowsOf, levelRows, versionOf, liveRevision }: WorkingCopyReads, uuid: () => string): SnapshotMethods {
  let reviews = 0;
  let frozenAt = 0;

  const latestOf = (levelId: string) => latestSnapshotOf(tables, levelId);
  /** The other levels that are not retired, each with its latest snapshot when it has one. */
  const otherLevels = (levelId: string) => levelRows().filter((level) => level.id !== levelId && level.status !== "retired").map((level) => ({ level, latest: latestOf(level.id) }));

  const writeWith = async (rules: FreezeRules, write: SnapshotWrite): Promise<SnapshotWriteResult> => {
    const { levelId } = write;
    const scope = write.scope ?? "full";
    if (!(SNAPSHOT_SCOPES as readonly string[]).includes(scope)) throw new Error(`bank level ${levelId}: the scope of a snapshot is "full" or "test"`);
    const testOnly = scope === "test";
    const current = versionOf(levelId);
    if (current === null) throw new Error(`bank level ${levelId}: there is no such level`);
    if (current !== write.expected) return { ok: false, problem: `bank level ${levelId}: it changed since it was read` };
    const next = [...tables.snapshots.values()].filter((s) => s.level_id === levelId).reduce((top, s) => Math.max(top, s.version), 0) + 1;
    if (write.version !== next) return { ok: false, problem: `bank level ${levelId}: version ${write.version} is taken or skipped; the next version is ${next}` };
    const others = otherLevels(levelId);
    if (write.expectedOtherSnapshots !== undefined) {
      const pairs = (list: readonly OtherSnapshot[]) => list.map((one) => `${one.levelId}\u0000${one.snapshotId}\u0000${String(one.position)}`).sort().join("\n");
      const actual = others.flatMap(({ level, latest }) => (latest ? [{ levelId: level.id, snapshotId: latest.id, position: level.position }] : []));
      if (pairs(actual) !== pairs(write.expectedOtherSnapshots)) {
        return { ok: false, problem: `bank level ${levelId}: another level was frozen while this level was being checked; retry the freeze` };
      }
    }
    const rows = rowsOf(levelId);
    if (!isLevelName(rows.level?.display_name ?? "")) return { ok: false, problem: `bank level ${levelId}: its name must be ${LEVEL_NAME_RULE}` };
    if (testOnly && rows.level?.status === "live") {
      return { ok: false, problem: `bank level ${levelId}: a live workbook level cannot take a test-only snapshot; run a full freeze` };
    }
    // A test-only snapshot copies no sheet, question, scenario or region pack, so it needs neither their approval nor a
    // default region for them.
    // bank_freeze_level copies every live item and needs each one approved; bank_freeze_level_v2 copies only the word
    // problems, scenarios and region packs that a live sheet draws on, approved through those sheets (UNI-404).
    const copied = rules === "v1" ? liveItems(rows) : freezeItems(rows);
    const regionProblem = testOnly ? null : storyRegionProblem(rows, copied);
    if (regionProblem) return { ok: false, problem: regionProblem };
    const levelReviews = tables.reviews.filter((r) => r.level_id === levelId);
    const latestReview = latestReviewOf(levelReviews);
    const unapproved = testOnly ? [] : rules === "v1" ? copied.filter((item) => latestReview(item)?.decision !== "approved") : unapprovedInStore(rows, levelReviews);
    if (unapproved.length > 0) {
      return { ok: false, problem: `bank level ${levelId}: these items are not approved at their current revision: ${unapproved.map((i) => `${i.kind} "${i.key}" (revision ${i.revision})`).join(", ")}` };
    }
    // A full snapshot is a workbook level: it holds sheets. A level with none is frozen for the placement test only.
    if (!testOnly && !write.items.some((item) => item.kind === "sheet")) {
      return { ok: false, problem: `bank level ${levelId}: a full freeze requires workbook sheets; use scope "test" for a test-only snapshot` };
    }
    const levelName = rows.level?.display_name ?? "";
    const position = rows.level?.position ?? 0;
    const itemsOf = (snapshotId: string, kind: string) => snapshotContents(tables, snapshotId, kind);
    const frozenOthers = frozenOthersOf(tables, levelRows(), levelId);
    const working = frozenSnapshot(rows, write.name) ?? {};
    const groups = (working.level as Record<string, unknown> | undefined)?.groups;
    if (testOnly && !Array.isArray(groups)) return { ok: false, problem: `bank level ${levelId}: a test-only snapshot needs the level's 3 groups` };
    const ladder = ladderStoreProblem(levelId, working, frozenNames(frozenOthers, levelName));
    if (ladder) return { ok: false, problem: ladder };
    // The working copy's topics, with the tested flags that the write gives them, as bank_freeze_level reads them.
    const flags = new Map(write.items.filter((item) => item.kind === "topic" && Object.hasOwn(item.content, "tested")).map((item) => [item.key, item.content.tested]));
    const topics = (Array.isArray(working.topics) ? (working.topics as Record<string, unknown>[]) : []).map((topic) => (flags.has(String(topic.id)) ? { ...topic, tested: flags.get(String(topic.id)) } : topic));
    const wordSheets = new Set(rows.sheets.filter((sheet) => sheet.status !== "retired" && sheet.kind === "word").map((sheet) => sheet.sheet_id));
    const test = testStoreProblem(levelId, groups, topics, wordSheets, testOnly);
    if (test) return { ok: false, problem: test };
    const into = linksIntoFrozen(topics, levelName, position, frozenOthers);
    if (into.length > 0) {
      return { ok: false, problem: `bank level ${levelId}: these builds-on links do not point to a tested topic of a frozen level below this level on the ladder: ${into.map((b) => `${b.code} -> ${b.link}`).join(", ")}` };
    }
    const mine = write.items.filter((item) => item.kind === "topic").map((item) => ({ code: String(item.content.code), tested: item.content.tested === true }));
    const previous = latestOf(levelId);
    const previousName = previous ? frozenHeaderName(itemsOf(previous.id, "level")[0]) : [];
    const broken = linksFromAbove(frozenOthers, [levelName, ...previousName], position, mine);
    const below = broken.filter((b) => b.why === "order");
    if (below.length > 0) {
      return { ok: false, problem: `bank level ${levelId}: these builds-on links of other frozen levels come from a level that is not above this level on the ladder: ${below.map((b) => `${b.code} -> ${b.link}`).join(", ")}` };
    }
    if (broken.length > 0) {
      return { ok: false, problem: `bank level ${levelId}: these builds-on links of other frozen levels point to a topic that this snapshot leaves untested or does not have: ${broken.map((b) => `${b.code} -> ${b.link}`).join(", ")}` };
    }
    const taken = takenTopicCodes(tables, others, write.items);
    if (taken) return { ok: false, problem: `bank level ${levelId}: these topic codes are already used by another frozen level (${taken.levels.join(", ")}): ${taken.codes.join(", ")}` };
    const live = new Set(testOnly ? [] : copied.map((item) => `${item.kind}/${item.key}`));
    const given = new Set(write.items.filter((item) => item.kind !== "level" && item.kind !== "topic").map((item) => `${item.kind}/${item.key}`));
    if (testOnly && given.size > 0) return { ok: false, problem: `bank level ${levelId}: a test-only snapshot holds only the level header and its topics: ${[...given].join(", ")}` };
    const mismatch = [...live].filter((k) => !given.has(k)).concat([...given].filter((k) => !live.has(k)));
    if (mismatch.length > 0) return { ok: false, problem: `bank level ${levelId}: the snapshot items do not match the working copy: ${mismatch.join(", ")}` };
    if (write.items.some((item) => holdsBasis(item.content))) throw new Error('new row for relation "bank_snapshot_items" violates check constraint "bank_snapshot_items_content_check"');
    const expected = (testOnly ? frozenTestItems(rows, write.name) : rules === "v1" ? everyLiveItem(rows, write.name) : frozenItems(rows, write.name)) ?? [];
    const differ = itemsThatDiffer(expected, write.items.map((item) => (item.kind === "topic" ? { ...item, content: withoutTested(item.content) as typeof item.content } : item)));
    if (differ.length > 0) return { ok: false, problem: `bank level ${levelId}: the content of these snapshot items is not the approved working copy: ${differ.join(", ")}` };
    const hashes = snapshotWriteProblem(write);
    if (hashes) return { ok: false, problem: `bank level ${levelId}: ${hashes}` };
    const keys = new Set(write.items.map((item) => `${item.kind}/${item.key}`));
    if (keys.size !== write.items.length) throw new Error('duplicate key value violates unique constraint "bank_snapshot_items_pkey"');
    if ([...tables.snapshots.values()].some((s) => s.name === write.name)) throw new Error('duplicate key value violates unique constraint "bank_snapshots_name_key"');
    const id = uuid();
    tables.snapshots.set(id, frozen({
      id, level_id: levelId, version: next, name: write.name, content_hash: write.contentHash, manifest_hash: write.manifestHash,
      min_engine_version: write.minEngineVersion, item_count: write.items.length, frozen_by: write.frozenBy, frozen_at: new Date(Date.UTC(2026, 10, 27, 0, 0, ++frozenAt)).toISOString(),
      scope,
    }));
    tables.snapshotItems.set(id, frozen(copy(write.items)));
    return { ok: true, snapshotId: id, version: next };
  };

  const addReview = async ({ level_version, request_key, ...review }: NewReview): Promise<ReviewResult> => {
    if (review.inputs_hash != null) {
      const stored = request_key ? tables.decisionKeys.get(request_key) : undefined;
      if (stored !== undefined) return sameDecision(stored, review);
      if (!request_key) return { ok: false, problem: `bank level ${review.level_id}: a page decision names its request key` };
      if ((level_version ?? null) !== versionOf(review.level_id)) {
        return { ok: false, problem: `bank level ${review.level_id} changed after the pages of sheet "${review.item_key}" were checked: reload the sheet and decide again` };
      }
    }
    if (liveRevision(review.level_id, review.item_kind, review.item_key) !== review.revision) {
      return { ok: false, problem: `bank level ${review.level_id}: ${review.item_kind} "${review.item_key}" is not a live item at revision ${review.revision}, so the review is refused` };
    }
    const row = frozen({ ...copy(review), id: ++reviews, created_at: new Date(Date.UTC(2026, 10, 27, 0, 0, reviews)).toISOString() });
    tables.reviews.push(row);
    if (request_key && review.inputs_hash != null) tables.decisionKeys.set(request_key, row.id);
    return { ok: true, review: copy(row) };
  };

  /** The stored decision of a request key, only when the retry is that decision in full. */
  const sameDecision = (id: number, review: Omit<NewReview, "level_version" | "request_key">): ReviewResult => {
    const row = tables.reviews.find((r) => r.id === id);
    return row && isSameDecision(row, review) ? { ok: true, review: copy(row) } : { ok: false, problem: REQUEST_USED };
  };

  return {
    readReviews: async (levelId) => tables.reviews.filter((r) => r.level_id === levelId).map(copy),
    addReview,
    readSnapshots: async (levelId) => [...tables.snapshots.values()].filter((s) => s.level_id === levelId).sort((a, b) => a.version - b.version).map(copy),
    readSnapshotMeta: async (snapshotId) => copy(tables.snapshots.get(snapshotId) ?? null),
    readSnapshotItems: async (snapshotId, sheetIds) => {
      const items = tables.snapshotItems.get(snapshotId) ?? [];
      const wanted = sheetIds ? new Set(sheetIds) : null;
      return items.filter((item) => !wanted || NON_SHEET.has(item.kind) || wanted.has(item.key)).map(copy);
    },
    readSnapshotManifest: async (snapshotId) => (tables.snapshotItems.get(snapshotId) ?? []).map(({ kind, key, position, hash }) => ({ kind, key, position, hash })),
    writeSnapshot: (write) => writeWith("v2", write),
    writeSnapshotV1: (write) => writeWith("v1", write),
  };
}
