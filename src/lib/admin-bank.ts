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

export interface LadderLine extends LadderSide { code: string; cites: readonly string[] }

export const SIDES = ["front", "back"] as const;
export type BankSide = (typeof SIDES)[number];
const LADDER_SIDE: Record<BankSide, "a" | "b"> = { front: "a", back: "b" };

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

function topicsInOrder(rows: LevelRows): { topic: TopicRow; number: number; sheets: SheetRow[] }[] {
  return byPosition(live(rows.topics)).map((topic, i) => ({
    topic, number: i + 1, sheets: byPosition(live(rows.sheets).filter((s) => s.topic_id === topic.id)),
  }));
}

function bucketsOf(rows: LevelRows, reviews: readonly ReviewRow[], openComments: ReadonlyMap<string, number>): Map<string, { state: SheetState; bucket: SheetBucket }> {
  const inputsOf = sheetInputsOf(rows);
  return new Map(live(rows.sheets).map((sheet) => {
    const state = sheetState(sheet, reviews, inputsOf(sheet.sheet_id));
    return [sheet.sheet_id, { state, bucket: sheetBucket(state, openComments.get(sheet.sheet_id) ?? 0) }];
  }));
}

export interface FounderSign { founder: CurriculumFounder; name: string; approved: boolean; at: string | null; by: string | null }

export interface TopicSignoff {
  founders: FounderSign[];
  status: "signed" | "needs-look" | "partial" | "none" | "unmatched";
  curriculumTopic: number | null;
  differences: string[];
  compared: boolean;
}

function foundersOf(signoffs: readonly SignoffRow[], topicNumber: number | null): FounderSign[] {
  return CURRICULUM_FOUNDERS.map((founder) => {
    const row = topicNumber === null ? undefined : signoffs.find((s) => s.scope === "topic" && s.topic_number === topicNumber && s.founder === founder);
    return { founder, name: FOUNDER_NAME[founder], approved: row?.approved ?? false, at: row?.updated_at ?? null, by: row?.updated_by_email || null };
  });
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
const textList = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((v) => (text(v) ? [text(v)!] : [])) : []);
const sideBasis = (sheet: SheetRow, side: BankSide): JsonObject => (sheet.basis[side] ?? {}) as JsonObject;

export const ladderRef = (topicCode: string, sheetNumber: number, side: BankSide): string => `${topicCode} ${sheetNumber}${LADDER_SIDE[side]}`;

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

export const curriculumTopicOf = (topicCode: string, ladder: readonly LadderLine[] | null): number | null =>
  ladder?.find((l) => l.code === topicCode)?.topic ?? null;

export function topicSignoff(topicCode: string, sheets: readonly SheetRow[], signoffs: readonly SignoffRow[], ladder: readonly LadderLine[] | null): TopicSignoff {
  const curriculumTopic = curriculumTopicOf(topicCode, ladder);
  const founders = foundersOf(signoffs, curriculumTopic);
  if (curriculumTopic === null) return { founders, status: "unmatched", curriculumTopic, differences: [], compared: false };
  const differences = ladder ? ladderDifferences(topicCode, sheets, ladder.filter((l) => l.topic === curriculumTopic)) : [];
  const signed = founders.filter((f) => f.approved).length;
  const status = signed === founders.length ? (differences.length > 0 ? "needs-look" : "signed") : signed > 0 ? "partial" : "none";
  return { founders, status, curriculumTopic, differences, compared: ladder !== null };
}


export interface LevelSummary {
  id: string;
  name: string;
  status: string;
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
    sheets: countBuckets(topicsInOrder(rows).flatMap((t) => t.sheets).map((s) => buckets.get(s.sheet_id)!.bucket)),
  };
}

export interface TopicListEntry { id: string; code: string; title: string; standardsTags: string[]; sheets: BucketCounts; signoff: TopicSignoff }

