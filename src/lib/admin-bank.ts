// Workbooks > Bank (UNI-267, PS 12.2): what /admin/bank shows, from the working-copy rows, the reviews and comments of a
// level, and the founders' ladder sign-off. Pure, so the pages and their tests read the same view.
//   * Levels: each level's name, its latest frozen version, and its live sheets counted as drafted, in review or
//     approved, by the state the sheet review page gives each sheet (sheetState).
//   * Topic: the sheets in order, each side's basis (the line of the signed ladder it names: step, kind, cited sheets),
//     the climb (where a side goes down, by the bank check's own rule), the standards tags, and the ladder sign-off.
// The ladder is approved on the Curriculum page (UNI-284, bank_curriculum_signoffs, one row per topic and founder);
// these pages read that sign-off and do not store one of their own. A sign-off is "needs a new look" when a side's
// basis no longer names its line of the signed ladder, in order: the bank keeps no history of a basis, so the check is
// on content, not on times (rows are drafted after the ladder is signed, which moves every sheet's time).
import { CURRICULUM_FOUNDERS, curriculumHref, FOUNDER_NAME, type CurriculumFounder, type LadderSide, type SignoffRow } from "@/lib/admin-curriculum";
import { ROW_EASIER } from "@/lib/workbook-v2/bank/snapshot";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { displayCode, frontPage } from "@/lib/workbook-v2-bank/snapshot-items";
import type { JsonObject, LevelListing, LevelRows, ReviewRow, SheetRow, SnapshotMeta, TopicRow } from "@/lib/workbook-v2-bank/types";
import { sheetState, type SheetState } from "@/lib/workbook-v2-review/view";

export const BANK_PATH = "/admin/bank";
export const bankLevelPath = (levelId: string): string => `${BANK_PATH}?level=${encodeURIComponent(levelId)}`;
export const bankTopicPath = (levelId: string, topicId: string): string =>
  `${BANK_PATH}/levels/${encodeURIComponent(levelId)}/topics/${encodeURIComponent(topicId)}`;

/** A line of a prepared ladder with the sheets it cites, as sheet codes ("1a"): the Curriculum page's line and its cites. */
export interface LadderLine extends LadderSide { cites: readonly string[] }

export const SIDES = ["front", "back"] as const;
export type BankSide = (typeof SIDES)[number];
const LADDER_SIDE: Record<BankSide, "a" | "b"> = { front: "a", back: "b" };

/**
 * Where a sheet is in its review: "approved" (the latest review of its current revision approves it, on the pages shown
 * now), "in-review" (a decision that is not an approval, an approval on pages that have changed since, or an open
 * comment), else "drafted".
 */
export type SheetBucket = "drafted" | "in-review" | "approved";
export function sheetBucket(state: SheetState, openComments: number): SheetBucket {
  if (state === "approved") return "approved";
  return state === "not-reviewed" && openComments === 0 ? "drafted" : "in-review";
}

export interface BucketCounts { drafted: number; inReview: number; approved: number; total: number }
const countBuckets = (buckets: readonly SheetBucket[]): BucketCounts => ({
  drafted: buckets.filter((b) => b === "drafted").length,
  inReview: buckets.filter((b) => b === "in-review").length,
  approved: buckets.filter((b) => b === "approved").length,
  total: buckets.length,
});

const byPosition = <T extends { position: number }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => a.position - b.position);
const live = <T extends { status: string }>(rows: readonly T[]): T[] => rows.filter((r) => r.status !== "retired");

/** The live topics of a level in order, each with its live sheets in order. */
function topicsInOrder(rows: LevelRows): { topic: TopicRow; number: number; sheets: SheetRow[] }[] {
  return byPosition(live(rows.topics)).map((topic, i) => ({
    topic, number: i + 1, sheets: byPosition(live(rows.sheets).filter((s) => s.topic_id === topic.id)),
  }));
}

