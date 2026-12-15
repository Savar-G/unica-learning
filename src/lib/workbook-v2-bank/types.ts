// The working copy of the bank (architecture spec 9.2): one row per level, topic, sheet, question, scenario and region
// pack, as the tables of migration 20261127191913_bank_working_copy hold them. Both stores (memory and Supabase) keep
// these rows; the import and the export are pure code over them, so the two stores cannot disagree.
import type { Json } from "@/lib/database";

export type JsonObject = { [key: string]: Json | undefined };

/** The states of a level. */
export const BANK_LEVEL_STATUSES = ["draft", "live", "retired"] as const;
export type BankLevelStatus = (typeof BANK_LEVEL_STATUSES)[number];
/** The states of a topic, a sheet, a question, a scenario and a region pack. A removed item is retired, never deleted. */
export const BANK_ITEM_STATUSES = ["draft", "approved", "retired"] as const;
export type BankItemStatus = (typeof BANK_ITEM_STATUSES)[number];
/** The kinds of a sheet. There are no review sheets (2026-11-23). */
export const BANK_SHEET_KINDS = ["example", "practice", "word", "test"] as const;
export type BankSheetKind = (typeof BANK_SHEET_KINDS)[number];

export interface LevelRow {
  id: string;
  display_name: string;
  position: number;
  status: BankLevelStatus;
  /** Level settings. `config.draft` holds the id and format of the draft file the level came from. */
  config: JsonObject;
  basis: JsonObject | null;
  default_region: string | null;
}

export interface TopicRow {
  level_id: string;
  id: string;
  code: string;
  position: number;
  title: string;
  child_title: string | null;
  standards_tags: string[];
  basis: JsonObject | null;
  status: BankItemStatus;
}

/** The notes of a sheet, outside its content: of the sheet, of each side and of each row (by row id). */
export interface SheetBasis {
  sheet?: JsonObject;
  front?: JsonObject;
  back?: JsonObject;
  rows?: { [rowId: string]: JsonObject };
}

/** The rows of the items that have a revision. */
interface Revised {
  revision: number;
  status: BankItemStatus;
}

export interface SheetRow extends Revised {
  sheet_id: string;
  level_id: string;
  topic_id: string;
  /** The place of the sheet in its topic. */
  position: number;
  first_page: number;
  kind: BankSheetKind;
  /** Both sides inline (instruction, template, rows), with no note. */
  content: JsonObject;
  basis: SheetBasis;
}

export interface QuestionRow extends Revised {
  level_id: string;
  id: string;
  position: number;
  scenario_kind: string;
  regions: string[] | null;
  slots: JsonObject;
  unit: string;
  solver: Json;
  difficulty: number;
  phrasings: Json[];
  basis: JsonObject | null;
}

export interface ScenarioRow extends Revised {
  level_id: string;
  id: string;
  position: number;
  interest: string;
  level_band: string | null;
  kind: string;
  /** place, container, thing, verb, unit, quantityLimits and the optional other words. */
  content: JsonObject;
  basis: JsonObject | null;
}

export interface RegionPackRow extends Revised {
  level_id: string;
  id: string;
  position: number;
  units: JsonObject;
  coins: JsonObject;
  spelling: JsonObject;
  clock_format: string | null;
  date_format: string | null;
  grade_names: JsonObject | null;
  basis: JsonObject | null;
}

/** Every row of one level, retired ones too. `version` is what a write must name to show it read the latest rows. */
export interface LevelRows {
  level: LevelRow | null;
  version: string | null;
  topics: TopicRow[];
  sheets: SheetRow[];
  questions: QuestionRow[];
  scenarios: ScenarioRow[];
  regionPacks: RegionPackRow[];
}

/** One write of a level: the level row and only the rows that change. */
export interface LevelWrite {
  expected: string | null;
  level: LevelRow;
  topics: TopicRow[];
  sheets: SheetRow[];
  questions: QuestionRow[];
  scenarios: ScenarioRow[];
  regionPacks: RegionPackRow[];
}

export type WriteResult = { ok: true; version: string } | { ok: false; problem: string };

