import { packageItem, type ItemFormat, type QuestionPackage } from "@/lib/question-package";
import type { AnswerPart } from "@/lib/workbook-v2/contract";
import { DRAWING_REGION, type LineGraph } from "@/lib/workbook-v2/line-graph";
import type { Box, StepReference, TeachingContext } from "@/lib/workbook-print-contract";
import type { AnswerNote } from "@/lib/workbook-v2/answer-kinds";

export const OBSERVATION_VERSION = 1;
export const MAX_READ_TEXT = 200;

export interface ItemIdentity {
  workbookId: string;
  printedRevision: string;
  pageId: string;
  itemId: string;
}

export const itemKey = (i: ItemIdentity) => `${i.workbookId}:${i.printedRevision}:${i.pageId}:${i.itemId}`;

export type CheckMethod = "code" | "parent" | "unscored" | "unavailable";

export type MarkResult = "right" | "wrong" | "blank";

export type ObservationState = "pending" | "scored" | "parent-pending" | "parent-checked" | "unscored";

export type ReadingCertainty = "certain" | "uncertain" | "not-read";
export const MODEL_READING_ISSUES = ["unreadable", "crossed-out", "overwritten", "multiple-marks", "missing", "blurry", "cut-off", "incomplete", "answer-form", "method-form"] as const;
export const READING_ISSUES = [...MODEL_READING_ISSUES, "answer-check", "method-wrong", "method-missing", "read-failed", "covered", "alignment", "page-fit"] as const;
export type ReadingIssue = (typeof READING_ISSUES)[number];
const READING_REASONS: Record<ReadingIssue, string> = {
  covered: "The print around this answer is covered or unclear.", alignment: "The answer box could not be lined up.",
  "page-fit": "The page print could not be confirmed.",
  "read-failed": "The AI could not read this page.", unreadable: "We cannot read this answer.", "crossed-out": "This answer is crossed out.",
  overwritten: "This answer was written over or crossed out.",
  "multiple-marks": "More than one choice is marked.", missing: "Part of this answer was not read.",
  blurry: "The photo is blurry here.", "cut-off": "Part of this answer is cut off.", incomplete: "Part of this answer is empty.", "answer-form": "We could not mark this answer automatically.",
  "method-form": "We cannot check this method.", "answer-check": "We cannot check this answer.",
  "method-wrong": "One way does not solve the question.", "method-missing": "One way is missing.",
};
export const readingIssueText = (issue: ReadingIssue) => READING_REASONS[issue];
export const PHOTO_ISSUES: readonly ReadingIssue[] = ["blurry", "cut-off"];

export type MasteryExclusion =
  | "no-teaching-context" | "context-mismatch" | "try-first" | "written-reason" | "not-scorable" | "parent-checked" | "no-item-step" | "unavailable";

export interface MasteryDecision {
  eligible: boolean;
  reason: MasteryExclusion | null;
}

export type HelpState = "none" | "math-help" | "unknown";
export type Actor = "system" | "parent" | "admin";

export interface RegionReading {
  regionId: string;
  text: string | null;
  value: string | null;
  certainty: ReadingCertainty;
  result?: MarkResult | null;
  note?: AnswerNote;
  feedback?: readonly string[];
  issue?: ReadingIssue | null;
  verdict?: "solves" | "does-not-solve" | "unsure" | null;
  verdictReason?: string | null;
  methodKind?: string | null;
}

export interface TeachingReference {
  curriculum: { key: string; version: string };
  part: string;
  slot: string;
  practiceType: string | null;
  itemStep: StepReference | null;
  version?: 2;
  sheetId?: string;
  attempt?: number;
}

export interface Observation {
  version: number;
  identity: ItemIdentity;
  evidence: { photoRevision: string } | null;
  readAnswerText: string | null;
  regions: RegionReading[];
  certainty: ReadingCertainty;
  state: ObservationState;
  method: CheckMethod;
  result: MarkResult | null;
  teaching: TeachingReference | null;
  mastery: MasteryDecision;
  help: HelpState;
  actor: Actor;
  resultVersion: number;
  issue?: ReadingIssue | null;
}

function scoredReadingProblem(o: Observation): string | null {
  if (o.result === "wrong" && o.certainty !== "not-read" && o.readAnswerText !== null && o.readAnswerText.trim() !== "" &&
      o.regions.some(r => r.result === "wrong" && r.certainty === "certain" && r.text !== null && r.text.trim() !== "")) return null;
  if (o.certainty === "uncertain") return "an uncertain reading stays pending";
  if (o.certainty !== "certain") return "a score needs a confirmed reading";
  if (o.regions.length === 0) return "a score needs a confirmed reading of its regions";
  if (o.regions.some((r) => r.certainty !== "certain" || r.text === null)) return "a score needs every region confirmed";
  const empty = (t: string | null) => t !== null && t.trim() === "";
  if (o.result === "blank") {
    if (!empty(o.readAnswerText) || !o.regions.every((r) => empty(r.text))) return "a blank result needs every region read as empty";
  } else {
    if (o.readAnswerText === null) return "a right or wrong result needs what was read";
    if (empty(o.readAnswerText) || o.regions.every((r) => empty(r.text))) return "a right or wrong result needs something read";
  }
  return null;
}

