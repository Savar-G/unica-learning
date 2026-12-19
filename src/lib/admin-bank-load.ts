import type { SignoffRow } from "@/lib/admin-curriculum";
import { chartSources } from "@/lib/admin-bank-chart";
import { ShapeFault } from "@/lib/workbook-v2/bank/snapshot";
import { freezeContent } from "@/lib/workbook-v2/build/freeze-bank";
import { draftPart, levelDraft } from "@/lib/workbook-v2-bank/bank-check";
import { sheetSnapshotsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import type { BankStore, LevelRows } from "@/lib/workbook-v2-bank/types";
import type { SheetCommentStore } from "@/lib/workbook-v2-review/comments";
import { pageFile, planReviewOf } from "@/lib/workbook-v2-review/render-plan";
import type { RenderCache } from "@/lib/workbook-v2-review/render-cache";
import { levelSummary, topicList, topicPage, type BankSide, type LadderLine, type LevelSummary, type TopicListEntry, type TopicPageView } from "./admin-bank";

export interface AdminBankDeps {
  bank: BankStore;
  comments: Pick<SheetCommentStore, "openCounts">;
  signoffs(levelName: string): Promise<SignoffRow[]>;
  ladder(levelName: string): readonly LadderLine[] | null;
  cache: RenderCache;
}

export interface BankLevelsView {
  levels: LevelSummary[];
  picked: LevelSummary | null;
  topics: TopicListEntry[];
  /** The sources the picked level's ladder chart can be built from (UNI-272): the working copy, then each snapshot. */
  chartSources: { id: string | null; label: string }[];
}

export async function bankLevelsView(deps: AdminBankDeps, asked: string | undefined): Promise<BankLevelsView | "unknown-level"> {
  const listings = await deps.bank.readLevels();
  if (asked !== undefined && !listings.some((l) => l.id === asked)) return "unknown-level";
  const shown = listings.filter((l) => l.status !== "retired" || l.id === asked);
  const read = await Promise.all(shown.map(async (listing) => {
    const [rows, reviews, open, snapshots] = await Promise.all([
      deps.bank.readLevel(listing.id), deps.bank.readReviews(listing.id), deps.comments.openCounts(listing.id), deps.bank.readSnapshots(listing.id),
    ]);
    return { listing, rows, reviews, open, snapshots, summary: levelSummary(listing, rows, reviews, open, snapshots) };
  }));
  const picked = read.find((r) => r.listing.id === asked) ?? read[0];
  if (!picked?.rows.level) return { levels: read.map((r) => r.summary), picked: picked?.summary ?? null, topics: [], chartSources: [] };
  const name = picked.rows.level.display_name;
  const signoffs = await deps.signoffs(name);
  return {
    levels: read.map((r) => r.summary), picked: picked.summary,
    topics: topicList(picked.rows, picked.reviews, picked.open, signoffs, deps.ladder(name)),
    chartSources: chartSources(picked.snapshots),
  };
}

export interface BankTopicLoad {
  view: TopicPageView;
  thumbnails: Record<string, string | null>;
}

export async function bankTopicLoad(deps: AdminBankDeps, levelId: string, topicId: string): Promise<BankTopicLoad | "not-found"> {
  if (!(await deps.bank.readLevels()).some((l) => l.id === levelId)) return "not-found";
  const [rows, reviews, open] = await Promise.all([deps.bank.readLevel(levelId), deps.bank.readReviews(levelId), deps.comments.openCounts(levelId)]);
  if (!rows.level) return "not-found";
  const name = rows.level.display_name;
  const sheetIds = rows.sheets.filter((s) => s.topic_id === topicId && s.status !== "retired").map((s) => s.sheet_id);
  const { problems, climbRead } = climbProblems(rows, sheetIds);
  const view = topicPage({ rows, topicId, reviews, openComments: open, signoffs: await deps.signoffs(name), ladder: deps.ladder(name), problems, climbRead });
  if (!view) return "not-found";
  const snapshotOf = sheetSnapshotsOf(rows);
  const keys = view.sheets.map((sheet) => [sheet.sheetId, renderKeyOf(snapshotOf, sheet.sheetId)] as const);
  const thumbnails = Object.fromEntries(await Promise.all(keys.map(async ([sheetId, key]) => [sheetId, await thumbnail(deps.cache, key, sheetId)] as const)));
  return { view, thumbnails };
}

function climbProblems(rows: LevelRows, sheetIds: readonly string[]): { problems: string[]; climbRead: (sheetId: string, side: BankSide) => boolean } {
  const unread = () => false;
  if (sheetIds.length === 0) return { problems: [], climbRead: unread };
  const draft = levelDraft(rows);
  if (draft === null) return { problems: ["The level's working copy could not be read as a draft."], climbRead: unread };
  const read = new Map<string, boolean>();
  try {
    const result = freezeContent(draftPart(draft, new Set(sheetIds)), { climbRead: read });
    if (result.content === null) return { problems: result.problems, climbRead: unread };
    return { problems: result.problems, climbRead: (sheetId, side) => read.get(`Sheet "${sheetId}", ${side} side`) === true };
  } catch (error) {
    if (error instanceof ShapeFault) return { problems: [`${error.message}.`], climbRead: unread };
    throw error;
  }
}

const FRONT = pageFile(1, "front");

function renderKeyOf(snapshotOf: (sheetId: string) => Record<string, unknown> | null, sheetId: string): string | null {
  try {
    const snapshot = snapshotOf(sheetId);
    return snapshot ? planReviewOf(snapshot, sheetId).renderKey : null;
  } catch (e) {
    console.error("[admin bank] plan", sheetId, e instanceof Error ? e.message : String(e));
    return null;
  }
}

async function thumbnail(cache: RenderCache, key: string | null, sheetId: string): Promise<string | null> {
  try {
    if (!key || !(await cache.list(key)).some((f) => f.name === FRONT)) return null;
    return (await cache.links(key, [FRONT]))[0] ?? null;
  } catch (e) {
    console.error("[admin bank] thumbnail", sheetId, e instanceof Error ? e.message : String(e));
    return null;
  }
}
