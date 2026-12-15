// The freeze of a level: a draft becomes a snapshot that books are made from. A draft is a snapshot in which the level, a
// topic, a sheet, a side and a row may also hold `basis`, a note about where the content came from. The freeze copies the
// content only, runs every check of a level, and gives the snapshot with its capacity, or every problem and no snapshot.
import { plainCopy } from "../bank/plain";
import { validateSnapshot, type Snapshot, type SnapshotRow, type SnapshotSheet } from "../bank/snapshot";
import { registeredAnswerKind } from "../answer-kinds";
import type { Side } from "../contract";
import { canonicalJson, seedFrom } from "../hash";
import type { Renderer } from "../renderer";
import { SHAPES } from "../shapes";
import { isRecord, questionKey } from "../shapes/shape";
import { STORY_SHAPE_ID } from "../shapes/story";
import { bindSheet } from "../themes/sheets";
import { DEFAULT_INTEREST, type StoryBank } from "../themes/types";
import { TEMPLATES } from "../layout/templates";
import { dayTitleLines, dayTitleSplits, frame, headingTexts, TITLE_ESTIMATE_BAND } from "../layout/page-frame";
import { roleAdvanceWidth } from "../layout/text-width";
import { PRINTED_ROLES } from "../type-roles";
import { checkBank, type BankOptions, type BankReport } from "./check-bank";
import { launchPackProblems, packConventionProblems, PACK_CONVENTIONS } from "../themes/pack-conventions";

/** The field of a note about a source. It never travels with the content. */
export const BASIS = "basis";
/** A full level: 20 topics of 10 sheets. */
export const FULL_LEVEL = { topics: 20, sheets: 10 };
/** A row can make this many attempts of its sheet before a question comes back: fewer is less than one full unseen repeat. */
export const UNSEEN_ATTEMPTS = 2;

export interface FreezeOptions extends BankOptions {
  /** A level that goes live must have all its topics and sheets. One topic can be frozen on its own to try it. */
  requireFullLevel?: boolean;
}

export interface RowCapacity {
  row: string;
  side: Side;
  faceId?: string;
  /** The places that the row fills on its side. */
  items: number;
  /** The different questions that its limits allow. */
  possible: number;
  /** How many attempts of the sheet can each have questions of this row that no earlier attempt had. */
  attemptsWithoutRepeat: number;
  warnings: string[];
}
export interface SheetCapacity {
  sheet: string;
  attemptsWithoutRepeat: number;
  /** False when rows of a shape with no list have different limits whose pools were too large to compare for overlap, so `attemptsWithoutRepeat` is an upper bound. */
  exact: boolean;
  rows: RowCapacity[];
  warnings: string[];
}

export type FreezeResult =
  | { ok: true; snapshot: Record<string, unknown>; hash: string; capacity: SheetCapacity[]; checked: BankReport["checked"]; warnings: string[] }
  | { ok: false; problems: string[] };

const SIDES: readonly Side[] = ["front", "back"];

/** A copy of a record without its note. Anything else stays as it is, for the checks of the snapshot to name. */
const withoutBasis = (value: unknown): unknown => (isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== BASIS)) : value);
const each = (value: unknown, change: (one: unknown) => unknown): unknown => (Array.isArray(value) ? value.map(change) : value);

const packContent = (value: unknown): unknown => isRecord(value)
  ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== BASIS && !PACK_CONVENTIONS.some((field) => field === key)))
  : value;

const own = (value: Record<string, unknown>, key: string): boolean => Object.hasOwn(value, key);

/** The lists of word problems at the top of a draft, whose entries may each hold a note. */
const NOTED_LISTS = ["topics", "questions", "scenarios", "regionPacks"];

