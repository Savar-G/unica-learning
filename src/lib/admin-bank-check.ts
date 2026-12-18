import { MOST_SHEETS_A_STEP, topicSteps, type CheckStep, type CheckTopic } from "@/lib/workbook-v2-bank/bank-check";
import type { ChangedItem, ItemChange } from "@/lib/workbook-v2-bank/snapshot-compare";
import type { LevelListing, SnapshotItemKind, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

export type BankAction =
  | { action: "check"; levelId: string; copyVersion: string; sheets: string[] | null }
  | { action: "freeze"; levelId: string; levelName: string; copyVersion: string; version: number };

export const MOST_VERSION = 999_999;
const MOST_COPY_VERSION_CHARS = 200;
const MOST_LEVEL_NAME_CHARS = 40;

const ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export function parseBankAction(body: unknown): { ok: true; action: BankAction } | { ok: false; error: string } {
  if (!isRec(body) || !isId(body.levelId)) return { ok: false, error: "Name a level." };
  const keys = Object.keys(body).length;
  const isFreeze = body.action === "freeze" && keys === 5 && Object.hasOwn(body, "version") && Object.hasOwn(body, "levelName");
  if (!isFreeze && (body.action !== "check" || keys !== 4 || !Object.hasOwn(body, "sheets"))) return { ok: false, error: "Ask for a check or a freeze." };
  const copyVersion = body.copyVersion;
  if (typeof copyVersion !== "string" || copyVersion.length === 0 || copyVersion.length > MOST_COPY_VERSION_CHARS) return { ok: false, error: "Name the version of the level that the page read." };
  if (isFreeze) {
    const v = body.version;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MOST_VERSION) return { ok: false, error: "Name the version that the freeze saves." };
    const levelName = body.levelName;
    if (typeof levelName !== "string" || levelName.length === 0 || levelName.length > MOST_LEVEL_NAME_CHARS) return { ok: false, error: "Name the level that the freeze saves." };
    return { ok: true, action: { action: "freeze", levelId: body.levelId, levelName, copyVersion, version: v } };
  }
  if (body.sheets === null) return { ok: true, action: { action: "check", levelId: body.levelId, copyVersion, sheets: null } };
  const sheets = body.sheets;
  if (!Array.isArray(sheets) || sheets.length === 0 || sheets.length > MOST_SHEETS_A_STEP || !sheets.every(isId) || new Set(sheets).size !== sheets.length) {
    return { ok: false, error: `A check step takes 1 to ${MOST_SHEETS_A_STEP} different sheets.` };
  }
  return { ok: true, action: { action: "check", levelId: body.levelId, copyVersion, sheets: [...sheets] } };
}

export interface CheckChoice { value: string; label: string; steps: CheckStep[]; problems?: string[] }

export const emptyTopicProblem = (t: CheckTopic): string => `Topic "${t.id}" has no sheet, and a topic needs at least 1 sheet.`;

export function checkChoices(topics: readonly CheckTopic[], wholeLevel: readonly CheckStep[]): CheckChoice[] {
  return [
    { value: "level", label: "The whole level", steps: [...wholeLevel] },
    ...topics.map((t): CheckChoice => ({ value: `topic:${t.id}`, label: `Topic ${t.code}: ${t.title}`, steps: topicSteps(t), ...(t.sheets.length === 0 ? { problems: [emptyTopicProblem(t)] } : {}) })),
    ...topics.flatMap((t) => t.sheets.map((id) => ({ value: `sheet:${id}`, label: `Sheet ${id} (topic ${t.code})`, steps: [{ kind: "sheets" as const, topic: t.id, sheets: [id] }] }))),
  ];
}

export type VersionPick = number | "bad" | null;
export interface BankQuery { levelId: string | null; unknownLevel: boolean; from: VersionPick; to: VersionPick }

const version = (v: string | string[] | undefined): VersionPick =>
  (v === undefined ? null : typeof v === "string" && /^[1-9][0-9]{0,5}$/.test(v) ? Number(v) : "bad");
const asNumber = (v: VersionPick): number | null => (typeof v === "number" ? v : null);

export function parseBankQuery(params: Record<string, string | string[] | undefined>, levels: readonly LevelListing[]): BankQuery {
  const [from, to] = [version(params.from), version(params.to)];
  const asked = params.level;
  if (asked !== undefined) {
    const level = typeof asked === "string" ? levels.find((l) => l.id === asked) : undefined;
    return { levelId: level?.id ?? null, unknownLevel: !level, from, to };
  }
  const level = levels.find((l) => l.status !== "retired") ?? levels[0];
  return { levelId: level?.id ?? null, unknownLevel: false, from, to };
}

export interface ComparePick { pair: [SnapshotMeta, SnapshotMeta] | null; problem: string | null; from: number | null; to: number | null }

export function comparePair(snapshots: readonly SnapshotMeta[], fromPick: VersionPick, toPick: VersionPick): ComparePick {
  if (fromPick === null && toPick === null) {
    const sorted = [...snapshots].sort((x, y) => x.version - y.version);
    const pair: [SnapshotMeta, SnapshotMeta] | null = sorted.length >= 2 ? [sorted[sorted.length - 2], sorted[sorted.length - 1]] : null;
    return { pair, problem: null, from: pair?.[0].version ?? null, to: pair?.[1].version ?? null };
  }
  const [from, to] = [asNumber(fromPick), asNumber(toPick)];
  const refuse = (problem: string): ComparePick => ({ pair: null, problem, from, to });
  if (fromPick === "bad" || toPick === "bad") return refuse("The address must name each version once, as a version number. Pick two frozen versions to compare.");
  if (from === null || to === null) return refuse("Pick two versions to compare.");
  const a = snapshots.find((s) => s.version === from);
  const b = snapshots.find((s) => s.version === to);
  if (!a || !b) return refuse(`Version ${a ? to : from} of this level is not frozen. Pick two frozen versions.`);
  if (a.version === b.version) return refuse(`Version ${from} is picked twice. Pick two different versions to compare.`);
  return { pair: [a, b], problem: null, from, to };
}

export interface CompareView { from: SnapshotMeta; to: SnapshotMeta; changes: ChangedItem[] }

export const KIND_TEXT: Readonly<Record<SnapshotItemKind, string>> = {
  level: "Level settings", topic: "Topics", sheet: "Sheets", question: "Word problem questions", scenario: "Scenarios", region_pack: "Region packs",
};
export const CHANGE_TEXT: Readonly<Record<ItemChange, string>> = { added: "New", removed: "Removed", changed: "Changed" };

export type GoLiveView =
  | { state: "live" }
  | { state: "retired" }
  | { state: "not-frozen" }
  | { state: "test-only"; snapshotVersion: number }
  | { state: "ready"; expected: string; snapshotId: string; snapshotVersion: number };

export function goLiveView(status: LevelListing["status"], expected: string | null, snapshots: readonly SnapshotMeta[]): GoLiveView {
  if (status === "live") return { state: "live" };
  if (status === "retired") return { state: "retired" };
  const newest = snapshots.reduce<SnapshotMeta | null>((top, s) => (top === null || s.version > top.version ? s : top), null);
  if (newest === null || expected === null) return { state: "not-frozen" };
  if ((newest.scope ?? "full") !== "full") return { state: "test-only", snapshotVersion: newest.version };
  return { state: "ready", expected, snapshotId: newest.id, snapshotVersion: newest.version };
}
