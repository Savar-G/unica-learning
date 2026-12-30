import { teachingLog, type Teaching, type TeachingLog } from "@/lib/maya-observation";
import { safetyWrites } from "@/lib/maya-call-keep";
import { monitorProduct } from "@/lib/product-monitoring";
import { voiceBoardHistory } from "@/lib/voice-board-history";
import type { BoardSnapshot } from "@/lib/board-protocol";
import { speechWords, type BoardCue } from "@/lib/board-speech";
import { applyBatch, boardView, createScene, type Batch } from "@/lib/board";
import { createHistory, inkLog, mayaWrites, readInkEvent, withChildInk, withInkLog, type BoardHistory, type InkEvent } from "@/lib/board-history";
import { fitView, type PlayStep } from "@/lib/board-svg";
import type { LearningEvents, NewLearningEvent } from "@/lib/learning-events";
import type { NoteStep } from "@/lib/maya-call-note";
import { clearStop, heardWordings, learningEvent, limitsOf, mayaPackageCheck, nextActs, SAFETY_GUIDANCE, sentenceCueWord, streamPlan, type Assistance, type Outcome, type Session, type Severity, type WordingHistory, type WordingHistoryStore } from "@/lib/maya";
import { createHandleDiagnosticIds } from "@/lib/maya-handle-diagnostic";
import type { PrepareRecord } from "@/lib/maya-prepared";
import { withRequestContext } from "@/lib/maya-request-trace";
import { modelInput, type MayaModel } from "@/lib/maya-model";
import type { TalkReviewer } from "@/lib/maya-talk-review";
import type { MathReviewer } from "@/lib/maya-math-review";
import type { LiveReader } from "@/lib/maya-live-ai";
import { joinLines, readParts, readSafety, safetyRises, splitWords, takeLines } from "@/lib/maya-safety-reader";
import { snapshotFates } from "@/lib/board-fate";
import { createTextSession, readFateReports, withHelpLedger, type BoardFateReport, type FinishOptions, type SavedTextSession, type TextOutput, type TextSession, type TextSessionOptions } from "@/lib/maya-text";
import { liveReady, liveSession, LIVE_USD_PER_MINUTE, type LiveSession } from "@/lib/maya-live";
import { liveNumbers, liveView, type LiveView } from "@/lib/maya-live-report";
import { needsReading } from "@/lib/maya-live-safety";
import { showName } from "@/lib/maya-chat";
import { packageHash, spokenRedactor, type MayaTrace } from "@/lib/maya-trace";
import type { SpokenLine } from "@/lib/maya-voice-lines";
import { type QuestionPackage, type QuestionRef } from "@/lib/question-package";
import { teachingPackage } from "@/lib/maya-teaching";
import { CONNECTION_LEASE_MS, connectedSeconds, engineBegun, VOICE_CALL_STALE_MS, type ConnectionEvent, type ConnectionKind } from "@/lib/maya-voice";
import { spendCloseOf, SPEND_CLOSE, type CallSpend, type SpendCall, type SpendState, type VoiceMeter } from "@/lib/maya-spend";
import type { CallBudget, Handle } from "@/lib/maya-spend-block";
import { SpendRefused } from "@/lib/maya-spend-ai";
export type { SpendCall } from "@/lib/maya-spend";

export const NOTE_STEP_MS = 20_000;
export const NOTE_SWEEP = 3;

export const CALL_RECORD_VERSION = 1;

export type CallKind = "admin_test" | "chat" | "family";
export type CallStatus = "live" | "ended";

export const FLAG_LEVELS = ["unsafe_request", "safety_concern", "safety_immediate"] as const;
export type FlagLevel = (typeof FLAG_LEVELS)[number];

export interface CallFlag {
  level: FlagLevel;
  at: string;
}

export const UNSAFE_REQUEST_FLAG: FlagLevel | null = "unsafe_request";

export type AlertStatus = "sending" | "sent" | "refused" | "unknown";

export const STALE_ALERT_MS = 10 * 60_000;
export const SENDING_MS = 60_000;

export function shownAlert(a: AlertState, now: number): AlertState {
  if (a.status !== "sending" || now - Date.parse(a.claimedAt) <= STALE_ALERT_MS) return a;
  return { ...a, status: "unknown", error: "The send did not finish, so the email may have gone. It is tried again on its own for a day. Until then, check the inbox." };
}

export interface AlertState {
  level: FlagLevel;
  status: AlertStatus;
  claimedAt: string;
  error: string | null;
}

export interface AlertCall {
  id: string;
  kind: CallKind;
  parentId: string;
  childId: string;
  flag: CallFlag;
}

export interface CallAlerts {
  send(call: AlertCall): Promise<boolean | void>;
  list(callId: string): Promise<AlertState[]>;
}

export interface OwedAlerts extends CallAlerts {
  unsent(calls: readonly AlertCall[]): Promise<{ call: AlertCall; triedAt: string | null }[]>;
}

export interface CallRecord {
  id: string;
  createdAt: string;
  recordVersion: number;
  kind: CallKind;
  mode: "text" | "voice";
  startedBy: string | null;
  parentId: string;
  childId: string;
  question: QuestionRef;
  packageId: string;
  packageHash: string;
  questionText: string | null;
  status: CallStatus;
  revision: number;
  startedAt: string | null;
  endedAt: string | null;
  model: string;
  promptVersion: string;
  versions: { proposal: number; lines: number | string; session: number; trace: number };
  outcome: Outcome | null;
  counts: { mayaTurns: number; childTurns: number; fallbacks: number } | null;
  live: { package: QuestionPackage; text: SavedTextSession; teaching?: TeachingLog; cancelled?: true; pendingVoice?: VoiceTurn; acknowledged?: string[] } | null;
  trace: MayaTrace | null;
  boardHistory: BoardHistory | null;
  childInk?: BoardHistory | null;
  learningEventId: string | null;
  profileRebuiltAt: string | null;
  notePending: { package: QuestionPackage; event: NewLearningEvent | null } | null;

  speechToText: string | null;
  voice: string | null;
  connectedSeconds: number | null;
  flag: CallFlag | null;
  lateWords?: string[];
}

export type CallChange = Partial<Pick<CallRecord, "status" | "startedAt" | "endedAt" | "outcome" | "counts" | "live" | "trace" | "boardHistory" | "learningEventId" | "profileRebuiltAt" | "speechToText" | "voice" | "connectedSeconds" | "flag" | "notePending">>;

function monitorCallChange(record: CallRecord, change: CallChange): void {
  const attributes = { callId: record.id, kind: record.kind, mode: record.mode };
  const cancelledBeforeStart = record.startedAt === null && change.live?.cancelled === true;
  if (!cancelledBeforeStart && record.startedAt === null && change.startedAt != null) monitorProduct("maya.started", attributes);
  if (change.flag && change.flag.level !== record.flag?.level) monitorProduct("maya.safety_flagged", { ...attributes, flag: change.flag.level });
  if (record.status === "live" && change.status === "ended") {
    const started = !cancelledBeforeStart && (record.startedAt !== null || change.startedAt != null);
    monitorProduct(started && change.outcome?.reason === "technical_issue" ? "maya.failed" : "maya.ended", { ...attributes, count: change.counts?.childTurns });
  }
}

export interface CallConnection extends ConnectionEvent {
  callId: string;
  parentId: string;
  childId: string;
}

export interface ConnectionLog {
  append(event: CallConnection, revision: number): Promise<number | null>;
  read(callId: string): Promise<ConnectionEvent[]>;
}

export interface CallStore {
  insert(record: CallRecord): Promise<void>;
  get(id: string): Promise<CallRecord | null>;
  update(id: string, revision: number, change: CallChange): Promise<boolean>;
  raise(id: string, flag: CallFlag, revision?: number): Promise<boolean>;
  keepWords(id: string, words: readonly string[]): Promise<void>;
  checkpoint?(id: string, revision: number, live: NonNullable<CallRecord["live"]>): Promise<boolean>;
  stands?(id: string, revision: number): Promise<boolean>;
  pendingNotes(childId: string, limit: number): Promise<CallRecord[]>;
  clearNote(id: string): Promise<boolean>;
  appendInk(id: string, owner: InkOwner, from: number, events: readonly InkEvent[]): Promise<InkAppend>;
  readInk(id: string): Promise<InkEvent[]>;
}

export interface CallModelOptions {
  safetyRead?: boolean;
  prepared?: { budget: CallBudget; handle: Handle; diagnosticHandleId?: string };
}

export interface CallSeams {
  tutor?: boolean;
  tutorFamilies?: boolean;
  teaching?(parent: string, child: string, pkg: QuestionPackage, channel: "chat" | "voice", signal: AbortSignal): Promise<Teaching | undefined>;
  streamChat?: boolean;
  store: CallStore;
  history: WordingHistoryStore;
  events: LearningEvents;
  rebuild(childId: string, options?: { factsOnly?: boolean; call?: SpendCall }): Promise<boolean>;
  model(id: string | null, call?: SpendCall, how?: CallModelOptions): MayaModel | null;
  reviewer?(modelId: string, call?: SpendCall): TalkReviewer | null;
  mathReviewer?(modelId: string, call?: SpendCall): MathReviewer | null;
  safetyReader?(modelId: string, call: SpendCall): LiveReader | null;
  spend?: CallSpend;
  isTestFamily(parentId: string): Promise<boolean>;
  canChat?(parentId: string, childId: string): Promise<boolean>;
  canCallVoice?(parentId: string, childId: string): Promise<boolean>;
  note?(ended: { call: CallRecord; package: QuestionPackage; event: NewLearningEvent | null }): Promise<NoteStep>;
  noteMs?: number;
  after?(ms: number, run: () => void): () => void;
  connections?: ConnectionLog;
  alerts: CallAlerts;
  unsafeRequestFlag?: FlagLevel | null;
  clock(): number;
  newId(): string;
  seed(): number;
}

export type CallInput = { type: "child"; text: string; fates?: BoardFateReport[] } | { type: "tick" } | { type: "writing"; status: "started" | "done" } | { type: "end" };

export const METER_STOP_MS = 5_000;
export const FLAG_LOOK_MS = 2_000;
export const FLAG_LOOK_WAITS = [200, 400] as const;
export const MAX_LATE_WORDS = 40;
export const MAX_CHILD_TEXT = 500;
export const MAX_INK_EVENTS = 200;
export const MAX_INK_TEXT = 1_000_000;
export const MAX_INK_SEQ = 20_000;
export const INK_SAVE_GAP_MS = 1000;
export const INK_AFTER_END_MS = 5 * 60_000;
export interface InkAppend { status: "saved" | "busy" | "closed" | "gap" | "not_found"; held: number }
export interface InkOwner { parentId: string; childId: string }

export type TranscriptLine = SpokenLine;

export interface FreeTalkLine {
  second: number;
  proposed: string;
  code: string | null;
  review: "pass" | "fail" | "error" | "not_run";
  rules: string[];
  reason: string | null;
  shown: string;
  said: boolean;
}

export interface CallView {
  id: string;
  kind: CallKind;
  mode: CallRecord["mode"];
  voice: { speechToText: string | null; voice: string | null; connectedSeconds: number | null } | null;
  status: CallStatus;
  revision: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  parentId: string;
  childId: string;
  question: QuestionRef;
  questionText: string | null;
  packageHash: string;
  model: { id: string; fake: boolean; promptVersion: string };
  versions: CallRecord["versions"];
  transcript: TranscriptLine[];
  scopeRefusals?: import("@/lib/maya").ScopeRefusal[];
  freeTalk: { on: boolean; reviewer: string | null; lines: FreeTalkLine[] };
  batches: Batch[];
  boardHistory: BoardHistory;
  technicalNotes: string[];
  outcome: Outcome | null;
  counts: CallRecord["counts"];
  live: LiveView | null;
  learningEventId: string | null;
  profileRebuiltAt: string | null;
  notePending: boolean;
  flag: CallFlag | null;
  alerts: AlertState[];
}

