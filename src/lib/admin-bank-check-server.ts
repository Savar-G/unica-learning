import "server-only";
import { checkChoices, comparePair, goLiveView, parseBankQuery, type CheckChoice, type CompareView, type GoLiveView } from "@/lib/admin-bank-check";
import { copyToken, freezeReadiness, levelDraft, levelSteps, topicsOf, type FreezeReadiness } from "@/lib/workbook-v2-bank/bank-check";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { bankServerStore } from "@/lib/workbook-v2-bank/server";
import { compareSnapshots } from "@/lib/workbook-v2-bank/snapshot-compare";
import type { BankStore, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

export interface BankCheckView {
  level: { id: string; name: string; levelName: string };
  levels: { id: string; name: string }[];
  ready: FreezeReadiness;
  topics: number;
  choices: CheckChoice[];
  snapshots: SnapshotMeta[];
  compare: CompareView | null;
  picked: { from: number | null; to: number | null; problem: string | null };
  nextVersion: number;
  copyVersion: string | null;
  goLive: GoLiveView;
}

export async function bankCheckView(store: BankStore, params: Record<string, string | string[] | undefined>): Promise<BankCheckView | "empty" | "unknown-level"> {
  const all = await store.readLevels();
  const query = parseBankQuery(params, all);
  if (all.length === 0) return "empty";
  const listed = all.find((l) => l.id === query.levelId);
  if (query.unknownLevel || !listed) return "unknown-level";
  const [rows, reviews, snapshots] = await Promise.all([store.readLevel(listed.id), store.readReviews(listed.id), store.readSnapshots(listed.id)]);
  const level = rows.level ?? listed;
  const draft = levelDraft(rows);
  const topics = draft ? topicsOf(draft) : [];
  const { pair, ...picked } = comparePair(snapshots, query.from, query.to);
  const manifests = pair ? await Promise.all(pair.map((s) => store.readSnapshotManifest(s.id))) : null;
  return {
    level: { id: level.id, name: levelLabel(level.display_name), levelName: level.display_name },
    levels: all.map((l) => (l.id === level.id ? level : l)).map((l) => ({ id: l.id, name: `${levelLabel(l.display_name)}${l.status === "retired" ? " (retired)" : ""}` })),
    ready: freezeReadiness(rows, reviews),
    topics: topics.length,
    choices: draft ? checkChoices(topics, levelSteps(draft)) : [],
    snapshots,
    compare: pair && manifests ? { from: pair[0], to: pair[1], changes: compareSnapshots(manifests[0], manifests[1]) } : null,
    picked,
    nextVersion: snapshots.reduce((top, s) => Math.max(top, s.version), 0) + 1,
    copyVersion: copyToken(rows),
    goLive: goLiveView(level.status, rows.version, snapshots),
  };
}

export async function loadBankCheckView(params: Record<string, string | string[] | undefined>): Promise<BankCheckView | "empty" | "unknown-level" | "unavailable"> {
  const store = bankServerStore();
  if (!store) return "unavailable";
  try {
    return await bankCheckView(store, params);
  } catch (e) {
    console.error("[bank-check] read failed", e instanceof Error ? e.message : String(e));
    return "unavailable";
  }
}