/** The frozen content of a draft omits source notes and working-copy region conventions. */
export function contentOf(draft: Record<string, unknown>): Record<string, unknown> {
  const side = (raw: unknown) => {
    const one = withoutBasis(raw);
    return isRecord(one) ? { ...one, ...(own(one, "rows") ? { rows: each(one.rows, withoutBasis) } : {}) } : one;
  };
  const sheet = (raw: unknown) => {
    const one = withoutBasis(raw);
    return isRecord(one) ? { ...one, ...(own(one, "front") ? { front: side(one.front) } : {}), ...(own(one, "back") ? { back: side(one.back) } : {}) } : one;
  };
  const root = withoutBasis(draft) as Record<string, unknown>;
  const lists = Object.fromEntries(NOTED_LISTS.filter((key) => own(root, key)).map((key) => [key, each(root[key], key === "regionPacks" ? packContent : withoutBasis)]));
  return { ...root, ...lists, ...(own(root, "sheets") ? { sheets: each(root.sheets, sheet) } : {}) };
}

/** Each place of the content that still holds a note: one in a place where a draft may not have it. */
function notesIn(value: unknown, place: string): string[] {
  if (Array.isArray(value)) return value.flatMap((one, i) => notesIn(one, `${place}[${i}]`));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, one]) => (key === BASIS ? [place] : notesIn(one, place === "" ? key : `${place}.${key}`)));
}

/** A problem for each note that `contentOf` left in the content: a note in a place where a draft may not have one. */
export const misplacedNotes = (content: Record<string, unknown>): string[] =>
  notesIn(content, "").map((place) => `The draft has a note "${BASIS}" at ${place}, where a draft may not have one: only the level, a topic, a sheet, a side, a row, a question, a scenario and a region pack may.`);

/** The pages of the sheets of each topic follow one another, in the order of the topic. */
function pageProblems(content: Record<string, unknown>, sheets: ReadonlyMap<string, SnapshotSheet>): string[] {
  const topics = Array.isArray(content.topics) ? content.topics.filter(isRecord) : [];
  return topics.flatMap((topic) => {
    const ids = Array.isArray(topic.sheets) ? topic.sheets.filter((id): id is string => typeof id === "string") : [];
    return ids.slice(1).flatMap((id, i) => {
      const [before, now] = [sheets.get(ids[i]), sheets.get(id)];
      const wanted = before ? before.firstPage + 2 : null;
      return before && now && now.firstPage !== wanted ? [`Topic "${String(topic.id)}": the sheet "${id}" starts on page ${now.firstPage} and must start on page ${wanted}, after the sheet "${before.id}".`] : [];
    });
  });
}

function levelProblems(content: Record<string, unknown>): string[] {
  const topics = Array.isArray(content.topics) ? content.topics.filter(isRecord) : [];
  const problems = topics.length === FULL_LEVEL.topics ? [] : [`The level has ${topics.length} ${topics.length === 1 ? "topic" : "topics"} and a full level has ${FULL_LEVEL.topics}.`];
  for (const topic of topics) {
    const count = Array.isArray(topic.sheets) ? topic.sheets.length : 0;
    if (count !== FULL_LEVEL.sheets) problems.push(`Topic "${String(topic.id)}" has ${count} ${count === 1 ? "sheet" : "sheets"} and a topic of a full level has ${FULL_LEVEL.sheets}.`);
  }
  return problems;
}

const points = (n: number) => Math.round(n * 100) / 100;

export interface TitleFit { problems: string[]; warnings: string[] }

/**
 * The title of each topic against its place in the heading on the first page of a day, where it ends before the time
 * field: the narrowest place that it has. Its width is estimated before the drawings from the advances of its letters
 * (layout/text-width.ts, `roleAdvanceWidth`). A title clearly over its place may use two lines on a day start if the
 * ordinary one-line header also fits on the other pages. Within the band the typesetter
 * measures it on every drawn page (checks/fit.ts), and that check decides.
 */