export function observationProblem(o: Observation): string | null {
  if (o.version !== OBSERVATION_VERSION) return "the observation is of a version this code does not read";
  const { workbookId, printedRevision, pageId, itemId } = o.identity;
  if (!workbookId || !printedRevision || !pageId || !itemId) return "the observation's item identity is not whole";
  if (!Number.isInteger(o.resultVersion) || o.resultVersion < 1) return "the observation has no result version";
  const texts = [o.readAnswerText, ...o.regions.map((r) => r.text)];
  if (texts.some((t) => t !== null && t.length > MAX_READ_TEXT)) return "a reading is longer than the limit";
  const hasResult = o.state === "scored" || o.state === "parent-checked";
  if (hasResult !== (o.result !== null)) return "an observation has a result only when it is scored or parent-checked";
  if (o.state === "scored" && o.method !== "code") return "only code scores an item";
  if ((o.state === "parent-pending" || o.state === "parent-checked") && o.method !== "parent") return "only a parent-checked item waits for a parent";
  if (o.state === "unscored" && o.method !== "unscored") return "only an unscored item can be unscored";
  if (o.certainty === "certain" && o.regions.some((r) => r.certainty !== "certain")) return "a region is less certain than the observation says";
  if (o.regions.some((r) => r.certainty === "not-read" && r.text !== null)) return "a region not read holds text";
  if ([o.issue, ...o.regions.map(r => r.issue)].some(i => i != null && !READING_ISSUES.includes(i))) return "a reading has an unknown uncertainty reason";
  if (o.regions.some(r => r.result != null && !["right", "wrong", "blank"].includes(r.result))) return "a region has an unknown result";
  if (o.state === "scored") {
    const problem = scoredReadingProblem(o);
    if (problem) return problem;
  }
  if (o.mastery.eligible && o.state === "unscored") return "an unscored item cannot count toward mastery";
  return null;
}

const WRITTEN_FORMATS: ReadonlySet<ItemFormat> = new Set(["written-reason"]);

export function masteryDecision(pkg: QuestionPackage | null, teaching: TeachingContext | null): MasteryDecision {
  const no = (reason: MasteryExclusion): MasteryDecision => ({ eligible: false, reason });
  if (!pkg || (!pkg.item && !pkg.answer)) return no("unavailable");
  const item = packageItem(pkg);
  if (WRITTEN_FORMATS.has(item.format)) return no("written-reason");
  if (!teaching) return no("no-teaching-context");
  const e = teaching.eligibility;
  if (e.format !== item.format || e.scorable !== item.scorable || e.parentChecked !== item.parentChecked) return no("context-mismatch");
  if (teaching.practiceType === "try-first") return no("try-first");
  if (item.parentChecked) return e.mastery && teaching.itemStep ? { eligible: true, reason: null } : no("parent-checked");
  if (!item.scorable) return no("not-scorable");
  if (!teaching.itemStep) return no("no-item-step");
  if (!e.mastery) return no(e.reason === "try-first" ? "try-first" : e.reason === "parent-checked" ? "parent-checked" : e.reason === "no-item-step" ? "no-item-step" : "not-scorable");
  return { eligible: true, reason: null };
}

export const isTwoWays = (pkg: QuestionPackage | null) => pkg?.item?.format === "two-ways";

export function checkMethod(pkg: QuestionPackage | null): CheckMethod {
  if (!pkg || (!pkg.item && !pkg.answer)) return "unavailable";
  const item = packageItem(pkg);
  return item.scorable ? "code" : item.parentChecked ? "parent" : "unscored";
}

export interface ExpectedItem {
  identity: ItemIdentity;
  number: number;
  method: CheckMethod;
  twoWays?: true;
  scoredRegions: string[];
  mastery: MasteryDecision;
  teaching: TeachingReference | null;
}

export interface V2MarkingItem {
  itemId: string;
  parts: AnswerPart[];
  snapshotId: string;
  sheetId: string;
  attempt: number;
  drawing?: { box: Box; graph: LineGraph; visible: boolean };
}

export interface PageForObservation {
  workbookId: string;
  printedRevision: string;
  pageId: string;
  questions: readonly { number: number; package: QuestionPackage | null; teaching: TeachingContext | null; v2?: V2MarkingItem }[];
}

const scoredRegions = (pkg: QuestionPackage | null) =>
  (checkMethod(pkg) === "code" ? packageItem(pkg!).regions.filter((r) => r.kind === "box" || r.kind === "choice" || (r.kind === "work" && isTwoWays(pkg))).map((r) => r.id) : []);

const reference = (t: TeachingContext | null): TeachingReference | null => t && {
  curriculum: t.curriculum, part: t.part, slot: t.slot, practiceType: t.practiceType, itemStep: t.itemStep,
};

