// A frozen snapshot as rows of bank_snapshot_items, both ways (architecture spec 9.2): one row per item, so a book reads
// only the sheets it needs and two versions compare item by item. Display codes ("3-11", page 205) come from positions at
// the freeze. Every item carries the hash of its content, and a read checks each one. A snapshot write must hold exactly
// the items that the working copy gives (frozenItems): bank_freeze_level_v2 builds the same items in SQL and compares them.
import type { Json } from "@/lib/database";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { BASIS, contentOf } from "@/lib/workbook-v2/build/freeze-bank";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { draftFromRows } from "./draft";
import { storyUses, withoutUnused } from "./story-uses";
import type { JsonObject, LevelRows, SnapshotItemKind, SnapshotItemRow, SnapshotManifestEntry, SnapshotMeta, SnapshotWrite } from "./types";

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const object = (value: Rec): JsonObject => value as JsonObject;

/** The lists of a snapshot that become items, and the kind of each. The rest of the top level is the header. */
const LISTS: readonly [string, SnapshotItemKind][] = [["topics", "topic"], ["sheets", "sheet"], ["questions", "question"], ["scenarios", "scenario"], ["regionPacks", "region_pack"]];
/** The word-problem lists: a snapshot holds them when it names a default region, and leaves them out when it has none. */
const STORY_LISTS = new Set(["questions", "scenarios", "regionPacks"]);
const KIND_ORDER = new Map<string, number>(["level", ...LISTS.map(([, kind]) => kind)].map((kind, i) => [kind, i]));

/** The display code of a topic: the level name, a dash and the place of the topic (from 1), such as "3-11". */
export const displayCode = (levelName: string, topicPosition: number): string => `${levelName}-${topicPosition}`;

/** The odd page of the front of a sheet: 1 for the first sheet of the level, then 3, 5 and so on (200 sheets end at 399). */
export const frontPage = (sheetsBefore: number): number => 1 + 2 * sheetsBefore;

/**
 * The draft with the display codes of its positions: each topic's code from its place, and each sheet's first page from
 * its place in the level, topic by topic. The draft lists topics and sheets in position order (draftFromRows).
 */
export function withDisplayCodes(draft: Rec, levelName: string): Rec {
  const pages = new Map<string, number>();
  const topics = recs(draft.topics).map((topic, i) => {
    for (const id of Array.isArray(topic.sheets) ? topic.sheets : []) pages.set(String(id), frontPage(pages.size));
    return { ...topic, code: displayCode(levelName, i + 1) };
  });
  const sheets = recs(draft.sheets).map((sheet) => ({ ...sheet, firstPage: pages.get(String(sheet.id)) ?? sheet.firstPage }));
  return { ...draft, topics, sheets };
}

export const hashOf = (content: unknown): string => sha256(canonicalJson(content));

/** True when a property named `basis` is anywhere in the value. A text value "basis" is content, not a note. */
export const holdsBasis = (value: unknown): boolean =>
  Array.isArray(value) ? value.some(holdsBasis) : isRec(value) && Object.entries(value).some(([key, one]) => key === BASIS || holdsBasis(one));

/** The items of a frozen snapshot. Refuses (throws) a snapshot that still holds a note: the freeze copies content only. */
export function snapshotItems(snapshot: Rec): SnapshotItemRow[] {
  if (holdsBasis(snapshot)) throw new Error(`A frozen snapshot may not hold "${BASIS}".`);
  const level = snapshot.level as Rec;
  const header = Object.fromEntries(Object.entries(snapshot).filter(([key]) => !LISTS.some(([list]) => list === key)));
  const items: SnapshotItemRow[] = [{ kind: "level", key: String(level.id), position: 0, content: object(header), hash: hashOf(header) }];
  for (const [list, kind] of LISTS) {
    recs(snapshot[list]).forEach((content, position) => items.push({ kind, key: String(content.id), position, content: object(content), hash: hashOf(content) }));
  }
  return items;
}

/**
 * The snapshot named `name` that these working-copy rows give: the rows that are not retired, as a draft, with the
 * display codes of their positions and no note. Null when there is no level or the rows are not plain data.
 */
export function frozenSnapshot(rows: LevelRows, name: string): Rec | null {
  const draft = draftFromRows(rows);
  if (!draft || !rows.level) return null;
  const plain = plainCopy("The snapshot", withDisplayCodes({ ...draft, id: name }, rows.level.display_name));
  return plain.ok ? contentOf(plain.value as Rec) : null;
}