export function titleFit(content: Record<string, unknown>): TitleFit {
  const fit: TitleFit = { problems: [], warnings: [] };
  const topics = Array.isArray(content.topics) ? content.topics.filter(isRecord) : [];
  for (const { code, title } of topics) {
    if (typeof code !== "string" || typeof title !== "string") continue;
    const heading = frame("front").heading;
    const width = roleAdvanceWidth(title, PRINTED_ROLES.heading);
    const place = headingTexts(heading, code, true).title.w;
    const ordinary = headingTexts(heading, code, false).title.w;
    if (width > ordinary * (1 + TITLE_ESTIMATE_BAND)) {
      fit.problems.push(`Topic "${code}": the title "${title}" needs ${points(width)} points on one line and its place on pages without a Time field is ${points(ordinary)} points.`);
      continue;
    }
    if (dayTitleLines(title, place)) continue;
    const said = `Topic "${code}": the title "${title}" is ${points(width)} points wide by the advances of its letters and its place on a first page of a day is ${points(place)}`;
    const band = `${TITLE_ESTIMATE_BAND * 100}%`;
    if (width > place * (1 + TITLE_ESTIMATE_BAND)) {
      // A break that looks too wide by advances alone can still fit when drawn.
      if (!dayTitleSplits(title).length) fit.problems.push(`${said}. It does not fit in two lines beside the Time field.`);
    } else if (width >= place * (1 - TITLE_ESTIMATE_BAND)) fit.warnings.push(`${said}, within ${band}: the drawn check of the freeze decides whether it fits.`);
  }
  return fit;
}

function capacitySides(sheet: SnapshotSheet): { side: Side; rows: SnapshotRow[]; faceId?: string }[] {
  return [
    ...SIDES.map((side) => ({ side, rows: sheet[side].rows })),
    ...(sheet.supplementalFaces ?? []).map((face) => ({ side: "front" as const, rows: face.side.rows, faceId: face.id })),
  ];
}

const printsOn = (side: Side, faceId?: string) => faceId ? `supplemental face "${faceId}"` : `${side} side`;

/** Marking reads only the kinds of answer that it knows: a row of another kind could print a question that nobody can mark. */
function kindProblems(sheets: ReadonlyMap<string, SnapshotSheet>): string[] {
  return [...sheets.values()].flatMap((sheet) => capacitySides(sheet).flatMap(({ side, rows, faceId }) => rows.flatMap(({ id, shape }) =>
    registeredAnswerKind(shape.answerKind) ? [] : [`Sheet "${sheet.id}", ${printsOn(side, faceId)}, row "${id}": the shape "${shape.id}" has the answer kind "${shape.answerKind}", which marking cannot read.`])));
}

function rowCapacity(sheet: SnapshotSheet, side: Side, { id, shape, limits, items }: SnapshotRow, faceId?: string): RowCapacity {
  const possible = shape.count(limits);
  const attempts = Math.floor(possible / items);
  const warnings = attempts < UNSEEN_ATTEMPTS ? [`Sheet "${sheet.id}", ${printsOn(side, faceId)}, row "${id}": its limits allow ${possible} ${possible === 1 ? "question" : "questions"} for ${items} ${items === 1 ? "place" : "places"}, so the next attempt of the sheet repeats ${attempts === 0 ? "a question" : "questions"} of this row.`] : [];
  return { row: id, side, ...(faceId && { faceId }), items, possible, attemptsWithoutRepeat: attempts, warnings };
}

/** Largest pool of a shape with no list that we draw in full to check overlap across different limits (covers all of figure.bar, max 490). */
const OVERLAP_ENUM_LIMIT = 500;

interface SharedLimit { rows: { id: string; attempts: number }[]; items: number; possible: number; attempts: number }
interface RowEntry { side: Side; row: SnapshotRow; capacity: RowCapacity; limitKey: string }
interface KeyGroup { entries: RowEntry[]; items: number; keys: Set<string> }

