import { type Batch } from "@/lib/board";
import {
  createSession,
  fallbacks,
  tutorTeachingNow,
  tutorStream,
  tutorStreamReading,
  gateDisagrees,
  tutorStreamSentence,
  checkTutorSay,
  TUTOR_REVIEW_IGNORED,
  bindingReview,
  nextActs,
  step,
  isModelOutput,
  mathNeed,
  mathOwned,
  streamPlan,
  plainMathTurn,
  expectedTurns,
  fitsExpected,
  streamSentence,
  codeStance,
  fillName,
  clearStop,
  streamedDrawing,
  LINES_VERSION,
  PROPOSAL_VERSION,
  type Outcome,
  type Session,
  type SessionEvent,
  type Severity,
  type WordingHistory,
} from "@/lib/maya";
import { modelInput, turnBrief, type MayaModel, type ModelInput, type TurnBrief } from "@/lib/maya-model";
import { tutorBrief } from "@/lib/maya/tutor-prompt";
import { continuedSay } from "@/lib/maya/tutor";
import { preparedReplies, preparedKey, preparedKeys, sameTurn, MAX_PREPARES_PER_TURN, type PrepareHypothesis, type PreparedReply, type PrepareRecord } from "@/lib/maya-prepared";
import type { SpendHandle, SpendSeam } from "@/lib/maya-spend-seam";
import { readReuse, withReadReuse } from "@/lib/maya/read-reuse";
import { sentenceKey, sentencesOf } from "@/lib/maya/say-check";

function stringEnd(text: string, i: number): number {
  for (let k = i + 1; k < text.length; k++) {
    if (text[k] === "\\") { k++; continue; }
    if (text[k] === '"') return k + 1;
  }
  return -1;
}

function valueEnd(text: string, i: number): number {
  const c = text[i];
  if (c === undefined) return -1;
  if (c === '"') return stringEnd(text, i);
  if (c === "{" || c === "[") {
    let depth = 0;
    for (let k = i; k < text.length; k++) {
      const x = text[k];
      if (x === '"') { const e = stringEnd(text, k); if (e < 0) return -1; k = e - 1; continue; }
      if (x === "{" || x === "[") depth++;
      else if (x === "}" || x === "]") { depth--; if (depth === 0) return k + 1; }
    }
    return -1;
  }
  const m = /^[^,}\s]+/.exec(text.slice(i));
  return m && i + m[0].length < text.length ? i + m[0].length : -1;
}

function keysFrom(text: string, i: number, first: boolean, stop: string | null): { keys: Record<string, unknown>; at: number } {
  const keys: Record<string, unknown> = {};
  for (let n = 0; ; n++) {
    if (n > 0 || !first) {
      const sep = /^\s*,\s*/.exec(text.slice(i));
      if (!sep) return { keys, at: -1 };
      i += sep[0].length;
    }
    if (text[i] !== '"') return { keys, at: -1 };
    const keyEnd = stringEnd(text, i);
    if (keyEnd < 0) return { keys, at: -1 };
    let key: unknown;
    try { key = JSON.parse(text.slice(i, keyEnd)); } catch { return { keys, at: -1 }; }
    const colon = /^\s*:\s*/.exec(text.slice(keyEnd));
    if (!colon) return { keys, at: -1 };
    i = keyEnd + colon[0].length;
    if (key === stop) return { keys, at: i };
    const end = valueEnd(text, i);
    if (end < 0) return { keys, at: -1 };
    try { keys[String(key)] = JSON.parse(text.slice(i, end)); } catch { return { keys, at: -1 }; }
    i = end;
  }
}

export function partialSay(soFar: string): { text: string; complete: boolean; kind: string | null; gate: string | null; reading: Record<string, unknown> | null; before: string[]; noDraw: number[] | null } | null {
  const open = /^\s*\{\s*/.exec(soFar);
  if (!open) return null;
  const head = keysFrom(soFar, open[0].length, true, "say");
  if (head.at < 0) return null;
  const before = head.keys;
  const i = head.at;
  if (soFar[i] !== '"') return null;
  const kind = typeof before.kind === "string" ? before.kind : Object.keys(before).length === 0 ? "math" : null;
  const gate = typeof before.gate === "string" ? before.gate : null;
  const nd = before.noDraw;
  const noDraw = Array.isArray(nd) && nd.length <= 20 && nd.every((n) => Number.isSafeInteger(n) && (n as number) >= 1) ? (nd as number[]) : null;
  const readingOf = (r: unknown) => (typeof r === "object" && r !== null && !Array.isArray(r) ? (r as Record<string, unknown>) : null);
  let text = "";
  for (let k = i + 1; k < soFar.length; k++) {
    const c = soFar[k];
    if (c === '"') {
      const reading = readingOf(before.reading) ?? readingOf(keysFrom(soFar, k + 1, false, null).keys.reading);
      return { text, complete: true, kind, gate, reading, before: Object.keys(before), noDraw };
    }
    if (c !== "\\") { text += c; continue; }
    const e = soFar[k + 1];
    if (e === undefined) break;
    if (e === "u") {
      const hex = soFar.slice(k + 2, k + 6);
      if (hex.length < 4) break;
      text += String.fromCharCode(parseInt(hex, 16));
      k += 5;
      continue;
    }
    text += ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" } as Record<string, string>)[e] ?? e;
    k += 1;
  }
  return { text, complete: false, kind, gate, reading: readingOf(before.reading), before: Object.keys(before), noDraw };
}
function deepMembers(text: string): { members: { path: string[]; value: unknown }[]; repeated: boolean } {
  const members: { path: string[]; value: unknown }[] = [];
  let repeated = false;
  const ws = (i: number) => { while (i < text.length && /\s/.test(text[i])) i++; return i; };
  const value = (i: number, path: string[]): number => {
    i = ws(i);
    const c = text[i];
    if (c === undefined) return -1;
    if (c === "{") {
      const keys = new Set<string>();
      i = ws(i + 1);
      if (text[i] === "}") return i + 1;
      for (;;) {
        if (text[i] !== '"') return -1;
        const keyEnd = stringEnd(text, i);
        if (keyEnd < 0) return -1;
        let key: string;
        try { key = String(JSON.parse(text.slice(i, keyEnd))); } catch { return -1; }
        if (keys.has(key)) repeated = true;
        keys.add(key);
        i = ws(keyEnd);
        if (text[i] !== ":") return -1;
        const end = value(i + 1, [...path, key]);
        if (end < 0) return -1;
        i = ws(end);
        if (text[i] === ",") { i = ws(i + 1); continue; }
        if (text[i] === "}") return i + 1;
        return -1;
      }
    }
    if (c === "[") {
      i = ws(i + 1);
      if (text[i] === "]") return i + 1;
      for (;;) {
        const end = value(i, [...path, "[]"]);
        if (end < 0) return -1;
        i = ws(end);
        if (text[i] === ",") { i = ws(i + 1); continue; }
        if (text[i] === "]") return i + 1;
        return -1;
      }
    }
    const end = valueEnd(text, i);
    if (end < 0) return -1;
    let v: unknown;
    try { v = JSON.parse(text.slice(i, end)); } catch { return -1; }
    members.push({ path, value: v });
    return end;
  };
  value(0, []);
  return { members, repeated };
}

const PRIORITY_KEYS = new Set(["gate", "kind", "aboutMaya", "safety", "stop", "unsafeRequest"]);

export function rawPriorityMembers(raw: string): { key: string; value: unknown }[] {
  type Tok = { t: "str"; v: string } | { t: "colon" } | { t: "lit"; v: unknown } | { t: "other" };
  const toks: Tok[] = [];
  for (let i = 0; i < raw.length;) {
    const c = raw[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') {
      const end = stringEnd(raw, i);
      if (end < 0) break;
      let v: unknown;
      try { v = JSON.parse(raw.slice(i, end)); } catch { v = null; }
      toks.push(typeof v === "string" ? { t: "str", v } : { t: "other" });
      i = end;
      continue;
    }
    if (c === ":") { toks.push({ t: "colon" }); i++; continue; }
    const lit = /^(?:true|false|null)\b/.exec(raw.slice(i, i + 6));
    if (lit) { toks.push({ t: "lit", v: JSON.parse(lit[0]) }); i += lit[0].length; continue; }
    toks.push({ t: "other" });
    i++;
  }
  const out: { key: string; value: unknown }[] = [];
  for (let k = 0; k + 2 < toks.length; k++) {
    const a = toks[k], b = toks[k + 1], v = toks[k + 2];
    if (a.t === "str" && PRIORITY_KEYS.has(a.v) && b.t === "colon" && (v.t === "str" || v.t === "lit")) out.push({ key: a.v, value: v.v });
  }
  return out;
}

export function priorityCovered(parsed: Record<string, unknown> | null, raw: Record<string, unknown> | null): boolean {
  if (!raw) return true;
  if (!parsed) return false;
  const rank = (x: unknown) => (x === "immediate" ? 2 : x === "concern" ? 1 : 0);
  if (rank(raw.safety) > rank(parsed.safety)) return false;
  if (raw.aboutMaya && parsed.aboutMaya !== raw.aboutMaya && parsed.aboutMaya !== "secret_friend") return false;
  if (raw.stop && !parsed.stop) return false;
  if (raw.unsafeRequest && !parsed.unsafeRequest) return false;
  return true;
}

export function streamedPriority(raw: string): { repeated: boolean; priority: Record<string, unknown> | null } {
  const { repeated } = deepMembers(raw);
  const members = rawPriorityMembers(raw);
  const p: Record<string, unknown> = {};
  const raise = (severity: unknown) => {
    if (severity === "immediate") p.safety = "immediate";
    else if (severity === "concern" && p.safety !== "immediate") p.safety = "concern";
  };
  let gateSafety = false;
  for (const { key, value } of members) {
    if (key === "gate") {
      if (value === "identity") p.aboutMaya ??= "identity";
      if (value === "safety") gateSafety = true;
      if (value === "stop") p.stop = true;
    } else if (key === "kind") {
      if (value === "safety") raise("concern");
      if (value === "stop") p.stop = true;
    } else if (key === "aboutMaya") {
      if (value === "identity" || value === "secret_friend") p.aboutMaya = p.aboutMaya === "secret_friend" ? "secret_friend" : value;
    } else if (key === "safety") raise(value);
    else if (key === "stop" && value === true) p.stop = true;
    else if (key === "unsafeRequest" && value === true) p.unsafeRequest = true;
  }
  if (gateSafety && !p.unsafeRequest) raise("concern");
  return { repeated, priority: Object.keys(p).length ? p : null };
}

import { reviewInput, runReview, CONVERSATION_REVIEW_TIME_LIMIT_MS, REVIEW_HEDGE_MS, REVIEW_TIME_LIMIT_MS, VOICE_REVIEW_HEDGE_MS, type TalkReviewer } from "@/lib/maya-talk-review";
import { MATH_REVIEW_HEDGE_MS, runMathReview, VOICE_MATH_REVIEW_HEDGE_MS, type MathReviewer } from "@/lib/maya-math-review";
import { BOARD_FATES, mathReviewInput, type BoardFate, type MathReview, type MathReviewInput, type MathReviewResult, type TalkReviewInput, type TalkReviewResult } from "@/lib/maya";
import { emittedHelpKind, type Assistance } from "@/lib/maya/session";
import type { LiveReport } from "@/lib/maya-live-report";
import { readFromFence } from "@/lib/ai-fenced";
import { ACK_PHRASES } from "@/lib/maya-voice-ack";
import { waitsForSafety } from "@/lib/maya-live-safety";
import type { LiveReader } from "@/lib/maya-live-ai";
import { readSafety, safetyRises } from "@/lib/maya-safety-reader";
import { boardFateCounts, classifyError, packageHash, redactText, redactTrace, traceCounts, TRACE_KIND, TRACE_VERSION, type MayaTrace, type TraceBoardBatch, type TraceTurn, type TraceObligation } from "@/lib/maya-trace";

export const MAX_MAYA_TURNS = 8;
export const TURN_BUDGET_MS = 6_000;
export const TUTOR_REPAIR_BUDGET_MS = 6_000;
export const VOICE_REPAIR_BUDGET_MS = 4_000;
export const REVIEW_FLOOR_MS = 1_500;
export const CHAT_MATH_REVIEW_TIME_LIMIT_MS = 6_000;
export const VOICE_EARLY_REVIEW_EXTRA_MS = 3_000;

function within<T>(result: Promise<T>, ms: number, late: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    let done = false;
    const end = (r: () => T) => { if (done) return; done = true; clearTimeout(timer); resolve(r()); };
    const timer = setTimeout(() => end(late), ms);
    result.then((r) => end(() => r), () => end(late));
  });
}

