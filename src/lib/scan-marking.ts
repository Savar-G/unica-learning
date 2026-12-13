// S4. The store owns atomic leases, item versions, deletion fences, admission and budget reservations.
// The AI owns readings only. No model identity, score, key or eligibility claim enters a result.
import { monitorProduct } from "@/lib/product-monitoring";
import { createHash } from "node:crypto";
import type { AiClient, AiJsonRequest } from "@/lib/ai-client";
import { expectedItems, firstObservation, waitsForTeam, itemKey, markingEvent, MAX_READ_TEXT, MODEL_READING_ISSUES, pageCompletion, PHOTO_ISSUES, readingIssueText, type ReadingIssue, type RegionReading, type ExpectedItem, type MarkResult, type Observation, type PageForObservation } from "@/lib/scan-observation";
import { answerReach } from "@/lib/scan-answer-reach";
import { MAX_VERDICT_REASON, validMarkingReadings, firstLook, firstLookRequest, secondLookRequest, type MarkingReachCrop } from "@/lib/scan-marking-request";
import { markingRegions, v2MarkingRegions, type DrawingMarkingRegion, type MarkingRegion, type V2MarkingRegion } from "@/lib/scan-marking-regions";
import { checkFractionReading } from "@/lib/scan-marking-fractions";
import { checkMethodReading, differentStrategies, METHOD_JUDGMENTS, type MethodJudgment } from "@/lib/scan-marking-methods";
import { readTimeLog, readTimeLogCapture, timeLogAliases, type TimeLogVisibility, type TimeLogReading } from "@/lib/scan-marking-time-log";
import { readV2Region, v2MarkedParts } from "@/lib/scan-marking-v2";
import { exactNumber } from "@/lib/workbook-v2/contract";
import { checkWordsReading } from "@/lib/scan-marking-words";
import type { Box, PrintedRegion } from "@/lib/workbook-print-contract";
import type { LearningEvent, NewLearningEvent } from "@/lib/learning-events";
import type { SkillMark } from "@/lib/assessment/skill-state";
import type { HelpMark } from "@/lib/needs-help";
import type { ScanCleanFailure } from "@/lib/scan-states";
import { rasterIssue, readDrawing, visibleRegion, type DrawingRaster } from "@/lib/scan-marking-drawing";
import { checkOverwrite, mergeSecondLook, overwriteNeedsReview } from "@/lib/scan-marking-second-look";
export { mergeSecondLook } from "@/lib/scan-marking-second-look";

export const MARKING_PROMPT_VERSION = "whole-page-scalar-readings-v12";
export const MARKING_V2_PROMPT_VERSION = "whole-page-v2-readings-v3";
export const MARKING_MODEL = "anthropic/claude-sonnet-5.5";
/**
 * The second look (decision 2026-11-13): the answers MARKING_MODEL leaves unsure are read once more by this model, on the
 * same no-Google route, before any reaches our team. Off unless SCAN_MARKING_ESCALATION is "on" and its price row is
 * enabled; evidence in docs/scan-marking-escalation.md.
 */
export const MARKING_ESCALATION_MODEL = "anthropic/claude-opus-5.5";
export const MARKING_ESCALATION_PROMPT_VERSION = `${MARKING_PROMPT_VERSION}+second-look-v2`;
/**
 * Off: the AI reads every two-ways item (both methods and the answer), and every one waits for our team, never Right.
 * On: code's method rules (`src/lib/scan-marking-methods.ts`, D-302) can mark a valid pair. The method rules ship apart.
 */
export const TWO_WAYS_METHOD_MARKS = true;
export { MARKING_MAX_TOKENS } from "@/lib/scan-marking-request";
export const MARKING_MAX_DISPATCHES = 2;
/**
 * #868: only a clean 429 (`MarkingFailure`) the store confirmed (its hold freed, charge 0) does not use up one of the
 * job's MARKING_MAX_DISPATCHES. The run that meets one ends and the job waits as `pending` for a later run (a
 * deferral). After this many deferrals the next one sends the unread items to our team, as two used dispatches do. A
 * time-out, 408, 5xx or lost answer may have been charged: it uses up a dispatch and keeps its full hold, as before.
 */
export const MARKING_MAX_DEFERRALS = 3;
/**
 * Backstop over every transport dispatch of one job: the 2 counted ones and up to 2 clean 429s for each deferral (a 429
 * and its retry after the wait), so all MARKING_MAX_DEFERRALS deferrals are reachable: 8. The database checks the same
 * number (`scan-marking-limits.test.ts`). Clean 429s free their holds, so a job keeps at most 2 full holds, plus the
 * one dispatch in flight before its settle.
 */
export const MARKING_MAX_TRANSPORT_DISPATCHES = MARKING_MAX_DISPATCHES + 2 * MARKING_MAX_DEFERRALS;
/** The wait before retrying a 429 that names no Retry-After. */
export const MARKING_RETRY_WAIT_MS = 2_000;
/** The longest wait before retrying a 429. A longer Retry-After defers the photo instead. */
export const MARKING_RETRY_WAIT_CAP_MS = 10_000;
export const MARKING_CAP_MICROS = 50_000_000;
/**
 * The second look is admitted only while the month's spent plus held, with its own worst-case hold, stays at or under
 * this (#958 review; the SQL admit rule): half the cap, so second-look holds can never use up the room first reads need.
 */
export const MARKING_ESCALATION_CAP_MICROS = 25_000_000;
/** Match the current whole-sheet identity check. A legacy ready label is insufficient. */
export const MARKING_SHEET_CHECK_VERSION = 1;
/** Bounded canonical key. Item IDs can be 200 characters; photos never change this key. */
export const markingOriginalKey = (item: ExpectedItem) => `marking:${createHash("sha256").update(itemKey(item.identity), "utf8").digest("hex")}`;
/**
 * The items a run reads: code items not read yet. A final mark, a blank included, is never read again: a later answer
 * belongs to the second-try ledger, not the first try (workbook-correction-journal).
 */