/** Exact question keys of a row: from its list, or by drawing all of a bounded space of a shape with no list. */
function rowKeys(sheetId: string, { side, row, capacity }: RowEntry): Set<string> | null {
  const { shape, limits } = row;
  if (shape.list) return new Set(shape.list(limits).map((q) => questionKey(shape, q)));
  if (capacity.possible > OVERLAP_ENUM_LIMIT) return null;
  const keys = new Set<string>();
  const tries = Math.max(64, capacity.possible * 30);
  for (let i = 0; i < tries && keys.size < capacity.possible; i++) {
    keys.add(questionKey(shape, shape.generate(limits, seedFrom("capacity", sheetId, side, row.id, i)).question));
  }
  return keys.size === capacity.possible ? keys : null;
}

/**
 * Tests whether every group `g` can receive `cap[g]` distinct questions via bipartite max-flow (Hopcroft-Karp).
 * Returns null if achievable, or the Hall-violating subset of groups otherwise.
 */
function findViolation(groups: readonly KeyGroup[], adj: readonly number[][], keyCount: number, cap: readonly number[]): { groups: KeyGroup[]; unionSize: number } | null {
  if (cap.every((c) => c <= 0)) return null;
  const n = groups.length;
  const matched = new Int32Array(n);
  const owner = new Int32Array(keyCount).fill(-1);
  const dist = new Int32Array(n);
  const iter = new Int32Array(n);

  const bfs = (): boolean => {
    dist.fill(-1);
    const queue: number[] = [];
    for (let g = 0; g < n; g++) if (matched[g] < cap[g]) { dist[g] = 0; queue.push(g); }
    let found = false;
    for (let head = 0; head < queue.length; head++) {
      const g = queue[head];
      for (const q of adj[g]) {
        const who = owner[q];
        if (who === -1) found = true;
        else if (dist[who] === -1) { dist[who] = dist[g] + 1; queue.push(who); }
      }
    }
    return found;
  };

  const dfs = (g: number): boolean => {
    while (iter[g] < adj[g].length) {
      const q = adj[g][iter[g]++];
      const who = owner[q];
      if (who === -1 || (dist[who] === dist[g] + 1 && dfs(who))) { owner[q] = g; return true; }
    }
    return false;
  };

  while (bfs()) {
    iter.fill(0);
    for (let g = 0; g < n; g++) while (matched[g] < cap[g] && dfs(g)) matched[g]++;
  }
  const picked = groups.filter((_, g) => dist[g] !== -1);
  if (picked.length === 0) return null;
  const union = new Set<string>();
  for (const g of picked) for (const key of g.keys) union.add(key);
  return { groups: picked, unionSize: union.size };
}

/** Splits groups into connected components that share at least one question key. */
function connectedComponents(groups: readonly KeyGroup[]): KeyGroup[][] {
  const byKey = new Map<string, number[]>();
  groups.forEach((g, i) => {
    for (const key of g.keys) {
      const list = byKey.get(key) ?? [];
      list.push(i);
      byKey.set(key, list);
    }
  });
  const seen = new Uint8Array(groups.length);
  const components: KeyGroup[][] = [];
  for (let start = 0; start < groups.length; start++) {
    if (seen[start]) continue;
    const queue = [start];
    seen[start] = 1;
    for (let head = 0; head < queue.length; head++) {
      for (const key of groups[queue[head]].keys) {
        for (const next of byKey.get(key) ?? []) {
          if (!seen[next]) { seen[next] = 1; queue.push(next); }
        }
      }
    }
    components.push(queue.sort((a, b) => a - b).map((i) => groups[i]));
  }
  return components;
}