export interface StartInput {
  confirmWorkbook?: boolean;
  kind: CallKind;
  parentId: string;
  childId: string;
  childName: string | null;
  grade?: number;
  package: unknown;
  startedBy: string | null;
  id?: string;
  limitMs?: number;
}

export type CallResult =
  | { ok: true; view: CallView; output: { say: string[]; newBatches: number; safetyMessage: string | null } }
  | { ok: false; error: "not_found" | "not_test_family" | "invalid_question" | "invalid_input" | "conflict" | "model_unavailable" | "voice_call" | Exclude<SpendState, "open"> };

export interface VoiceTurn {
  boardCues?: BoardCue[];
  say: string[];
  newBatches: number;
  safetyMessage: string | null;
  ended: boolean;
  detail?: string;
  priority?: boolean;
  guidance?: string;
  time?: { modelMs: number; repairMs: number; reviewMs: number };
  wait?: boolean;
}

export interface AdmissionSample {
  startedAt: number;
  endedAt: number;
  stt: "none" | "cached" | "network";
  sttMs: number;
  block: "memory" | "awaited";
  blockMs: number;
  outcome: "admitted" | "cap" | "inactive" | "error";
}

export interface VoiceSay {
  admission?(sample: AdmissionSample): void;
  begun?(plan: { model: boolean; streams: boolean; conversational: boolean }): void;
  part?(sentence: string, index: number): void;
  cancel?(fromIndex: number): void;
  end?(): void;
  repairing?(): string | null;
}

export interface VoiceCall {
  readonly live?: LiveSession;
  save?(): Promise<void>;
  lines?(): SpokenLine[];
  readonly id: string;
  readonly session: TextSession["session"];
  readonly ended: boolean;
  readonly lost: boolean;
  readonly replaced: boolean;
  readonly revision: number;
  readonly working: boolean;
  onGuidance(listener: (turn: VoiceTurn) => void): void;
  onPreparation?(listener: (record: PrepareRecord) => void): void;
  readonly pendingFinal: VoiceTurn | null;
  readonly boardSnapshot: BoardSnapshot;
  readonly acknowledged: readonly string[];
  acknowledge(id: string): Promise<boolean>;
  observeBoard(snapshot: BoardSnapshot, redrawing?: readonly string[]): Promise<void>;
  boardRefused?(batchIds: readonly string[]): void;
  start(options?: { quiet?: boolean }): Promise<VoiceTurn>;
  prepare(input: { text: string; reason: "interim" }): boolean;
  child(text: string, options?: { uncertain?: boolean; alternatives?: string[] }, say?: VoiceSay): Promise<VoiceTurn>;
  tick(): Promise<VoiceTurn>;
  writing(status: "started" | "done"): Promise<VoiceTurn>;
  limit(): Promise<void>;
  connection(kind: ConnectionKind, when?: number): Promise<void>;
  meter(options?: { hold?: boolean }): Promise<VoiceTurn | null>;
  cover?(): Promise<boolean>;
  raise?(severity: Severity): Promise<void>;
  keepWords?(words: readonly string[]): Promise<void>;
  kept?(): Promise<void>;
  release?(): Promise<void>;
  readLate?(text: string | null): void;
  onCapClose?(take: () => string | null): void;
  spoken(text: string): Promise<void>;
  end(how: FinishOptions): Promise<void>;
  settled(): Promise<void>;
  spendSettled(): Promise<void>;
}

export type OpenVoiceResult = { ok: true; call: VoiceCall } | { ok: false; error: "not_found" | "not_voice" | "ended" | "conflict" | "model_unavailable" | "unavailable" | "not_live" | "other_engine" };

export interface TextSay { part(sentence: string, index: number, board?: Batch[]): void }

export interface MayaCalls {
  start(input: StartInput): Promise<CallResult>;
  startVoice(input: StartInput): Promise<CallResult>;
  openVoice(id: string, providers: { speechToText: string; voice: string }, childName: string | null | Promise<string | null>, live?: { voice: string; checker: string | null }, seen?: CallRecord, onlyAbandoned?: boolean): Promise<OpenVoiceResult>;
  flagUnread(id: string): Promise<void>;
  input(id: string, revision: number, input: CallInput, childName: string | null, say?: TextSay): Promise<CallResult>;
  appendInk(id: string, owner: InkOwner, from: unknown, events: unknown): Promise<{ ok: true; held: number } | { ok: false; error: "invalid_input" | "not_found" | "not_this_desk" | "busy" | "closed" | "gap"; held: number }>;
  readInk(id: string, owner: InkOwner): Promise<{ ok: true; events: InkEvent[] } | { ok: false; error: "not_found" | "not_this_desk" }>;
  view(id: string): Promise<CallView | null>;
}

const iso = (ms: number) => new Date(ms).toISOString();
export const FAKE_MODEL_ID = "fake";

const batchesOf = (board: readonly { transactionId: string; commands: readonly unknown[]; after?: readonly string[] }[]): Batch[] => board.map((b) => ({ transactionId: b.transactionId, commands: b.commands, ...(b.after?.length ? { after: [...b.after] } : {}) }));

function transcriptOf(trace: { readonly turns: LiveSession["turns"] }): TranscriptLine[] {
  const start = trace.turns.find((t) => t.kind === "start")?.at ?? trace.turns[0]?.at ?? 0;
  const second = (at: number) => Math.max(0, Math.round((at - start) / 1000));
  const lines: TranscriptLine[] = [];
  for (const t of trace.turns) {
    if (t.kind === "child") lines.push({ speaker: "child", text: t.text, second: second(t.at) });
    else if (t.kind === "maya" && t.output && t.output.say.length) lines.push({ speaker: "maya", text: t.output.say.join(" "), second: second(t.at) });
    else if (t.kind === "writing") lines.push({ speaker: "note", text: t.status === "started" ? "The child started writing." : "The child finished writing.", second: second(t.at) });
    else if (t.kind === "tick") lines.push({ speaker: "note", text: "The child stayed quiet.", second: second(t.at) });
    else if (t.kind === "technical") {
      const capped = spendCloseOf(t.detail);
      lines.push(capped ? { speaker: "maya", text: SPEND_CLOSE[capped].line, second: second(t.at) } : { speaker: "note", text: "The call stopped because of a connection or service problem.", second: second(t.at) });
    }
    else if (t.kind === "hang_up") lines.push({ speaker: "note", text: "The child hung up.", second: second(t.at) });
  }
  return lines;
}

function freeTalkOf(trace: MayaTrace): CallView["freeTalk"] {
  const start = trace.turns.find((t) => t.kind === "start")?.at ?? trace.turns[0]?.at ?? 0;
  const lines: FreeTalkLine[] = [];
  for (const t of trace.turns) {
    if (t.kind !== "maya" || !t.output) continue;
    for (const x of t.attempts.at(-1)?.talk ?? []) {
      lines.push({
        second: Math.max(0, Math.round((t.at - start) / 1000)), proposed: x.proposed, code: x.code, review: x.review, rules: x.rules ?? [],
        reason: x.reason ?? null, shown: x.shown, said: x.code === null && x.review === "pass",
      });
    }
  }
  return { on: trace.freeTalk, reviewer: trace.reviewer?.id ?? null, lines };
}

export function boardHistoryOf(trace: MayaTrace): BoardHistory {
  const start = trace.turns.find((t) => t.kind === "start")?.at ?? 0;
  let h = createHistory();
  for (const b of trace.board) {
    const r = mayaWrites(h, { transactionId: b.transactionId, commands: b.commands }, Math.max(0, b.at - start));
    if (r.ok) h = r.history;
  }
  return h;
}

export function boardPlayback(batches: readonly Batch[]): { steps: PlayStep[]; viewBox: string } {
  let scene = createScene();
  const steps: PlayStep[] = [];
  for (const b of batches) {
    const r = applyBatch(scene, b);
    if (!r.ok) break;
    scene = r.scene;
    steps.push({ drawn: r.drawn, erased: r.erased, view: boardView(r.scene) });
  }
  return { steps, viewBox: fitView(steps.flatMap((s) => s.drawn), 0.03) };
}

function inkWindowEnd(trace: MayaTrace): number {
  const start = trace.turns.find((t) => t.kind === "start")?.at ?? 0;
  const end = trace.endedAt ? Date.parse(trace.endedAt) : Math.max(start, ...trace.turns.map((t) => t.at));
  return Math.max(0, end - start) + INK_AFTER_END_MS;
}

export function callView(record: CallRecord, trace: MayaTrace, alerts: AlertState[] = [], ink: readonly InkEvent[] = []): CallView {
  const observed = record.mode === "voice" && record.boardHistory?.delivery !== undefined;
  const recorded = record.boardHistory ?? boardHistoryOf(trace);
  const window = { endMs: inkWindowEnd(trace) };
  const history = record.mode !== "text" ? recorded : ink.length > 0 ? withInkLog(recorded, ink, window) : withChildInk(recorded, record.childInk ?? null, window);
  return {
    id: record.id,
    kind: record.kind,
    mode: record.mode,
    voice: record.mode === "voice" ? { speechToText: record.speechToText, voice: record.voice, connectedSeconds: record.connectedSeconds } : null,
    status: record.status,
    revision: record.revision,
    createdAt: record.createdAt,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    parentId: record.parentId,
    childId: record.childId,
    question: record.question,
    questionText: record.questionText,
    packageHash: record.packageHash,
    model: { id: record.model, fake: record.model === FAKE_MODEL_ID, promptVersion: record.promptVersion },
    versions: record.versions,
    transcript: transcriptOf(trace),
    freeTalk: freeTalkOf(trace),
    scopeRefusals: structuredClone(trace.scopeRefusals ?? []),
    batches: observed ? history.events.flatMap(e => e.kind === "maya" ? [{ transactionId: e.batchId, commands: e.commands }] : []) : batchesOf(trace.board),
    boardHistory: history,
    technicalNotes: trace.turns.flatMap((t) => t.kind === "technical" ? [t.detail] : []),
    outcome: record.outcome ?? trace.outcome,
    counts: record.counts,
    live: liveView(trace, record.lateWords),
    learningEventId: record.learningEventId,
    profileRebuiltAt: record.profileRebuiltAt,
    notePending: record.notePending !== null,
    flag: record.flag,
    alerts,
  };
}

const rank = (flag: Pick<CallFlag, "level"> | null) => (flag ? FLAG_LEVELS.indexOf(flag.level) : -1);

export const alertSent = (receipts: readonly AlertState[], level: FlagLevel) => receipts.some((x) => x.status === "sent" && rank(x) >= rank({ level }));

const safetyLevel = (severity: Severity): FlagLevel => (severity === "immediate" ? "safety_immediate" : "safety_concern");

function flagOf(session: TextSession, unsafe: FlagLevel | null): CallFlag | null {
  const safety = session.session.safety;
  const flags: CallFlag[] = [];
  if (safety.flagged && safety.severity && safety.at !== null) {
    flags.push({ level: safetyLevel(safety.severity), at: iso(safety.at) });
  }
  if (unsafe) {
    const asked = session.trace().turns.find((t) => t.kind === "maya" && t.attempts.some((a) => readsUnsafe(a.proposal)));
    const at = asked?.at ?? session.trace().live?.events.find((e) => e.kind === "unsafe")?.at;
    if (at !== undefined) flags.push({ level: unsafe, at: iso(at) });
  }
  const trace = session.trace();
  if (needsReading(trace.live?.unchecked ?? [])) flags.push({ level: "safety_concern", at: iso(trace.turns.at(-1)?.at ?? session.session.now ?? 0) });
  return flags.reduce<CallFlag | null>((top, f) => (rank(f) > rank(top) ? f : top), null);
}