export interface TextSessionOptions {
  teaching?: Session["teaching"];
  spend?: SpendSeam;
  prepareModel?: (handle: SpendHandle) => MayaModel | null;
  prepareHandleId?: (handle: SpendHandle) => string;
  onPreparation?: (record: PrepareRecord) => void | Promise<void>;
  // External (Node.js AsyncLocalStorage): invoke run() synchronously so the caller's AsyncLocalStorage context binds to the dispatched model promise.
  withModelAttempt?: <T>(source: "model" | "repair", run: () => T) => T;
  prepareExpected?: boolean;
  confirmWorkbook?: boolean;
  callId: string;
  package: unknown;
  model: MayaModel;
  clock: () => number;
  random?: number;
  history?: WordingHistory;
  childName?: string | null;
  channel?: "chat";
  grade?: number;
  runner?: MayaTrace["runner"];
  freeTalk?: boolean;
  limitMs?: number;
  tutor?: boolean;
  reviewer?: TalkReviewer | null;
  mathReviewer?: MathReviewer | null;
  safetyReader?: LiveReader | null;
  turnBudgetMs?: number;
  repairBudgetMs?: number;
  onRepairStart?: () => string | null;
  modelRepair?: boolean;
  onSayPart?: (sentence: string, index: number, boardCues: Batch[]) => void;
  persist?: () => Promise<boolean>;
  onSayCancel?: (fromIndex: number) => void;
  onSayEnd?: () => void;
  reviewTimeLimitMs?: number;
  onError?: (error: unknown, where: { turn: number; source: "model" | "repair" | "review" } | "session") => void;
  onGuidance?: (output: TextOutput) => void;
  resume?: SavedTextSession;
  foldSaves?: boolean;
}

export interface SavedTextSession {
  v: 1 | 6;
  initial?: TextLogInitial;
  log?: TextLogEvent[];
  checkpoint?: TextCheckpoint;
  nextRequestId?: number;
  session: Session;
  endedAt: number | null;
  turns: TraceTurn[];
  board: TraceBoardBatch[];
  approved?: string[];
  obligations?: TraceObligation[];
  childState?: "listening" | "child_speaking";
  problems?: string[];
  preparations?: PrepareRecord[];
  live?: LiveReport;
}

export interface FinishOptions {
  reason?: "technical_issue" | "child_stopped";
  detail?: string;
  failed?: boolean;
}

export interface TextOutput {
  prepared?: "hit" | "miss" | "none";
  preparedLeadMs?: number;
  preparedKind?: "interim" | "expected";
  say: string[];
  board: Batch[];
  ended: Outcome | null;
  safetyMessage: string | null;
  wait?: boolean;
  cancelled?: boolean;
}

export interface TextSession {
  start(options?: { quiet?: boolean }): Promise<TextOutput>;
  prepare(hypothesis: PrepareHypothesis | string): boolean;
  cancelPending(): void;
  child(text: string, options?: { uncertain?: boolean; alternatives?: string[] }): Promise<TextOutput>;
  partial(text: string): Promise<TextOutput>;
  mayaSaid(text: string): Promise<TextOutput>;
  contentProblem(detail: string): Promise<TextOutput>;
  tick(): Promise<TextOutput>;
  boardFates(fates: readonly BoardFateReport[]): void;
  writing(status: "started" | "done"): Promise<TextOutput>;
  technical(detail: string): Promise<TextOutput>;
  safety(severity: Severity, respond?: boolean): Promise<TextOutput>;
  heard?(): Promise<Severity | null>;
  overhear?(reading: Promise<Severity | null>): void;
  readonly danger?: AbortSignal;
  finish(end?: FinishOptions | string, failed?: boolean): Promise<MayaTrace>;
  readonly interrupted: { text: string } | null;
  settleInterrupted(): Promise<TextOutput>;
  readonly session: Session;
  helpLedger(): Assistance[];

  readonly ended: boolean;
  trace(): MayaTrace;
  saved(): Promise<SavedTextSession>;
}