/** Exact repeat-free capacity of one connected component and any multi-row conflicts below UNSEEN_ATTEMPTS. */
function componentCapacity(component: readonly KeyGroup[]): { attempts: number; conflicts: SharedLimit[] } {
  const indexOf = (groups: readonly KeyGroup[]) => {
    const keyIndex = new Map<string, number>();
    const adj = groups.map((g) => [...g.keys].map((key) => {
      const existing = keyIndex.get(key);
      if (existing !== undefined) return existing;
      const id = keyIndex.size;
      keyIndex.set(key, id);
      return id;
    }));
    return { adj, keyCount: keyIndex.size };
  };
  const conflictOf = (violation: { groups: KeyGroup[]; unionSize: number } | null): SharedLimit | null => {
    if (!violation) return null;
    const rows = violation.groups.flatMap((g) => g.entries.map((e) => ({ id: e.row.id, attempts: e.capacity.attemptsWithoutRepeat })));
    if (rows.length < 2) return null;
    const items = violation.groups.reduce((sum, g) => sum + g.items, 0);
    return { rows, items, possible: violation.unionSize, attempts: Math.floor(violation.unionSize / items) };
  };
  const { adj, keyCount } = indexOf(component);
  const totalItems = component.reduce((sum, g) => sum + g.items, 0);
  let lo = 0;
  let hi = Math.min(Math.floor(keyCount / totalItems), ...component.map((g) => Math.floor(g.keys.size / g.items)));
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (findViolation(component, adj, keyCount, component.map((g) => mid * g.items)) === null) lo = mid;
    else hi = mid - 1;
  }
  if (lo >= UNSEEN_ATTEMPTS) return { attempts: lo, conflicts: [] };
  // First check connected components of groups that can each support UNSEEN_ATTEMPTS on their own so a low-capacity row cannot hide or merge their conflicts.
  const healthy = component.filter((g) => g.entries.length >= 2 || g.keys.size >= UNSEEN_ATTEMPTS * g.items);
  const healthyConflicts = connectedComponents(healthy)
    .map((part) => {
      const sub = indexOf(part);
      return conflictOf(findViolation(part, sub.adj, sub.keyCount, part.map((g) => UNSEEN_ATTEMPTS * g.items)));
    })
    .filter((c): c is SharedLimit => c !== null);
  if (healthyConflicts.length > 0) return { attempts: lo, conflicts: healthyConflicts };
  // Otherwise cap each single-row group at its own pool size so only genuine cross-row conflicts fail matching.
  const jointCaps = component.map((g) => (g.entries.length === 1 ? Math.min(UNSEEN_ATTEMPTS * g.items, g.keys.size) : UNSEEN_ATTEMPTS * g.items));
  const joint = conflictOf(findViolation(component, adj, keyCount, jointCaps));
  return { attempts: lo, conflicts: joint ? [joint] : [] };
}

/** Shared-question capacity and conflicts across rows of one shape on a sheet, and whether overlap analysis was exact. */
function shapeSharedCapacity(sheet: SnapshotSheet, entries: readonly RowEntry[]): { attempts: number; conflicts: SharedLimit[]; exact: boolean } {
  let attempts = Math.min(...entries.map((e) => e.capacity.attemptsWithoutRepeat));
  if (entries.length < 2) return { attempts, conflicts: [], exact: true };
  const byLimits = new Map<string, RowEntry[]>();
  for (const entry of entries) {
    const group = byLimits.get(entry.limitKey) ?? [];
    group.push(entry);
    byLimits.set(entry.limitKey, group);
  }
  const conflicts: SharedLimit[] = [];
  const recordIdentical = (group: readonly RowEntry[]) => {
    if (group.length < 2) return;
    const items = group.reduce((sum, e) => sum + e.row.items, 0);
    const possible = group[0].capacity.possible;
    const groupAttempts = Math.floor(possible / items);
    if (groupAttempts < attempts) attempts = groupAttempts;
    if (groupAttempts < UNSEEN_ATTEMPTS) {
      conflicts.push({ rows: group.map((e) => ({ id: e.row.id, attempts: e.capacity.attemptsWithoutRepeat })), items, possible, attempts: groupAttempts });
    }
  };
  if (byLimits.size < 2) {
    for (const group of byLimits.values()) recordIdentical(group);
    return { attempts, conflicts, exact: true };
  }
  const enumerated: KeyGroup[] = [];
  const unenumerated: RowEntry[][] = [];
  for (const group of byLimits.values()) {
    const keys = rowKeys(sheet.id, group[0]);
    if (keys) enumerated.push({ entries: group, items: group.reduce((sum, e) => sum + e.row.items, 0), keys });
    else {
      unenumerated.push(group);
      recordIdentical(group);
    }
  }
  for (const component of connectedComponents(enumerated)) {
    if (component.length === 1 && component[0].entries.length < 2) continue;
    const result = componentCapacity(component);
    if (result.attempts < attempts) attempts = result.attempts;
    conflicts.push(...result.conflicts);
  }
  const totalItems = entries.reduce((sum, e) => sum + e.row.items, 0);
  const exact = unenumerated.every((group) => group[0].capacity.possible >= (attempts + 1) * totalItems);
  return { attempts, conflicts, exact };
}

