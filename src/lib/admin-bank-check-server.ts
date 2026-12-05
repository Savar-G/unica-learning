import "server-only";
import { checkChoices, comparePair, parseBankQuery, type CheckChoice, type CompareView } from "@/lib/admin-bank-check";
import { copyToken, freezeReadiness, levelDraft, levelSteps, topicsOf, type FreezeReadiness } from "@/lib/workbook-v2-bank/bank-check";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { bankServerStore } from "@/lib/workbook-v2-bank/server";
import { compareSnapshots } from "@/lib/workbook-v2-bank/snapshot-compare";
import type { BankStore, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

// Workbooks > Bank check (UNI-270): what the page shows, read with the secret key (the bank tables are service-role
// only). Call it only after the admin check.

export interface BankCheckView {
  level: { id: string; name: string };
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
}

/** The view of the level the address picks, from any bank store. */
export async function bankCheckView(store: BankStore, params: Record<string, string | string[] | undefined>): Promise<BankCheckView | "empty"> {
  const all = await store.readLevels();
  const query = parseBankQuery(params, all);
  const level = all.find((l) => l.id === query.levelId);
  if (!level) return "empty";
  const [rows, reviews, snapshots] = await Promise.all([store.readLevel(level.id), store.readReviews(level.id), store.readSnapshots(level.id)]);
  const draft = levelDraft(rows);
  const topics = draft ? topicsOf(draft) : [];
  const { pair, ...picked } = comparePair(snapshots, query.from, query.to);
  const manifests = pair ? await Promise.all(pair.map((s) => store.readSnapshotManifest(s.id))) : null;
  return {
    level: { id: level.id, name: levelLabel(level.display_name) },
    levels: all.map((l) => ({ id: l.id, name: `${levelLabel(l.display_name)}${l.status === "retired" ? " (retired)" : ""}` })),
    ready: freezeReadiness(rows, reviews),
    topics: topics.length,
    choices: draft ? checkChoices(topics, levelSteps(draft)) : [],
    snapshots,
    compare: pair && manifests ? { from: pair[0], to: pair[1], changes: compareSnapshots(manifests[0], manifests[1]) } : null,
    picked,
    nextVersion: snapshots.reduce((top, s) => Math.max(top, s.version), 0) + 1,
    copyVersion: copyToken(rows),
  };
}

/** The page's view, "empty" with no level, or "unavailable" when the bank cannot be read. */
export async function loadBankCheckView(params: Record<string, string | string[] | undefined>): Promise<BankCheckView | "empty" | "unavailable"> {
  const store = bankServerStore();
  if (!store) return "unavailable";
  try {
    return await bankCheckView(store, params);
  } catch (e) {
    console.error("[bank-check] read failed", e instanceof Error ? e.message : String(e));
    return "unavailable";
  }
}