/** Each live sheet's bucket, by sheet id. */
function bucketsOf(rows: LevelRows, reviews: readonly ReviewRow[], openComments: ReadonlyMap<string, number>): Map<string, { state: SheetState; bucket: SheetBucket }> {
  const inputsOf = sheetInputsOf(rows);
  return new Map(live(rows.sheets).map((sheet) => {
    const state = sheetState(sheet, reviews, inputsOf(sheet.sheet_id));
    return [sheet.sheet_id, { state, bucket: sheetBucket(state, openComments.get(sheet.sheet_id) ?? 0) }];
  }));
}

/** One founder's mark on a topic's ladder, as the Curriculum page stored it. */
export interface FounderSign { founder: CurriculumFounder; name: string; approved: boolean; at: string | null; by: string | null }

/** The ladder sign-off of a topic. `status`: "signed" by both with no difference, "needs-look" when signed by both and a side differs. */
export interface TopicSignoff {
  founders: FounderSign[];
  status: "signed" | "needs-look" | "partial" | "none";
  /** Each place where the topic's sheets no longer follow the signed ladder, in plain words. */
  differences: string[];
  /** False when the level has no prepared ladder in the repository: the marks are shown as stored, with no comparison. */
  compared: boolean;
}

function foundersOf(signoffs: readonly SignoffRow[], topicNumber: number): FounderSign[] {
  return CURRICULUM_FOUNDERS.map((founder) => {
    const row = signoffs.find((s) => s.scope === "topic" && s.topic_number === topicNumber && s.founder === founder);
    return { founder, name: FOUNDER_NAME[founder], approved: row?.approved ?? false, at: row?.updated_at ?? null, by: row?.updated_by_email || null };
  });
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
const textList = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((v) => (text(v) ? [text(v)!] : [])) : []);
const sideBasis = (sheet: SheetRow, side: BankSide): JsonObject => (sheet.basis[side] ?? {}) as JsonObject;

/** The ladder reference of a side, "3-1 1a": the topic's code, the sheet's place in the topic, a or b. */
export const ladderRef = (topicCode: string, sheetNumber: number, side: BankSide): string => `${topicCode} ${sheetNumber}${LADDER_SIDE[side]}`;

/** Every place where the topic's sheets do not follow its lines of the signed ladder, in order. */
export function ladderDifferences(topicCode: string, sheets: readonly SheetRow[], lines: readonly LadderLine[]): string[] {
  const found: string[] = [];
  sheets.forEach((sheet, i) => {
    for (const side of SIDES) {
      const expected = ladderRef(topicCode, i + 1, side);
      const named = text(sideBasis(sheet, side).ladder);
      const where = `Sheet ${i + 1}, ${side}`;
      if (!lines.some((l) => l.sheet === i + 1 && l.side === LADDER_SIDE[side])) found.push(`${where}: the signed ladder has no line ${expected}.`);
      else if (named === null) found.push(`${where}: its basis names no line of the ladder (the signed line is ${expected}).`);
      else if (named !== expected) found.push(`${where}: its basis names ${named}, and the signed line here is ${expected}.`);
    }
  });
  const ladderSheets = new Set(lines.map((l) => l.sheet)).size;
  if (ladderSheets > sheets.length) found.push(`The signed ladder has ${ladderSheets} sheets and the topic has ${sheets.length}.`);
  return found;
}

export function topicSignoff(topicCode: string, topicNumber: number, sheets: readonly SheetRow[], signoffs: readonly SignoffRow[], ladder: readonly LadderLine[] | null): TopicSignoff {
  const founders = foundersOf(signoffs, topicNumber);
  const differences = ladder ? ladderDifferences(topicCode, sheets, ladder.filter((l) => l.topic === topicNumber)) : [];
  const signed = founders.filter((f) => f.approved).length;
  const status = signed === founders.length ? (differences.length > 0 ? "needs-look" : "signed") : signed > 0 ? "partial" : "none";
  return { founders, status, differences, compared: ladder !== null };
}