export function expectedItems(page: PageForObservation): ExpectedItem[] {
  return [...page.questions].sort((a, b) => a.number - b.number).map((q) => q.v2 ? {
    identity: { workbookId: page.workbookId, printedRevision: page.printedRevision, pageId: page.pageId, itemId: q.v2.itemId },
    number: q.number,
    method: "code",
    scoredRegions: [...q.v2.parts.map(part => part.name), ...(q.v2.drawing ? [DRAWING_REGION] : [])],
    mastery: { eligible: false, reason: "no-item-step" },
    teaching: { version: 2, sheetId: q.v2.sheetId, attempt: q.v2.attempt,
      curriculum: { key: "workbook-v2", version: q.v2.snapshotId }, part: q.v2.sheetId, slot: q.v2.itemId, practiceType: null, itemStep: null },
  } : ({
    identity: { workbookId: page.workbookId, printedRevision: page.printedRevision, pageId: page.pageId, itemId: q.package?.id ?? `question-${q.number}` },
    number: q.number,
    method: checkMethod(q.package),
    ...(isTwoWays(q.package) ? { twoWays: true as const } : {}),
    scoredRegions: scoredRegions(q.package),
    mastery: masteryDecision(q.package, q.teaching),
    teaching: reference(q.teaching),
  }));
}

export function firstObservation(e: ExpectedItem, photoRevision: string | null): Observation {
  return {
    version: OBSERVATION_VERSION, identity: e.identity, evidence: photoRevision ? { photoRevision } : null,
    readAnswerText: null, regions: [], certainty: "not-read",
    state: e.method === "unscored" ? "unscored" : e.method === "parent" ? "parent-pending" : "pending",
    method: e.method, result: null, teaching: e.teaching, mastery: e.mastery, help: "unknown", actor: "system", resultVersion: 1,
  };
}

export type ItemProgress = "finished" | "pending" | "parent-check" | "missing" | "unavailable";

export interface PageCompletion {
  status: "complete" | "incomplete" | "no-items";
  items: { itemId: string; number: number; progress: ItemProgress }[];
  finished: number;
  total: number;
}

const readsWholeItem = (e: ExpectedItem, o: Observation) => {
  const read = o.regions.map((r) => r.regionId).sort();
  const wanted = [...e.scoredRegions].sort();
  return read.length === wanted.length && read.every((id, i) => id === wanted[i]);
};

const isTerminal = (e: ExpectedItem, o: Observation) =>
  (e.method === "code" && ((o.state === "scored" && readsWholeItem(e, o)) || (o.state === "parent-checked" && (o.actor === "parent" || o.actor === "admin"))) && o.result !== null)
  || (e.method === "parent" && o.state === "parent-checked" && o.result !== null)
  || (e.method === "unscored" && o.state === "unscored");

function currentObservations(expected: readonly ExpectedItem[], observations: readonly Observation[]) {
  const wanted = new Set(expected.map((e) => itemKey(e.identity)));
  const current = new Map<string, Observation>();
  for (const o of observations) {
    const key = itemKey(o.identity);
    if (!wanted.has(key) || observationProblem(o)) continue;
    const held = current.get(key);
    if (!held || o.resultVersion > held.resultVersion) current.set(key, o);
  }
  return current;
}

export function pageCompletion(expected: readonly ExpectedItem[], observations: readonly Observation[]): PageCompletion {
  const current = currentObservations(expected, observations);
  const items = expected.map((e) => {
    const o = current.get(itemKey(e.identity));
    const progress: ItemProgress = e.method === "unavailable" ? "unavailable" : !o ? "missing" : isTerminal(e, o) ? "finished"
      : o.state === "parent-pending" ? "parent-check" : "pending";
    return { itemId: e.identity.itemId, number: e.number, progress };
  });
  const finished = items.filter((i) => i.progress === "finished").length;
  return { status: items.length === 0 ? "no-items" : finished === items.length ? "complete" : "incomplete", items, finished, total: items.length };
}

export const waitsForTeam = (m: { observation: Observation; model: string | null }) =>
  m.observation.result === null && (m.observation.state === "parent-pending"
    || (m.observation.state === "pending" && (m.model !== null || m.observation.certainty !== "not-read")));

export type MarkingEventDecision =
  | { publish: true; key: string; result: MarkResult; step: StepReference }
  | { publish: false; reason: MasteryExclusion | "not-terminal" | "unscored" | "other-identity" | "invalid" };

export function markingEvent(e: ExpectedItem, o: Observation): MarkingEventDecision {
  if (itemKey(e.identity) !== itemKey(o.identity)) return { publish: false, reason: "other-identity" };
  if (observationProblem(o)) return { publish: false, reason: "invalid" };
  if (!e.mastery.eligible) return { publish: false, reason: e.mastery.reason ?? "invalid" };
  if (!isTerminal(e, o)) return { publish: false, reason: "not-terminal" };
  if (o.result === null) return { publish: false, reason: "unscored" };
  const step = e.teaching?.itemStep;
  if (!step) return { publish: false, reason: "no-item-step" };
  return { publish: true, key: `marking:${itemKey(e.identity)}`, result: o.result, step };
}