const readsUnsafe = (proposal: unknown): boolean => {
  const reading = typeof proposal === "object" && proposal !== null ? (proposal as { reading?: unknown }).reading : null;
  return typeof reading === "object" && reading !== null && (reading as { unsafeRequest?: unknown }).unsafeRequest === true;
};

function risen(stored: CallFlag | null, now: CallFlag | null): CallFlag | undefined {
  return now && rank(now) > rank(stored) ? now : undefined;
}

const topFlag = (...flags: (CallFlag | null)[]) => flags.reduce((top, flag) => risen(top, flag) ?? top, null);

const countsOf = (trace: MayaTrace): NonNullable<CallRecord["counts"]> => ({
  mayaTurns: trace.turns.filter((t) => t.kind === "maya" && t.output).length,
  childTurns: trace.turns.filter((t) => t.kind === "child").length,
  fallbacks: trace.counts.fallbacks,
});

function checkInput(input: CallInput): boolean {
  if (input.type === "child") return typeof input.text === "string" && input.text.trim().length > 0 && input.text.length <= MAX_CHILD_TEXT && (input.fates === undefined || readFateReports(input.fates) !== null);
  if (input.type === "writing") return input.status === "started" || input.status === "done";
  return input.type === "tick" || input.type === "end";
}

export function recordView(record: CallRecord, alerts: AlertState[] = [], ink: readonly InkEvent[] = []): CallView | null {
  if (record.trace) return callView(record, record.trace, alerts, ink);
  if (!record.live) return null;
  const session = createTextSession({ callId: record.id, package: record.live.package, model: idleModel(record), clock: () => 0, runner: "text", resume: record.live.text });
  return callView(record, session.trace(), alerts, ink);
}

const siblingChat = (record: CallRecord | null, owner: InkOwner): boolean =>
  !!record && record.kind === "chat" && record.mode === "text" && record.parentId === owner.parentId && record.childId !== owner.childId;

interface Inflight { at?: number; words?: string; fresh?: boolean; waits?: boolean; part?: boolean; tutor?: boolean; reading?: Promise<void>; heard?: () => void; answer?: Promise<unknown> }

const asksModel = (s: Session): boolean =>
  s.outcome === null && nextActs(s).expect === "maya" && !(s.conversational === true && s.stopRequested && !s.safety.flagged && !!s.turn && clearStop(s.turn.text));

const idleModel = (record: CallRecord): MayaModel => ({
  id: record.model,
  promptVersion: record.promptVersion,
  propose: async () => {
    throw new Error("the model is not asked here");
  },
});