// ---- Levels ----

export interface LevelSummary {
  id: string;
  name: string;
  status: string;
  /** The latest frozen version, or null before the first freeze. */
  version: number | null;
  topics: number;
  sheets: BucketCounts;
}

export function levelSummary(listing: LevelListing, rows: LevelRows, reviews: readonly ReviewRow[], openComments: ReadonlyMap<string, number>, snapshots: readonly Pick<SnapshotMeta, "version">[]): LevelSummary {
  const level = rows.level ?? listing;
  const buckets = bucketsOf(rows, reviews, openComments);
  return {
    id: level.id, name: levelLabel(level.display_name), status: level.status,
    version: snapshots.length > 0 ? Math.max(...snapshots.map((s) => s.version)) : null,
    topics: live(rows.topics).length,
    // The sheets of live topics only, as the topic list and the sheet list count them.
    sheets: countBuckets(topicsInOrder(rows).flatMap((t) => t.sheets).map((s) => buckets.get(s.sheet_id)!.bucket)),
  };
}

export interface TopicListEntry { id: string; code: string; title: string; standardsTags: string[]; sheets: BucketCounts; signoff: TopicSignoff }

/** The live topics of a level, each with its sheet counts and its ladder sign-off. */
export function topicList(rows: LevelRows, reviews: readonly ReviewRow[], openComments: ReadonlyMap<string, number>, signoffs: readonly SignoffRow[], ladder: readonly LadderLine[] | null): TopicListEntry[] {
  if (!rows.level) return [];
  const name = rows.level.display_name;
  const buckets = bucketsOf(rows, reviews, openComments);
  return topicsInOrder(rows).map(({ topic, number, sheets }) => {
    const code = displayCode(name, number);
    return {
      id: topic.id, code, title: topic.title, standardsTags: topic.standards_tags,
      sheets: countBuckets(sheets.map((s) => buckets.get(s.sheet_id)!.bucket)),
      signoff: topicSignoff(code, number, sheets, signoffs, ladder),
    };
  });
}

// ---- Climb ----

/** One row where a side goes down: the bank check's "this row is easier than the row above it". */
export interface ClimbDrop { sheetId: string; side: BankSide; rowId: string }