function sheetCapacity(sheet: SnapshotSheet): SheetCapacity {
  const entries: RowEntry[] = capacitySides(sheet).flatMap(({ side, rows, faceId }) =>
    rows.map((row) => ({ side, row, capacity: rowCapacity(sheet, side, row, faceId), limitKey: canonicalJson(row.limits) })),
  );
  const byShape = new Map<string, RowEntry[]>();
  for (const entry of entries) {
    const list = byShape.get(entry.row.shape.id) ?? [];
    list.push(entry);
    byShape.set(entry.row.shape.id, list);
  }
  const rows = entries.map((e) => e.capacity);
  const warnings = rows.flatMap((r) => r.warnings);
  let attemptsWithoutRepeat = Math.min(...rows.map((r) => r.attemptsWithoutRepeat));
  let exact = true;
  for (const group of byShape.values()) {
    const shared = shapeSharedCapacity(sheet, group);
    if (!shared.exact) exact = false;
    if (shared.attempts < attemptsWithoutRepeat) attemptsWithoutRepeat = shared.attempts;
    for (const conflict of shared.conflicts) {
      const names = conflict.rows.map((r) => `"${r.id}"`).join(", ");
      const { possible, items, attempts } = conflict;
      warnings.push(`Sheet "${sheet.id}", rows ${names}: together their limits allow ${possible} ${possible === 1 ? "question" : "questions"} for ${items} ${items === 1 ? "place" : "places"}, so ${attempts === 0 ? "one attempt of the sheet repeats a question" : "the next attempt of the sheet repeats questions"} across these rows.`);
    }
  }
  return { sheet: sheet.id, attemptsWithoutRepeat, exact, rows, warnings };
}

/** Merges per-region capacities of a sheet with word problems, taking the tightest region and tagging region-only warnings. */
function mergeRegionCapacities(perRegion: readonly [string, SheetCapacity][]): SheetCapacity {
  const shared = (list: readonly string[][], warning: string) => list.every((one) => one.includes(warning));
  const mergeWarnings = (list: readonly [string, readonly string[]][]): string[] => {
    const all = list.map(([, w]) => [...w]);
    const out: string[] = [];
    for (const [region, warnings] of list) {
      for (const warning of warnings) {
        const line = shared(all, warning) ? warning : `Region "${region}": ${warning}`;
        if (!out.includes(line)) out.push(line);
      }
    }
    return out;
  };
  const [, first] = perRegion[0];
  const rows: RowCapacity[] = first.rows.map((row, i) => ({
    row: row.row,
    side: row.side,
    ...(row.faceId && { faceId: row.faceId }),
    items: row.items,
    possible: Math.min(...perRegion.map(([, c]) => c.rows[i].possible)),
    attemptsWithoutRepeat: Math.min(...perRegion.map(([, c]) => c.rows[i].attemptsWithoutRepeat)),
    warnings: mergeWarnings(perRegion.map(([region, c]) => [region, c.rows[i].warnings])),
  }));
  return {
    sheet: first.sheet,
    attemptsWithoutRepeat: Math.min(...perRegion.map(([, c]) => c.attemptsWithoutRepeat)),
    exact: perRegion.every(([, c]) => c.exact),
    rows,
    warnings: mergeWarnings(perRegion.map(([region, c]) => [region, c.warnings])),
  };
}