export function mayaCalls(seams: CallSeams): MayaCalls {
  const { store } = seams;
  const after = seams.after ?? ((ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); });
  const unsafe = seams.unsafeRequestFlag === undefined ? UNSAFE_REQUEST_FLAG : seams.unsafeRequestFlag;

  const spendCall = (r: Pick<CallRecord, "id" | "kind" | "parentId" | "childId">): SpendCall => ({ id: r.id, kind: r.kind, parentId: r.parentId, childId: r.childId });

  const spendState = async (r: CallRecord): Promise<SpendState> => (seams.spend ? seams.spend.state(spendCall(r)) : "open");

  const pastClock = (session: Session): boolean => session.startedAt !== null && seams.clock() - session.startedAt >= limitsOf(session).endAtMs;

  interface SafetyFound { proposal: unknown; severity: Severity | null; unsafe: boolean }

  async function safetyRead(record: CallRecord, text: string, said: readonly string[] = []): Promise<SafetyFound | null> {
    const model = seams.model(record.model, spendCall(record), { safetyRead: true });
    const saved = record.live?.text.session;
    if (!model || !saved) return null;
    try {
      const at = seams.clock();
      const session: Session = {
        ...structuredClone(saved), expect: "maya", turn: { at, text, uncertain: false },
        turns: [...saved.turns, ...[...said, text].map((line) => ({ at, speaker: "child" as const, text: line, state: saved.state }))],
      };
      const proposal = await model.propose(modelInput(session), new AbortController().signal);
      const safety = (proposal as { reading?: { safety?: unknown } | null } | null)?.reading?.safety;
      const kindSafety = (proposal as { kind?: unknown } | null)?.kind === "safety";
      return { proposal, severity: safety === "concern" || safety === "immediate" ? safety : kindSafety ? "concern" : null, unsafe: readsUnsafe(proposal) };
    } catch {
      monitorProduct("maya.recovery_failed", { callId: record.id, step: "safety" });
      return null;
    }
  }

  const withHeard = (found: SafetyFound | null, heard: Severity | null): SafetyFound | null =>
    safetyRises(found?.severity, heard) ? { proposal: null, severity: heard, unsafe: found?.unsafe ?? false } : found;

  async function lastRead(record: CallRecord, text: string, fresh?: string, { heard, earlier, said, saidUpTo, danger, readerOnly }: { heard?: Promise<Severity | null>; earlier?: readonly string[]; said?: readonly string[]; saidUpTo?: readonly (readonly string[])[]; danger?: AbortSignal; readerOnly?: Session } = {}): Promise<SafetyFound | null> {
    const saved = readerOnly ?? record.live?.text.session;
    const reader = fresh && saved ? seams.safetyReader?.(record.model, spendCall(record)) : null;
    const tutor = readerOnly ? Promise.resolve(null) : safetyRead(record, text, said);
    if (!reader && !heard) return tutor;
    const stop = new AbortController();
    const child = (line: string) => ({ at: seams.clock(), speaker: "child" as const, text: line, state: saved!.state });
    const before = () => (earlier ? [...saved!.turns.filter((t) => t.speaker === "maya"), ...earlier.map(child)] : saved!.turns);
    const others = [heard, reader ? readSafety(reader, { ...saved!, turns: [...before(), child(fresh!)] }, stop.signal, saidUpTo) : null];
    const urgent = new Promise<SafetyFound>((resolve) => {
      danger?.addEventListener("abort", () => resolve({ proposal: null, severity: "immediate", unsafe: false }), { signal: stop.signal });
      for (const read of [tutor, ...others.map(async (other) => withHeard(null, (await other) ?? null))]) void read.then((found) => { if (found?.severity === "immediate") resolve(found); }, () => {});
    });
    const all = Promise.all([tutor, ...others]).then(([found, first, second]) => withHeard(withHeard(found, first ?? null), second ?? null));
    try { return await Promise.race([urgent, all]); } finally { stop.abort(); }
  }

  const replay = (record: CallRecord, proposal: unknown): MayaModel => {
    let given = false;
    return { ...idleModel(record), propose: async () => {
      if (given) throw new Error("the model is not asked again after a safety read");
      given = true;
      return proposal;
    } };
  };

  async function heed(record: CallRecord, session: TextSession, found: SafetyFound | null, text?: string): Promise<{ guidance: string[]; change: CallChange }> {
    if (found?.severity) {
      const past = pastClock(session.session);
      const said = text && !past ? session.child(text) : null;
      await (said && found.proposal && asksModel(session.session) ? said : session.safety(found.severity, !!text));
      const s = session.session.safety;
      return { guidance: s.flagged && s.severity ? [SAFETY_GUIDANCE[s.severity]] : [], change: {} };
    }
    const flag = found?.unsafe && unsafe ? risen(record.flag, { level: unsafe, at: iso(seams.clock()) }) : undefined;
    return { guidance: [], change: flag ? { flag } : {} };
  }

  function foundFlag(record: CallRecord, found: SafetyFound): CallFlag | undefined {
    const level = found.severity ? safetyLevel(found.severity) : found.unsafe ? unsafe : null;
    return level ? risen(record.flag, { level, at: iso(seams.clock()) }) : undefined;
  }

  async function raiseFound(record: CallRecord, session: TextSession, found: SafetyFound): Promise<CallRecord | null> {
    const flag = foundFlag(record, found);
    if (!flag || (found.severity !== "immediate" && !risen(flagOf(session, unsafe), flag))) return record;
    if (!(await store.update(record.id, record.revision, { flag }))) return null;
    monitorCallChange(record, { flag });
    return { ...record, flag, revision: record.revision + 1 };
  }

  async function closeAtCap(record: CallRecord, state: Exclude<SpendState, "open">, childName: string | null, extra?: (endedAt: number) => Promise<CallChange>, childText?: string, help: readonly Assistance[] = [], read: { fresh?: string; earlier?: readonly string[]; saidUpTo?: readonly (readonly string[])[]; hears?: Pick<TextSession, "heard" | "danger">; last?: SafetyFound | null; found?: (last: SafetyFound) => void; tell?: (ended: CallRecord) => unknown } = {}): Promise<{ record: CallRecord; say: string[]; safetyMessage: string | null; guidance?: string } | null> {
    const live = record.live!;
    const saved = live.text.session.safety;
    const heard = async (last: SafetyFound | null) => withHeard(last, last?.severity === "immediate" ? null : (await read.hears?.heard?.()) ?? null);
    const reads = childText && (!saved.flagged || (saved.severity !== "immediate" && read.hears?.heard));
    const last = await heard(read.last ?? (reads ? await lastRead(record, childText, read.fresh, { heard: read.hears?.heard?.(), earlier: read.earlier, saidUpTo: read.saidUpTo, danger: read.hears?.danger }) : null));
    if (last) read.found?.(last);
    const found = last?.severity && !safetyRises(saved.severity, last.severity) ? null : last;
    const session = textSession(record, live.package, found?.severity ? replay(record, found.proposal) : idleModel(record), childName, withHelpLedger(live.text, help));
    const before = session.session.safety;
    const owed = before.flagged && !before.guided && before.severity ? [SAFETY_GUIDANCE[before.severity]] : [];
    const current = found && session.ended ? await raiseFound(record, session, found) : record;
    if (!current) return null;
    const heeded = found && !session.ended ? await heed(record, session, found, childText) : { guidance: owed, change: {} };
    let more = last;
    const withFlag = async (endedAt: number): Promise<CallChange> => {
      const change = { ...(extra ? await extra(endedAt) : {}), ...heeded.change };
      more = await heard(last);
      if (more !== last) throw new Error("a line said during the close changed its reading");
      return change;
    };
    const closedAlready = session.ended;
    const ending = closedAlready ? end(current, live.package, session, {}, withFlag, false, false, false, read.tell) : end(current, live.package, session, { detail: SPEND_CLOSE[state].detail }, withFlag, record.startedAt === null, true, false, read.tell);
    const ended = await ending.catch((e) => { if (more === last) throw e; return null; });
    if (more !== last) return closeAtCap(current, state, childName, extra, childText, help, { ...read, last: more });
    if (!ended) return null;
    const say = [...heeded.guidance, ...(closedAlready ? [] : [SPEND_CLOSE[state].line])];
    const safety = session.session.safety;
    return { record: ended, say, safetyMessage: safety.flagged && safety.severity ? SAFETY_GUIDANCE[safety.severity] : null, ...(heeded.guidance[0] ? { guidance: heeded.guidance[0] } : {}) };
  }

  async function closeAtClock(record: CallRecord, childName: string | null, text: string): Promise<{ record: CallRecord; say: string[]; safetyMessage: string | null } | null> {
    const live = record.live!;
    if (!pastClock(live.text.session) || live.text.session.safety.flagged) return null;
    const found = await lastRead(record, text, text);
    if (!found?.severity && !found?.unsafe) return null;
    const session = textSession(record, live.package, idleModel(record), childName, live.text);
    const heeded = await heed(record, session, found, text);
    if (!session.ended) await session.child(text);
    const ended = await end(record, live.package, session, {}, async () => heeded.change);
    if (!ended) return null;
    const safety = session.session.safety;
    return { record: ended, say: heeded.guidance, safetyMessage: safety.flagged && safety.severity ? SAFETY_GUIDANCE[safety.severity] : null };
  }

  const savedName = (text: SavedTextSession): string | null => text.initial?.session.variety.name?.trim() || text.session.variety.name?.trim() || null;

  const watched = (model: MayaModel, refused: (state: Exclude<SpendState, "open">) => void): MayaModel => ({
    ...model,
    async propose(input, signal, onText, onCost) {
      try {
        return await model.propose(input, signal, onText, onCost);
      } catch (e) {
        if (e instanceof SpendRefused) refused(e.state);
        throw e;
      }
    },
  });

  async function abandoned(seen: CallRecord): Promise<CallRecord | null> {
    await new Promise<void>((resolve) => { after(CONNECTION_LEASE_MS, resolve); });
    const now = await store.get(seen.id);
    return now?.status === "live" && now.revision === seen.revision ? now : null;
  }

  async function alert(record: CallRecord) {
    return !record.flag || (await seams.alerts.send({ id: record.id, kind: record.kind, parentId: record.parentId, childId: record.childId, flag: record.flag })) !== false;
  }

  async function alertOwed(record: CallRecord) {
    if (record.flag && record.flag.level !== "safety_immediate") {
      const { answered } = safetyWrites({ after, clock: seams.clock, failed() {} });
      if (alertSent(await answered(() => alertsOf(record), FLAG_LOOK_MS).catch(() => []), record.flag.level)) return true;
    }
    return alert(record);
  }

  async function highest(record: CallRecord): Promise<CallRecord> {
    if (!record.flag || record.flag.level === "safety_immediate") return record;
    const flag = risen(record.flag, (await store.get(record.id))?.flag ?? null);
    return flag ? { ...record, flag } : record;
  }

  async function alertsOf(record: CallRecord): Promise<AlertState[]> {
    if (!record.flag) return [];
    try {
      return await seams.alerts.list(record.id);
    } catch {
      monitorProduct("maya.recovery_failed", { callId: record.id, step: "safety" });
      return [];
    }
  }

  function textSession(record: Pick<CallRecord, "id" | "parentId" | "childId"> & { kind: CallKind; teaching?: Teaching }, pkg: QuestionPackage, model: MayaModel, childName: string | null, saved?: SavedTextSession, seed?: number, history?: WordingHistory, limitMs?: number, grade?: number, confirmWorkbook?: boolean, onGuidance?: (output: TextOutput) => void, sayHooks?: Pick<TextSessionOptions, "onSayPart" | "onSayCancel" | "onSayEnd" | "onRepairStart" | "modelRepair" | "onPreparation" | "withModelAttempt" | "persist" | "safetyReader">, spend?: SpendCall, preparing?: Pick<TextSessionOptions, "spend" | "prepareModel" | "prepareHandleId">): TextSession {
    return createTextSession({
      onGuidance, ...sayHooks, ...preparing, teaching: record.teaching,
      callId: record.id, channel: record.kind === "chat" ? "chat" : undefined, foldSaves: record.kind === "chat", package: pkg,
      model: { ...model, propose: async (...args) => {
        try { return await model.propose(...args); }
        catch (error) {
          if (!(error instanceof SpendRefused)) monitorProduct("maya.failed", { callId: record.id, kind: record.kind, step: "model" });
          throw error;
        }
      } }, clock: seams.clock, random: seed, history, childName, runner: "text", resume: saved, limitMs, grade, confirmWorkbook,
      tutor: seams.tutor !== false && (record.kind === "admin_test" || (seams.tutorFamilies === true && (record.kind === "chat" || record.kind === "family"))),
      freeTalk: record.kind !== "chat" && record.kind !== "family", reviewer: seams.reviewer?.(model.id, spend ?? spendCall(record)) ?? null,
      mathReviewer: seams.mathReviewer?.(model.id, spend ?? spendCall(record)) ?? null,
    });
  }

  async function readHistory(childId: string): Promise<WordingHistory> {
    try {
      return await seams.history.read(childId);
    } catch {
      monitorProduct("maya.recovery_failed", { step: "history" });
      return {};
    }
  }

  async function recordHeard(record: CallRecord, ended: TextSession) {
    const heard = heardWordings(ended.session);
    if (Object.keys(heard).length === 0) return;
    try {
      await seams.history.record(record.childId, heard);
    } catch {
      monitorProduct("maya.recovery_failed", { callId: record.id, step: "history" });
    }
  }

  async function afterEnd(record: CallRecord, ended: TextSession | null, noEvent = false, sweep = false): Promise<CallRecord> {
    let current = record;
    if (ended) await recordHeard(current, ended);
    if (!current.learningEventId && ended) {
      const event = noEvent || current.live?.cancelled ? null : learningEvent(ended.session, { parentId: current.parentId, childId: current.childId });
      let eventId: string | null = null;
      let done = event === null;
      if (event) {
        try {
          const appended = await seams.events.append(event);
          if (appended.ok || appended.error === "key_conflict") [eventId, done] = [appended.event.id, true];
          else {
            console.error("[maya call] learning event refused", current.id, appended.error, "reason" in appended ? appended.reason : "");
            done = true;
          }
        } catch {
          monitorProduct("maya.recovery_failed", { callId: current.id, step: "learning" });
        }
      }
      if (done) {
        const change: CallChange = { learningEventId: eventId, live: null };
        if (!(await store.update(current.id, current.revision, change))) return current;
        current = { ...current, ...change, revision: current.revision + 1 };
      }
    }
    const rebuilt = () => current.kind === "admin_test" && current.model === FAKE_MODEL_ID && current.question.source === "workbook"
      ? seams.rebuild(current.childId, { factsOnly: true, call: spendCall(current) }) : seams.rebuild(current.childId, { call: spendCall(current) });
    if (current.learningEventId && !current.live && !current.profileRebuiltAt && (await rebuilt())) {
      const at = iso(seams.clock());
      if (await store.update(current.id, current.revision, { profileRebuiltAt: at })) current = { ...current, profileRebuiltAt: at, revision: current.revision + 1 };
    }
    return notes(current, sweep);
  }

  async function notes(record: CallRecord, sweep: boolean): Promise<CallRecord> {
    const note = seams.note;
    if (!note || (!record.notePending && !sweep)) return record;
    let current = record;
    let late = false;
    const one = async (r: CallRecord): Promise<CallRecord> => {
      if (!r.notePending) return r;
      let step: NoteStep = "pending";
      try {
        step = await note({ call: r, package: r.notePending.package, event: r.notePending.event });
      } catch {
        monitorProduct("maya.recovery_failed", { callId: r.id, step: "note" });
      }
      if (step !== "done" || late || !(await store.clearNote(r.id))) return r;
      return { ...r, notePending: null };
    };
    const work = (async () => {
      const done = await one(current);
      if (!late) current = done;
      if (!sweep) return;
      for (const other of await store.pendingNotes(record.childId, NOTE_SWEEP + 1)) {
        if (late) return;
        if (other.id !== record.id && other.status === "ended") await one(other);
      }
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeUp = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), seams.noteMs ?? NOTE_STEP_MS);
    });
    try {
      if ((await Promise.race([work.then(() => "done" as const), timeUp])) === "late") {
        late = true;
        monitorProduct("maya.recovery_failed", { callId: record.id, step: "note" });
      }
    } catch {
      monitorProduct("maya.recovery_failed", { callId: record.id, step: "note" });
    } finally {
      clearTimeout(timer);
    }
    work.catch(() => {});
    return current;
  }

  async function end(record: CallRecord, pkg: QuestionPackage, session: TextSession, how: FinishOptions = {}, extra?: (endedAt: number) => Promise<CallChange>, noEvent = false, capped = false, noNote = false, tell: (ended: CallRecord) => unknown = alert): Promise<CallRecord | null> {
    const trace = await session.finish(how);
    const outcome = capped && trace.outcome?.reason === "technical_issue" ? { ...trace.outcome, reason: "time_limit" as const } : trace.outcome;
    const endedAt = trace.endedAt ?? iso(seams.clock());
    const live = !!trace.live;
    const found = flagOf(session, unsafe);
    const stored = live ? (await store.get(record.id))?.flag ?? null : record.flag;
    const flag = risen(stored, risen(record.flag, found) ?? record.flag);
    if (live && flag) await store.raise(record.id, flag);
    const teaching = !noEvent && !flag && !stored && record.kind !== "admin_test" ? teachingLog(session.session, trace, record.mode === "voice") : null;
    const change: CallChange = {
      ...(extra ? await extra(Date.parse(endedAt)) : {}),
      ...(flag && !live && { flag }),
      status: "ended",
      live: { package: pkg, text: await session.saved(), ...(teaching ? { teaching } : {}), ...(noEvent ? { cancelled: true as const } : {}) },
      notePending: seams.note && !noNote ? { package: pkg, event: noEvent ? null : learningEvent(session.session, { parentId: record.parentId, childId: record.childId }) } : null,
      trace,
      boardHistory: record.mode === "voice" ? record.boardHistory ?? boardHistoryOf(trace) : boardHistoryOf(trace),
      outcome,
      counts: countsOf(trace),
      startedAt: trace.startedAt,
      endedAt,
    };
    if (!(await store.update(record.id, record.revision, change))) return null;
    monitorCallChange(record, { ...change, ...(flag && { flag }) });
    if (trace.live) monitorProduct("maya.live_report", { callId: record.id, ...liveNumbers(trace) });
    const ended = { ...record, ...change, flag: flag ?? change.flag ?? stored, revision: record.revision + 1 };
    await tell(ended);
    return afterEnd(ended, session, noEvent, true);
  }

  async function save(record: CallRecord, pkg: QuestionPackage, session: TextSession, extra?: (endedAt: number) => Promise<CallChange>): Promise<CallRecord | null> {
    if (session.ended) return end(record, pkg, session, {}, extra);
    const flag = risen(record.flag, flagOf(session, unsafe));
    const change: CallChange = { live: { package: pkg, text: await session.saved() }, startedAt: session.trace().startedAt, ...(flag && { flag }) };
    if (!(await store.update(record.id, record.revision, change))) return null;
    monitorCallChange(record, change);
    const saved = { ...record, ...change, revision: record.revision + 1 };
    await alert(saved);
    return saved;
  }

  async function readTeaching(parent: string, child: string, pkg: QuestionPackage, kind: CallKind) {
    if (!seams.teaching || kind === "admin_test") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const teaching = await Promise.race([
        seams.teaching(parent, child, pkg, kind === "chat" ? "chat" : "voice", controller.signal),
        new Promise<undefined>(resolve => {
          timer = setTimeout(() => { controller.abort(); resolve(undefined); }, 75);
        }),
      ]);
      monitorProduct("maya.memory_read", { kind, status: controller.signal.aborted ? "timeout" : teaching ? "ready" : "off" });
      return teaching;
    } catch {
      monitorProduct("maya.memory_read", { kind, status: controller.signal.aborted ? "timeout" : "unavailable" });
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  async function newCall(input: Parameters<MayaCalls["start"]>[0], mode: CallRecord["mode"]): Promise<{ ok: true; record: CallRecord; session: TextSession; pkg: QuestionPackage } | Extract<CallResult, { ok: false }>> {
    if (input.kind === "chat") {
      if (mode !== "text" || !(await seams.canChat?.(input.parentId, input.childId))) return { ok: false, error: "not_test_family" };
    } else if (input.kind === "family") {
      if (mode !== "voice" || !(await seams.canCallVoice?.(input.parentId, input.childId))) return { ok: false, error: "not_test_family" };
    } else if (!(await seams.isTestFamily(input.parentId))) return { ok: false, error: "not_test_family" };
    const check = mayaPackageCheck(teachingPackage(input.package));
    if (!check.ok) return { ok: false, error: "invalid_question" };
    const pkg = check.package;
    if ((input.kind === "chat" || input.kind === "family") && pkg.ref.source !== "workbook") return { ok: false, error: "invalid_question" };
    const id = input.id ?? seams.newId();
    const call: SpendCall = { id, kind: input.kind, parentId: input.parentId, childId: input.childId };
    const [state, history, teaching] = await Promise.all([
      seams.spend ? seams.spend.state(call) : Promise.resolve("open" as const),
      readHistory(input.childId),
      readTeaching(input.parentId, input.childId, pkg, input.kind),
    ]);
    if (state !== "open") return { ok: false, error: state };
    const model = seams.model(null, call);
    if (!model) return { ok: false, error: "model_unavailable" };
    const session = textSession({ id, kind: input.kind, parentId: input.parentId, childId: input.childId, teaching }, pkg, model, input.childName, undefined, seams.seed(), history, input.limitMs, input.grade, input.confirmWorkbook);
    const empty = session.trace();
    const record: CallRecord = {
      id,
      createdAt: iso(seams.clock()),
      recordVersion: CALL_RECORD_VERSION,
      kind: input.kind,
      mode,
      startedBy: input.startedBy,
      parentId: input.parentId,
      childId: input.childId,
      question: pkg.ref,
      packageId: pkg.id,
      packageHash: packageHash(pkg),
      questionText: pkg.text,
      status: "live",
      revision: 0,
      startedAt: null,
      endedAt: null,
      model: model.id,
      promptVersion: model.promptVersion,
      versions: { ...empty.versions, trace: empty.version },
      outcome: null,
      counts: null,
      live: { package: pkg, text: await session.saved() },
      trace: null,
      boardHistory: mode === "voice" ? { ...createHistory(), delivery: { events: [] } } : null,
      learningEventId: null,
      profileRebuiltAt: null,
      notePending: null,
      speechToText: null,
      voice: null,
      connectedSeconds: null,
      flag: null,
    };
    await store.insert(record);
    return { ok: true, record, session, pkg };
  }

  const result = async (record: CallRecord, trace: MayaTrace, out: TextOutput | null): Promise<CallResult> => ({
    ok: true,
    view: callView(record, trace, await alertsOf(record)),
    output: { say: out?.say ?? [], newBatches: out?.board.length ?? 0, safetyMessage: out?.safetyMessage ?? null },
  });

  return {
    async start(input) {
      const made = await newCall(input, "text");
      if (!made.ok) return made;
      let { record } = made;
      const { session, pkg } = made;
      let out: TextOutput | null = null;
      try {
        out = await session.start();
      } finally {
        const saved = await save(record, pkg, session);
        if (saved) record = saved;
      }
      return result(record, record.trace ?? session.trace(), out);
    },

    async startVoice(input) {
      const made = await newCall(input, "voice");
      if (!made.ok) return made;
      return result(made.record, made.session.trace(), null);
    },

    async openVoice(id, providers, childName, liveWith, seen, onlyAbandoned = false) {
      const log = seams.connections;
      if (!log) return { ok: false, error: "unavailable" };
      const first = seen ?? await store.get(id);
      if (!first) return { ok: false, error: "not_found" };
      const found = onlyAbandoned ? await abandoned(first) : first;
      if (!found) return { ok: false, error: "conflict" };
      if (found.mode !== "voice") return { ok: false, error: "not_voice" };
      if (found.status !== "live" || !found.live) return { ok: false, error: "ended" };
      if ((engineBegun(found) ?? (liveWith ? "live" : "classic")) !== (liveWith ? "live" : "classic")) return { ok: false, error: "other_engine" };
      let refusals = 0;
      let lastRefusal: Exclude<SpendState, "open"> = "week_used";
      const voiceSpend: SpendCall = { ...spendCall(found), budgetKey: seams.newId() };
      const talksLive = !!liveWith && liveReady(found.live.text.session);
      if (liveWith && !talksLive) return { ok: false, error: "not_live" };
      const asked = talksLive || found.live.text.session.outcome ? idleModel(found) : seams.model(found.model, voiceSpend);
      if (!asked) return { ok: false, error: "model_unavailable" };
      const model = watched(asked, (state) => { refusals++; lastRefusal = state; });
      const restored = structuredClone(found.live.text);
      const name = savedName(restored) ?? (await childName)?.trim() ?? null;
      const claim: CallChange = { speechToText: providers.speechToText, voice: providers.voice, live: { ...found.live, text: restored } };
      if (!(await store.update(found.id, found.revision, claim))) return seen && !onlyAbandoned ? this.openVoice(id, providers, childName, liveWith) : { ok: false, error: "conflict" };
      let record: CallRecord = { ...found, ...claim, revision: found.revision + 1 };
      const pkg = found.live.package;
      const meter: VoiceMeter | null = seams.spend ? seams.spend.voice(voiceSpend, talksLive ? LIVE_USD_PER_MINUTE : undefined) : null;
      const budget: CallBudget | null = seams.spend && !talksLive ? seams.spend.budget(voiceSpend) : null;
      void budget?.open();
      const prepareHandleId = createHandleDiagnosticIds(voiceSpend.budgetKey ?? record.id);
      let hearGuidance: ((turn: VoiceTurn) => void) | null = null;
      let hearPreparation: ((record: PrepareRecord) => void) | null = null;
      let told = 0;
      let listener: VoiceSay | null = null;
      const live = talksLive ? liveSession({
        callId: record.id, package: pkg, model, clock: seams.clock, childName: name, runner: "text", tutor: true, resume: restored, voice: liveWith!.voice, checker: liveWith!.checker,
      }) : null;
      const safetyReader = live ? null : seams.safetyReader?.(model.id, voiceSpend) ?? null;
      const session = live ?? textSession(record, pkg, model, name, restored, undefined, undefined, undefined, undefined, undefined, (out) => {
        persist(out);
        if (session.session.safety.severity === "immediate") foundUrgent("immediate");
        const from = told;
        told = session.trace().turns.length;
        if (!replaced && record.status !== "ended") hearGuidance?.(voiceTurn(out, from));
      }, {
        onSayPart: (sentence, index) => listener?.part?.(sentence, index),
        onSayCancel: (fromIndex) => listener?.cancel?.(fromIndex),
        onSayEnd: () => listener?.end?.(),
        onRepairStart: () => listener?.repairing?.() ?? null,
        modelRepair: false,
        safetyReader,
        onPreparation: (record) => hearPreparation?.(record),
        withModelAttempt: (source, run) => withRequestContext({ source, prepareId: null, diagnosticHandleId: null }, run),
      }, voiceSpend, budget ? { spend: budget.seam, prepareHandleId, prepareModel: (handle) => seams.model(record.model, voiceSpend, { prepared: { budget, handle, diagnosticHandleId: prepareHandleId(handle) } }) } : undefined);
      told = session.trace().turns.length;
      const last = restored.turns.at(-1);
      const pendingFinal: VoiceTurn | null = restored.session.outcome ? record.live?.pendingVoice ?? {
        say: last?.kind === "maya" && last.stateAfter === "CLOSE" ? [...(last.output?.say ?? [])] : [],
        newBatches: 0, safetyMessage: null, ended: true,
      } : null;
      const acknowledged = [...(found.live.acknowledged ?? [])];
      let lost = false;
      let replaced = false;
      const stopBudget = () => { session.cancelPending(); return budget?.stop(); };
      const lose = (confirmed = false) => { if (!inactive()) park([...claimed.splice(0), ...heldLines(takeHeld() ?? "")]); lost = true; capped = false; if (confirmed) replaced = true; if (!closing) void stopBudget(); };
      const put = (change: CallChange): Promise<boolean> => store.update(record.id, record.revision, change);
      const stopMeter = async (): Promise<void> => {
        let cancel = () => {};
        const late = new Promise<void>((resolve) => { cancel = after(METER_STOP_MS, resolve); });
        try { await Promise.race([meter?.stop().catch(() => {}), late]); } finally { cancel(); }
      };
      let wanted = record.flag;
      const safety = safetyWrites({ after, clock: seams.clock, failed: () => monitorProduct("maya.recovery_failed", { callId: record.id, step: "safety" }) });
      let alertedAt: CallFlag | null = null;
      const tell = (known: CallRecord) => {
        alertedAt = topFlag(alertedAt, known.flag, strongest());
        return alert({ ...known, flag: alertedAt });
      };
      const look = (known: CallRecord) => safety.answered(() => highest(known), FLAG_LOOK_MS);
      const lookAgain = async (known: CallRecord): Promise<CallRecord> => {
        for (const wait of FLAG_LOOK_WAITS) {
          try { return await look(known); } catch { }
          await new Promise<void>((resolve) => { after(wait, resolve); });
        }
        return look(known).catch(() => known);
      };
      const keepAlerting = (known: CallRecord) => {
        if (known.flag) void safety.track(safety.untilStored(async () => tell(known = await lookAgain(known))).then(() => {}));
      };
      let queue: Promise<void> = Promise.resolve();
      let held = false;
      let late: CallFlag | null = null;
      let ending: CallRecord | null = null;
      const strongest = () => topFlag(record.flag, ending?.flag ?? null, late, live ? null : flagOf(session, unsafe));
      const urgent = () => strongest()?.level === "safety_immediate";
      const later = (work: () => Promise<void>) => {
        queue = queue.then(work).catch(() => {
          lose();
          monitorProduct("maya.recovery_failed", { callId: record.id, step: "voice" });
        }).then(() => {
          if (!lost) return;
          const flag = strongest();
          if (ending ? !risen(ending.flag, flag) : live || !(flag || (safetyReader && stalled.size))) return;
          ending = { ...record, flag };
          void tellLast(record);
        });
      };
      const redacted = spokenRedactor();
      let leftAt: number | null = null;
      const connected = async (endedAt: number): Promise<CallChange> => {
        const events = await log.read(record.id);
        if (leftAt !== null) events.push({ kind: "child_left", at: Math.max(leftAt, ...events.filter((e) => e.kind === "child_joined").map((e) => e.at)) });
        return { connectedSeconds: connectedSeconds(events, Math.max(endedAt, seams.clock(), ...events.map((e) => e.at))) };
      };
      const startedAt = (): string | null => {
        if (!live) return session.trace().startedAt;
        const { startedAt: from } = live.peek;
        return from === null ? null : iso(from);
      };
      const write = async (out: Pick<TextOutput, "say" | "ended" | "safetyMessage">) => {
        if (lost || record.status === "ended") return;
        const pendingVoice: VoiceTurn | undefined = out.ended ? { say: [...out.say], newBatches: 0, safetyMessage: out.safetyMessage, ended: true } : undefined;
        const change: CallChange = { live: { package: pkg, text: await session.saved(), ...(pendingVoice ? { pendingVoice } : {}), ...(acknowledged.length ? { acknowledged: [...acknowledged] } : {}) }, startedAt: startedAt() };
        const saved = await put(change) ? { ...record, ...change, revision: record.revision + 1 } : null;
        if (!saved) {
          lose(true);
          console.error("[maya voice] the call changed elsewhere; this worker stops writing", record.id);
          return;
        }
        monitorCallChange(record, change);
        record = saved;
      };
      const persist = (out: TextOutput) => later(() => write(out));
      let waiting = false;
      const flush = () => {
        if (!live || waiting) return;
        waiting = true;
        later(() => { waiting = false; return write({ say: [], ended: live.peek.outcome, safetyMessage: null }); });
      };
      const none: VoiceTurn = { say: [], newBatches: 0, safetyMessage: null, ended: false };
      const inactive = () => lost || record.status === "ended";
      const voiceTurn = (out: TextOutput, before: number): VoiceTurn => {
        let word = 0;
        const ends = new Map<string, number>();
        const time = { modelMs: 0, repairMs: 0, reviewMs: 0 };
        const { board, turns } = session.trace();
        for (const t of turns.slice(before)) {
          if (t.kind !== "maya") continue;
          for (const a of t.attempts) {
            if (a.source === "model") time.modelMs += a.ms ?? 0;
            if (a.source === "repair") time.repairMs += a.ms ?? 0;
            time.reviewMs += a.reviewMs ?? 0;
          }
          if (!t.output) continue;
          const said = name ? t.output.say.join(" ").replaceAll("{name}", name) : t.output.say.join(" ");
          const start = word;
          word += speechWords(said).length;
          for (const id of t.output.board) {
            const tie = board.find((b) => b.transactionId === id)?.sentence;
            ends.set(id, tie === undefined ? word : start + sentenceCueWord(said, tie));
          }
        }
        const boardCues = out.board.map(batch => ({ batch, word: Math.max(1, ends.get(batch.transactionId) ?? speechWords(out.say.join(" ")).length) }));
        const state = session.session;
        const closing = state.startedAt !== null && state.now !== null && state.now - state.startedAt >= limitsOf(state).closingAtMs;
        const priority = state.safety.flagged || state.state === "TIME_CLOSE" || state.outcome?.reason === "time_limit" || closing;
        const guidance = (Object.values(SAFETY_GUIDANCE) as string[]).find((g) => out.say.some((text) => text === g || text.endsWith(` ${g}`)));
        return { say: out.say, newBatches: out.board.length, boardCues, safetyMessage: out.safetyMessage, ended: out.ended !== null, priority, time, ...(guidance ? { guidance } : {}), ...(out.wait ? { wait: true } : {}) };
      };
      let working = 0;
      let closing = false;
      let capping = false;
      let takeHeld: () => string | null = () => null;
      const spoken = session.session.turns.flatMap((t) => (t.speaker === "child" ? [t.text] : []));
      const inflight = new Set<Inflight>();
      const owed: Inflight[] = [];
      const stalled = new Set<Inflight>();
      const claimed: Inflight[] = [];
      let over = false;
      let capped = false;
      let firstAlert: Promise<void> | undefined;
      let lastAlert: Promise<void> | undefined;
      let lastFlag: CallFlag | null | undefined;
      let foundUrgent: (severity: Severity) => void = () => {};
      const urgentGuidance = new Promise<Severity>((resolve) => { foundUrgent = resolve; });
      const unread = (me: Inflight) => {
        if (!session.heard) for (const t of inflight) stalled.delete(t);
        const taken = [...owed.splice(0), ...(session.heard ? takeLines(stalled) : [])];
        if (session.heard) claimed.push(...taken.filter((line) => line.fresh));
        return joinLines([...taken, ...[...inflight].filter((t) => t !== me)], spoken);
      };
      const othersWait = () => over && (stalled.size > 0 || [...inflight].filter((t) => t.reading).length > 1);
      const raiseLate = async (found: SafetyFound | null, hold = false) => {
        late = topFlag(late, (found && foundFlag(ending ?? record, found)) ?? null);
        const sent = urgent() ? safety.track(tell(record).then(() => {}, () => {})) : undefined;
        firstAlert = sent ?? firstAlert;
        if (ending) {
          if (!risen(ending.flag, late)) return;
          ending = { ...ending, flag: late };
          if (inactive()) void tellLast(record);
          return;
        }
        if (!held && !found?.severity && !found?.unsafe) return;
        later(async () => {
          if (inactive()) return;
          const raised = found ? await raiseFound(record, session, found) : record;
          if (!raised) { lose(true); return; }
          if (raised === record && !held) return;
          record = raised;
          if (hold && record.flag?.level !== "safety_immediate") return;
          const stronger = over && !!risen(record.flag, flagOf(session, unsafe));
          held = record.flag?.level !== "safety_immediate" && (stronger || (!held && othersWait()));
          if (held) return;
          const known = await look(record).catch(() => null);
          if (known) await tell(known);
          else firstAlert = safety.track(lookAgain(record).then(tell).then(() => {}, () => {}));
        });
        await queue;
        await sent;
      };
      const raiseUrgent = async () => {
        if (over && session.session.safety.severity === "immediate" && [...inflight].some((t) => t.reading)) await raiseLate({ proposal: null, severity: "immediate", unsafe: false });
      };
      const safetyOver = () => session.ended && pastClock(session.session) && session.session.safety.flagged;
      const mayRise = () => safetyOver() && session.session.safety.severity === "concern" && !urgent();
      const early = () => !!safetyReader && !pastClock(session.session);
      const nextRead = (): Promise<void> | undefined => {
        const readings = [...inflight].flatMap((t) => t.reading ?? []);
        const now = readings.length ? Promise.race(readings) : undefined;
        const done = over || (!!ending && !capped);
        const extra = early() && (done || session.ended);
        const closes = (extra || (done && pastClock(session.session))) && !urgent();
        if (now || (inactive() && (!ending || capped)) || !(closes || mayRise())) return now;
        const lines = takeLines(stalled, extra && !session.ended);
        if (mayRise()) lines.push(...owed.splice(0));
        if (!lines.length) return;
        const me: Inflight = {};
        inflight.add(me);
        me.reading = readLines(ending ?? record, lines, { heard: lateHeard(), readerOnly: extra && !lines.some((line) => line.tutor) ? session.session : undefined }).then((found) => raiseLate(found, extra)).finally(() => { inflight.delete(me); });
        return me.reading;
      };
      const readLines = (known: CallRecord, lines: readonly Inflight[], how: { heard?: Promise<Severity | null>; readerOnly?: Session }): Promise<SafetyFound | null> =>
        readParts(lines, spoken, ({ words, fresh, ...context }, danger) => lastRead(known, words!, fresh, { ...how, ...context, danger }));
      const lastReads = async (enough = () => false) => { for (let next; !enough() && (next = nextRead());) await next; };
      const closesEarly = () => !!session.overhear && !pastClock(session.session) && (over || session.ended);
      const lineOf = (words?: string): Inflight => {
        const me: Inflight = { at: spoken.length, words, fresh: true };
        if (words) spoken.push(words);
        return me;
      };
      const heldLines = (text: string): Inflight[] => splitWords(text, MAX_CHILD_TEXT).map((piece, _, all) => Object.assign(lineOf(piece), { part: all.length > 1 }));
      const park = (lines: readonly Inflight[]) => { for (const line of lines) { line.waits = true; stalled.add(line); } };
      const overEarly = () => early() && session.ended;
      const afterBye = () => overEarly() && !over && !capping;
      const overhear = (lines: readonly Inflight[], readerOnly?: Session) => {
        if (urgent()) return;
        const read = readLines(record, lines, { readerOnly });
        void read.then((found) => { if (found?.severity === "immediate" || (found && afterBye())) void raiseLate(found, afterBye()); else if (found) keepLate(found); });
        session.overhear!(read.then((found) => found?.severity ?? null));
      };
      const overhearHeld = (lines: readonly Inflight[]) => overhear(lines, overEarly() ? session.session : undefined);
      const extraLines = (lines: readonly Inflight[]): VoiceTurn => {
        if (capping) overhearHeld(lines);
        else {
          park(lines);
          void lastReads();
        }
        return { ...none, ended: true };
      };
      const lateLine = async (me: Inflight, words: string): Promise<VoiceTurn> => {
        if (mayRise()) { owed.push({ at: me.at, words, fresh: true }); await lastReads(); }
        return none;
      };
      const keepLate = (found: SafetyFound) => { late = topFlag(late, foundFlag(record, found) ?? null); };
      const tellLast = (saved: CallRecord) => (lastAlert = safety.track((async (before) => {
        await before;
        await Promise.race([urgentGuidance, lastReads(urgent)]);
        if (!live && !urgent()) {
          const heard = await Promise.race([urgentGuidance, Promise.allSettled([...inflight].map((t) => t.answer)).then(() => session.heard?.())]);
          if (heard) late = topFlag(strongest(), { level: safetyLevel(heard), at: iso(seams.clock()) });
        }
        if (lastFlag !== undefined && !risen(lastFlag, strongest())) return;
        let known = saved;
        let found: CallFlag | null = null;
        await safety.untilStored(async () => {
          const flag = found = strongest();
          const raised = !!risen(saved.flag, flag) && await store.raise(saved.id, flag!);
          known = { ...saved, flag: topFlag(known.flag, flag) };
          if (!raised) known = { ...saved, flag: topFlag(known.flag, (await highest(known)).flag) };
        });
        lastFlag = found;
        if (known.flag && known.flag === found && risen(saved.flag, found)) monitorCallChange(saved, { flag: known.flag });
        if (!known.flag) known = { ...saved, flag: found };
        await tell(known).catch(() => {});
        keepAlerting(known);
      })(lastAlert)));
      const alerted = async () => {
        if (lost && !ending) {
          ending = { ...record, flag: strongest() };
          lastFlag = record.flag;
        }
        if (ending) void tellLast(record);
        await lastReads();
        await lastAlert;
        await firstAlert;
      };
      const tellSaved = (saved: CallRecord) => { record = saved; void tellLast(saved); };
      const closeCall = async (close: (final: TextSession, extra: typeof connected, tell: (ended: CallRecord) => void) => Promise<CallRecord | null>, stop?: () => unknown) => {
        for (let again = true; again;) {
          again = false;
          const heard = session.heard ? await lateHeard() : null;
          later(async () => {
            if (lost || record.status === "ended" || !record.live) return;
            const final = textSession(record, pkg, idleModel(record), name, withHelpLedger(record.live.text, session.helpLedger()));
            const current = await withLate(final, heard);
            if (!current) { lose(true); return; }
            record = current;
            const ended = await close(final, async (at) => {
              const change = await connected(at);
              again = !!nextRead();
              if (again) throw new Error("a last line is still being read");
              ending = { ...record, flag: risen(record.flag, flagOf(session, unsafe)) ?? record.flag };
              return change;
            }, tellSaved).catch((e) => { if (again) return record; throw e; });
            if (!ended) { lose(true); return; }
            if (again) return;
            record = ended;
          });
          await queue;
          stop?.();
          if (again) await lastReads(); else await alerted();
        }
      };
      const sttNow = async (seen?: (read: "none" | "cached" | "network") => void): Promise<SpendState> => {
        if (!meter) { seen?.("none"); return "open"; }
        const current = meter.state();
        if (current !== null) {
          seen?.("cached");
          if (current === "open") void meter.ensure();
          return current;
        }
        seen?.("network");
        const renewed = await meter.ensure();
        return renewed === "open" ? meter.state() ?? "paused" : renewed;
      };
      const capAfterTurn = async (): Promise<SpendState> => {
        const stt = await sttNow();
        return stt !== "open" ? stt : budget ? budget.ensure() : "open";
      };
      const lateHeard = (): Promise<Severity | null> | undefined => (inactive() ? undefined : session.heard?.());
      const withLate = async (final: TextSession, heard: Severity | null | undefined): Promise<CallRecord | null> => {
        if (!heard || !safetyRises(final.session.safety.severity, heard)) return record;
        const found: SafetyFound = { proposal: null, severity: heard, unsafe: false };
        keepLate(found);
        if (final.ended) return raiseFound(record, final, found);
        await final.safety(heard, false);
        return record;
      };
      const capClose = async (state: Exclude<SpendState, "open">, said: VoiceTurn | null, own?: string, me: Inflight = {}): Promise<VoiceTurn> => {
        if (own && !said && overEarly()) {
          me.tutor = true;
          return extraLines([me]);
        }
        if (lost && session.heard) return said ?? none;
        closing = true;
        stalled.delete(me);
        if (own && !said && session.heard && !session.ended && !session.session.safety.flagged && nextRead()) {
          inflight.add(me);
          const read = await admitted(me, null, () => session.tick(), own).finally(() => { inflight.delete(me); me.heard?.(); });
          if (inactive() || session.ended) return read;
          own = undefined;
        }
        if (own) owed.push({ at: me.at, words: own, fresh: !said });
        if (nextRead()) {
          await lastReads();
          if (inactive() || session.ended) return said ?? none;
        }
        const { words: childText, ...lines } = unread(me);
        capping = !!session.overhear;
        const last = inactive() ? null : takeHeld();
        if (last) overhearHeld(heldLines(last));
        if (session.heard) void stopBudget();
        let closed: Awaited<ReturnType<typeof closeAtCap>> = null;
        later(async () => {
          void stopBudget();
          if (lost || record.status === "ended" || !record.live) return;
          claimed.length = 0;
          closed = await closeAtCap(record, state, name, async (at) => {
            const change = await connected(at);
            ending = { ...record, flag: risen(record.flag, late) ?? record.flag };
            capped = true;
            return change;
          }, childText, session.helpLedger(), { ...lines, hears: session, found: keepLate, tell: tellSaved });
          if (!closed) { lose(true); }
          else record = closed.record;
        });
        await queue;
        const done = closed as Awaited<ReturnType<typeof closeAtCap>>;
        if (!done) {
          void alerted();
          return said ?? none;
        }
        return {
          ...(said ?? none), say: [...(said?.say ?? []), ...done.say], ended: true,
          safetyMessage: said?.safetyMessage ?? done.safetyMessage,
          ...(said && !done.guidance ? {} : { priority: done.safetyMessage !== null }),
          ...(done.guidance ? { guidance: done.guidance } : {}),
        };
      };
      const planOf = () => {
        const s = session.session;
        const asks = asksModel(s);
        return { model: asks, conversational: model.output === 3, streams: asks && model.output === 3 && streamPlan(s) !== null };
      };
      const turn = async (run: () => Promise<TextOutput>, childText?: string, say?: VoiceSay, need: 1 | 2 = 1): Promise<VoiceTurn> => {
        if (inactive()) return none;
        const me = lineOf(childText);
        if (childText && (capping || closesEarly())) {
          const ended = afterBye() && !session.session.safety.flagged;
          overhear([me]);
          await queue;
          return { ...none, ended };
        }
        if (childText && safetyOver()) return lateLine(me, childText);
        const gate = say?.admission ? { startedAt: seams.clock(), stt: "none" as "none" | "cached" | "network", sttMs: 0, block: "memory" as "memory" | "awaited", blockMs: 0, done: false } : null;
        const report = (outcome: AdmissionSample["outcome"]) => {
          if (!gate || gate.done) return;
          gate.done = true;
          try { say!.admission!({ startedAt: gate.startedAt, endedAt: seams.clock(), stt: gate.stt, sttMs: gate.sttMs, block: gate.block, blockMs: gate.blockMs, outcome }); } catch { }
        };
        if (childText) stalled.add(me);
        me.waits = !!meter && meter.state() !== "open";
        if (over && session.heard) void lastReads();
        const left = () => !!childText && (!me.words || (over && (pastClock(session.session) || (!!safetyReader && !!me.waits))));
        const sttStart = gate ? seams.clock() : 0;
        const stt = await sttNow(gate ? (read) => { gate.stt = read; } : undefined);
        if (gate) gate.sttMs = seams.clock() - sttStart;
        if (left()) { report("inactive"); return none; }
        if (stt !== "open") { report("cap"); return capClose(stt, null, childText, me); }
        if (inactive()) { report("inactive"); return none; }
        inflight.add(me);
        let ticket: Handle | null = null;
        try {
          if (budget) {
            ticket = budget.admit(need);
            if (!ticket) {
              if (!childText && (inflight.size > 1 || budget.attempts() >= 1)) return none;
              me.waits = true;
              if (over && session.heard) void lastReads();
              const ensureStart = gate ? seams.clock() : 0;
              const state = await budget.ensure();
              if (gate) { gate.block = "awaited"; gate.blockMs = seams.clock() - ensureStart; }
              if (inactive() || left()) { report("inactive"); return none; }
              if (state === "open" && meter && meter.state() !== "open") {
                const coverageStart = gate ? seams.clock() : 0;
                const coverage = await sttNow(gate ? (read) => { if (read === "network") gate.stt = "network"; } : undefined);
                if (gate) gate.sttMs += seams.clock() - coverageStart;
                if (inactive() || left()) { report("inactive"); return none; }
                const current = meter.state();
                if (coverage !== "open") { report("cap"); return capClose(coverage, null, childText, me); }
                if (current !== "open") { report("cap"); return capClose(current ?? "paused", null, childText, me); }
              }
              ticket = state === "open" ? budget.admit(need) : null;
              if (!ticket) {
                report("cap");
                if (!childText && (inflight.size > 1 || budget.attempts() >= 1)) return none;
                return capClose(state === "open" ? "week_used" : state, null, childText, me);
              }
            }
            budget.newTurn();
          }
          report("admitted");
          stalled.delete(me);
          return await admitted(me, ticket, run, childText, say);
        } finally {
          report("error");
          inflight.delete(me);
          me.heard?.();
          if (ticket) budget?.release(ticket);
        }
      };
      const admitted = async (me: Inflight, ticket: Handle | null, run: () => Promise<TextOutput>, childText?: string, say?: VoiceSay): Promise<VoiceTurn> => {
        if (childText && overEarly()) return extraLines([me]);
        let input = run;
        me.fresh = false;
        if (childText && pastClock(session.session) && !session.session.safety.flagged) {
          me.reading = new Promise((done) => { me.heard = () => { me.reading = undefined; done(); }; });
          const found = await lastRead(record, childText, childText, { heard: lateHeard(), earlier: spoken.slice(0, me.at) });
          const severity = found?.severity;
          if (severity ? session.ended : held || found?.unsafe) {
            await raiseLate(found);
            if (inactive()) return none;
          }
          if (severity) input = () => session.safety(severity);
          else if (closing || safetyOver()) {
            if (!found) owed.push({ at: me.at, words: childText });
            return none;
          } else me.heard?.();
        } else if (childText && safetyOver()) return lateLine(me, childText);
        if (childText && input === run && session.ended && !session.session.safety.flagged) return { ...none, ended: true };
        const seen = refusals;
        const before = session.trace().turns.length;
        working++;
        let out: TextOutput;
        listener = say ?? null;
        try {
          const running = input();
          me.answer = running;
          if (say?.begun) { try { say.begun(planOf()); } catch { } }
          out = await running;
        } finally { working--; listener = null; }
        if (ticket) budget?.release(ticket);
        const stopped: Exclude<SpendState, "open"> | null = refusals !== seen ? lastRefusal : null;
        if (me.reading) await raiseUrgent();
        persist(out);
        me.heard?.();
        const from = Math.max(before, told);
        told = session.trace().turns.length;
        const said = voiceTurn(out, from);
        const capAfter = session.ended || stopped ? null : capAfterTurn();
        void capAfter?.catch(() => {});
        await queue;
        if (inactive()) return none;
        if (!session.ended) {
          const after = stopped ?? await (capAfter ?? capAfterTurn());
          if (after !== "open" || owed.length > 0) {
            if (inflight.size > 1) {
              if (stopped && childText && !capping) owed.push({ at: me.at, words: childText });
              return said;
            }
            return capClose(after !== "open" ? after : lastRefusal, said, stopped ? childText : undefined, me);
          }
        }
        return said;
      };
      const call: VoiceCall = {
        ...(live ? {
          live, save: () => { flush(); return queue; },
          lines: () => transcriptOf({ turns: live.turns.map(redacted) }).flatMap((line) => (line.speaker === "note" ? [] : [{ ...line, text: showName(line.text, name) }])),
        } : {}),
        id: record.id,
        get session() {
          return session.session;
        },
        get ended() {
          return session.ended;
        },
        get lost() {
          return lost;
        },
        get replaced() {
          return replaced;
        },
        get revision() {
          return record.revision;
        },
        get working() { return working > 0; },
        onGuidance(listener) { hearGuidance = listener; },
        onPreparation(listener) { hearPreparation = listener; },
        prepare: (input) => !inactive() && !session.ended && !working && !pastClock(session.session) && !!budget && session.prepare(input),
        get pendingFinal() {
          return pendingFinal ? structuredClone(pendingFinal) : null;
        },
        get boardSnapshot() { return structuredClone(record.boardHistory?.delivery ?? { events: [] }); },
        get acknowledged() { return [...acknowledged]; },
        async acknowledge(id) {
          if (acknowledged.includes(id)) return !lost;
          acknowledged.push(id);
          let saved = false;
          later(async () => {
            if (lost || record.status !== "live" || !record.live) return;
            const change: CallChange = { live: { ...record.live, acknowledged: [...acknowledged] } };
            if (!(await put(change))) { lose(true); return; }
            record = { ...record, ...change, revision: record.revision + 1 };
            saved = true;
          });
          await queue;
          return saved;
        },
        async observeBoard(snapshot, redrawing = []) {
          const copy = structuredClone(snapshot);
          if (!inactive() && !session.ended) session.boardFates(snapshotFates(copy).filter((f) => f.fate !== "cancelled" || !redrawing.includes(f.batchId)).slice(-32));
          later(async () => {
            if (lost || record.status === "ended") return;
            const boardHistory = voiceBoardHistory(copy, record.live?.text.session.startedAt ?? seams.clock(), seams.clock(), record.boardHistory);
            const change: CallChange = { boardHistory };
            if (!(await put(change))) { lose(true); return; }
            record = { ...record, ...change, revision: record.revision + 1 };
          });
          await queue;
          if (lost) throw new Error("The observed board could not be saved.");
        },
        boardRefused(batchIds) {
          if (inactive() || session.ended) return;
          session.boardFates(batchIds.slice(-32).map((batchId) => ({ batchId, fate: "skipped" as const })));
        },
        start: (options) => turn(() => session.start(options)),
        child: (text, options, say) => turn(() => session.child(text.trim().slice(0, MAX_CHILD_TEXT), options), text.trim().slice(0, MAX_CHILD_TEXT), say),
        ...(safetyReader ? { readLate(text: string | null) {
          if (inactive()) return;
          closing = over = true;
          extraLines(heldLines(text ?? ""));
        }, onCapClose(take: () => string | null) { takeHeld = take; } } : {}),
        tick: () => turn(() => session.tick(), undefined, undefined, session.session.helloDue ? 1 : 2),
        writing: (status) => turn(() => session.writing(status), undefined, undefined, 2),
        async limit() {
          live?.replied();
          flush();
          void stopBudget();
          closing = over = true;
          void raiseUrgent();
          let stopped: Promise<void> | undefined;
          const stop = () => (stopped ??= stopMeter());
          if (nextRead() || session.heard) {
            await stop();
            await lastReads();
          }
          await closeCall(async (final, extra, tell) => {
            await final.tick();
            return end(record, pkg, final, {}, extra, record.startedAt === null, false, false, tell);
          }, stop);
          await stop();
        },
        async connection(kind, when) {
          if (kind === "child_left" && when !== undefined) leftAt = when;
          const event: ConnectionEvent = { kind, at: seams.clock() };
          later(async () => {
            if (lost) return;
            try {
              const at = await log.append({ ...event, callId: record.id, parentId: record.parentId, childId: record.childId }, record.revision);
              if (at === null) { lose(true); return; }
              record = { ...record, revision: record.revision + 1 };
            } catch (e) {
              lose();
              console.error("[maya voice] connection event not stored", record.id, kind, e instanceof Error ? e.message : String(e));
            }
          });
          await queue;
        },
        async meter(options?: { hold?: boolean }) {
          budget?.tick();
          if (!meter || inactive() || session.ended) return null;
          const state = await meter.ensure(options);
          if (state === "open" || inactive() || session.ended) return null;
          if (live) return { ...none, say: [SPEND_CLOSE[state].line], ended: true, detail: SPEND_CLOSE[state].detail };
          const closed = await capClose(state, null);
          return closed.ended || lost ? closed : null;
        },
        raise(severity) {
          const flag: CallFlag = { level: safetyLevel(severity), at: iso(seams.clock()) };
          if (!risen(wanted, flag)) return safety.settled();
          wanted = flag;
          return safety.track((async () => {
            if (!(await safety.untilStored(async () => { await store.raise(record.id, flag); }))) {
              if (wanted === flag) wanted = record.flag;
              return;
            }
            monitorCallChange(record, { flag });
            later(async () => { if (risen(record.flag, flag)) record = { ...record, flag }; });
            await safety.untilStored(() => seams.alerts.send({ id: record.id, kind: record.kind, parentId: record.parentId, childId: record.childId, flag }));
            await queue;
          })());
        },
        cover: () => meter?.cover().catch(() => false) ?? Promise.resolve(true),
        keepWords: (words) => (words.length ? safety.track(safety.untilStored(() => store.keepWords(record.id, words)).then(() => {})) : Promise.resolve()),
        kept: () => safety.settled(),
        release: stopMeter,
        spoken: (text) => meter?.spoken(text) ?? Promise.resolve(),
        async end(how) {
          live?.replied();
          flush();
          const settledBudget = stopBudget();
          closing = over = true;
          await queue;
          void raiseUrgent();
          await stopMeter();
          if (nextRead()) {
            await lastReads();
            await queue;
          }
          await lastAlert;
          if (lost) {
            await alerted();
            await settledBudget;
            return;
          }
          if (record.status === "live") {
            await closeCall((final, extra, tell) => end(record, pkg, final, how, extra, record.startedAt === null, !!live && !!how.detail && spendCloseOf(how.detail) !== null, false, tell));
          } else if (!record.learningEventId || !record.profileRebuiltAt) {
            later(async () => {
              record = await afterEnd(record, record.live ? session : null);
            });
          }
          await queue;
          await settledBudget;
        },
        settled: () => queue,
        spendSettled: () => budget?.drained() ?? Promise.resolve(),
      };
      return { ok: true, call };
    },

    async flagUnread(id) {
      const level = "safety_concern";
      const owed = (r: CallRecord | null): r is CallRecord => r?.mode === "voice" && r.status === "live" && rank(r.flag) < rank({ level }) && needsReading(r.live?.text.live?.unchecked ?? []);
      const seen = await store.get(id);
      if (!owed(seen)) return;
      const left = await abandoned(seen);
      if (!owed(left)) return;
      const flag: CallFlag = { level, at: iso(seams.clock()) };
      const safety = safetyWrites({ after, clock: seams.clock, failed: () => monitorProduct("maya.recovery_failed", { callId: id, step: "safety" }) });
      let raised = false;
      const stored = await safety.untilStored(async () => {
        if (!(await store.raise(id, flag, left.revision))) {
          const kept = (await store.get(id))?.flag;
          if (kept?.level !== level || Date.parse(kept.at) !== Date.parse(flag.at)) return;
        }
        raised = true;
      });
      if (!stored || !raised) return;
      monitorCallChange(left, { flag });
      await safety.untilStored(() => alert({ ...left, flag }));
    },

    async input(id, revision, input, childName, say) {
      if (!checkInput(input)) return { ok: false, error: "invalid_input" };
      const record = await store.get(id);
      if (!record) return { ok: false, error: "not_found" };
      if (record.revision !== revision) return { ok: false, error: "conflict" };
      if (record.status === "ended") {
        if (input.type !== "end" || !record.trace) return { ok: false, error: "conflict" };
        await alertOwed(record);
        const final = record.live ? textSession(record, record.live.package, idleModel(record), savedName(record.live.text) ?? childName, record.live.text) : null;
        const done = await afterEnd(record, final);
        return result(done, done.trace!, null);
      }
      if (!record.live) return { ok: false, error: "conflict" };
      if (record.mode === "voice") {
        const started = record.startedAt === null ? null : Date.parse(record.startedAt);
        if (input.type !== "end" || (started !== null && seams.clock() - started < VOICE_CALL_STALE_MS)) return { ok: false, error: "voice_call" };
        const session = textSession(record, record.live.package, idleModel(record), savedName(record.live.text) ?? childName, record.live.text);
        const detail = started === null ? "Maya did not join the voice call" : "the voice call stopped without an end";
        const stored = async (endedAt: number): Promise<CallChange> => {
          const events = seams.connections ? await seams.connections.read(record.id) : [];
          return { connectedSeconds: connectedSeconds(events, Math.max(endedAt, ...events.map((e) => e.at))) };
        };
        const ended = await end(record, record.live.package, session, { detail }, stored, started === null, false, started === null, alertOwed);
        return ended ? result(ended, ended.trace!, null) : { ok: false, error: "conflict" };
      }
      const { package: pkg, text: saved } = record.live;
      const name = savedName(saved) ?? childName;
      if (input.type === "child" && record.kind === "chat") {
        const stopped = textSession(record, pkg, idleModel(record), name, saved);
        const was = stopped.interrupted;
        if (was) {
          if (was.text !== input.text.trim()) return { ok: false, error: "conflict" };
          const out = await stopped.settleInterrupted();
          const settled = await save(record, pkg, stopped);
          return settled ? result(settled, settled.trace ?? stopped.trace(), out) : { ok: false, error: "conflict" };
        }
      }
      if (input.type !== "end") {
        const state = await spendState(record);
        if (state !== "open") {
          const closed = await closeAtCap(record, state, name, undefined, input.type === "child" ? input.text.trim() : undefined, [], input.type === "child" ? { fresh: input.text.trim() } : {});
          if (!closed) return { ok: false, error: "conflict" };
          return { ok: true, view: callView(closed.record, closed.record.trace!, await alertsOf(closed.record)), output: { say: closed.say, newBatches: 0, safetyMessage: closed.safetyMessage } };
        }
      }
      if (input.type === "child") {
        const late = await closeAtClock(record, name, input.text.trim());
        if (late) return { ok: true, view: callView(late.record, late.record.trace!, await alertsOf(late.record)), output: { say: late.say, newBatches: 0, safetyMessage: late.safetyMessage } };
      }
      let refusal: Exclude<SpendState, "open"> | null = null;
      const asked = seams.model(record.model, spendCall(record));
      const model = asked && watched(asked, (state) => { refusal = state; });
      if (!model) {
        const session = textSession(record, pkg, idleModel(record), name, saved);
        const ended = await end(record, pkg, session, { detail: "the model this call started with is no longer available" });
        return ended ? result(ended, ended.trace!, null) : { ok: false, error: "conflict" };
      }
      const checkpoint = store.checkpoint?.bind(store);
      const hear = seams.streamChat === true && say && checkpoint && record.kind === "chat" && input.type === "child" ? {
        onSayPart: (sentence: string, index: number, board: Batch[]) => say.part(sentence, index, board.length ? board : undefined),
        persist: async () => {
          if (!await checkpoint(record.id, record.revision, { package: pkg, text: await session.saved() })) return false;
          if (store.stands) return store.stands(record.id, record.revision);
          const owner = await store.get(record.id);
          return owner?.revision === record.revision && owner.status === "live";
        },
      } : undefined;
      const session = textSession(record, pkg, model, name, saved, undefined, undefined, undefined, undefined, undefined, undefined, { ...hear, safetyReader: seams.safetyReader?.(model.id, spendCall(record)) });
      let out: TextOutput | null = null;
      let saved2: CallRecord | null = null;
      if (input.type === "end") {
        saved2 = await end(record, pkg, session, { reason: "child_stopped" });
      } else {
        try {
          if (input.type === "child" && input.fates?.length) session.boardFates(input.fates);
          out = input.type === "child" ? await session.child(input.text.trim()) : input.type === "tick" ? await session.tick() : await session.writing(input.status);
        } finally {
          saved2 = await save(record, pkg, session);
        }
      }
      if (!saved2) return { ok: false, error: "conflict" };
      if (saved2.status === "live" && input.type !== "end") {
        const stopped: Exclude<SpendState, "open"> | null = refusal;
        const state = stopped ?? await spendState(saved2);
        if (state !== "open") {
          const closed = await closeAtCap(saved2, state, name, undefined, stopped && input.type === "child" ? input.text.trim() : undefined);
          if (!closed) return { ok: false, error: "conflict" };
          return {
            ok: true, view: callView(closed.record, closed.record.trace!, await alertsOf(closed.record)),
            output: { say: [...(out?.say ?? []), ...closed.say], newBatches: out?.board.length ?? 0, safetyMessage: out?.safetyMessage ?? closed.safetyMessage },
          };
        }
      }
      return result(saved2, saved2.trace ?? session.trace(), out);
    },

    async appendInk(id, owner, from, events) {
      const read = Array.isArray(events) && events.length >= 1 && events.length <= MAX_INK_EVENTS ? events.map(readInkEvent) : null;
      const first = typeof from === "number" && Number.isInteger(from) ? from : 0;
      if (!read || read.some((e) => e === null) || first < 1 || first + read.length - 1 > MAX_INK_SEQ) return { ok: false, error: "invalid_input", held: 0 };
      const appended = await store.appendInk(id, owner, first, read as InkEvent[]);
      if (appended.status === "saved") return { ok: true, held: appended.held };
      if (appended.status === "not_found" && siblingChat(await store.get(id), owner)) return { ok: false, error: "not_this_desk", held: 0 };
      return { ok: false, error: appended.status, held: appended.held };
    },

    async readInk(id, owner) {
      const record = await store.get(id);
      if (siblingChat(record, owner)) return { ok: false, error: "not_this_desk" };
      if (!record || record.kind !== "chat" || record.mode !== "text" || record.parentId !== owner.parentId || record.childId !== owner.childId) return { ok: false, error: "not_found" };
      const log = await store.readInk(id);
      return { ok: true, events: log.length > 0 ? log : inkLog(record.childInk ?? createHistory()) };
    },

    async view(id) {
      const record = await store.get(id);
      return record && recordView(record, [], record.mode === "text" ? await store.readInk(id) : []);
    },
  };
}