const toRead = (m: EffectiveMark) => m.expected.method === "code" && m.observation.state === "pending";
/**
 * Every code answer on the page reads blank after this run (the items it read, and the rest as they stand), and the
 * run read at least one: the page looks unfinished, so nothing is marked (scan edge sweep, 2026-11-14).
 */
export function unfinishedPage(items: readonly EffectiveMark[], observations: readonly Observation[]): boolean {
  const read = items.filter(toRead), code = items.filter((m) => m.expected.method === "code");
  if (!read.length) return false;
  return code.every((m) => {
    const key = itemKey(m.expected.identity);
    if (!read.includes(m)) return m.observation.result === "blank";
    const o = observations.find((x) => itemKey(x.identity) === key);
    return !!o && o.state === "scored" && o.result === "blank";
  });
}
export interface MarkingRef { parent: string; photo: string }
export interface MarkingFrame extends PageForObservation {
  parentId: string;
  childId: string;
  photo: string;
  /** Trusted ready calibration on this exact immutable print, with an active, sent photo. */
  ready: boolean;
  pageNumber: number;
  contentBounds?: Box;
  limitReach?: (box: Box, reach: Box) => Box;
  timeLogFields?: TimeLogVisibility;
  cropTimeBox?: MarkingReachCrop;
  questions: (PageForObservation["questions"][number] & { regions: readonly PrintedRegion[] | null })[];
  /** Questions at the photo edge and questions held for team review. */
  cutOff?: readonly number[];
  review?: true;
  held?: ReadonlyMap<number, "covered" | "alignment">;
}
export interface EffectiveMark {
  expected: ExpectedItem;
  observation: Observation;
  /** Original publication intent; its result never changes. Corrections replace only the effective projection. */
  originalEvent: NewLearningEvent | null;
  eventId: string | null;
  at: string;
  model: string | null;
  prompt: string | null;
}
export interface MarkingJob {
  token: string;
  items: EffectiveMark[];
  extraction: Observation[] | null;
}
/**
 * `unfinished` (scan edge sweep, 2026-11-14): every answer on the page read blank. Nothing is marked and no learning
 * event is made; the job ends, the parent is told the page looks unfinished, and a new photo of the page replaces it.
 */
export type MarkingStatus = "finished" | "pending" | "busy" | "terminal" | "unavailable" | "off" | "budget" | "price-unverified" | "attempts" | "unfinished";
export interface MarkingStore {
  frame(ref: MarkingRef): Promise<MarkingFrame | null>;
  /** Atomic family/page admission, current pending item versions, and extraction recovery. */
  claim(ref: MarkingRef, token: string, frame: MarkingFrame, items: ExpectedItem[]): Promise<MarkingJob | Exclude<MarkingStatus, "finished" | "pending" | "off" | "budget" | "price-unverified" | "attempts" | "unfinished">>;
  /** One whole normalized page. The adapter strips metadata again before dispatch. */
  image(ref: MarkingRef): Promise<Uint8Array>;
  cropReach?: MarkingReachCrop;
  greyRaster?: (image: Uint8Array) => Promise<DrawingRaster | null>; // The page in pixels for line drawings; without it they stay unscored.
  /** Called by AiClient immediately before EACH transport attempt, including its retry. */
  admit(ref: MarkingRef, token: string, model: string, role?: "escalation"): Promise<{ dispatch: string } | "terminal" | "budget" | "price-unverified" | "attempts">;
  /**
   * Can reconcile after deletion. The dispatch record contains no family or file references. Unknown keeps its full hold.
   * With no cost and a clean 429 `failure` (#868), the store checks the 429 body itself; only when it accepts it does the
   * dispatch free its hold and stop counting against MARKING_MAX_DISPATCHES, and only then is the answer `true`. Every
   * other answer (false, or nothing from an older store) means the dispatch counts and keeps its full hold.
   */
  settle(dispatch: string, costMicros: number | null, failure?: MarkingFailure | null): Promise<boolean | void>;
  /**
   * #868: the run met a clean 429 the store confirmed. The job waits as `pending` (its lease released), or, after
   * MARKING_MAX_DEFERRALS deferrals, ends as `attempts` with its unread items sent to our team; `terminal` when the
   * lease was lost. The store spends a deferral only when the job's latest dispatch is a clean 429 it recorded; else it
   * pauses the job as `pending`. Throws on an answer it cannot read.
   */
  defer(ref: MarkingRef, token: string): Promise<"pending" | "attempts" | "terminal">;
  /** `escalation`: the second look's record, when it decided any item (its model, prompt and the item ids it decided). */
  extract(ref: MarkingRef, token: string, observations: Observation[], model: string, escalation?: MarkingEscalation | null, timeLog?: TimeLogReading): Promise<boolean>;
  /** Apply only still-owned pending versions. Save event intent in the same transaction. */
  apply(ref: MarkingRef, token: string, observations: Observation[], events: NewLearningEvent[], at: string): Promise<boolean>;
  finish(ref: MarkingRef, token: string): Promise<boolean>;
  pause(ref: MarkingRef, token: string, status: MarkingStatus): Promise<void>;
  /** Durable outbox recovery is independent of the photo after application committed. */
  /** Publishes the committed marks waiting in the outbox; answers how many it published. */
  publish(parent: string, child: string): Promise<number>;
  effective(parent: string, child: string): Promise<EffectiveMark[]>;
}
/**
 * A provider failure of the latest transport attempt that shows no sign the model ran (#868): a 429 whose OpenRouter
 * error envelope is clean (`clean429`: no cost, no generation id, no usage). A time-out, 408, 5xx or lost answer is
 * never one: it may still have reached the model.
 */
