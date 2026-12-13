import "server-only";
import { checkChoices, comparePair, goLiveView, parseBankQuery, type CheckChoice, type CompareView, type GoLiveView } from "@/lib/admin-bank-check";
import { copyToken, freezeReadiness, levelDraft, levelSteps, topicsOf, type FreezeReadiness } from "@/lib/workbook-v2-bank/bank-check";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { bankServerStore } from "@/lib/workbook-v2-bank/server";
import { compareSnapshots } from "@/lib/workbook-v2-bank/snapshot-compare";
import type { BankStore, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

// Workbooks > Bank check (UNI-270): what the page shows, read with the secret key (the bank tables are service-role
// only). Call it only after the admin check.

export interface BankCheckView {
  /**
   * The level as its working-copy row names it: the same row that `copyVersion` covers, so the name that the freeze
   * confirms is the name of the level that the token freezes. `levelName` is the raw name that the freeze sends.
   */
  level: { id: string; name: string; levelName: string };
  levels: { id: string; name: string }[];
  ready: FreezeReadiness;
  topics: number;
  choices: CheckChoice[];
  snapshots: SnapshotMeta[];
  compare: CompareView | null;
  /** The versions the compare form keeps selected, and why no compare shows. */
  picked: { from: number | null; to: number | null; problem: string | null };
  nextVersion: number;
  /** The token of the working copy that the choices come from (copyToken); every step of a check and the freeze name it. */
  copyVersion: string | null;
  /** UNI-407: whether the level can be made live now, and the change time the action sends back. */
  goLive: GoLiveView;
}

/** The view of the level the address picks, from any bank store; "unknown-level" when ?level= names no level of the bank. */
export async function bankCheckView(store: BankStore, params: Record<string, string | string[] | undefined>): Promise<BankCheckView | "empty" | "unknown-level"> {
  const all = await store.readLevels();
  const query = parseBankQuery(params, all);
  if (all.length === 0) return "empty";
  const listed = all.find((l) => l.id === query.levelId);
  if (query.unknownLevel || !listed) return "unknown-level";
  const [rows, reviews, snapshots] = await Promise.all([store.readLevel(listed.id), store.readReviews(listed.id), store.readSnapshots(listed.id)]);
  // The list can be older than the row: the name comes from the row that the copy token covers.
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

/** The page's view, "empty" with no level, "unknown-level", or "unavailable" when the bank cannot be read. */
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
