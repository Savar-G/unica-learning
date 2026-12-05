// Workbooks > Bank check (UNI-270): the pure parts of the admin page and its route. The page picks a level and two frozen
// versions from the address; the route reads one action from its body. The checks, the freeze and the compare are the
// bank library's (src/lib/workbook-v2-bank/bank-check.ts, freeze-level.ts, snapshot-compare.ts).
import { MOST_SHEETS_A_STEP, topicSteps, type CheckStep, type CheckTopic } from "@/lib/workbook-v2-bank/bank-check";
import type { ChangedItem, ItemChange } from "@/lib/workbook-v2-bank/snapshot-compare";
import type { LevelListing, SnapshotItemKind, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

/** A body of POST /api/admin/bank-check: a check step (`sheets` null is the level step) or a freeze. */
export type BankAction = { action: "check"; levelId: string; sheets: string[] | null } | { action: "freeze"; levelId: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export function parseBankAction(body: unknown): { ok: true; action: BankAction } | { ok: false; error: string } {
  if (!isRec(body) || !isId(body.levelId)) return { ok: false, error: "Name a level." };
  if (body.action === "freeze" && Object.keys(body).length === 2) return { ok: true, action: { action: "freeze", levelId: body.levelId } };
  if (body.action !== "check" || Object.keys(body).length !== 3 || !Object.hasOwn(body, "sheets")) return { ok: false, error: "Ask for a check or a freeze." };
  if (body.sheets === null) return { ok: true, action: { action: "check", levelId: body.levelId, sheets: null } };
  const sheets = body.sheets;
  if (!Array.isArray(sheets) || sheets.length === 0 || sheets.length > MOST_SHEETS_A_STEP || !sheets.every(isId) || new Set(sheets).size !== sheets.length) {
    return { ok: false, error: `A check step takes 1 to ${MOST_SHEETS_A_STEP} different sheets.` };
  }
  return { ok: true, action: { action: "check", levelId: body.levelId, sheets: [...sheets] } };
}

/** One choice of what to check, with the steps it runs, one request each. */
export interface CheckChoice { value: string; label: string; steps: CheckStep[] }

/** The whole level, each topic, and each sheet, in order. */
export function checkChoices(topics: readonly CheckTopic[], wholeLevel: readonly CheckStep[]): CheckChoice[] {
  return [
    { value: "level", label: "The whole level", steps: [...wholeLevel] },
    ...topics.map((t) => ({ value: `topic:${t.id}`, label: `Topic ${t.code}: ${t.title}`, steps: topicSteps(t) })),
    ...topics.flatMap((t) => t.sheets.map((id) => ({ value: `sheet:${id}`, label: `Sheet ${id} (topic ${t.code})`, steps: [{ kind: "sheets" as const, topic: t.id, sheets: [id] }] }))),
  ];
}

export interface BankQuery { levelId: string | null; from: number | null; to: number | null }

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const version = (v: string | undefined): number | null => (v && /^[1-9][0-9]{0,5}$/.test(v) ? Number(v) : null);

/** ?level= picks a level (the first level that is not retired by default); ?from= and ?to= pick two versions to compare. */
export function parseBankQuery(params: Record<string, string | string[] | undefined>, levels: readonly LevelListing[]): BankQuery {
  const asked = one(params.level);
  const level = levels.find((l) => l.id === asked) ?? levels.find((l) => l.status !== "retired") ?? levels[0];
  return { levelId: level?.id ?? null, from: version(one(params.from)), to: version(one(params.to)) };
}

/** The two versions to compare: the ones asked for when both are frozen and differ, else the latest and the one before. */
export function comparePair(snapshots: readonly SnapshotMeta[], from: number | null, to: number | null): [SnapshotMeta, SnapshotMeta] | null {
  const of = (v: number | null) => snapshots.find((s) => s.version === v);
  const [a, b] = [of(from), of(to)];
  if (a && b && a.version !== b.version) return a.version < b.version ? [a, b] : [b, a];
  const sorted = [...snapshots].sort((x, y) => x.version - y.version);
  return sorted.length >= 2 ? [sorted[sorted.length - 2], sorted[sorted.length - 1]] : null;
}

/** Two frozen versions, the older first, and each item whose hash differs. */
export interface CompareView { from: SnapshotMeta; to: SnapshotMeta; changes: ChangedItem[] }

export const KIND_TEXT: Readonly<Record<SnapshotItemKind, string>> = {
  level: "Level settings", topic: "Topics", sheet: "Sheets", question: "Word problem questions", scenario: "Scenarios", region_pack: "Region packs",
};
export const CHANGE_TEXT: Readonly<Record<ItemChange, string>> = { added: "New", removed: "Removed", changed: "Changed" };