export interface MarkingFailure {
  /** One of SCAN_CLEAN_FAILURES, the values of `scan_marking_dispatches.clean_failure`. */
  kind: ScanCleanFailure;
  /** The 429's Retry-After, in ms; null when absent or unreadable. */
  retryAfterMs: number | null;
  /** The HTTP status and the error body as received, for the store to check again. */
  evidence: { status: number; body: string };
}
export interface MarkingTransport {
  client: AiClient;
  /** Cost of the latest transport response, never a model-written JSON property. */
  costMicros(): number | null;
  /** The clean 429 of the latest transport attempt, or null (an answer, or a failure that may have been charged). */
  failure?(): MarkingFailure | null;
}
/** The factory must bind beforeAttempt to the existing AiClient transport hook. Tests use the same hook. */
export type MarkingClientFactory = (beforeAttempt: () => Promise<void>) => MarkingTransport | null;

type Alias = (MarkingRegion | V2MarkingRegion | DrawingMarkingRegion) & { item: string; region: string; regionId: string; reach?: Box; expected: ExpectedItem };
function aliases(frame: MarkingFrame, expected: readonly ExpectedItem[]): Alias[] {
  return expected.flatMap((e, n) => {
    const q = frame.questions.find(q => q.number === e.number && (q.v2?.itemId ?? q.package?.id) === e.identity.itemId);
    return q ? (q.v2 ? v2MarkingRegions(q) : markingRegions(q)).map((r, k) => {
      const reach = r.kind === "v2-answer" ? r.printedReach : r.kind === "drawing" ? r.box : frame.contentBounds && answerReach(r, q.number, frame.questions, frame.contentBounds);
      return { ...r, reach: reach && (frame.limitReach?.(r.box, reach) ?? reach), regionId: r.id, item: `i${n + 1}`, region: `r${n + 1}${k === 0 ? "" : `-${k + 1}`}`, expected: e };
    }) : [];
  });
}
/** What the second look decided: its model, prompt and the item ids whose marks it gave. */
export interface MarkingEscalation { model: string; prompt: string; items: string[] }
function heldIssue(frame: MarkingFrame, number: number): ReadingIssue | undefined {
  return frame.held?.get(number) ?? (frame.review ? "page-fit" : frame.cutOff?.includes(number) ? "cut-off" : undefined);
}
export function initialMarkingObservation(frame: MarkingFrame, e: ExpectedItem): Observation {
  const first = firstObservation(e, frame.photo), issue = heldIssue(frame, e.number);
  return issue ? { ...first, issue, certainty: "uncertain" } : first;
}
/** The request for some of the page's items only (their aliases stay those of the whole page). */
export function markingSecondLookRequest(frame: MarkingFrame, image: Uint8Array, itemIds: readonly string[], cropReach?: MarkingReachCrop): Promise<AiJsonRequest> {
  const local = aliases(frame, expectedItems(frame)).filter(a => a.expected.method === "code" && visibleRegion(a) && !heldIssue(frame, a.expected.number) && itemIds.includes(a.expected.identity.itemId));
  return secondLookRequest(image, local, cropReach);
}
/** The second look gets only previously requested, pending items the photo can support. */
export function unsureItems(observations: readonly Observation[], frame: MarkingFrame, asked?: readonly string[]): string[] {
  const held = new Set(expectedItems(frame).filter(e => heldIssue(frame, e.number)).map(e => e.identity.itemId));
  const cutDrawings = new Set(frame.questions.flatMap(q => q.v2?.drawing?.visible === false ? [q.v2.itemId] : []));
  return observations.filter(o => o.method === "code" && o.state === "pending" && (!asked || asked.includes(o.identity.itemId)) && !held.has(o.identity.itemId) && !cutDrawings.has(o.identity.itemId) && !rasterIssue(o.regions)).map(o => o.identity.itemId);
}
export function markingRequest(frame: MarkingFrame, image: Uint8Array): AiJsonRequest {
  const local = aliases(frame, expectedItems(frame)).filter(a => a.expected.method === "code" && visibleRegion(a) && !heldIssue(frame, a.expected.number));
  return firstLook(image, [...local, ...timeLogAliases(frame.timeLogFields, frame.limitReach)]);
}
/** Strict comparison acceptance. Production recovery can still preserve partial uncertain readings. */
export function validMarkingOutput(frame: MarkingFrame, output: unknown): boolean {
  const local = aliases(frame, expectedItems(frame)).filter(a => a.expected.method === "code" && visibleRegion(a) && !heldIssue(frame, a.expected.number));
  return validMarkingReadings([...local, ...timeLogAliases(frame.timeLogFields, frame.limitReach)], output);
}
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const normalizedWords = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
export function currentSheetCheck(result: unknown): boolean {
  return object(result) && typeof result.sheetCheck === "number" && Number.isFinite(result.sheetCheck) && result.sheetCheck >= MARKING_SHEET_CHECK_VERSION;
}
function heldRegion(a: Alias, issue: ReadingIssue): RegionReading {
  return { regionId: a.regionId, text: null, value: null, certainty: "uncertain", result: null, issue, ...(a.kind === "method" ? { verdict: null, verdictReason: null, methodKind: null } : {}) };
}
function readRegion(a: Alias, readings: unknown[], raster?: DrawingRaster | null, first?: RegionReading): RegionReading {
  if (!visibleRegion(a)) return heldRegion(a, "cut-off");
  const matches = readings.filter(r => object(r) && r.item === a.item && r.region === a.region);
  let r = matches.length === 1 && object(matches[0]) ? matches[0] : null;
  if (!r) return { regionId: a.regionId, text: null, value: null, certainty: "not-read", result: null, issue: "missing" };
  const text = typeof r.text === "string" && r.text.length <= MAX_READ_TEXT ? r.text : null;
  if (a.kind === "drawing") return readDrawing(a, r, text, raster);
  let issue = r.issue == null ? null : typeof r.issue === "string" && (MODEL_READING_ISSUES as readonly string[]).includes(r.issue) ? r.issue as ReadingIssue : "unreadable";
  const correction = checkOverwrite(r.state, text, issue, first);
  if (correction.kind === "pending") return { ...heldRegion(a, "overwritten"), text: correction.text };
  const overwrite = correction.kind === "confirmed";
  if (overwrite) { issue = null; r = { ...r, issue: null }; }
  const blank = r.state === "blank" && issue === null && (text === "" || (r.text === null && r.issue === null));
  const input = text?.trim() ?? "";
  if (a.kind === "v2-answer") {
    const read = readV2Region(a, r, text, issue);
    return overwrite ? { ...read, issue: "overwritten" } : read;
  }
  const numeric = a.kind === "number" ? exactNumber(input, a.wholeOnly) : null;
  const fraction = a.kind === "fraction" && r.state === "written" && issue === null ? checkFractionReading(input, a) : null;
  const judgment = a.kind === "method" && METHOD_JUDGMENTS.includes(r.verdict as MethodJudgment) ? r.verdict as MethodJudgment : null;
  const check = a.kind === "method" && r.state === "written" && issue === null && input ? checkMethodReading(input, a, judgment) : null;
  const method = check?.verdict ?? null;
  const evidence = a.kind === "method" ? { verdict: judgment, verdictReason: typeof r.reason === "string" && r.reason.length <= MAX_VERDICT_REASON ? r.reason : null, methodKind: check?.kind ?? null } : {};
  const value = r.state !== "written" || issue !== null ? null : a.kind === "method" ? input || null : a.kind === "choice"
    ? a.choices.includes(input) ? input : null
    : a.kind === "text" ? input ? normalizedWords(input) : null
      : a.kind === "fraction" ? fraction?.value ?? null
      : numeric !== null && Number.isFinite(numeric) && Math.abs(numeric) <= Number.MAX_SAFE_INTEGER ? numeric : null;
  const certain = blank || value !== null;
  // Words: code decides whether the reading names the key (#715). A form code cannot decide stays unsure, for our team.
  const result = blank ? "blank" : value === null ? null
    : a.kind === "method" ? method === "valid" ? "right" : method === "invalid" ? "wrong" : null
    : a.kind === "fraction" ? fraction!.result
      : a.kind === "text" ? checkWordsReading(input, a.answer)
        : value === a.answer ? "right" : "wrong";
  return { regionId: a.regionId, text: blank ? "" : text, value: value === null ? null : String(value), certainty: certain ? "certain" : "uncertain",
    result, issue: overwrite ? "overwritten" : certain ? result === null ? a.kind === "method" ? "method-form" : "answer-form" : null : issue ?? "unreadable", ...evidence };
}
/** The two methods must be two different strategies (D-302). Code compares their families, never the text. */
function twoWaysRegions(group: readonly Alias[], regions: readonly RegionReading[]): RegionReading[] {
  const plain = regions.map((r, n) => r.issue !== "answer-form" ? r : { ...r, issue: group[n].kind === "method" ? "method-form" as const : "answer-check" as const });
  const methods = plain.filter((_, n) => group[n].kind === "method");
  const first = group.find(a => a.kind === "method"), shape = first?.kind === "method" ? first.shape : null;
  if (methods.length !== 2 || methods.some(m => m.result !== "right") || (shape && differentStrategies(shape, methods[0].methodKind!, methods[1].methodKind!))) return plain;
  return plain.map(r => r === methods[1] ? { ...r, result: null, issue: "method-form" as const } : r);
}
/**
 * A two-ways item is right only when the answer is right and both methods are valid and different. A definite wrong part
 * makes it wrong. A missing part makes it wrong once nothing else is unsure. Nothing written is blank.
 */