/**
 * The snapshot that a full freeze of these rows writes (UNI-404): frozenSnapshot with only the word problems, scenarios
 * and region packs that a live sheet draws on (story-uses.ts). frozenSnapshot itself keeps them all: the inputs hash of
 * a sheet's pages is computed from it (sheet-inputs.ts), so the hashes of approvals already made stay true.
 */
export function freezeSnapshot(rows: LevelRows, name: string): Rec | null {
  const snapshot = frozenSnapshot(rows, name);
  return snapshot ? withoutUnused(snapshot, storyUses(rows)) : null;
}

/** The items of freezeSnapshot: what a full snapshot write of these rows must hold, item for item (bank_freeze_level_v2). */
export function frozenItems(rows: LevelRows, name: string): SnapshotItemRow[] | null {
  const snapshot = freezeSnapshot(rows, name);
  return snapshot ? snapshotItems(snapshot) : null;
}

/**
 * The items of frozenSnapshot, every live word problem, scenario and region pack included: what a full snapshot write
 * through bank_freeze_level must hold. Deployed code from before UNI-404 calls that function; this app calls
 * bank_freeze_level_v2 (supabase-snapshots.ts).
 */
export function everyLiveItem(rows: LevelRows, name: string): SnapshotItemRow[] | null {
  const snapshot = frozenSnapshot(rows, name);
  return snapshot ? snapshotItems(snapshot) : null;
}

/**
 * The test-only form of a frozen snapshot (UNI-330): the level header with no default region, every topic with an empty
 * sheets list, an empty sheets list, and no word-problem list. Its items are the level header and the topics only.
 */
export function testOnlySnapshot(snapshot: Rec): Rec {
  const header = Object.fromEntries(Object.entries(snapshot).filter(([key]) => key !== "defaultRegion" && !LISTS.some(([list]) => list === key)));
  return { ...header, topics: recs(snapshot.topics).map((topic) => ({ ...topic, sheets: [] })), sheets: [] };
}

/**
 * The test-only snapshot named `name` that these working-copy rows give (bank_freeze_level with scope "test"): the
 * header and topics of frozenSnapshot, with no sheet and no word problem, whatever their review state.
 */
export function frozenTestSnapshot(rows: LevelRows, name: string): Rec | null {
  const snapshot = frozenSnapshot(rows, name);
  return snapshot ? testOnlySnapshot(snapshot) : null;
}

/** The items of frozenTestSnapshot: what a test-only snapshot write of these rows must hold, item for item. */
export function frozenTestItems(rows: LevelRows, name: string): SnapshotItemRow[] | null {
  const snapshot = frozenTestSnapshot(rows, name);
  return snapshot ? snapshotItems(snapshot) : null;
}

/** Each item that is missing, extra, or at another place or with other content than the items of the working copy. */
export function itemsThatDiffer(expected: readonly SnapshotItemRow[], given: readonly SnapshotItemRow[]): string[] {
  const keyOf = (item: SnapshotItemRow) => `${item.kind} "${item.key}"`;
  const wanted = new Map(expected.map((item) => [keyOf(item), item]));
  const seen = new Set<string>();
  const differ = given.flatMap((item) => {
    const key = keyOf(item);
    const one = wanted.get(key);
    seen.add(key);
    return one && one.position === item.position && canonicalJson(one.content) === canonicalJson(item.content) ? [] : [key];
  });
  return [...differ, ...[...wanted.keys()].filter((key) => !seen.has(key))];
}

const inOrder = <T extends SnapshotManifestEntry>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => (KIND_ORDER.get(a.kind) ?? 9) - (KIND_ORDER.get(b.kind) ?? 9) || a.position - b.position);

const named = (items: readonly SnapshotManifestEntry[]): string => items.map((item) => `${item.kind} "${item.key}"`).join(", ");

/** The hash of the list of items: each kind, key, position and hash, in order. */
export const manifestHash = (items: readonly SnapshotManifestEntry[]): string =>
  hashOf(inOrder(items).map(({ kind, key, position, hash }) => ({ kind, key, position, hash })));

/** The snapshot that items hold: the level header with its lists, the word-problem lists only with a default region. */
function snapshotOf(items: readonly SnapshotItemRow[], header: SnapshotItemRow): Rec {
  const listOf = (kind: SnapshotItemKind): Json[] => items.filter((item) => item.kind === kind).map((item) => item.content);
  const hasStories = Object.hasOwn(header.content, "defaultRegion");
  const lists = Object.fromEntries(LISTS.filter(([list]) => !STORY_LISTS.has(list) || hasStories).map(([list, kind]) => [list, listOf(kind)]));
  return { ...header.content, ...lists };
}