const DROP = /^Sheet "([^"]+)", (front|back) side, row "([^"]+)": (.*)\.$/;

/**
 * The bank check's problems split into the rows where a side goes down and every other problem. The rule (checkRowsRise
 * in the snapshot check) compares each row with the row of the same shape above it on the same side.
 */
export function climbOf(problems: readonly string[]): { drops: ClimbDrop[]; other: string[] } {
  const drops: ClimbDrop[] = [];
  const other: string[] = [];
  for (const problem of problems) {
    const m = DROP.exec(problem);
    if (m && m[4] === ROW_EASIER) drops.push({ sheetId: m[1], side: m[2] as BankSide, rowId: m[3] });
    else other.push(problem);
  }
  return { drops, other };
}

// ---- Topic ----

export interface SideView {
  side: BankSide;
  page: number;
  /** The ladder line the basis names, "3-1 1a". */
  ref: string | null;
  /** What the side teaches, its kind (observed, interpolated, own) and the cited reference sheets: the signed ladder's line, else the basis. */
  step: string | null;
  kind: string | null;
  role: string | null;
  cites: string[];
  /** The drafting notes of the basis: the plan of the side, and a recorded departure from the ladder line. */
  plan: string | null;
  deviation: string | null;
  /** The rows of this side that are easier than the row above them; empty when the side climbs. */
  drops: string[];
}

export interface TopicSheetView {
  sheetId: string;
  number: number;
  kind: string;
  revision: number;
  firstPage: number;
  state: SheetState;
  bucket: SheetBucket;
  sides: SideView[];
}

export interface TopicPageView {
  level: { id: string; name: string; levelName: string };
  topic: { id: string; code: string; number: number; title: string; childTitle: string | null; standardsTags: string[] };
  sheets: TopicSheetView[];
  counts: BucketCounts;
  signoff: TopicSignoff;
  /** How many sides climb, of all; and the check's other problems, which stop it from reading some rows. */
  climb: { checked: boolean; climbing: number; sides: number; other: string[] };
  /** Where the founders approve the ladder, or null when the Curriculum page has no prepared files for this level. */
  approveHref: string | null;
  /** The topics before and after this one. */
  previous: { id: string; code: string } | null;
  next: { id: string; code: string } | null;
}

export interface TopicInputs {
  rows: LevelRows;
  topicId: string;
  reviews: readonly ReviewRow[];
  openComments: ReadonlyMap<string, number>;
  signoffs: readonly SignoffRow[];
  /** The level's prepared ladder (every topic), or null when the repository has none for it. */
  ladder: readonly LadderLine[] | null;
  /** The bank check's problems for this topic's sheets (freezeContent of the topic part). */
  problems: readonly string[];
  /** False when the check stopped before it read the rows: no side is shown as climbing then. Default true. */
  climbChecked?: boolean;
}

/** The topic page, or null when the level has no such live topic. */
export function topicPage({ rows, topicId, reviews, openComments, signoffs, ladder, problems, climbChecked = true }: TopicInputs): TopicPageView | null {
  if (!rows.level) return null;
  const name = rows.level.display_name;
  const ordered = topicsInOrder(rows);
  const at = ordered.findIndex((t) => t.topic.id === topicId);
  if (at < 0) return null;
  const { topic, number, sheets } = ordered[at];
  const code = displayCode(name, number);
  const buckets = bucketsOf(rows, reviews, openComments);
  const before = ordered.slice(0, at).reduce((n, t) => n + t.sheets.length, 0);
  const lines = ladder?.filter((l) => l.topic === number) ?? [];
  const { drops, other } = climbOf(problems);
  const views = sheets.map((sheet, i): TopicSheetView => {
    const page = frontPage(before + i);
    const { state, bucket } = buckets.get(sheet.sheet_id)!;
    return {
      sheetId: sheet.sheet_id, number: i + 1, kind: sheet.kind, revision: sheet.revision, firstPage: page, state, bucket,
      sides: SIDES.map((side, s): SideView => {
        const basis = sideBasis(sheet, side);
        // The line the basis names, not the line at this place: after a sheet moves they differ (ladderDifferences says so).
        const ref = text(basis.ladder);
        const line = ref === null ? undefined : lines.find((l) => ladderRef(code, l.sheet, l.side === "a" ? "front" : "back") === ref);
        return {
          side, page: page + s, ref,
          step: line?.step ?? text(basis.step), kind: line?.kind ?? text(basis.kind), role: line?.role ?? null,
          cites: line ? [...line.cites] : textList(basis.cites ?? basis.source_ref),
          plan: text(basis.plan), deviation: text(basis.deviation),
          drops: drops.filter((d) => d.sheetId === sheet.sheet_id && d.side === side).map((d) => d.rowId),
        };
      }),
    };
  });
  const sides = views.flatMap((v) => v.sides);
  const neighbour = (t: (typeof ordered)[number] | undefined) => (t ? { id: t.topic.id, code: displayCode(name, t.number) } : null);
  return {
    level: { id: rows.level.id, name: levelLabel(name), levelName: name },
    topic: { id: topic.id, code, number, title: topic.title, childTitle: topic.child_title, standardsTags: topic.standards_tags },
    sheets: views,
    counts: countBuckets(views.map((v) => v.bucket)),
    signoff: topicSignoff(code, number, sheets, signoffs, ladder),
    climb: { checked: climbChecked, climbing: sides.filter((s) => s.drops.length === 0).length, sides: sides.length, other },
    approveHref: ladder ? curriculumHref({ topic: number }) : null,
    previous: neighbour(ordered[at - 1]),
    next: neighbour(ordered[at + 1]),
  };
}