function twoWaysResult(regions: readonly RegionReading[]): MarkResult | null {
  if (regions.every(r => r.result === "blank")) return "blank";
  if (regions.some(r => r.result === "wrong" && r.certainty === "certain")) return "wrong";
  if (regions.some(r => r.certainty !== "certain" || r.result == null)) return null;
  return regions.some(r => r.result === "blank") ? "wrong" : "right";
}
/** The plain reason: a Wrong caused only by a method says so, and an unsure item names its first unsure part. */
function twoWaysIssue(group: readonly Alias[], regions: readonly RegionReading[], result: MarkResult | null): ReadingIssue | null {
  if (result === null) return regions.find(r => r.issue)?.issue ?? "incomplete";
  const parts = regions.map((r, n) => ({ r, method: group[n].kind === "method" }));
  if (result !== "wrong" || !parts.filter(p => !p.method).every(p => p.r.result === "right")) return null;
  return parts.some(p => p.method && p.r.result === "wrong") ? "method-wrong" : "method-missing";
}
function twoWaysText(group: readonly Alias[], regions: readonly RegionReading[]): string {
  const answer = regions.filter((_, n) => group[n].kind !== "method").map(r => `Answer: ${r.text ?? "Not read"}`);
  const methods = regions.filter((_, n) => group[n].kind === "method").map((r, n) => `Method ${n + 1}: ${r.text ?? "Not read"}`);
  return [...answer, ...methods].join("; ").slice(0, MAX_READ_TEXT);
}
/** `methodMarks` overrides the switch only so a test can prove the off path. */
export function readMarkingOutput(frame: MarkingFrame, output: unknown, options: { methodMarks?: boolean; raster?: DrawingRaster | null; confirmAgainst?: readonly Observation[] } = {}): Observation[] {
  const methodMarks = options.methodMarks ?? TWO_WAYS_METHOD_MARKS;
  const expected = expectedItems(frame), local = aliases(frame, expected);
  const readings = object(output) && Array.isArray(output.readings) && output.readings.length <= (Array.isArray(frame.timeLogFields) ? 402 : 400) ? output.readings : [];
  return expected.map(e => {
    const first = initialMarkingObservation(frame, e);
    const group = local.filter(a => itemKey(a.expected.identity) === itemKey(e.identity));
    const hold = heldIssue(frame, e.number);
    if (hold) return { ...first, issue: hold, certainty: "uncertain", regions: group.map((a) => heldRegion(a, hold)) };
    if (!group.length) return first;
    const twoWays = e.twoWays === true;
    const prior = options.confirmAgainst?.find(o => itemKey(o.identity) === itemKey(e.identity));
    const read = group.map(a => readRegion(a, readings, options.raster, prior?.regions.find(r => r.regionId === a.regionId)));
    const regions = twoWays ? twoWaysRegions(group, read) : read;
    const v2 = group[0].kind === "v2-answer" ? v2MarkedParts(group.flatMap(a => a.kind === "v2-answer" ? [a.part] : []), regions) : null;
    const overwrite = regions.some(r => r.issue === "overwritten");
    const unconfirmed = overwrite && overwriteNeedsReview(regions, prior?.regions);
    const result = unconfirmed ? null : v2 ? v2.result : twoWays ? (methodMarks ? twoWaysResult(regions) : null)
        : regions.some(r => r.result === "wrong") ? "wrong" : regions.every(r => r.result === "right") ? "right"
          : regions.every(r => r.result === "blank") ? "blank" : null;
    const readAnswerText = v2?.text !== undefined ? v2.text : group.length === 1 ? regions[0].text : regions.every(r => r.result === "blank") ? "" : twoWays ? twoWaysText(group, regions)
      : regions.map((r, n) => `${group[n].kind === "choice" ? "Choice" : group[n].kind === "text" ? "Words" : "Number"}: ${r.text ?? "Not read"}`).join("; ").slice(0, MAX_READ_TEXT);
    const issue = overwrite && result === null ? "overwritten" : twoWays
      ? (methodMarks ? twoWaysIssue(group, regions, result) : regions.find(r => r.issue && PHOTO_ISSUES.includes(r.issue))?.issue ?? "method-form")
      : regions.find(r => r.issue && r.issue !== "overwritten")?.issue ?? (result === null ? "incomplete" : null);
    return { ...first, readAnswerText, regions, certainty: !unconfirmed && regions.every(r => r.certainty === "certain") ? "certain" : "uncertain",
      state: result === null ? "pending" : "scored", result, help: "none", issue };
  });
}
function originalEvents(frame: MarkingFrame, observations: Observation[], at: string): NewLearningEvent[] {
  return expectedItems(frame).flatMap((e) => {
    const o = observations.find((o) => itemKey(o.identity) === itemKey(e.identity));
    if (!o) return [];
    const d = markingEvent(e, o), pkg = frame.questions.find((q) => (q.v2?.itemId ?? q.package?.id) === e.identity.itemId)?.package;
    if (!d.publish || !pkg) return [];
    return [{ key: markingOriginalKey(e), parentId: frame.parentId, childId: frame.childId, source: "marking", question: { source: "workbook", workbookId: frame.workbookId, page: frame.pageNumber, question: e.number }, skill: pkg.skill,
      result: d.result, stuckStep: null, mistake: null, hints: 0, timeMs: null, occurredAt: at, evidence: { kind: "scan", id: frame.photo } }];
  });
}
class AdmissionRefusal extends Error { constructor(readonly status: MarkingStatus) { super(status); } }
/** A 429's wait does not fit the call's time: no retry now, the photo is deferred. */
class RetryLater extends Error {}
/** The store could not settle a dispatch: never a clean failure. */
class SettleFailure extends Error {}
/** The model call's own limit: one timeout over both attempts. */
export const MARKING_AI_TIMEOUT_MS = 120_000;
/**
 * The time from the claim for every model call of one photo, the second look included (#958 review): the claim's lease
 * is 180 s, and the image read and the database writes after the calls need the rest. The second look gets only what is
 * left of this, so a slow first read can never push the job past its lease.
 */