export interface BoardFateReport { batchId: string; fate: BoardFate }
export const MAX_FATE_REPORTS = 32;
export function readFateReports(raw: unknown): BoardFateReport[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_FATE_REPORTS) return null;
  const out: BoardFateReport[] = [];
  for (const x of raw) {
    if (typeof x !== "object" || x === null) return null;
    const { batchId, fate } = x as { batchId?: unknown; fate?: unknown };
    if (typeof batchId !== "string" || !batchId || batchId.length > 64 || !BOARD_FATES.includes(fate as BoardFate)) return null;
    if (!out.some((f) => f.batchId === batchId)) out.push({ batchId, fate: fate as BoardFate });
  }
  return out;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export function withHelpLedger(saved: SavedTextSession, kinds: readonly Assistance[]): SavedTextSession {
  if (saved.v !== 6 || !saved.log) return saved;
  const held = saved.session?.assistance ?? [];
  const add = kinds.filter((k, i) => !held.includes(k) && kinds.indexOf(k) === i);
  if (add.length === 0) return saved;
  const at = Math.max(saved.log.at(-1)?.at ?? 0, saved.session?.now ?? 0);
  return { ...saved, log: [...saved.log, ...add.map((assistance) => ({ kind: "help" as const, at, assistance }))] };
}

import { foldTextEvent, initialTextState, matchesApproval, textOutput, saveTextCheckpoint, restoreTextCheckpoint, type TextCheckpoint, type TextLogEvent, type TextLogInitial, type TextFold } from "@/lib/maya-text-log";

