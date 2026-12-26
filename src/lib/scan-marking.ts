import { monitorProduct } from "@/lib/product-monitoring";
import { createHash } from "node:crypto";
import type { AiClient, AiJsonRequest } from "@/lib/ai-client";
import { expectedItems, firstObservation, waitsForTeam, itemKey, markingEvent, MAX_READ_TEXT, pageCompletion, PHOTO_ISSUES, readingIssueText, type ReadingIssue, type RegionReading, type ExpectedItem, type MarkResult, type Observation, type PageForObservation } from "@/lib/scan-observation";
import { answerReach } from "@/lib/scan-answer-reach";
import { acceptsClearReplacement, MAX_VERDICT_REASON, validMarkingReadings, firstLook, firstLookRequest, secondLookRequest, type MarkingReachCrop } from "@/lib/scan-marking-request";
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
import { answerIssue, mergeSecondLook, overwriteNeedsReview } from "@/lib/scan-marking-second-look";
export { mergeSecondLook } from "@/lib/scan-marking-second-look";

export const MARKING_PROMPT_VERSION = "whole-page-scalar-readings-v13";
export const MARKING_V2_PROMPT_VERSION = "whole-page-v2-readings-v4";
export const MARKING_MODEL = "openai/gpt-6.1-terra";
export const MARKING_ESCALATION_MODEL = "anthropic/claude-opus-5.5";
export const MARKING_ESCALATION_PROMPT_VERSION = `${MARKING_PROMPT_VERSION}+second-look-v2`;
export const TWO_WAYS_METHOD_MARKS = true;
export { MARKING_MAX_TOKENS } from "@/lib/scan-marking-request";
export const MARKING_MAX_DISPATCHES = 2;
export const MARKING_MAX_DEFERRALS = 3;
export const MARKING_MAX_TRANSPORT_DISPATCHES = MARKING_MAX_DISPATCHES + 2 * MARKING_MAX_DEFERRALS;
export const MARKING_RETRY_WAIT_MS = 2_000;
export const MARKING_RETRY_WAIT_CAP_MS = 10_000;
export const MARKING_CAP_MICROS = 50_000_000;
export const MARKING_ESCALATION_CAP_MICROS = 25_000_000;
export const MARKING_SHEET_CHECK_VERSION = 1;
export const markingOriginalKey = (item: ExpectedItem) => `marking:${createHash("sha256").update(itemKey(item.identity), "utf8").digest("hex")}`;
const toRead = (m: EffectiveMark) => m.expected.method === "code" && m.observation.state === "pending";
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
  ready: boolean;
  pageNumber: number;
  contentBounds?: Box;
  limitReach?: (box: Box, reach: Box) => Box;
  timeLogFields?: TimeLogVisibility;
  cropTimeBox?: MarkingReachCrop;
  questions: (PageForObservation["questions"][number] & { regions: readonly PrintedRegion[] | null })[];
  cutOff?: readonly number[];
  review?: true;
  held?: ReadonlyMap<number, "covered" | "alignment">;
}
export interface EffectiveMark {
  expected: ExpectedItem;
  observation: Observation;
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
export type MarkingStatus = "finished" | "pending" | "busy" | "terminal" | "unavailable" | "off" | "budget" | "price-unverified" | "attempts" | "unfinished";
export interface MarkingStore {
  frame(ref: MarkingRef): Promise<MarkingFrame | null>;
  claim(ref: MarkingRef, token: string, frame: MarkingFrame, items: ExpectedItem[]): Promise<MarkingJob | Exclude<MarkingStatus, "finished" | "pending" | "off" | "budget" | "price-unverified" | "attempts" | "unfinished">>;
  image(ref: MarkingRef): Promise<Uint8Array>;
  cropReach?: MarkingReachCrop;
  greyRaster?: (image: Uint8Array) => Promise<DrawingRaster | null>;
  admit(ref: MarkingRef, token: string, model: string, role?: "escalation"): Promise<{ dispatch: string } | "terminal" | "budget" | "price-unverified" | "attempts">;
  settle(dispatch: string, costMicros: number | null, failure?: MarkingFailure | null): Promise<boolean | void>;
  defer(ref: MarkingRef, token: string): Promise<"pending" | "attempts" | "terminal">;
  extract(ref: MarkingRef, token: string, observations: Observation[], model: string, escalation?: MarkingEscalation | null, timeLog?: TimeLogReading): Promise<boolean>;
  apply(ref: MarkingRef, token: string, observations: Observation[], events: NewLearningEvent[], at: string): Promise<boolean>;
  finish(ref: MarkingRef, token: string): Promise<boolean>;
  pause(ref: MarkingRef, token: string, status: MarkingStatus): Promise<void>;
  publish(parent: string, child: string): Promise<number>;
  effective(parent: string, child: string, pages?: readonly ShownPage[]): Promise<EffectiveMark[]>;
}
export interface ShownPage { workbookId: string | null; pageId: string | null; printedRevision: string | null }
export interface MarkingFailure {
  kind: ScanCleanFailure;
  retryAfterMs: number | null;
  evidence: { status: number; body: string };
}
export interface MarkingTransport {
  client: AiClient;
  costMicros(): number | null;
  failure?(): MarkingFailure | null;
}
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
export interface MarkingEscalation { model: string; prompt: string; items: string[] }
function heldIssue(frame: MarkingFrame, number: number): ReadingIssue | undefined {
  return frame.held?.get(number) ?? (frame.review ? "page-fit" : frame.cutOff?.includes(number) ? "cut-off" : undefined);
}
export function initialMarkingObservation(frame: MarkingFrame, e: ExpectedItem): Observation {
  const first = firstObservation(e, frame.photo), issue = heldIssue(frame, e.number);
  return issue ? { ...first, issue, certainty: "uncertain" } : first;
}
export function markingSecondLookRequest(frame: MarkingFrame, image: Uint8Array, itemIds: readonly string[], cropReach?: MarkingReachCrop): Promise<AiJsonRequest> {
  const local = aliases(frame, expectedItems(frame)).filter(a => a.expected.method === "code" && visibleRegion(a) && !heldIssue(frame, a.expected.number) && itemIds.includes(a.expected.identity.itemId));
  return secondLookRequest(image, local, cropReach);
}
export function unsureItems(observations: readonly Observation[], frame: MarkingFrame, asked?: readonly string[]): string[] {
  const held = new Set(expectedItems(frame).filter(e => heldIssue(frame, e.number)).map(e => e.identity.itemId));
  const cutDrawings = new Set(frame.questions.flatMap(q => q.v2?.drawing?.visible === false ? [q.v2.itemId] : []));
  return observations.filter(o => o.method === "code" && o.state === "pending" && (!asked || asked.includes(o.identity.itemId)) && !held.has(o.identity.itemId) && !cutDrawings.has(o.identity.itemId) && !rasterIssue(o.regions)).map(o => o.identity.itemId);
}
export function markingRequest(frame: MarkingFrame, image: Uint8Array): AiJsonRequest {
  const local = aliases(frame, expectedItems(frame)).filter(a => a.expected.method === "code" && visibleRegion(a) && !heldIssue(frame, a.expected.number));
  return firstLook(image, [...local, ...timeLogAliases(frame.timeLogFields, frame.limitReach)]);
}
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
  const { issue: modelIssue, correction } = answerIssue(r.state, text, r.issue, acceptsClearReplacement(a), first);
  let issue = modelIssue;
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
  const result = blank ? "blank" : value === null ? null
    : a.kind === "method" ? method === "valid" ? "right" : method === "invalid" ? "wrong" : null
    : a.kind === "fraction" ? fraction!.result
      : a.kind === "text" ? checkWordsReading(input, a.answer)
        : value === a.answer ? "right" : "wrong";
  return { regionId: a.regionId, text: blank ? "" : text, value: value === null ? null : String(value), certainty: certain ? "certain" : "uncertain",
    result, issue: overwrite ? "overwritten" : certain ? result === null ? a.kind === "method" ? "method-form" : "answer-form" : null : issue ?? "unreadable", ...evidence };
}
function twoWaysRegions(group: readonly Alias[], regions: readonly RegionReading[]): RegionReading[] {
  const plain = regions.map((r, n) => r.issue !== "answer-form" ? r : { ...r, issue: group[n].kind === "method" ? "method-form" as const : "answer-check" as const });
  const methods = plain.filter((_, n) => group[n].kind === "method");
  const first = group.find(a => a.kind === "method"), shape = first?.kind === "method" ? first.shape : null;
  if (methods.length !== 2 || methods.some(m => m.result !== "right") || (shape && differentStrategies(shape, methods[0].methodKind!, methods[1].methodKind!))) return plain;
  return plain.map(r => r === methods[1] ? { ...r, result: null, issue: "method-form" as const } : r);
}
function twoWaysResult(regions: readonly RegionReading[]): MarkResult | null {
  if (regions.every(r => r.result === "blank")) return "blank";
  if (regions.some(r => r.result === "wrong" && r.certainty === "certain")) return "wrong";
  if (regions.some(r => r.certainty !== "certain" || r.result == null)) return null;
  return regions.some(r => r.result === "blank") ? "wrong" : "right";
}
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
class RetryLater extends Error {}
class SettleFailure extends Error {}
export const MARKING_AI_TIMEOUT_MS = 120_000;
export const MARKING_AI_BUDGET_MS = 150_000;
export const MARKING_MIN_AI_MS = 20_000;
export function markingAiTimeout(leftMs: number | null): number | null {
  if (leftMs === null) return MARKING_AI_TIMEOUT_MS;
  return leftMs >= MARKING_MIN_AI_MS ? Math.min(MARKING_AI_TIMEOUT_MS, Math.floor(leftMs)) : null;
}
export function markingRetryWait(retryAfterMs: number | null, leftMs: number): number | null {
  const wait = Math.max(0, Math.ceil(retryAfterMs ?? MARKING_RETRY_WAIT_MS));
  return wait <= MARKING_RETRY_WAIT_CAP_MS && leftMs - wait >= MARKING_MIN_AI_MS ? wait : null;
}
export interface MarkingRunOptions {
  aiTimeLeftMs?: () => number;
  onRateLimit?: (retryAfterMs: number | null) => void;
  signal?: AbortSignal;
  clockMs?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  escalate?: MarkingClientFactory;
}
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
    let timeLog = !frame.review && frame.timeLogFields
      ? readTimeLogCapture({ start: null, finish: null }) : undefined;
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
      let callSignal: AbortSignal = options.signal ?? new AbortController().signal;
      let confirmed: MarkingFailure | null = null;
      let unsettled: { open: string; cost: number | null } | null = null;
      const reportRateLimit = () => { if (confirmed) options.onRateLimit?.(confirmed.retryAfterMs); };
      const aiTimeLeft = () => Math.min(claimedAt + MARKING_AI_BUDGET_MS - clockMs(), options.aiTimeLeftMs?.() ?? Infinity);
      const isCreditLimit = () => confirmed?.kind === "credit-limit";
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
          const wait = markingRetryWait(confirmed!.retryAfterMs, deadline - clockMs());
          if (wait === null || callSignal.aborted) throw new RetryLater();
          if (wait > 0) await sleep(wait, callSignal);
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
        const timeout = markingAiTimeout(aiTimeLeft());
        if (timeout === null) { if (captureOnly) throw new RetryLater(); await store.pause(ref, token, "pending"); return "pending"; }
        deadline = clockMs() + timeout;
        const prepared = await firstLookRequest(image, [...local, ...captures], store.cropReach, frame.cropTimeBox);
        if (!prepared) throw new RetryLater();
        const remaining = markingAiTimeout(Math.min(deadline - clockMs(), aiTimeLeft()));
        if (remaining === null) { if (captureOnly) throw new RetryLater(); await store.pause(ref, token, "pending"); return "pending"; }
        deadline = clockMs() + remaining;
        callSignal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(remaining)]) : AbortSignal.timeout(remaining);
        const output = await transport.client.json(prepared, callSignal);
        if (local.some(a => a.kind === "drawing")) raster = (await store.greyRaster?.(image)) ?? null;
        observations = readMarkingOutput(frame, captureOnly ? null : output, { raster });
        timeLog = readTimeLog(output, captures) ?? timeLog;
      } catch (e) {
        const clean = e instanceof AdmissionRefusal ? e.status === "attempts" && confirmed !== null
          : e instanceof RetryLater || (!(e instanceof SettleFailure) && await settleOpen().catch(() => false));
        if (clean) reportRateLimit();
        if (!captureOnly) {
          if (e instanceof AdmissionRefusal) {
            await store.pause(ref, token, e.status);
            monitorProduct("scan.marking_deferred", { photoId: ref.photo, status: e.status });
            return e.status;
          }
          if (clean && !isCreditLimit()) {
            try {
              const deferred = await store.defer(ref, token);
              if (deferred !== "terminal") monitorProduct("scan.marking_deferred", { photoId: ref.photo, status: deferred });
              return deferred;
            } catch { monitorProduct("scan.recovery_failed", { photoId: ref.photo, step: "marking" }); }
          }
          monitorProduct(clean ? "scan.marking_deferred" : "scan.marking_failed", { photoId: ref.photo, status: "pending" });
          await store.pause(ref, token, "pending");
          return "pending";
        }
      } finally {
        if (captureOnly) await settleOpen().catch(() => false);
        else if (dispatch) {
          const open = dispatch, cost = transport!.costMicros(); dispatch = null;
          await store.settle(open, cost).catch(() => { unsettled = { open, cost }; });
        }
        if (unsettled) {
          const { open, cost } = unsettled; unsettled = null;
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
    const read = observations;
    const extract = () => store.extract(ref, token, read, model, escalation, timeLog);
    if (!await extract().catch(extract)) return "terminal";
  }
  if (unfinishedPage(job.items, observations)) { await store.pause(ref, token, "unfinished"); return "unfinished"; }
  const at = now();
  if (!await store.apply(ref, token, observations, originalEvents(frame, observations, at), at)) return "terminal";
  await store.publish(frame.parentId, frame.childId);
  if (!await store.finish(ref, token)) return "terminal";
  try {
    const marks = (await store.effective(frame.parentId, frame.childId, [frame])).filter((m) => m.expected.identity.workbookId === frame.workbookId && m.expected.identity.pageId === frame.pageId && m.expected.identity.printedRevision === frame.printedRevision);
    const view = markingPageView(marks);
    monitorProduct(view.completion.status === "complete" ? "scan.marking_complete" : "scan.marking_team_pending",
      { photoId: ref.photo, total: view.completion.total, scored: view.counts.scored, pending: view.counts.pending + view.counts.teamChecks });
  } catch { monitorProduct("scan.recovery_failed", { photoId: ref.photo, step: "marking" }); }
  return "finished";
}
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
    const clean = (await store.settle(open, cost, failure)) === true && failure !== null;
    if (clean && failure.kind === "credit-limit") options.onRateLimit?.(failure.retryAfterMs);
    return clean;
  };
  const beforeAttempt = async () => {
    if (++tries > 1) throw new AdmissionRefusal("attempts");
    const admitted = await store.admit(ref, token, transport!.client.model, "escalation");
    if (typeof admitted === "string") throw new AdmissionRefusal(admitted);
    dispatch = admitted.dispatch;
  };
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
    if (failed) monitorProduct(clean || refusal ? "scan.marking_deferred" : "scan.marking_failed", { photoId: ref.photo, status: refusal ?? "pending" });
  }
}
export function effectiveMarkingEvents(raw: readonly LearningEvent[], marks: readonly EffectiveMark[]): LearningEvent[] {
  const others = raw.filter((e) => e.source !== "marking");
  return [...others, ...marks.flatMap((m) => {
    const d = markingEvent(m.expected, m.observation);
    return d.publish && m.originalEvent && m.eventId ? [{ ...m.originalEvent, id: m.eventId, result: d.result,
      mistake: m.observation.actor === "system" ? m.originalEvent.mistake : null,
      stuckStep: m.observation.actor === "system" ? m.originalEvent.stuckStep : null }] : [];
  })];
}
export function effectiveSkillMarks(marks: readonly EffectiveMark[]): SkillMark[] {
  return effectiveHelpMarks(marks).map(({ standard, right, review, at }) => ({ standard, right, review, at }));
}
export function effectiveHelpMarks(marks: readonly EffectiveMark[], dayOf?: (workbookId: string, pageId: string) => string | null): HelpMark[] {
  return marks.flatMap((m) => {
    const d = markingEvent(m.expected, m.observation);
    const id = m.expected.identity;
    return d.publish && m.originalEvent && m.eventId ? [{ standard: m.originalEvent.skill.standard, right: d.result === "right", review: ["friday-5", "mixed-set", "show-what-you-know"].includes(m.expected.teaching?.part ?? ""), at: m.originalEvent.occurredAt, blank: d.result === "blank", day: dayOf?.(id.workbookId, id.pageId) ?? null }] : [];
  });
}
export { waitsForTeam };
function itemLabel(m: EffectiveMark): string {
  const o = m.observation;
  if (o.result === "right") return "Right";
  if (o.result === "wrong") return o.state === "scored" && (o.issue === "method-wrong" || o.issue === "method-missing") ? `Wrong. ${readingIssueText(o.issue)}` : "Wrong";
  if (o.result === "blank") return "Blank";
  if (o.state === "unscored") return "Not scored";
  if (!waitsForTeam(m)) return "Not marked yet";
  return o.issue && PHOTO_ISSUES.includes(o.issue) ? `Our team is checking this answer. ${readingIssueText(o.issue)}`
    : "Our team is checking this answer.";
}
export function markingPageView(marks: readonly EffectiveMark[]) {
  marks = [...marks].sort((a, b) => a.expected.number - b.expected.number);
  const completion = pageCompletion(marks.map((m) => m.expected), marks.map((m) => m.observation));
  const counts = {
    scored: marks.filter((m) => m.observation.result !== null).length,
    unscored: marks.filter((m) => m.observation.state === "unscored").length,
    teamChecks: marks.filter(waitsForTeam).length,
    pending: marks.filter((m) => m.observation.state === "pending" && !waitsForTeam(m)).length,
  };
  return { completion, counts, solutionsAvailable: completion.status === "complete" && counts.scored > 0, items: marks.map((m) => ({ number: m.expected.number, itemId: m.expected.identity.itemId, version: m.observation.resultVersion,
    state: m.observation.state, result: m.observation.result, readAnswerText: m.observation.readAnswerText,
    canChange: (m.expected.method === "code" || m.expected.method === "parent") && m.observation.result !== null, actor: m.observation.actor, at: m.at,
    evidencePhoto: m.observation.evidence?.photoRevision ?? null, photoAvailable: false,
    label: itemLabel(m) })) };
}