export const MARKING_AI_BUDGET_MS = 150_000;
/** A model call starts only with at least this much time for it; else the photo waits as `pending` (#726). */
export const MARKING_MIN_AI_MS = 20_000;
/** The timeout of the model call, given the time the caller still has for it: at most 120 s; null when too short. */
export function markingAiTimeout(leftMs: number | null): number | null {
  if (leftMs === null) return MARKING_AI_TIMEOUT_MS;
  return leftMs >= MARKING_MIN_AI_MS ? Math.min(MARKING_AI_TIMEOUT_MS, Math.floor(leftMs)) : null;
}
/**
 * The wait before retrying a 429 (#868): its Retry-After, else MARKING_RETRY_WAIT_MS. Null (no retry now) when it is over
 * MARKING_RETRY_WAIT_CAP_MS, or when the call would then have less than MARKING_MIN_AI_MS of its time left.
 */
export function markingRetryWait(retryAfterMs: number | null, leftMs: number): number | null {
  const wait = Math.max(0, Math.ceil(retryAfterMs ?? MARKING_RETRY_WAIT_MS));
  return wait <= MARKING_RETRY_WAIT_CAP_MS && leftMs - wait >= MARKING_MIN_AI_MS ? wait : null;
}
export interface MarkingRunOptions {
  /**
   * The time left for the model call, read just before it starts (#726). The recovery run passes the time to its
   * database deadline, less what extract, apply and publish need after the call. Absent: 120 s.
   */
  aiTimeLeftMs?: () => number;
  /**
   * Reports a clean 429 the store confirmed when it ends the read, with its Retry-After (ms or null).
   * Recovery stops before it starts another photo. A photo with only a time log can still finish.
   */
  onRateLimit?: (retryAfterMs: number | null) => void;
  /** Cancels the model call, and with it any 429 wait, at once. */
  signal?: AbortSignal;
  /** For tests: the clock (ms) and the wait before a 429's retry. Absent: Date.now and a timer that ends early on `signal`. */
  clockMs?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /**
   * The second look (decision 2026-11-13): when given, the items the first read leaves unsure are sent once to this
   * client's model before extraction. One attempt, no retry, admitted and settled as a dispatch of the same job; any
   * refusal or failure keeps the first read's unsure items, which then go to our team as before.
   */
  escalate?: MarkingClientFactory;
}
/** One bounded server job. Reload, cron and admin recovery all call this same path. */
export async function runScanMarking(store: MarkingStore, ref: MarkingRef, token: string, makeClient: MarkingClientFactory, now: () => string, options: MarkingRunOptions = {}): Promise<MarkingStatus> {
  const frame = await store.frame(ref);
  if (!frame?.ready) return frame ? "unavailable" : "terminal";
  const expected = expectedItems(frame);
  if (frame.parentId !== ref.parent || frame.photo !== ref.photo || expected.length === 0 || expected.length > 200
    || new Set(expected.map((e) => itemKey(e.identity))).size !== expected.length
    || new Set(expected.map((e) => e.number)).size !== expected.length) return "unavailable";
  const job = await store.claim(ref, token, frame, expected);
  if (typeof job === "string") return job;
  const claimedAt = (options.clockMs ?? Date.now)();
  let observations = job.extraction;
  let model = MARKING_MODEL;
  let escalation: MarkingEscalation | null = null;
  let image: Uint8Array | null = null, raster: DrawingRaster | null = null;
  if (!observations) {
    const pending = job.items.filter(toRead);
    const local = aliases(frame, expected).filter((a) => visibleRegion(a) && !heldIssue(frame, a.expected.number) && pending.some((m) => itemKey(m.expected.identity) === itemKey(a.expected.identity)));
    const captures = frame.review ? [] : timeLogAliases(frame.timeLogFields, frame.limitReach);
    // Missing evidence for a printed time log is unclear, including a cut-off box or a failed capture-only call.
    let timeLog = !frame.review && frame.timeLogFields
      ? readTimeLogCapture({ start: null, finish: null }) : undefined;
    // A capture shares the answer request. With no answer to read, a capture-only request is optional: when it cannot
    // run or fails, its dispatch is settled and the page's marks go on exactly as without it.
    const captureOnly = local.length === 0;
    if (local.length || (captures.length && frame.cropTimeBox)) {
      let dispatch: string | null = null;
      let transport: MarkingTransport | null = null;
      let deadline = Infinity;
      const clockMs = options.clockMs ?? Date.now;
      const sleep = options.sleep ?? ((ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
        if (signal.aborted) { resolve(); return; }
        const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
        const timer = setTimeout(done, ms);
        signal.addEventListener("abort", done, { once: true });
      }));
      // The call's signal: its timeout and the caller's cancel. Set when the call starts.
      let callSignal: AbortSignal = options.signal ?? new AbortController().signal;
      // The clean 429 the store last confirmed (#868), or null: only it may wait, defer or skip the dispatch count.
      let confirmed: MarkingFailure | null = null;
      // A dispatch whose settle threw: tried once more at the end with its cost only (never as clean), as before #868.
      let unsettled: { open: string; cost: number | null } | null = null;
      const reportRateLimit = () => { if (confirmed) options.onRateLimit?.(confirmed.retryAfterMs); };
      /** Settles the open dispatch once (it is closed before the call, so no path settles it twice). True: a clean 429 the store confirmed. */
      const settleOpen = async () => {
        if (!dispatch) return false;
        const open = dispatch, cost = transport?.costMicros() ?? null, failure = cost === null ? transport?.failure?.() ?? null : null;
        dispatch = null;
        let clean: boolean;
        try { clean = (await store.settle(open, cost, failure)) === true; } catch { unsettled = { open, cost }; throw new SettleFailure(); }
        confirmed = clean ? failure : null;
        return clean && failure !== null;
      };
      const beforeAttempt = async () => {
        if (await settleOpen()) {
          // #868: wait before retrying a clean 429, only when the wait and a whole call still fit the call's time.
          const wait = markingRetryWait(confirmed!.retryAfterMs, deadline - clockMs());
          if (wait === null || callSignal.aborted) throw new RetryLater();
          if (wait > 0) await sleep(wait, callSignal);
          // A call cancelled during the wait sends no retry: the photo is deferred as if the wait did not fit.
          if (callSignal.aborted) throw new RetryLater();
        }
        const admitted = await store.admit(ref, token, transport!.client.model);
        if (typeof admitted === "string") throw new AdmissionRefusal(admitted);
        confirmed = null;
        dispatch = admitted.dispatch;
      };
      transport = makeClient(beforeAttempt);
      if (!captureOnly && !transport) { await store.pause(ref, token, "off"); return "off"; }
      if (!captureOnly && transport) model = transport.client.model;
      try {
        if (!transport) throw new RetryLater();
        image = await store.image(ref);
        // Too little time left for a whole call and its commit: no call, so no charge. A later run takes the photo.
        const timeout = markingAiTimeout(options.aiTimeLeftMs ? options.aiTimeLeftMs() : null);
        if (timeout === null) { if (captureOnly) throw new RetryLater(); await store.pause(ref, token, "pending"); return "pending"; }
        deadline = clockMs() + timeout;
        const prepared = await firstLookRequest(image, [...local, ...captures], store.cropReach, frame.cropTimeBox);
        if (!prepared) throw new RetryLater();
        const remaining = markingAiTimeout(Math.min(deadline - clockMs(), options.aiTimeLeftMs?.() ?? Infinity));
        if (remaining === null) { if (captureOnly) throw new RetryLater(); await store.pause(ref, token, "pending"); return "pending"; }
        deadline = clockMs() + remaining;
        callSignal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(remaining)]) : AbortSignal.timeout(remaining);
        const output = await transport.client.json(prepared, callSignal);
        // Use the complete local alias set when reading: aliases do not change when only pending items were requested.
        if (local.some(a => a.kind === "drawing")) raster = (await store.greyRaster?.(image)) ?? null;
        observations = readMarkingOutput(frame, captureOnly ? null : output, { raster });
        timeLog = readTimeLog(output, captures) ?? timeLog;
      } catch (e) {
        // A dispatch-count refusal can end a retry after a clean 429. Other admission refusals do not report it.
        const clean = e instanceof AdmissionRefusal ? e.status === "attempts" && confirmed !== null
          : e instanceof RetryLater || (!(e instanceof SettleFailure) && await settleOpen().catch(() => false));
        if (clean) reportRateLimit();
        if (!captureOnly) {
          if (e instanceof AdmissionRefusal) {
            await store.pause(ref, token, e.status);
            monitorProduct("scan.marking_deferred", { photoId: ref.photo, status: e.status });
            return e.status;
          }
          if (clean) {
            try {
              const deferred = await store.defer(ref, token);
              if (deferred !== "terminal") monitorProduct("scan.marking_deferred", { photoId: ref.photo, status: deferred });
              return deferred;
            } catch { monitorProduct("scan.recovery_failed", { photoId: ref.photo, step: "marking" }); }
          }
          monitorProduct(clean ? "scan.marking_deferred" : "scan.marking_failed", { photoId: ref.photo, status: "pending" });
          // No provider output or exception text is logged or stored.
          await store.pause(ref, token, "pending");
          return "pending";
        }
      } finally {
        // A failed settle on an optional capture must not stop marking. settleOpen records it for the retry below.
        if (captureOnly) await settleOpen().catch(() => false);
        else if (dispatch) { const open = dispatch; dispatch = null; await store.settle(open, transport!.costMicros()); }
        // One more try of a settle that threw. If it throws again the full hold stays.
        if (unsettled) {
          const { open, cost } = unsettled; unsettled = null;
          // Counts only: no dispatch, family or photo id.
          await store.settle(open, cost).catch(() => { console.error("[scan-marking] a dispatch could not be settled twice; its full hold stays"); });
        }
      }
      if (!captureOnly && options.escalate && image && observations) {
        const second = await secondLook(store, ref, token, frame, image, observations, local.map((a) => a.expected.identity.itemId), claimedAt, options.escalate, options, raster);
        observations = second.observations;
        escalation = second.escalation;
      }
    }
    observations ??= readMarkingOutput(frame, null);
    if (!await store.extract(ref, token, observations, model, escalation, timeLog)) return "terminal";
  }
  // Every answer blank (a page photographed before it was done, or the facing page of a spread): no marks, no events.
  // The reading stays in the job for the admin; the job ends as `unfinished`, and a new photo of the page replaces it.
  if (unfinishedPage(job.items, observations)) { await store.pause(ref, token, "unfinished"); return "unfinished"; }
  const at = now();
  if (!await store.apply(ref, token, observations, originalEvents(frame, observations, at), at)) return "terminal";
  await store.publish(frame.parentId, frame.childId);
  if (!await store.finish(ref, token)) return "terminal";
  // Only the lease holder that committed finish emits. A poll or finished-job retry never reaches this point.
  try {
    const marks = (await store.effective(frame.parentId, frame.childId)).filter((m) => m.expected.identity.workbookId === frame.workbookId && m.expected.identity.pageId === frame.pageId && m.expected.identity.printedRevision === frame.printedRevision);
    const view = markingPageView(marks);
    monitorProduct(view.completion.status === "complete" ? "scan.marking_complete" : "scan.marking_team_pending",
      { photoId: ref.photo, total: view.completion.total, scored: view.counts.scored, pending: view.counts.pending + view.counts.teamChecks });
  } catch { monitorProduct("scan.recovery_failed", { photoId: ref.photo, step: "marking" }); }
  return "finished";
}
/**
 * One call to the second-look model for the first read's unsure items. Never throws for a provider, admission or settle
 * failure: the first read's observations stand. Its one dispatch is settled exactly once, with the clean 429 kept as
 * evidence (#868), so a refused or rate-limited call frees its hold like any other.
 */