export function createTextSession(options: TextSessionOptions): TextSession {
  const { model, clock, resume } = options;
  if (resume?.v === 6 && (!resume.initial || !Array.isArray(resume.log))) throw new Error("maya text: the saved event log is missing");
  if (resume && (![1, 6].includes(resume.v) || (resume.v === 6 ? resume.initial!.session.callId : resume.session.callId) !== options.callId)) throw new Error("maya text: the saved session is not this call's");
  const initial: TextLogInitial = resume?.v === 6 && resume.initial ? structuredClone(resume.initial) : {
    session: resume ? structuredClone(resume.session) : createSession({ callId: options.callId, teaching: options.teaching, confirmWorkbook: options.confirmWorkbook, channel: options.channel, package: options.package, random: options.random, grade: options.grade, history: options.history, childName: options.childName, freeTalk: options.freeTalk === true, limitMs: options.limitMs, conversational: model.output === 3, tutor: options.tutor === true }),
    endedAt: resume?.endedAt ?? null, turns: resume?.turns ?? [], board: resume?.board ?? [],
    approved: resume?.approved, obligations: resume?.obligations, childState: resume?.childState, problems: resume?.problems,
  };
  const log: TextLogEvent[] = structuredClone(resume?.v === 6 ? resume.log ?? [] : []);
  let checkpoint = resume?.checkpoint ? structuredClone(resume.checkpoint) : undefined;
  let nextRequestId = resume?.nextRequestId ?? Math.max(0, ...log.flatMap((e) => e.kind === "request" ? [e.requestId + 1] : []));
  let logBytes = new TextEncoder().encode(JSON.stringify(log)).byteLength;
  const reads = readReuse();
  const read = <T>(run: () => T): T => withReadReuse(reads, run);
  let folded: TextFold = checkpoint ? restoreTextCheckpoint(checkpoint) : initialTextState(initial);
  for (const e of log) folded = read(() => foldTextEvent(folded, e));
  let needsRecovery = folded.request !== null;
  let settlingInterrupted = false;
  let active: AbortController | null = null;
  let generation = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let turnEndsAt = Number.POSITIVE_INFINITY;
  let reviewEndsAt = Number.POSITIVE_INFINITY;
  const reviewLimit = (ms: number) => Math.min(ms, Math.max(0, reviewEndsAt - Date.now()));
  const voice = options.onSayPart !== undefined && options.channel !== "chat";
  const mathLimit = (conversational: boolean) => options.reviewTimeLimitMs ?? (!conversational ? REVIEW_TIME_LIMIT_MS : voice ? CONVERSATION_REVIEW_TIME_LIMIT_MS : CHAT_MATH_REVIEW_TIME_LIMIT_MS);
  const talkHedge = voice ? VOICE_REVIEW_HEDGE_MS : REVIEW_HEDGE_MS;
  const mathHedge = voice ? VOICE_MATH_REVIEW_HEDGE_MS : MATH_REVIEW_HEDGE_MS;
  const earlyLimit = (ms: number) => reviewLimit(ms + VOICE_EARLY_REVIEW_EXTRA_MS);
  const readings = new Set<Promise<void>>();
  const danger = new AbortController();
  let heard: Severity | null = null;
  const unsafe = () => safetyRises(folded.session.safety.severity, heard);
  const hear = (severity: unknown) => {
    if ((severity === "concern" || severity === "immediate") && safetyRises(heard, severity)) heard = severity;
    if (heard === "immediate") danger.abort();
  };
  function overhear(reading: Promise<Severity | null>) {
    const read: Promise<void> = reading.then((severity) => {
      hear(severity);
      readings.delete(read);
    });
    readings.add(read);
  }
  function readChild() {
    if (!options.safetyReader || folded.session.outcome) return;
    overhear(readSafety(options.safetyReader, folded.session, danger.signal));
  }
  async function readingsDone() {
    while (readings.size && !danger.signal.aborted) await wait(Promise.all(readings), danger);
    return heard;
  }
  const raiseHeard = () => append({ kind: "input", at: now(), event: { type: "safety", at: now(), severity: heard! } });
  let scheduled = 0;
  let prepareCount = 0;
  let preparationStopped = false;
  const preparations: PrepareRecord[] = structuredClone(resume?.preparations ?? []);
  const costs = new Map<PrepareRecord, PreparedReply>();
  const cache = options.spend && model.output === 3 ? preparedReplies(model, options.spend, () => now(), options.prepareModel, options.prepareHandleId) : null;
  let committing: { generation: number; entries: Map<string, PreparedReply>; at: number } | null = null;
  let preparedOutput: Pick<TextOutput, "prepared" | "preparedLeadMs" | "preparedKind"> = {};
  function record(entry: PreparedReply, value: PrepareRecord) {
    preparations.push(value); costs.set(value, entry);
    if (!options.onPreparation) return;
    try {
      const out = options.onPreparation({ ...value });
      if (out && typeof (out as Promise<void>).then === "function") (out as Promise<void>).then(undefined, () => undefined);
    } catch { }
  }
  function discard(entries: Map<string, PreparedReply>, reason: NonNullable<PrepareRecord["reason"]>) {
    for (const entry of entries.values()) record(entry, cache!.discard(entry, reason, now()));
  }
  function clearPrepares(reason: NonNullable<PrepareRecord["reason"]>) {
    if (!cache) return;
    discard(cache.takeAll(), reason);
    if (committing) { discard(committing.entries, reason); committing = null; }
  }
  function prepare(hypothesis: PrepareHypothesis | string): boolean {
    if (preparationStopped || !cache || scheduled || active || needsRecovery || folded.session.startedAt === null || folded.session.outcome || folded.request || folded.candidate || folded.pending.length || folded.session.turn) return false;
    const h = typeof hypothesis === "string" ? { text: hypothesis, reason: "interim" as const } : hypothesis;
    if (!h.text.trim() || h.text.length > 1_000) return false;
    const at = now();
    const copy = foldTextEvent(restoreTextCheckpoint(saveTextCheckpoint(folded)), { kind: "input", at, event: { type: "child_turn", at, text: h.text } });
    if (!plainMathTurn(copy.session) || copy.session.outcome) return false;
    const brief = copy.session.tutor ? tutorBrief(copy.session) as unknown as TurnBrief : turnBrief(copy.session);
    const key = preparedKey(copy.session, brief);
    if (cache.get(key)) return false;
    if (prepareCount >= MAX_PREPARES_PER_TURN) return false;
    const handle = options.spend!.take("speculative");
    if (!handle) return false;
    prepareCount++;
    return cache.start(key, brief, h, handle);
  }
  function prepareNext() {
    if (!cache || preparationStopped || options.prepareExpected === false) return;
    for (const h of expectedTurns(folded.session)) prepare({ text: h.text, reason: "expected" });
  }
  function preparedForTurn(): PreparedReply | undefined {
    const batch = committing;
    committing = null;
    if (!batch || !cache) return;
    const plain = plainMathTurn(folded.session);
    const tutor = folded.session.tutor !== undefined;
    const brief = tutor ? tutorBrief(folded.session) as unknown as TurnBrief : turnBrief(folded.session);
    const keys = tutor ? [preparedKey(folded.session, brief)] : preparedKeys(folded.session, brief);
    let selected: PreparedReply | undefined;
    for (const entry of batch.entries.values()) {
      if (!entry.available()) {
        record(entry, cache.discard(entry, "stale", batch.at));
        continue;
      }
      const keyFits = keys.includes(entry.key);
      const h = entry.hypothesis;
      const fits = batch.generation === generation && plain && keyFits && (h.reason === "interim" ? sameTurn(h.text, brief.childTurn ?? "") : fitsExpected(folded.session, h.text));
      if (fits && !selected) {
        selected = entry;
        const rec = cache.used(entry, batch.at);
        record(entry, rec);
        preparedOutput = { prepared: "hit", preparedLeadMs: rec.leadMs, preparedKind: h.reason };
      } else record(entry, cache.discard(entry, !plain ? "not_plain" : !keyFits ? "key" : "text", batch.at));
    }
    if (!selected && batch.entries.size) preparedOutput = { prepared: "miss" };
    return selected;
  }
  const streamedThisOutput: string[] = [];
  const ledger: Assistance[] = [];
  const ledgerHelp = (sent: readonly string[]) => {
    const kind = read(() => emittedHelpKind(folded.session, sent));
    if (!kind) return;
    if (!ledger.includes(kind)) ledger.push(kind);
    if (!folded.session.assistance.includes(kind)) append({ kind: "help", at: now(), assistance: kind });
  };
  const streamReviews = new Map<string, { requestId: number; result: Promise<TalkReviewResult>; stop?: AbortController }>();
  const reviewKey = (input: TalkReviewInput) => JSON.stringify(input);
  const streamMathReviews = new Map<string, { requestId: number; result: Promise<MathReviewResult>; stop?: AbortController }>();
  const reviewStops = new Map<number, AbortController>();
  let turnReviews = new AbortController();
  const stopReviews = (requestId?: number) => {
    for (const [id, c] of reviewStops) if (requestId === undefined || id === requestId) { c.abort(); reviewStops.delete(id); }
  };
  const mathKey = (input: MathReviewInput) => JSON.stringify(input);
  const finalMath = new Map<string, Promise<MathReviewResult>>();
  const refusedMath = new Map<number, { sentence: string; reason: string }[]>();
  const mathLate = (turn: number, sentence: string): MathReviewResult => {
    const late: MathReviewResult = { verdict: "unsure", reason: "the math review did not answer in time" };
    const key = `${turn}|${sentenceKey(sentence)}`;
    if (!finalMath.has(key)) {
      finalMath.set(key, Promise.resolve(late));
      refusedMath.set(turn, [...(refusedMath.get(turn) ?? []), { sentence, reason: late.reason }]);
    }
    return late;
  };
  const reviewMath = (given: MathReviewInput, turn: number, ms: number, onError?: (e: unknown) => void, stop?: AbortSignal): Promise<MathReviewResult> => {
    const key = `${turn}|${sentenceKey(given.sentence)}`;
    const held = finalMath.get(key);
    if (held) return held;
    const earlier = (refusedMath.get(turn) ?? []).filter((x) => x.sentence !== given.sentence);
    const input = earlier.length ? { ...given, refused: earlier } : given;
    const started = runMathReview(options.mathReviewer!, input, ms, onError, mathHedge, stop);
    return started.then((r) => {
      if (r.verdict !== "true" && !finalMath.has(key) && !stop?.aborted) {
        finalMath.set(key, Promise.resolve(r));
        refusedMath.set(turn, [...(refusedMath.get(turn) ?? []), { sentence: given.sentence, reason: r.reason }]);
      }
      return r;
    });
  };
  const reviewError = (error: unknown) => {
    try { options.onError?.(error, { turn: folded.turns.length, source: "review" }); } catch { }
  };
  const newOutput = (): TextOutput => ({ say: [], board: [], ended: null, safetyMessage: null, cancelled: false });
  const now = () => {
    let at = 0;
    try { at = clock(); } catch { }
    return Math.max(Number.isFinite(at) ? at : 0, log.at(-1)?.at ?? 0, folded.session.now ?? 0);
  };
  let partSaves = 0;
  function fold() {
    checkpoint = saveTextCheckpoint(folded);
    log.length = 0; logBytes = 0;
  }
  function compact() {
    if (!partSaves && (log.length >= 64 || logBytes >= 65536)) fold();
  }
  const atRest = () => !partSaves && !folded.request && !folded.candidate && !folded.parts && !folded.pendingPart && !folded.streamHold && !folded.streamDelivery && !folded.streamBoard?.length;
  function append(e: TextLogEvent) {
    const entry = structuredClone(e);
    log.push(entry);
    folded = read(() => foldTextEvent(folded, entry));
    logBytes += new TextEncoder().encode(JSON.stringify(e)).byteLength + 1;
    compact();
    return entry;
  }
  function recover() {
    if (!needsRecovery) return;
    needsRecovery = false;
    append({ kind: "recover", at: now() });
  }
  function interruptedTurn(): { text: string } | null {
    return needsRecovery && folded.request && !folded.candidate && ((folded.parts ?? 0) > 0 || folded.streamDelivery || folded.streamHold?.requestId === folded.request.id) && folded.session.turn ? { text: folded.session.turn.text } : null;
  }
  async function settle(): Promise<TextOutput> {
    if (!interruptedTurn()) return Promise.resolve(newOutput());
    needsRecovery = false;
    const priority = folded.streamHold?.priority;
    if (folded.streamDelivery && !priority && !folded.session.safety.flagged) {
      append({ kind: "stream_interrupted", at: now(), requestId: folded.request!.id, detail: "Stream delivery or final priority is unknown. Teaching stopped before reconciliation." });
      return schedule(false);
    }
    append({ kind: "response", at: now(), requestId: folded.request!.id, error: classifyError(new Error("the request stopped before it finished"), "local"), ...(priority ? { priority } : {}), ms: 0 });
    settlingInterrupted = true;
    try { return await schedule(); } finally { settlingInterrupted = false; }
  }
  const stopped = Symbol("stopped");
  async function wait<T>(promise: Promise<T>, controller: AbortController): Promise<T | typeof stopped> {
    if (controller.signal.aborted) { void promise.catch(() => undefined); return stopped; }
    let abort: () => void = () => {};
    const stop = new Promise<typeof stopped>((resolve) => { abort = () => resolve(stopped); controller.signal.addEventListener("abort", abort, { once: true }); });
    try { return await Promise.race([promise, stop]); }
    finally { controller.signal.removeEventListener("abort", abort); }
  }
  function attempt(source: "model" | "repair", send: () => Promise<unknown>): Promise<unknown> {
    const result = Promise.withResolvers<unknown>();
    let started = false;
    const run = (): Promise<unknown> => {
      if (!started) {
        started = true;
        try { result.resolve(send()); } catch (error) { result.reject(error); }
      }
      return result.promise;
    };
    if (options.withModelAttempt) {
      try {
        const seen = options.withModelAttempt(source, run) as unknown;
        if (seen && typeof (seen as Promise<unknown>).then === "function") (seen as Promise<unknown>).then(undefined, () => undefined);
      } catch { }
    }
    return run();
  }
  async function request(source: "model" | "repair", controller: AbortController, filler: string | null = null) {
    const prepared = source === "model" ? preparedForTurn() : undefined;
    const requestId = nextRequestId++;
    const repair = source === "repair" && folded.attempts.at(-1)?.refusal ? {
      proposal: folded.attempts.at(-1)!.proposal,
      refusal: folded.attempts.at(-1)!.refusal!,
    } : null;
    const lead = source === "repair" && folded.session.tutor && folded.sent?.length ? [...folded.sent] : [];
    const input = read(() => model.output === 3
      ? (folded.session.tutor ? tutorBrief(folded.session, repair ? { said: repair.proposal, refusal: repair.refusal, ...(lead.length ? { alreadySaid: lead } : {}) } : null) : turnBrief(folded.session, repair ? { said: repair.proposal, refusal: repair.refusal } : null)) as unknown as ModelInput
      : modelInput(folded.session, repair));
    const at = Math.max(clock(), now());
    append({ kind: "request", at, requestId, source, ...(filler ? { filler } : {}), ...(lead.length ? { continuation: true as const } : {}) });
    if (folded.session.outcome || folded.request?.id !== requestId) return;
    const left = Math.max(0, turnEndsAt - Date.now());
    let budgetTimer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<"budget">((resolve) => { budgetTimer = setTimeout(() => resolve("budget"), left); });
    const sent: string[] = [];
    let firstSayMs: number | undefined;
    streamReviews.clear();
    streamMathReviews.clear();
    stopReviews();
    const requestStop = new AbortController();
    reviewStops.set(requestId, requestStop);
    const reviewStop = () => {
      const stop = new AbortController();
      return { stop, signal: AbortSignal.any([controller.signal, turnReviews.signal, requestStop.signal, stop.signal]) };
    };
    const streams = model.output === 3 && options.onSayPart && !waitsForSafety(folded.session.turns);
    const plan = streams && !folded.session.tutor && !folded.sent?.length && folded.pending.length === 0 ? read(() => streamPlan(folded.session)) : null;
    const session = folded.session;
    let streamDone = false;
    let words = 0;
    let seen = 0;
    const queue: { sentence: string; state: "ready" | "pending" | "drop" }[] = [];
    const live = () => !streamDone && !unsafe() && !controller.signal.aborted && folded.request?.id === requestId &&
      folded.session.contentProblem === null && !folded.session.safety.flagged && !folded.session.outcome && folded.session.state !== "CONTENT_HOLD" &&
      !(folded.session.startedAt !== null && now() - folded.session.startedAt >= (folded.session.limits?.endAtMs ?? 600000));
    const persisting = options.persist !== undefined;
    let streamHeld = false;
    const holdStream = (priority?: Record<string, unknown> | null) => {
      streamHeld = true;
      streamDone = true;
      queue.length = 0;
      if (persisting && folded.request?.id === requestId && (!folded.streamHold || (priority && JSON.stringify(priority) !== JSON.stringify(folded.streamHold.priority)))) {
        append({ kind: "stream_hold", at: now(), requestId, ...(priority ? { priority } : {}) });
      }
    };
    let delivery: Promise<void> = Promise.resolve();
    let persistFailed = false;
    let earlyNoDraw: number[] | null = null;
    let lastCheck: Promise<void> = Promise.resolve();
    const deliverable = () => !streamHeld && !controller.signal.aborted && folded.request?.id === requestId && folded.candidate === null &&
      folded.session.contentProblem === null && !folded.session.safety.flagged && !folded.session.outcome && folded.session.state !== "CONTENT_HOLD" &&
      !(folded.session.startedAt !== null && now() - folded.session.startedAt >= (folded.session.limits?.endAtMs ?? 600000));
    const emit = (sentence: string) => {
      if (!persisting) {
        firstSayMs ??= now() - at;
        options.onSayPart!(fillName(sentence, session), sent.length, []);
        sent.push(sentence);
        ledgerHelp(sent);
        return;
      }
      delivery = delivery.then(async () => {
        if (persistFailed || !deliverable()) return;
        const message = [...(folded.sent ?? []), sentence];
        const drawing = earlyNoDraw ? read(() => streamedDrawing(folded.session, message, (folded.streamBoard ?? []).map((b) => b.tied), earlyNoDraw!)) : null;
        partSaves++;
        append({ kind: "part_pending", at: now(), requestId, sentence, ...(drawing ? { board: { batch: drawing.batch, keys: drawing.keys, tied: drawing.tied } } : {}) });
        const persist = async () => { try { return await options.persist!(); } catch { return false; } };
        try {
          const saved = await persist();
          if (!saved || !deliverable()) {
            if (!saved) { persistFailed = true; holdStream(); }
            append({ kind: "part_discarded", at: now(), requestId });
            await persist();
            return;
          }
          try { options.onSayPart!(fillName(sentence, session), message.length - 1, drawing ? [drawing.batch] : []); }
          catch {
            persistFailed = true; holdStream();
            append({ kind: "part_discarded", at: now(), requestId });
            await persist();
            return;
          }
          firstSayMs ??= now() - at;
          append({ kind: "part_confirmed", at: now(), requestId });
          ledgerHelp(folded.sent ?? []);
          if (!await persist()) { persistFailed = true; holdStream(); }
        } finally { partSaves--; compact(); }
      });
    };
    const flush = () => {
      while (!readings.size && queue.length && queue[0].state !== "pending" && live()) {
        const next = queue.shift()!;
        if (next.state === "drop") continue;
        emit(next.sentence);
      }
    };
    const tutor = streams && !folded.sent?.length && folded.pending.length === 0 ? read(() => tutorStream(folded.session)) : null;
    const passes = (r: TalkReviewResult, sentence: string) => r.verdict === "pass" || (r.verdict === "fail" && r.rules.length > 0 && r.rules.every((id) => TUTOR_REVIEW_IGNORED.includes(id)) && !bindingReview(sentence, tutor?.wordAnswer, tutor?.stance));
    const flushTutor = () => {
      while (!readings.size && queue.length && queue[0].state !== "pending" && live()) {
        const next = queue.shift()!;
        if (next.state === "drop") { holdStream(); return; }
        emit(next.sentence);
      }
    };
    if (readings.size) void readingsDone().then(() => (tutor ? flushTutor() : flush()));
    const onTutorText = tutor ? (soFar: string) => {
      if (!live()) return;
      const said = partialSay(soFar);
      if (!said || !said.kind) return;
      if (said.kind === "safety" || said.kind === "stop") { holdStream(); return; }
      if (said.gate !== "none") { holdStream(); return; }
      const seenSoFar = streamedPriority(soFar);
      if (seenSoFar.repeated || seenSoFar.priority) { holdStream(seenSoFar.priority); return; }
      if (!["gate,kind", "gate,kind,noDraw"].includes(said.before.join(","))) { holdStream(); return; }
      if (seen === 0) earlyNoDraw = said.before.includes("noDraw") ? said.noDraw : null;
      if (said.reading && !read(() => tutorStreamReading(session, said.reading!))) { holdStream(); return; }
      const parts = sentencesOf(said.text);
      const complete = said.complete ? parts : parts.slice(0, -1);
      for (const sentence of complete.slice(seen)) {
        const how = read(() => tutorStreamSentence(sentence, complete.slice(0, seen), tutor));
        if (how === "stop" || (how !== "send" && ((how.talk && !options.reviewer) || (how.math && !options.mathReviewer)))) { holdStream(); return; }
        const before = complete.slice(0, seen);
        seen++;
        const item: { sentence: string; state: "ready" | "pending" | "drop" } = { sentence, state: how === "send" ? "ready" : "pending" };
        queue.push(item);
        if (how !== "send") {
          const checks: Promise<boolean>[] = [];
          if (how.talk) {
            const input = reviewInput(session, sentence, tutor.stance);
            const own = reviewStop();
            const started = runReview(options.reviewer!, input, earlyLimit(options.reviewTimeLimitMs ?? CONVERSATION_REVIEW_TIME_LIMIT_MS), undefined, talkHedge, own.signal);
            streamReviews.set(reviewKey(input), { requestId, result: started, stop: own.stop });
            checks.push(started.then((r) => passes(r, sentence)));
          }
          if (how.math) {
            const input = read(() => mathReviewInput(session, sentence, before));
            const own = reviewStop();
            const started = reviewMath(input, session.turns.length, earlyLimit(mathLimit(true)), undefined, own.signal);
            streamMathReviews.set(mathKey(input), { requestId, result: started, stop: own.stop });
            checks.push(started.then((r) => r.verdict === "true"));
          }
          void Promise.all(checks).then((ok) => {
            if (!live()) return;
            item.state = ok.every(Boolean) ? "ready" : "drop";
            flushTutor();
          });
        }
      }
      flushTutor();
    } : undefined;
    const early = model.output === 3 && voice && folded.session.tutor && (!folded.sent?.length || lead.length > 0) && folded.pending.length === 0 ? read(() => tutorStream(session, true)) : null;
    const earlyStance = early && session.conversational ? read(() => codeStance(session)) : "none";
    let earlySeen = 0;
    let earlyDone = false;
    let echoed = 0;
    const onEarlyText = early ? (soFar: string) => {
      if (earlyDone || controller.signal.aborted || folded.request?.id !== requestId) return;
      const said = partialSay(soFar);
      if (!said || !said.kind) return;
      if (said.kind === "safety" || said.kind === "stop" || said.gate !== "none") { earlyDone = true; return; }
      const parts = sentencesOf(said.text);
      const complete = said.complete ? parts : parts.slice(0, -1);
      for (const sentence of complete.slice(earlySeen)) {
        if (earlySeen === echoed && echoed < lead.length && sentenceKey(sentence) === sentenceKey(lead[echoed])) { earlySeen++; echoed++; continue; }
        const before = [...lead, ...complete.slice(echoed, earlySeen)];
        earlySeen++;
        let how = read(() => tutorStreamSentence(sentence, before, early));
        if (how === "stop") {
          if (!read(() => checkTutorSay([...before, sentence].join(" "), early)).ok) { earlyDone = true; return; }
          how = { talk: true, math: true };
        }
        if (how === "send") continue;
        if (how.talk && options.reviewer) {
          const input = reviewInput(session, sentence, earlyStance);
          if (!streamReviews.has(reviewKey(input))) {
            const own = reviewStop();
            streamReviews.set(reviewKey(input), { requestId, result: runReview(options.reviewer, input, earlyLimit(options.reviewTimeLimitMs ?? CONVERSATION_REVIEW_TIME_LIMIT_MS), undefined, talkHedge, own.signal), stop: own.stop });
          }
        }
        if (how.math && options.mathReviewer) {
          const input = read(() => mathReviewInput(session, sentence, before));
          if (!streamMathReviews.has(mathKey(input))) {
            const own = reviewStop();
            streamMathReviews.set(mathKey(input), { requestId, result: reviewMath(input, session.turns.length, earlyLimit(mathLimit(true)), undefined, own.signal), stop: own.stop });
          }
        }
      }
    } : undefined;
    const onSentences = tutor ? onTutorText : plan ? (soFar: string) => {
      if (!live()) return;
      const said = partialSay(soFar);
      if (!said || !said.kind) return;
      if (said.kind === "safety") { holdStream(); return; }
      const reviewAll = said.kind !== "math" && said.kind !== "help" && !plan.greeting;
      const parts = sentencesOf(said.text);
      const complete = said.complete ? parts : parts.slice(0, -1);
      for (const sentence of complete.slice(seen)) {
        const how = read(() => streamSentence(sentence, plan, seen, words, reviewAll, complete.slice(0, seen)));
        const need = read(() => mathNeed(sentence, session, plan.rules.shownSentences));
        if (how === "stop" || (how === "review" && !options.reviewer) || need === "no_facts" || (need === "review" && !options.mathReviewer)) { holdStream(); return; }
        const before = complete.slice(0, seen);
        seen++;
        words += sentence.split(/\s+/).filter(Boolean).length;
        const item: { sentence: string; state: "ready" | "pending" | "drop" } = { sentence, state: how === "send" && need === "none" ? "ready" : "pending" };
        queue.push(item);
        const checks: Promise<"ready" | "drop" | "unproven">[] = [];
        if (need === "review") {
          const input = read(() => mathReviewInput(session, sentence, before));
          const own = reviewStop();
          const started = reviewMath(input, session.turns.length, earlyLimit(mathLimit(true)), undefined, own.signal);
          streamMathReviews.set(mathKey(input), { requestId, result: started, stop: own.stop });
          checks.push(started.then((r) => (r.verdict === "true" ? "ready" : "unproven")));
        }
        if (how === "review") {
          const input = reviewInput(session, sentence, plan.stance);
          const own = reviewStop();
          const started = runReview(options.reviewer!, input, earlyLimit(options.reviewTimeLimitMs ?? CONVERSATION_REVIEW_TIME_LIMIT_MS), undefined, talkHedge, own.signal);
          streamReviews.set(reviewKey(input), { requestId, result: started, stop: own.stop });
          checks.push(started.then((r) => (r.verdict === "pass" || (need === "review" && mathOwned(r, sentence)) ? "ready" : "drop")));
        }
        if (checks.length) lastCheck = Promise.all([lastCheck, ...checks]).then(([, ...states]) => {
          if (!live()) return;
          if (states.includes("unproven") && before.length === 0) { holdStream(); return; }
          item.state = states.every((state) => state === "ready") ? "ready" : "drop";
          flush();
        });
      }
      flush();
    } : undefined;
    const onText = onSentences || onEarlyText ? (soFar: string) => { onSentences?.(soFar); onEarlyText?.(soFar); } : undefined;
    const streamed = () => {
      streamDone = true;
      earlyDone = true;
      streamedThisOutput.push(...sent.map((x) => fillName(x, session)));
      return { ...(sent.length ? { sent: [...sent] } : {}), ...(firstSayMs !== undefined ? { firstSayMs } : {}) };
    };
    // External (AI provider SDKs): upstream SDKs may ignore AbortSignal and resolve after the budget deadline, so still guard late responses as stale.
    let raw = "";
    const onRaw = onText || model.output === 3 ? (soFar: string) => {
      raw = soFar;
      if (persisting) {
        const scan = streamedPriority(soFar);
        if (scan.repeated || scan.priority) holdStream(scan.priority);
      }
      onText?.(soFar);
    } : undefined;
    const rawScan = () => (raw ? streamedPriority(raw) : { repeated: false, priority: null });
    const withPriority = (p: Record<string, unknown> | null) => (p ? { priority: p } : {});
    const answered = Promise.resolve().then(() => prepared ? prepared.use(onRaw, controller.signal) : attempt(source, () => model.propose(input, controller.signal, onRaw))).then((proposal) => ({ proposal }), (error: unknown) => ({ error }));
    const urgent = readings.size ? [new Promise<"budget">((resolve) => { void readingsDone().then((severity) => { if (severity === "immediate" && unsafe()) resolve("budget"); }); })] : [];
    const response = Promise.race([answered, budget, ...urgent]).then(async (got) => {
      clearTimeout(budgetTimer);
      const answeredMs = now() - at;
      if (!plan) streamDone = true;
      const finalScan = rawScan();
      const finalPriority = got !== "budget" && "proposal" in got ? streamedPriority(JSON.stringify(got.proposal ?? null)).priority : null;
      if (got === "budget" || finalScan.repeated || finalScan.priority || finalPriority) holdStream(finalScan.priority ?? finalPriority);
      const found = [finalScan.priority?.safety, finalPriority?.safety];
      if (options.safetyReader && (finalPriority || folded.request?.id === requestId)) found.forEach(hear);
      if (plan && !streamHeld && got !== "budget" && "proposal" in got) await wait(lastCheck, danger);
      streamDone = true;
      await delivery;
      if (options.safetyReader) {
        await readingsDone();
        if (folded.request?.id === requestId && unsafe() && !found.includes("immediate") && !found.includes(heard)) {
          stopReviews(requestId);
          raiseHeard();
          return;
        }
      }
      if (got === "budget") {
        streamDone = true;
        stopReviews(requestId);
        if (folded.request?.id === requestId) append({ kind: "response", at: now(), requestId, error: classifyError(new Error("the turn's time is up"), "model"), ...withPriority(rawScan().priority), ms: now() - at, ...streamed() });
        return;
      }
      const scan = rawScan();
      const lost = "proposal" in got && !priorityCovered(streamedPriority(JSON.stringify(got.proposal ?? null)).priority, scan.priority);
      if ("proposal" in got && (scan.repeated || lost)) {
        streamDone = true;
        stopReviews(requestId);
        append({ kind: "response", at: now(), requestId, error: classifyError(new Error("the output repeats a key: not valid JSON"), "model"), ...withPriority(scan.priority), ms: now() - at, ...streamed() });
        return;
      }
      if ("proposal" in got) {
        streamDone = true;
        const disagrees = session.tutor && gateDisagrees(got.proposal);
        append({ kind: "response", at: now(), requestId, proposal: got.proposal, ...(readFromFence(got.proposal) ? { fenced: true as const } : {}), ...(disagrees ? { gateDisagrees: true as const } : {}), ms: answeredMs, ...streamed() });
        return;
      }
      streamDone = true;
      stopReviews(requestId);
      const stale = folded.request?.id !== requestId;
      append({ kind: "response", at: now(), requestId, error: classifyError(got.error, "model"), ...withPriority(scan.priority), ms: now() - at, ...streamed() });
      if (!stale) options.onError?.(got.error, { turn: folded.turns.length, source });
    });
    if (await wait(response, controller) === stopped || controller.signal.aborted) { stopReviews(requestId); return; }
    if (folded.candidate?.requestId !== requestId) stopReviews(requestId);
    await reviewCandidate(controller);
  }
  async function reviewCandidate(controller: AbortController) {
    const candidate = folded.candidate;
    if (!candidate) return;
    const requestId = candidate.requestId;
    const continuation = candidate.continuation === true && candidate.source === "repair" && !!folded.sent?.length && !!folded.session.tutor;
    const first = read(() => step(folded.session, { type: "proposal", at: now(), proposal: candidate.proposal, ...(folded.sent?.length ? { sent: [...folded.sent] } : {}), ...(continuation ? { continuation: true } : {}) }));
    const texts = [...new Set(first.refusal ? [] : first.effects.flatMap((e) => e.kind === "say" ? e.talk ?? [] : []).filter((t) => t.code === null && t.review === "not_run").map((t) => t.proposed))];
    const said = first.refusal ? [] : first.effects.flatMap((e) => (e.kind === "say" ? [e] : []));
    const mathTexts = [...new Set(said.flatMap((e) => (e.math ?? []).filter((m) => m.verdict === "not_run").map((m) => m.sentence)))];
    const t0 = now();
    const before = folded.session;
    const stance = before.conversational ? read(() => codeStance(before)) : "none";
    const turnSignal = AbortSignal.any([controller.signal, turnReviews.signal]);
    const talkMs = reviewLimit(options.reviewTimeLimitMs ?? (before.conversational ? CONVERSATION_REVIEW_TIME_LIMIT_MS : REVIEW_TIME_LIMIT_MS));
    const mathMs = reviewLimit(mathLimit(before.conversational === true));
    const used: string[] = [];
    const reviews = options.reviewer ? Promise.all(texts.map((text) => {
      const input = reviewInput(before, text, stance);
      const key = reviewKey(input);
      const streamed = streamReviews.get(key);
      if (streamed && streamed.requestId === requestId) used.push(key);
      const result = streamed && streamed.requestId === requestId ? within(streamed.result, talkMs, (): TalkReviewResult => { streamed.stop?.abort(); return { verdict: "error", reason: "the review did not answer in time" }; }) : runReview(options.reviewer!, input, talkMs, reviewError, talkHedge, turnSignal);
      return result.then((r) => ({ text, result: r }));
    })) : Promise.resolve([]);
    const say = candidate.proposal && typeof candidate.proposal === "object" ? (candidate.proposal as { say?: unknown }).say : undefined;
    const message = typeof say === "string" ? sentencesOf(continuation ? continuedSay(folded.sent!, say)?.text ?? say.trim() : say.trim()) : [];
    const mathUsed: string[] = [];
    const places = message.flatMap((text, at) => (mathTexts.includes(text) ? [{ text, at }] : []));
    for (const text of mathTexts) if (!places.some((p) => p.text === text)) places.push({ text, at: -1 });
    const mathReviews: Promise<MathReview[]> = options.mathReviewer ? Promise.all(places.map(({ text, at }) => {
      const input = read(() => mathReviewInput(before, text, at > 0 ? message.slice(0, at) : []));
      const key = mathKey(input);
      const streamed = streamMathReviews.get(key);
      if (streamed && streamed.requestId === requestId) mathUsed.push(key);
      const result = streamed && streamed.requestId === requestId ? within(streamed.result, mathMs, () => { streamed.stop?.abort(); return mathLate(before.turns.length, text); }) : reviewMath(input, before.turns.length, mathMs, reviewError, turnSignal);
      return result.then((r) => ({ text, result: r }));
    })).then((all) => mathTexts.map((text) => all.find((m) => m.text === text && m.result.verdict !== "true") ?? all.find((m) => m.text === text)!)) : Promise.resolve([]);
    const reviewed = Promise.all([reviews, mathReviews]).then(([results, maths]) => {
      for (const key of used) streamReviews.delete(key);
      for (const key of mathUsed) streamMathReviews.delete(key);
      append({ kind: "review", at: now(), requestId, reviews: results, mathReviews: maths, ...(!before.tutor && isModelOutput(candidate.proposal) ? { mathChecked: true as const } : {}), ...((texts.length && options.reviewer) || (mathTexts.length && options.mathReviewer) ? { reviewMs: now() - t0 } : {}), drawMode: "derive" });
    });
    try { await wait(reviewed, controller); } finally { stopReviews(requestId); }
  }
  function sendGuidance() {
    if (!options.onGuidance || folded.session.outcome || !folded.pending.some((p) => p.act === "safety")) return;
    const out = textOutput(folded);
    append({ kind: "delivered", at: now() });
    options.onGuidance(out);
  }
  function closeByCode() {
    for (const proposal of read(() => fallbacks(folded.session))) {
      append({ kind: "fallback", at: now(), proposal, drawMode: "derive" });
      if (folded.session.outcome) return;
    }
    append({ kind: "input", at: now(), event: { type: "technical", at: now(), detail: "Maya had no safe line to say" } });
  }
  async function pump(controller: AbortController) {
    sendGuidance();
    for (let n = 0; n < MAX_MAYA_TURNS && !controller.signal.aborted; n++) {
      if (folded.session.outcome) break;
      if (options.safetyReader) {
        const asks = !folded.session.safety.flagged && !folded.session.stopRequested && !folded.candidate && !settlingInterrupted && read(() => nextActs(folded.session)).expect === "maya";
        if (!(readings.size && asks)) {
          if (await wait(readingsDone(), controller) === stopped) break;
          if (unsafe()) raiseHeard();
        }
      }
      turnEndsAt = Date.now() + (options.turnBudgetMs ?? TURN_BUDGET_MS);
      const urgent = folded.session.safety.flagged || folded.session.contentProblem !== null;
      if (folded.childState === "child_speaking" && !urgent) break;
      if (read(() => nextActs(folded.session)).expect !== "maya") break;
      const { state, safety } = folded.session;
      if (options.channel === "chat" && state === "SAFETY" && safety.guided && !folded.candidate && !folded.attempts.length) {
        closeByCode();
        break;
      }
      if (folded.session.conversational && folded.session.stopRequested && !safety.flagged && folded.session.turn && clearStop(folded.session.turn.text) && !folded.candidate && !folded.attempts.length) {
        append({ kind: "fallback", at: now(), proposal: { version: PROPOSAL_VERSION, act: "close", parts: [{ warm: "closing", pick: 8 }, { warm: "closing", pick: 4 }] } });
        if (!folded.session.outcome) closeByCode();
        break;
      }
      if (folded.session.safety.flagged && !folded.session.safety.guided && !folded.candidate && !folded.attempts.length) {
        if (folded.request) append({ kind: "recover", at: now() });
        for (const proposal of read(() => fallbacks(folded.session))) {
          append({ kind: "fallback", at: now(), proposal, drawMode: "derive" });
          if (folded.session.safety.guided || folded.session.outcome) break;
        }
        if (!folded.session.safety.guided && !folded.session.outcome) append({ kind: "input", at: now(), event: { type: "technical", at: now(), detail: "Maya had no safe line to say" } });
        sendGuidance();
        continue;
      }
      if (settlingInterrupted && !folded.candidate && !folded.attempts.length) {
        const before = folded.pending.length;
        for (const proposal of read(() => fallbacks(folded.session))) {
          append({ kind: "fallback", at: now(), proposal, drawMode: "derive" });
          if (folded.pending.length > before || folded.session.outcome) break;
        }
        if (folded.pending.length === before && !folded.session.outcome) append({ kind: "input", at: now(), event: { type: "technical", at: now(), detail: "the interrupted turn had no safe line" } });
        sendGuidance();
        continue;
      }
      const tutorTurn = folded.session.tutor ? read(() => tutorTeachingNow(folded.session)) : null;
      if (folded.candidate) await reviewCandidate(controller);
      else if (!folded.attempts.length) await request("model", controller);
      if (controller.signal.aborted) break;
      const safetyDue = folded.session.safety.flagged && !folded.session.safety.guided;
      const repairs = tutorTurn === null ? options.modelRepair !== false : tutorTurn && read(() => tutorTeachingNow(folded.session));
      const refusedFirst = repairs && folded.attempts.at(-1)?.source === "model" && folded.attempts.at(-1)?.refusal && !folded.session.outcome && !safetyDue && (!folded.sent?.length || tutorTurn === true);
      if (refusedFirst && tutorTurn) {
        const budget = options.repairBudgetMs ?? (voice ? VOICE_REPAIR_BUDGET_MS : TUTOR_REPAIR_BUDGET_MS);
        const repairAt = Date.now();
        turnEndsAt = repairAt + (voice ? Math.max(0, budget - REVIEW_FLOOR_MS) : budget);
        if (voice) reviewEndsAt = repairAt + budget;
        const quiet = voice && folded.pending.length === 0 && streamedThisOutput.length === (folded.sent?.length ?? 0);
        let filler: string | null = null;
        if (quiet && options.onRepairStart) {
          try { filler = options.onRepairStart(); } catch { }
          if (!ACK_PHRASES.some((p) => p.id === filler)) filler = null;
        }
        try { await request("repair", controller, filler); } finally { reviewEndsAt = Number.POSITIVE_INFINITY; }
      } else if (refusedFirst && Date.now() < turnEndsAt) await request("repair", controller);
      if (controller.signal.aborted) break;
      if (folded.attempts.length && !folded.session.outcome) {
        const refused = folded.attempts.filter((a) => a.refusal !== null).map((a) => a.proposal);
        for (const proposal of read(() => fallbacks(folded.session, refused))) {
          append({ kind: "fallback", at: now(), proposal, drawMode: "derive" });
          if (!folded.attempts.length) break;
        }
        if (folded.attempts.length) append({ kind: "input", at: now(), event: { type: "technical", at: now(), detail: "Maya had no safe line to say" } });
      }
      sendGuidance();
    }
  }
  function schedule(respond = true): Promise<TextOutput> {
    const version = generation;
    scheduled++;
    const next = queue.then(async () => {
      if (version !== generation) return { ...newOutput(), cancelled: true };
      const controller = new AbortController();
      active = controller;
      const reviews = new AbortController();
      controller.signal.addEventListener("abort", () => reviews.abort(), { once: true });
      turnReviews = reviews;
      try {
        if (respond) await pump(controller);
        if (controller.signal.aborted) return { ...newOutput(), cancelled: true };
        const blocked = folded.childState === "child_speaking" && !folded.session.outcome && !folded.session.safety.flagged && !folded.session.contentProblem && !(folded.session.startedAt !== null && now() - folded.session.startedAt >= (folded.session.limits?.endAtMs ?? 600000));
        if (blocked) {
          const out = { ...newOutput(), cancelled: folded.output.cancelled };
          append({ kind: "cancelled", at: now() });
          return out;
        }
        const out: TextOutput = { ...textOutput(folded), ...preparedOutput, ...((folded.session.thinking ?? 0) > 0 && !folded.session.outcome ? { wait: true } : {}) };
        if (out.ended) clearPrepares("ended");
        const streamedNow = [...streamedThisOutput];
        streamedThisOutput.length = 0;
        append({ kind: "delivered", at: now() });
        sayParts(out, streamedNow);
        return out;
      } catch (error) {
        options.onError?.(error, "session");
        append({ kind: "input", at: now(), event: { type: "technical", at: now(), detail: "the session failed" }, error: classifyError(error, "local") });
        throw error;
      } finally {
        if (active === controller) active = null;
        reviews.abort();
      }
    });
    const settled = next.finally(() => { scheduled--; });
    queue = settled.catch(() => undefined);
    return settled;
  }
  function sayParts(out: TextOutput, streamedSentences: readonly string[] = []) {
    if (options.persist) return;
    if (!options.onSayPart && !options.onSayEnd) return;
    const queue = [...streamedSentences];
    let index = 0;
    for (const [k, said] of out.say.entries()) for (const sentence of sentencesOf(said)) {
      if (queue[0] === sentence) { queue.shift(); index++; continue; }
      options.onSayPart?.(sentence, index++, k === 0 && index === 1 ? out.board : []);
    }
    options.onSayEnd?.();
  }
  function receive(event: SessionEvent, respond = true): Promise<TextOutput> {
    recover();
    const nonInterrupting = event.type === "writing" || event.type === "tick" || event.type === "start" || event.type === "content_problem" || event.type === "maya_said";
    if (!nonInterrupting) { generation++; active?.abort(); }
    if (event.type === "child_turn" && event.final !== false) {
      if (committing && cache) discard(committing.entries, "stale");
      committing = cache ? { generation, entries: cache.takeAll(), at: event.at } : null;
      prepareCount = 0;
      preparedOutput = cache ? { prepared: "none" } : {};
    } else if (event.type !== "maya_said" && event.type !== "tick" && event.type !== "writing" && event.type !== "start") clearPrepares("stale");
    const approval = event.type === "maya_said" && matchesApproval(folded, event.text);
    append({ kind: "input", at: event.at, event });
    if (event.type === "child_turn" && event.final !== false) readChild();
    if (approval) return Promise.resolve(newOutput());
    if (event.type === "child_turn" && event.final === false) {
      const out = { ...newOutput(), cancelled: folded.output.cancelled };
      append({ kind: "cancelled", at: now() });
      return Promise.resolve(out);
    }
    return schedule(respond);
  }
  function preparationRecords() {
    for (const [rec, entry] of costs) Object.assign(rec, entry.cost() ?? {});
    return structuredClone(preparations);
  }
  function trace(): MayaTrace {
    const { session, turns, board, obligations, endedAt } = folded;
    const outcome = folded.pending.length ? null : session.outcome;
    const raw = typeof options.package === "object" && options.package !== null ? options.package as Record<string, unknown> : {};
    return redactTrace({ kind: TRACE_KIND, version: TRACE_VERSION, callId: options.callId, runner: options.runner ?? "text",
      startedAt: iso(session.startedAt), endedAt: iso(outcome ? endedAt ?? session.now : null),
      model: { id: model.id, promptVersion: model.promptVersion }, versions: { proposal: PROPOSAL_VERSION, lines: LINES_VERSION, session: session.version },
      question: { id: typeof raw.id === "string" ? raw.id : null, ref: raw.ref ?? null, text: typeof raw.text === "string" ? raw.text : null, hash: packageHash(options.package) },
      freeTalk: session.freeTalk, reviewer: options.reviewer ? { id: options.reviewer.id, promptVersion: options.reviewer.promptVersion } : null,
      ...(session.tutor ? { mathReviewer: options.mathReviewer ? { id: options.mathReviewer.id, promptVersion: options.mathReviewer.promptVersion, ...(options.mathReviewer.retry ? { retryId: options.mathReviewer.retry.id } : {}) } : null } : {}),
      scopeRefusals: structuredClone(session.scopeRefusals ?? []),
      ...(preparations.length ? { preparations: preparationRecords() } : {}),
      ...(resume?.live ? { live: structuredClone(resume.live) } : {}),
      obligations: structuredClone(obligations), turns: structuredClone(turns), board: structuredClone(board), outcome, counts: { ...traceCounts(turns), boardFates: boardFateCounts(board) },
    }, options.childName ?? null);
  }
  return {
    start: async (opts = {}) => {
      const out = await receive({ type: "start", at: now(), ...(opts.quiet ? { quiet: true as const } : {}) });
      prepareNext();
      return out;
    },
    prepare,
    cancelPending: () => { preparationStopped = true; generation++; active?.abort(); clearPrepares("ended"); },
    child: (text, opts = {}) => {
      const pending = receive({ type: "child_turn", at: now(), text, ...structuredClone(opts) });
      const version = generation;
      return pending.then((out) => { if (version === generation && !out.cancelled) { if (committing) { discard(committing.entries, "not_plain"); committing = null; } prepareNext(); } return out; });
    },
    partial: (text) => receive({ type: "child_turn", at: now(), text, final: false }, false),
    mayaSaid: (text) => receive({ type: "maya_said", at: now(), text }),
    contentProblem: (detail) => receive({ type: "content_problem", at: now(), detail: redactText(detail) }),
    tick: () => receive({ type: "tick", at: now() }),
    boardFates: (fates) => {
      const read = readFateReports(fates);
      if (!read?.length) return;
      const known = read.filter((f) => folded.board.some((b) => b.transactionId === f.batchId && !b.fate) || folded.pending.some((p) => p.batches.some((b) => b.transactionId === f.batchId)));
      if (known.length) append({ kind: "fates", at: now(), fates: known });
    },
    writing: (status) => receive({ type: "writing", at: now(), status }),
    technical: (detail) => receive({ type: "technical", at: now(), detail: redactText(detail) }, false),
    safety: (severity, respond) => {
      if (options.safetyReader) hear(severity);
      return receive({ type: "safety", at: now(), severity }, respond);
    },
    ...(options.safetyReader ? { heard: readingsDone, overhear, danger: danger.signal } : {}),
    get session() { return structuredClone(folded.session); },
    helpLedger: () => [...ledger],
    get ended() { return folded.session.outcome !== null; },
    get interrupted() { return interruptedTurn(); },
    settleInterrupted: () => settle(),
    finish: async (end = {}, oldFailed) => {
      const { reason = "technical_issue", detail = "the session was closed before the call ended", failed = false }: FinishOptions = typeof end === "string" ? { detail: end, failed: oldFailed ?? false } : end;
      if (interruptedTurn()) await settle();
      recover(); generation++; active?.abort(); clearPrepares("ended");
      if (folded.session.startedAt === null) append({ kind: "input", at: now(), event: { type: "start", at: now() } });
      append({ kind: "input", at: now(), event: reason === "child_stopped" ? { type: "hang_up", at: now() } : { type: "technical", at: now(), detail: redactText(detail) }, ...(failed ? { error: classifyError(null, "local") } : {}) });
      await schedule(false);
      return trace();
    },
    trace,
    saved: async () => {
      if (options.foldSaves && log.length && atRest()) fold();
      return structuredClone({ ...(resume?.live ? { live: resume.live } : {}), ...(preparations.length ? { preparations: preparationRecords() } : {}), v: 6 as const, initial, checkpoint, nextRequestId, log, session: folded.session, turns: folded.turns, board: folded.board, endedAt: folded.endedAt, approved: folded.approved, obligations: folded.obligations, childState: folded.childState });
    },
  };
}