/** The kinds of an item that has a revision, and so needs an approval of that revision before a freeze. */
export const REVIEW_KINDS = ["sheet", "question", "scenario", "region_pack"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
/** "changes_requested" is "Ask for changes" on the sheet review page (UNI-268): like a rejection, it is no approval. */
export const REVIEW_DECISIONS = ["approved", "changes_requested", "rejected"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
/** The side of a sheet that a review comment names (bank_sheet_comments.side, migration 20261205230126_bank_sheet_review). */
export const SHEET_COMMENT_SIDES = ["front", "back"] as const;

/** A review of one exact revision of one item (bank_reviews). The latest review of a revision decides. */
export interface NewReview {
  level_id: string;
  item_kind: ReviewKind;
  item_key: string;
  revision: number;
  reviewer: string;
  decision: ReviewDecision;
  comment: string | null;
  /**
   * Only for a sheet decided on the review page (bank_sheet_decisions): the hash of the page inputs the reviewer saw
   * (sheet-inputs.ts). An approval with a hash counts only while the inputs still give that hash.
   */
  inputs_hash?: string | null;
  /**
   * With `inputs_hash`: the level version that the hash was checked against (reviewItem sets it). The store refuses the
   * decision when the level has another version at the write, so a decision on an old level state is never stored.
   */
  level_version?: string | null;
  /** With `inputs_hash`: the key of the request. A retry with the same key stores nothing new and answers the stored decision. */
  request_key?: string | null;
}
export interface ReviewRow extends Omit<NewReview, "level_version" | "request_key"> {
  /** Rises with each review: the latest review of a revision has the largest id. */
  id: number;
  created_at: string;
}
export type ReviewResult = { ok: true; review: ReviewRow } | { ok: false; problem: string };

/** The kinds of a snapshot item: the level header, then the topics, sheets, questions, scenarios and region packs. */
export const SNAPSHOT_ITEM_KINDS = ["level", "topic", "sheet", "question", "scenario", "region_pack"] as const;
export type SnapshotItemKind = (typeof SNAPSHOT_ITEM_KINDS)[number];

/** One frozen item (bank_snapshot_items). `hash` is the SHA-256 of the canonical JSON of `content`. */
export interface SnapshotItemRow {
  kind: SnapshotItemKind;
  key: string;
  position: number;
  content: JsonObject;
  hash: string;
}

/** One line of a snapshot's manifest: an item without its content. The manifest hash covers the whole list. */
export type SnapshotManifestEntry = Pick<SnapshotItemRow, "kind" | "key" | "position" | "hash">;

/**
 * What a snapshot freezes (bank_snapshots.scope, migration 20261207200000_bank_test_only_freeze). A "full" snapshot is
 * the whole workbook level: every approved sheet, question, scenario and region pack (freezeLevel). A "test" snapshot
 * holds only the level header and its topics, with no sheet, for the placement test (freezeTestLevel, UNI-330). Only a
 * level whose latest snapshot is "full" can go live, so books are only ever made from full snapshots.
 */
export const SNAPSHOT_SCOPES = ["full", "test"] as const;
export type SnapshotScope = (typeof SNAPSHOT_SCOPES)[number];

/** One frozen level (bank_snapshots). `name` is the snapshot id inside the content, such as `level-3-v2`. */
export interface SnapshotMeta {
  id: string;
  level_id: string;
  version: number;
  name: string;
  /** The hash of the whole snapshot, as validateSnapshot and buildBook compute it. */
  content_hash: string;
  /** The hash of the list of items (kind, key, position, hash). */
  manifest_hash: string;
  min_engine_version: string;
  item_count: number;
  frozen_by: string;
  frozen_at: string;
  /** "full" when absent (every snapshot before the scope column). */
  scope?: SnapshotScope;
}

/** One write of a snapshot: refused when the level changed since `expected`, or `version` is not the next one. */
export interface SnapshotWrite {
  levelId: string;
  expected: string;
  version: number;
  name: string;
  frozenBy: string;
  minEngineVersion: string;
  contentHash: string;
  manifestHash: string;
  /** "full" when absent: the whole workbook level. "test": only the level header and its topics (SNAPSHOT_SCOPES). */
  scope?: SnapshotScope;
  items: SnapshotItemRow[];
  /**
   * The latest snapshot of every other frozen level that is not retired, as the freeze read them for its checks. When it
   * is given, the write is refused if any of them changed before the write: another level was frozen in between, or
   * moved to another place on the ladder.
   */
  expectedOtherSnapshots?: OtherSnapshot[];
}
/** Another frozen level as the freeze read it: its latest snapshot and its place on the ladder. */
export interface OtherSnapshot { levelId: string; snapshotId: string; position: number }
export type SnapshotWriteResult = { ok: true; snapshotId: string; version: number } | { ok: false; problem: string };

/** A level of the bank as the ladder lists it: the ladder runs by `position`, lowest first, never by the name. */
export type LevelListing = Pick<LevelRow, "id" | "display_name" | "position" | "status">;

export interface BankStore {
  /** Every level, retired ones too, by position and then by id. */
  readLevels(): Promise<LevelListing[]>;
  /** Every row of the level, read in pages so that no PostgREST row cap cuts it short. */
  readLevel(levelId: string): Promise<LevelRows>;
  /**
   * Writes in one step, or nothing: refuses a stale `expected`, a sheet id that another level owns, and a revised item
   * (sheet, question, scenario, region pack) whose revision goes down, or that changes without a higher revision, so an
   * approval never covers content that was not reviewed. A level goes live (from another status, or new) only when its
   * latest snapshot is a full one (SNAPSHOT_SCOPES).
   */
  writeLevel(write: LevelWrite): Promise<WriteResult>;
  /** The level as a draft, from its rows that are not retired; null when there is no such level. */
  exportLevelDraft(levelId: string): Promise<Record<string, unknown> | null>;
  /** Every review of the level, the oldest first. */
  readReviews(levelId: string): Promise<ReviewRow[]>;
  /**
   * Adds one review, under the lock of the level that writes take. Refuses a review of an item that the level does not
   * have, that is retired, or that is at another revision. Reviews are never changed or deleted.
   */
  addReview(review: NewReview): Promise<ReviewResult>;
  /** Only stores with immutable snapshots may share verified ladders across requests on this client. */
  readonly snapshotCacheScope?: object;
  /** Bulk reads keep the entire manifest and page through the row limit. */
  readSnapshotsForLevels?(levelIds: readonly string[]): Promise<SnapshotMeta[]>;
  readSnapshotBatch?(ids: readonly string[]): Promise<Map<string, { meta: SnapshotMeta; items: SnapshotItemRow[] }>>;
  /** The snapshots of the level, the oldest version first. */
  readSnapshots(levelId: string): Promise<SnapshotMeta[]>;
  /** `signal` stops the reads of a caller that no longer waits (the snapshot read check passes its deadline). */
  readSnapshotMeta(snapshotId: string, signal?: AbortSignal): Promise<SnapshotMeta | null>;
  /**
   * The items of a snapshot, in pages past the PostgREST row cap: all of them, or with `sheetIds` the header, topics,
   * questions, scenarios and region packs and only those sheets.
   */
  readSnapshotItems(snapshotId: string, sheetIds?: readonly string[], signal?: AbortSignal): Promise<SnapshotItemRow[]>;
  /** The manifest of a snapshot: every item without its content, in pages. A book's part is checked against it. */
  readSnapshotManifest(snapshotId: string, signal?: AbortSignal): Promise<SnapshotManifestEntry[]>;
  /**
   * Writes a snapshot and all its items in one step, or nothing (bank_freeze_level). Refuses a stale `expected`, a version
   * that is not the next one, an item not approved at its current revision, items that are not exactly the items of the
   * working copy (frozenItems), and an item, manifest or content hash that is not the hash of the canonical JSON. Only
   * this write adds snapshot rows, and no item can be added to a snapshot later. A "test" write holds exactly the items
   * of frozenTestItems (no sheet, no word problem, so no approval is needed) and is refused for a live level.
   */
  writeSnapshot(write: SnapshotWrite): Promise<SnapshotWriteResult>;
}