/** How many attempts each sheet allows before a row or shared group repeats a question, with warnings under two. */
export function capacityOf(sheets: ReadonlyMap<string, SnapshotSheet>, stories: StoryBank | null = null): SheetCapacity[] {
  return [...sheets.values()].map((sheet) => {
    const hasStory = SIDES.some((side) => sheet[side].rows.some((row) => row.shape.id === STORY_SHAPE_ID));
    if (!hasStory || !stories || stories.packs.size < 2) return sheetCapacity(sheet);
    return mergeRegionCapacities([...stories.packs.keys()].map((region) => [region, sheetCapacity(bindSheet(sheet, stories, { interest: DEFAULT_INTEREST, region }))]));
  });
}

/**
 * What the freeze finds before the drawings, in plain words. `bank` is the checked snapshot once its content is valid, so
 * a caller can still read the capacity of its sheets when a later rule (a full level, say) refuses it.
 */
export interface ContentCheck { problems: string[]; content: Record<string, unknown> | null; bank: { snapshot: Snapshot; hash: string } | null; warnings: string[] }

/** Every check of `freezeBank` that draws nothing. It changes nothing, and the same draft gives the same result. */
export function freezeContent(draft: unknown, options: FreezeOptions = {}): ContentCheck {
  const { requireFullLevel = false, shapes = SHAPES, templates = TEMPLATES } = options;
  const refused = (problems: string[], content: Record<string, unknown> | null = null): ContentCheck => ({ problems, content, bank: null, warnings: [] });
  if (!isRecord(draft)) return refused(["The draft must be an object."]);
  const plain = plainCopy("The draft", draft);
  if (!plain.ok) return refused(plain.problems);
  const copied = plain.value as Record<string, unknown>;
  const content = contentOf(copied);
  const left = [...packConventionProblems(copied.regionPacks), ...misplacedNotes(content)];
  if (left.length > 0) return refused(left);
  const valid = validateSnapshot(content, shapes, templates);
  if (!valid.ok) return refused(valid.problems, content);
  const bank = { snapshot: valid.snapshot, hash: valid.hash };
  const { sheets, stories } = bank.snapshot;
  const titles = titleFit(content);
  const problems = [...titles.problems, ...kindProblems(sheets), ...pageProblems(content, sheets), ...(requireFullLevel ? levelProblems(content) : [])];
  if (problems.length > 0) return { problems, content, bank, warnings: titles.warnings };
  return { problems: requireFullLevel ? launchPackProblems(stories, copied.regionPacks) : [], content, bank, warnings: titles.warnings };
}

/** The frozen snapshot of a draft, or every problem of it. It changes nothing, and the same draft gives the same result. */
export async function freezeBank(draft: unknown, renderer: Renderer, options: FreezeOptions = {}): Promise<FreezeResult> {
  // The drawings take most of the time of a freeze, so they wait until the content is whole.
  const { problems, content, bank, warnings } = freezeContent(draft, options);
  if (problems.length > 0 || !content || !bank) return { ok: false, problems };
  const report = await checkBank(content, renderer, options);
  if (report.problems.length > 0) return { ok: false, problems: report.problems };
  return { ok: true, snapshot: content, hash: bank.hash, capacity: capacityOf(bank.snapshot.sheets, bank.snapshot.stories), checked: report.checked, warnings };
}