export function topicList(rows: LevelRows, reviews: readonly ReviewRow[], openComments: ReadonlyMap<string, number>, signoffs: readonly SignoffRow[], ladder: readonly LadderLine[] | null): TopicListEntry[] {
  if (!rows.level) return [];
  const name = rows.level.display_name;
  const buckets = bucketsOf(rows, reviews, openComments);
  return topicsInOrder(rows).map(({ topic, number, sheets }) => {
    const code = displayCode(name, number);
    return {
      id: topic.id, code, title: topic.title, standardsTags: topic.standards_tags,
      sheets: countBuckets(sheets.map((s) => buckets.get(s.sheet_id)!.bucket)),
      signoff: topicSignoff(topic.code, sheets, signoffs, ladder),
    };
  });
}


export interface ClimbDrop { sheetId: string; side: BankSide; rowId: string }

const DROP = /^Sheet "([^"]+)", (front|back) side, row "([^"]+)": (.*)\.$/;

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


export interface SideView {
  side: BankSide;
  page: number;
  ref: string | null;
  step: string | null;
  kind: string | null;
  role: string | null;
  cites: string[];
  plan: string | null;
  deviation: string | null;
  checked: boolean;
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
  climb: { checked: number; climbing: number; sides: number; other: string[] };
  approveHref: string | null;
  previous: { id: string; code: string } | null;
  next: { id: string; code: string } | null;
}

export interface TopicInputs {
  rows: LevelRows;
  topicId: string;
  reviews: readonly ReviewRow[];
  openComments: ReadonlyMap<string, number>;
  signoffs: readonly SignoffRow[];
  ladder: readonly LadderLine[] | null;
  problems: readonly string[];
  climbRead?: (sheetId: string, side: BankSide) => boolean;
}

export function topicPage({ rows, topicId, reviews, openComments, signoffs, ladder, problems, climbRead = () => true }: TopicInputs): TopicPageView | null {
  if (!rows.level) return null;
  const name = rows.level.display_name;
  const ordered = topicsInOrder(rows);
  const at = ordered.findIndex((t) => t.topic.id === topicId);
  if (at < 0) return null;
  const { topic, number, sheets } = ordered[at];
  const code = displayCode(name, number);
  const buckets = bucketsOf(rows, reviews, openComments);
  const before = ordered.slice(0, at).reduce((n, t) => n + t.sheets.length, 0);
  const { drops, other } = climbOf(problems);
  const views = sheets.map((sheet, i): TopicSheetView => {
    const page = frontPage(before + i);
    const { state, bucket } = buckets.get(sheet.sheet_id)!;
    return {
      sheetId: sheet.sheet_id, number: i + 1, kind: sheet.kind, revision: sheet.revision, firstPage: page, state, bucket,
      sides: SIDES.map((side, s): SideView => {
        const basis = sideBasis(sheet, side);
        const ref = text(basis.ladder);
        const line = ref === null ? undefined : ladder?.find((l) => ladderRef(l.code, l.sheet, l.side === "a" ? "front" : "back") === ref);
        const checked = climbRead(sheet.sheet_id, side);
        return {
          side, page: page + s, ref,
          step: line?.step ?? text(basis.step), kind: line?.kind ?? text(basis.kind), role: line?.role ?? null,
          cites: line ? [...line.cites] : textList(basis.cites ?? basis.source_ref),
          plan: text(basis.plan), deviation: text(basis.deviation),
          checked,
          drops: drops.filter((d) => d.sheetId === sheet.sheet_id && d.side === side).map((d) => d.rowId),
        };
      }),
    };
  });
  const sides = views.flatMap((v) => v.sides);
  const checked = sides.filter((s) => s.checked);
  const signoff = topicSignoff(topic.code, sheets, signoffs, ladder);
  const neighbour = (t: (typeof ordered)[number] | undefined) => (t ? { id: t.topic.id, code: displayCode(name, t.number) } : null);
  return {
    level: { id: rows.level.id, name: levelLabel(name), levelName: name },
    topic: { id: topic.id, code, number, title: topic.title, childTitle: topic.child_title, standardsTags: topic.standards_tags },
    sheets: views,
    counts: countBuckets(views.map((v) => v.bucket)),
    signoff,
    climb: { checked: checked.length, climbing: checked.filter((s) => s.drops.length === 0).length, sides: sides.length, other },
    approveHref: signoff.curriculumTopic === null ? null : curriculumHref({ topic: signoff.curriculumTopic }),
    previous: neighbour(ordered[at - 1]),
    next: neighbour(ordered[at + 1]),
  };
}
