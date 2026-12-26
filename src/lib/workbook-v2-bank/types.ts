import type { Json } from "@/lib/database";

export type JsonObject = { [key: string]: Json | undefined };

export const BANK_LEVEL_STATUSES = ["draft", "live", "retired"] as const;
export type BankLevelStatus = (typeof BANK_LEVEL_STATUSES)[number];
export const BANK_ITEM_STATUSES = ["draft", "approved", "retired"] as const;
export type BankItemStatus = (typeof BANK_ITEM_STATUSES)[number];
export const BANK_SHEET_KINDS = ["example", "practice", "word", "test"] as const;
export type BankSheetKind = (typeof BANK_SHEET_KINDS)[number];

export interface LevelRow {
  id: string;
  display_name: string;
  position: number;
  status: BankLevelStatus;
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

export interface SheetBasis {
  sheet?: JsonObject;
  front?: JsonObject;
  back?: JsonObject;
  rows?: { [rowId: string]: JsonObject };
}

interface Revised {
  revision: number;
  status: BankItemStatus;
}

export interface SheetRow extends Revised {
  sheet_id: string;
  level_id: string;
  topic_id: string;
  position: number;
  first_page: number;
  kind: BankSheetKind;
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

export interface LevelRows {
  level: LevelRow | null;
  version: string | null;
  topics: TopicRow[];
  sheets: SheetRow[];
  questions: QuestionRow[];
  scenarios: ScenarioRow[];
  regionPacks: RegionPackRow[];
}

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

export const REVIEW_KINDS = ["sheet", "question", "scenario", "region_pack"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
export const REVIEW_DECISIONS = ["approved", "changes_requested", "rejected"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
export const SHEET_COMMENT_SIDES = ["front", "back"] as const;

export interface NewReview {
  level_id: string;
  item_kind: ReviewKind;
  item_key: string;
  revision: number;
  reviewer: string;
  decision: ReviewDecision;
  comment: string | null;
  inputs_hash?: string | null;
  level_version?: string | null;
  request_key?: string | null;
}
export interface ReviewRow extends Omit<NewReview, "level_version" | "request_key"> {
  id: number;
  created_at: string;
}
export type ReviewResult = { ok: true; review: ReviewRow } | { ok: false; problem: string };

export const SNAPSHOT_ITEM_KINDS = ["level", "topic", "sheet", "question", "scenario", "region_pack"] as const;
export type SnapshotItemKind = (typeof SNAPSHOT_ITEM_KINDS)[number];

export interface SnapshotItemRow {
  kind: SnapshotItemKind;
  key: string;
  position: number;
  content: JsonObject;
  hash: string;
}

export type SnapshotManifestEntry = Pick<SnapshotItemRow, "kind" | "key" | "position" | "hash">;

export const SNAPSHOT_SCOPES = ["full", "test"] as const;
export type SnapshotScope = (typeof SNAPSHOT_SCOPES)[number];

export interface SnapshotMeta {
  id: string;
  level_id: string;
  version: number;
  name: string;
  content_hash: string;
  manifest_hash: string;
  min_engine_version: string;
  item_count: number;
  frozen_by: string;
  frozen_at: string;
  scope?: SnapshotScope;
}

export interface SnapshotWrite {
  levelId: string;
  expected: string;
  version: number;
  name: string;
  frozenBy: string;
  minEngineVersion: string;
  contentHash: string;
  manifestHash: string;
  scope?: SnapshotScope;
  items: SnapshotItemRow[];
  expectedOtherSnapshots?: OtherSnapshot[];
}
export interface OtherSnapshot { levelId: string; snapshotId: string; position: number }
export type SnapshotWriteResult = { ok: true; snapshotId: string; version: number } | { ok: false; problem: string };

export type LevelListing = Pick<LevelRow, "id" | "display_name" | "position" | "status">;

export interface BankStore {
  readLevels(): Promise<LevelListing[]>;
  readLevel(levelId: string): Promise<LevelRows>;
  writeLevel(write: LevelWrite): Promise<WriteResult>;
  exportLevelDraft(levelId: string): Promise<Record<string, unknown> | null>;
  readReviews(levelId: string): Promise<ReviewRow[]>;
  addReview(review: NewReview): Promise<ReviewResult>;
  readonly snapshotCacheScope?: object;
  readPlacementLevels?(names: readonly string[]): Promise<{ level: LevelListing; snapshot: SnapshotMeta | null }[]>;
  readSnapshotsForLevels?(levelIds: readonly string[]): Promise<SnapshotMeta[]>;
  readSnapshotBatch?(ids: readonly string[]): Promise<Map<string, { meta: SnapshotMeta; items: SnapshotItemRow[] }>>;
  readSnapshots(levelId: string): Promise<SnapshotMeta[]>;
  readSnapshotMeta(snapshotId: string, signal?: AbortSignal): Promise<SnapshotMeta | null>;
  readSnapshotItems(snapshotId: string, sheetIds?: readonly string[], signal?: AbortSignal): Promise<SnapshotItemRow[]>;
  readSnapshotManifest(snapshotId: string, signal?: AbortSignal): Promise<SnapshotManifestEntry[]>;
  writeSnapshot(write: SnapshotWrite): Promise<SnapshotWriteResult>;
}