async function secondLook(store: MarkingStore, ref: MarkingRef, token: string, frame: MarkingFrame, image: Uint8Array, first: Observation[], firstAsked: readonly string[], claimedAt: number, makeClient: MarkingClientFactory, options: MarkingRunOptions, raster: DrawingRaster | null): Promise<{ observations: Observation[]; escalation: MarkingEscalation | null }> {
  const asked = unsureItems(first, frame, firstAsked);
  const none = { observations: first, escalation: null };
  if (!asked.length) return none;
  let dispatch: string | null = null;
  let transport: MarkingTransport | null = null;
  let tries = 0;
  const settle = async () => {
    if (!dispatch || !transport) return false;
    const open = dispatch, cost = transport.costMicros(), failure = cost === null ? transport.failure?.() ?? null : null;
    dispatch = null;
    return (await store.settle(open, cost, failure)) === true && failure !== null;
  };
  const beforeAttempt = async () => {
    // One attempt only: a client retry is refused here, before any admission.
    if (++tries > 1) throw new AdmissionRefusal("attempts");
    const admitted = await store.admit(ref, token, transport!.client.model, "escalation");
    if (typeof admitted === "string") throw new AdmissionRefusal(admitted);
    dispatch = admitted.dispatch;
  };
  // Only what is left of the run's AI budget, and of the caller's own time: too little, and the unsure items keep the
  // first read's result (they go to our team) instead of risking the lease and the first read's marks.
  const clock = options.clockMs ?? Date.now;
  const deadline = Math.min(claimedAt + MARKING_AI_BUDGET_MS, clock() + MARKING_AI_TIMEOUT_MS);
  const timeLeft = () => markingAiTimeout(Math.min(deadline - clock(), options.aiTimeLeftMs?.() ?? Infinity));
  if (timeLeft() === null) return none;
  transport = makeClient(beforeAttempt);
  if (!transport) return none;
  let failed = false, refusal: MarkingStatus | undefined;
  try {
    const prepared = await markingSecondLookRequest(frame, image, asked, store.cropReach);
    const timeout = timeLeft();
    if (timeout === null) return none;
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
    const output = await transport.client.json(prepared, signal);
    const merged = mergeSecondLook(first, readMarkingOutput(frame, output, { raster, confirmAgainst: first }), asked);
    return { observations: merged.observations, escalation: merged.decided.length ? { model: transport.client.model, prompt: MARKING_ESCALATION_PROMPT_VERSION, items: merged.decided } : null };
  } catch (error) {
    failed = true;
    if (error instanceof AdmissionRefusal) refusal = error.status;
    return none;
  } finally {
    let clean = false;
    try { clean = await settle(); }
    catch { monitorProduct("scan.recovery_failed", { photoId: ref.photo, step: "marking" }); }
    // Only the store can confirm a clean rate limit. An unconfirmed or charged failure remains an error.
    if (failed) monitorProduct(clean || refusal ? "scan.marking_deferred" : "scan.marking_failed", { photoId: ref.photo, status: refusal ?? "pending" });
  }
}
/** One effective event per eligible canonical original. Raw events remain append-only. No reading text enters this set. */
export function effectiveMarkingEvents(raw: readonly LearningEvent[], marks: readonly EffectiveMark[]): LearningEvent[] {
  const others = raw.filter((e) => e.source !== "marking");
  return [...others, ...marks.flatMap((m) => {
    const d = markingEvent(m.expected, m.observation);
    return d.publish && m.originalEvent && m.eventId ? [{ ...m.originalEvent, id: m.eventId, result: d.result,
      // A person's mark (parent or team) cannot carry an old or inferred mistake cause into the effective facts.
      mistake: m.observation.actor === "system" ? m.originalEvent.mistake : null,
      stuckStep: m.observation.actor === "system" ? m.originalEvent.stuckStep : null }] : [];
  })];
}
// Corrections replace a result at its original time; evidence_at records the edit, not new practice.
export function effectiveSkillMarks(marks: readonly EffectiveMark[]): SkillMark[] {
  // The same items as `effectiveHelpMarks`, without its flag: the skill state rule reads a blank as not right, as before.
  return effectiveHelpMarks(marks).map(({ standard, right, review, at }) => ({ standard, right, review, at }));
}
/**
 * The same marks as `effectiveSkillMarks`, each with whether the answer was blank. Only the parent dashboard's Needs help
 * rule reads it (`src/lib/needs-help.ts`): an unfinished page is not a struggling child. The skill state rule never does.
 * `dayOf` names the workbook day of an item's page (`<workbook id>:<N>` from the page's "Day N" label), for the repeated-mistake count.
 */