/**
 * Why the hashes of a snapshot write are not true, or null: each item's hash must be the hash of its content, the
 * manifest hash the hash of its items, and the content hash the hash of the snapshot they hold. bank_freeze_level checks
 * the same in SQL (bank_canonical_json), with the same words.
 */
export function snapshotWriteProblem(write: SnapshotWrite): string | null {
  const items = inOrder(write.items);
  const wrong = items.filter((item) => hashOf(item.content) !== item.hash);
  if (wrong.length > 0) return `the hash of these snapshot items is not the hash of their content: ${named(wrong)}`;
  if (manifestHash(items) !== write.manifestHash) return "the manifest hash is not the hash of the snapshot items";
  const header = items.find((item) => item.kind === "level");
  if (!header || hashOf(snapshotOf(items, header)) !== write.contentHash) return "the content hash is not the hash of the snapshot";
  return null;
}

export type Assembled = { ok: true; snapshot: Rec } | { ok: false; problem: string };

/** The part of a snapshot that one book reads: its sheets, and the manifest of the whole snapshot to check them against. */
export interface SnapshotPart { sheetIds: readonly string[]; manifest: readonly SnapshotManifestEntry[] }

/** Each given item that the manifest does not list as it is, and each item that is not a sheet and was not given. */
function offManifest(meta: SnapshotMeta, items: readonly SnapshotItemRow[], manifest: readonly SnapshotManifestEntry[]): string | null {
  const bad = `Snapshot ${meta.name}: its items do not match its manifest.`;
  if (manifest.length !== meta.item_count || manifestHash(manifest) !== meta.manifest_hash) return bad;
  const listed = new Map(manifest.map((entry) => [`${entry.kind}/${entry.key}`, entry]));
  if (listed.size !== manifest.length) return bad;
  const seen = new Set<string>();
  for (const item of items) {
    const key = `${item.kind}/${item.key}`;
    const entry = listed.get(key);
    if (!entry || seen.has(key) || entry.position !== item.position || entry.hash !== item.hash) return bad;
    seen.add(key);
  }
  return manifest.some((entry) => entry.kind !== "sheet" && !seen.has(`${entry.kind}/${entry.key}`)) ? bad : null;
}

/**
 * The snapshot that items hold. With no `part` it is the whole snapshot, checked against the manifest hash and the
 * content hash of `meta`. With a `part` it holds only those sheets, in level order, and the topics that name them: every
 * item must be listed as it is in the manifest, the manifest must match the manifest hash of `meta`, and every item that
 * is not a sheet must be there, so the part is bound to the whole snapshot of `meta`. Every item's content must still
 * match its hash.
 */
export function assembleSnapshot(meta: SnapshotMeta, given: readonly SnapshotItemRow[], part?: SnapshotPart): Assembled {
  const changed = given.filter((item) => hashOf(item.content) !== item.hash);
  if (changed.length > 0) return { ok: false, problem: `Snapshot ${meta.name}: the content of ${named(changed)} does not match its hash.` };
  const items = inOrder(given);
  const [header, ...more] = items.filter((item) => item.kind === "level");
  if (!header || more.length > 0) return { ok: false, problem: `Snapshot ${meta.name}: it must have one level header.` };
  if (header.content.id !== meta.name) return { ok: false, problem: `Snapshot ${meta.name}: its level header names another snapshot.` };
  const snapshot = snapshotOf(items, header);
  if (!part) {
    if (items.length !== meta.item_count || manifestHash(items) !== meta.manifest_hash) return { ok: false, problem: `Snapshot ${meta.name}: its items do not match its manifest.` };
    if (hashOf(snapshot) !== meta.content_hash) return { ok: false, problem: `Snapshot ${meta.name}: the snapshot does not match its hash.` };
    return { ok: true, snapshot };
  }
  const problem = offManifest(meta, items, part.manifest);
  if (problem) return { ok: false, problem };
  const wanted = new Set(part.sheetIds);
  const found = new Set(recs(snapshot.sheets).map((sheet) => String(sheet.id)));
  const missing = [...wanted].filter((id) => !found.has(id));
  if (missing.length > 0) return { ok: false, problem: `Snapshot ${meta.name} has no sheet ${missing.map((id) => `"${id}"`).join(", ")}.` };
  const topics = recs(snapshot.topics)
    .map((topic) => ({ ...topic, sheets: (Array.isArray(topic.sheets) ? topic.sheets : []).filter((id) => wanted.has(String(id))) }))
    .filter((topic) => topic.sheets.length > 0);
  return { ok: true, snapshot: { ...snapshot, topics, sheets: recs(snapshot.sheets).filter((sheet) => wanted.has(String(sheet.id))) } };
}
