import { ladderStoreProblem } from "./ladder";
import { isLevelName, LEVEL_NAME_RULE } from "./level-names";
import { frozenHeaderName, frozenNames, linksFromAbove, linksIntoFrozen, type FrozenOther } from "./links-from-above";
import { freezeItems, isSameDecision, latestReviewOf, liveItems, REQUEST_USED, storyRegionProblem, unapprovedInStore } from "./reviews";
import { everyLiveItem, frozenItems, frozenSnapshot, frozenTestItems, holdsBasis, itemsThatDiffer, snapshotWriteProblem } from "./snapshot-items";
import { testStoreProblem, withoutTested } from "./test-topics";
import { SNAPSHOT_SCOPES, type BankStore, type LevelRow, type LevelRows, type NewReview, type OtherSnapshot, type ReviewKind, type ReviewResult, type ReviewRow, type SnapshotItemRow, type SnapshotMeta, type SnapshotWrite, type SnapshotWriteResult } from "./types";

export interface MemorySnapshotTables {
  reviews: ReviewRow[];
  decisionKeys: Map<string, number>;
  snapshots: Map<string, SnapshotMeta>;
  snapshotItems: Map<string, readonly SnapshotItemRow[]>;
}

type SnapshotMethods = Pick<BankStore, "readReviews" | "addReview" | "readSnapshots" | "readSnapshotMeta" | "readSnapshotItems" | "readSnapshotManifest" | "writeSnapshot"> & {
  writeSnapshotV1: BankStore["writeSnapshot"];
};

type FreezeRules = "v1" | "v2";

const copy = <T>(value: T): T => structuredClone(value);
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const one of Object.values(value)) frozen(one);
    Object.freeze(value);
  }
  return value;
}
const NON_SHEET = new Set(["level", "topic", "question", "scenario", "region_pack"]);

export interface WorkingCopyReads {
  rowsOf: (levelId: string) => LevelRows;
  levelRows: () => readonly LevelRow[];
  versionOf: (levelId: string) => string | null;
  liveRevision: (levelId: string, kind: ReviewKind, key: string) => number | null;
}

export const latestSnapshotOf = (tables: MemorySnapshotTables, levelId: string): SnapshotMeta | undefined =>
  [...tables.snapshots.values()].filter((s) => s.level_id === levelId).reduce<SnapshotMeta | undefined>((top, s) => (!top || s.version > top.version ? s : top), undefined);

export const snapshotContents = (tables: MemorySnapshotTables, snapshotId: string, kind: string): Record<string, unknown>[] =>
  (tables.snapshotItems.get(snapshotId) ?? []).filter((item) => item.kind === kind).map((item) => item.content as Record<string, unknown>);

export function frozenOthersOf(tables: MemorySnapshotTables, levels: readonly LevelRow[], levelId: string): FrozenOther[] {
  return levels.filter((level) => level.id !== levelId && level.status !== "retired").flatMap((level) => {
    const latest = latestSnapshotOf(tables, level.id);
    return latest
      ? [{ levelName: level.display_name, names: [level.display_name, ...frozenHeaderName(snapshotContents(tables, latest.id, "level")[0])], position: level.position, topics: snapshotContents(tables, latest.id, "topic") }]
      : [];
  }).sort((a, b) => a.position - b.position);
}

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
    const copied = rules === "v1" ? liveItems(rows) : freezeItems(rows);
    const regionProblem = testOnly ? null : storyRegionProblem(rows, copied);
    if (regionProblem) return { ok: false, problem: regionProblem };
    const levelReviews = tables.reviews.filter((r) => r.level_id === levelId);
    const latestReview = latestReviewOf(levelReviews);
    const unapproved = testOnly ? [] : rules === "v1" ? copied.filter((item) => latestReview(item)?.decision !== "approved") : unapprovedInStore(rows, levelReviews);
    if (unapproved.length > 0) {
      return { ok: false, problem: `bank level ${levelId}: these items are not approved at their current revision: ${unapproved.map((i) => `${i.kind} "${i.key}" (revision ${i.revision})`).join(", ")}` };
    }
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