export function effectiveHelpMarks(marks: readonly EffectiveMark[], dayOf?: (workbookId: string, pageId: string) => string | null): HelpMark[] {
  return marks.flatMap((m) => {
    const d = markingEvent(m.expected, m.observation);
    const id = m.expected.identity;
    return d.publish && m.originalEvent && m.eventId ? [{ standard: m.originalEvent.skill.standard, right: d.result === "right", review: ["friday-5", "mixed-set", "show-what-you-know"].includes(m.expected.teaching?.part ?? ""), at: m.originalEvent.occurredAt, blank: d.result === "blank", day: dayOf?.(id.workbookId, id.pageId) ?? null }] : [];
  });
}
export { waitsForTeam };
/** What a parent sees for one item. It never asks the parent to judge an answer: the AI and our team mark. */
function itemLabel(m: EffectiveMark): string {
  const o = m.observation;
  if (o.result === "right") return "Right";
  // A two-ways Wrong caused only by a method says why.
  if (o.result === "wrong") return o.state === "scored" && (o.issue === "method-wrong" || o.issue === "method-missing") ? `Wrong. ${readingIssueText(o.issue)}` : "Wrong";
  if (o.result === "blank") return "Blank";
  if (o.state === "unscored") return "Not scored";
  if (!waitsForTeam(m)) return "Not marked yet";
  // Exactly this for every unsure answer: a clear photo the AI was unsure of is not "unreadable". Only a reading the AI
  // marked blurry or cut off adds that reason. It offers no new photo: a sent page keeps its photo, and a new photo of
  // it is refused as already scanned (scan edge sweep #4), so the team checks the answer on this one.
  return o.issue && PHOTO_ISSUES.includes(o.issue) ? `Our team is checking this answer. ${readingIssueText(o.issue)}`
    : "Our team is checking this answer.";
}
export function markingPageView(marks: readonly EffectiveMark[]) {
  marks = [...marks].sort((a, b) => a.expected.number - b.expected.number);
  const completion = pageCompletion(marks.map((m) => m.expected), marks.map((m) => m.observation));
  const counts = {
    scored: marks.filter((m) => m.observation.result !== null).length,
    unscored: marks.filter((m) => m.observation.state === "unscored").length,
    /** Items our team is checking. */
    teamChecks: marks.filter(waitsForTeam).length,
    /** Items not read yet. */
    pending: marks.filter((m) => m.observation.state === "pending" && !waitsForTeam(m)).length,
  };
  return { completion, counts, solutionsAvailable: completion.status === "complete" && counts.scored > 0, items: marks.map((m) => ({ number: m.expected.number, itemId: m.expected.identity.itemId, version: m.observation.resultVersion,
    state: m.observation.state, result: m.observation.result, readAnswerText: m.observation.readAnswerText,
    // A parent only corrects a finished mark (#715).
    canChange: (m.expected.method === "code" || m.expected.method === "parent") && m.observation.result !== null, actor: m.observation.actor, at: m.at,
    evidencePhoto: m.observation.evidence?.photoRevision ?? null, photoAvailable: false,
    label: itemLabel(m) })) };
}
