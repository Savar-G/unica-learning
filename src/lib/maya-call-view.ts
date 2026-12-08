// What the admin screens show of a Maya call, split out of src/lib/maya-call.ts: the view's shapes, its transcript,
// free talk and board from the call's trace, and the board's playback.
import { applyBatch, boardView, createScene, type Batch } from "@/lib/board";
import { createHistory, mayaWrites, withChildInk, withInkLog, type BoardHistory, type InkEvent } from "@/lib/board-history";
import { fitView, type PlayStep } from "@/lib/board-svg";
import type { Outcome } from "@/lib/maya";
import type { AlertState, CallFlag } from "@/lib/maya-call-flag";
import type { CallKind, CallRecord, CallStatus } from "@/lib/maya-call";
import { childExchangeTarget, selectedObject, selectionOffer } from "@/lib/maya/session";
import type { SelectedObject, SelectionOffer } from "@/lib/maya/board-selection";
import type { ExchangeTarget } from "@/lib/maya/checked-exchange";
import { SPEND_CLOSE, spendCloseOf } from "@/lib/maya-spend";
import type { MayaTrace } from "@/lib/maya-trace";
import type { QuestionRef } from "@/lib/question-package";

/** Ink is taken this long after the call ended, and not later (R625-6). */
export const INK_AFTER_END_MS = 5 * 60_000;

/** One line of the transcript, as the admin reads it. */
export interface TranscriptLine {
  speaker: "maya" | "child" | "note";
  text: string;
  /** Seconds from the start of the call. */
  second: number;
}

/** One piece of Maya's own words in a call (D-197), as the admin reads it: both checks and what was said. */
export interface FreeTalkLine {
  /** Seconds from the start of the call. */
  second: number;
  proposed: string;
  /** The code guards: null when they passed, else why not. */
  code: string | null;
  review: "pass" | "fail" | "error" | "not_run";
  rules: string[];
  reason: string | null;
  shown: string;
  said: boolean;
}

/** What the admin screens show of a call: no saved session state. */
export interface CallView {
  id: string;
  kind: CallKind;
  mode: CallRecord["mode"];
  /** Voice calls: what carried the call, and the time the child and Maya were both connected. */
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
  /** D-197: whether free talk was on, the review's model, and every piece of Maya's own words with both checks. */
  scopeRefusals?: import("@/lib/maya").ScopeRefusal[];
  freeTalk: { on: boolean; reviewer: string | null; lines: FreeTalkLine[] };
  /** Maya's board batches, in order. */
  batches: Batch[];
  exchange?: ExchangeTarget;
  exchangeResult?: string;
  /** #1152: what the child may point to now, and the object their last answered tap named. */
  selection?: SelectionOffer;
  selected?: SelectedObject;
  /** Saved board times and child ink, for the admin replay. Older calls rebuild this from their trace. */
  boardHistory: BoardHistory;
  /** Service diagnostics belong only in the closed technical details. */
  technicalNotes: string[];
  outcome: Outcome | null;
  counts: CallRecord["counts"];
  learningEventId: string | null;
  profileRebuiltAt: string | null;
  /** The call's parent note is not written yet. */
  notePending: boolean;
  /** The call's highest flag so far (#333), and its internal alerts. */
  flag: CallFlag | null;
  alerts: AlertState[];
}

/** The model id of the fake rule player (src/lib/maya-model-fake.ts). */
export const FAKE_MODEL_ID = "fake";

/** The board batches of a trace or a live session, as the board core took them. */
// B2: `after` goes with a batch, so the desk can skip a batch whose earlier batch it skipped.
export const batchesOf = (board: readonly { transactionId: string; commands: readonly unknown[]; after?: readonly string[] }[]): Batch[] => board.map((b) => ({ transactionId: b.transactionId, commands: b.commands, ...(b.after?.length ? { after: [...b.after] } : {}) }));

function replayableBoard(trace: MayaTrace): MayaTrace["board"] {
  if (!trace.checkedExchange) return trace.board;
  const excluded = new Set(trace.checkedExchange.turns.flatMap((turn) => turn.actions)
    .filter((action) => action.fate === "skipped" || action.fate === "cancelled").map((action) => action.batchId));
  for (const batch of trace.board) {
    if (batch.after?.some((id) => excluded.has(id))) excluded.add(batch.transactionId);
  }
  return trace.board.filter((batch) => !excluded.has(batch.transactionId));
}

/** The transcript from a trace: the child's turns, Maya's words, and notes for writing, waits and failures. */
function transcriptOf(trace: MayaTrace): TranscriptLine[] {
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

/** Every piece of Maya's own words in a trace, with both checks and what was said (D-197). */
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

/** The board history of a finished call: Maya's batches at their times from the start (no child ink in a text call). */
export function boardHistoryOf(trace: MayaTrace): BoardHistory {
  const start = trace.turns.find((t) => t.kind === "start")?.at ?? 0;
  let h = createHistory();
  for (const b of replayableBoard(trace)) {
    const r = mayaWrites(h, { transactionId: b.transactionId, commands: b.commands }, Math.max(0, b.at - start));
    if (r.ok) h = r.history;
  }
  return h;
}

/** The board for the screen: each batch as the board core draws it, and a view box around all the work. */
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

/**
 * The latest time of the child's ink on a call's board, in ms from the call's start (R625-3): the call's end (or its last
 * turn while live), plus the time a board is still taken after the end.
 */
function inkWindowEnd(trace: MayaTrace): number {
  const start = trace.turns.find((t) => t.kind === "start")?.at ?? 0;
  const end = trace.endedAt ? Date.parse(trace.endedAt) : Math.max(start, ...trace.turns.map((t) => t.at));
  return Math.max(0, end - start) + INK_AFTER_END_MS;
}

export function callView(record: CallRecord, trace: MayaTrace, alerts: AlertState[] = [], ink: readonly InkEvent[] = []): CallView {
  // A missing delivery field identifies the legacy contract. An explicit empty delivery is authoritative.
  const observed = record.mode === "voice" && record.boardHistory?.delivery !== undefined;
  const recorded = record.boardHistory ?? boardHistoryOf(trace);
  // A text call's board carries the child's ink from the desk (#534); a voice call's ink is in its observed board.
  const window = { endMs: inkWindowEnd(trace) };
  const history = record.mode !== "text" ? recorded : ink.length > 0 ? withInkLog(recorded, ink, window) : withChildInk(recorded, record.childInk ?? null, window);
  const exchange = record.status === "live" && record.live ? childExchangeTarget(record.live.text.session) : undefined;
  const exchangeResult = trace.checkedExchange?.turns.find((t) => t.childAction)?.actions[0]?.batchId;
  const live = record.status === "live" && record.live ? record.live.text.session : null;
  const selection = live ? selectionOffer(live) : undefined;
  const selected = live ? selectedObject(live) : undefined;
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
    batches: observed ? history.events.flatMap(e => e.kind === "maya" ? [{ transactionId: e.batchId, commands: e.commands }] : []) : batchesOf(replayableBoard(trace)),
    ...(exchange ? { exchange } : {}),
    ...(exchangeResult ? { exchangeResult } : {}),
    ...(selection ? { selection } : {}),
    ...(selected ? { selected } : {}),
    boardHistory: history,
    technicalNotes: trace.turns.flatMap((t) => t.kind === "technical" ? [t.detail] : []),
    outcome: record.outcome ?? trace.outcome,
    counts: record.counts,
    learningEventId: record.learningEventId,
    profileRebuiltAt: record.profileRebuiltAt,
    notePending: record.notePending !== null,
    flag: record.flag,
    alerts,
  };
}
