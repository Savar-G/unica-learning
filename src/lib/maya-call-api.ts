// What a Maya call offers its callers (split out of src/lib/maya-call.ts, which re-exports it): a new call's input, an
// input's result, the desk's ear on a chat turn and the calls themselves.
import type { Batch } from "@/lib/board";
import type { InkEvent } from "@/lib/board-history";
import type { BoardFateReport } from "@/lib/maya-text";
import type { SpendState } from "@/lib/maya-spend";
import type { CallView } from "@/lib/maya-call-view";
import type { OpenVoiceResult } from "@/lib/maya-call-voice";
import type { CallInput, CallKind, InkOwner } from "@/lib/maya-call";

/** A new call. */
export interface StartInput {
  confirmWorkbook?: boolean;
  kind: CallKind;
  parentId: string;
  childId: string;
  childName: string | null;
  grade?: number;
  package: unknown;
  startedBy: string | null;
  /** The call's id when the caller made it first (a desk chat names its call before it exists). */
  id?: string;
  /** The call's end when it is shorter than 10 minutes (ms). A family voice call passes it when the child's week has less than 10 minutes left; tests use it for short calls. */
  limitMs?: number;
  /**
   * #1200, a family voice call only: the desk chat on the same question the child switched from (src/lib/maya-call-resume.ts).
   * A chat of another parent, child or question, or no such chat, refuses the start (`not_found`).
   */
  fromChat?: string;
  fromChatFates?: BoardFateReport[];
}

export type CallResult =
  | { ok: true; view: CallView; output: { say: string[]; newBatches: number; safetyMessage: string | null; exchangeTurnId?: string } }
  | { ok: false; error: "not_found" | "not_test_family" | "invalid_question" | "invalid_input" | "conflict" | "model_unavailable" | "voice_call" | Exclude<SpendState, "open"> };

/**
 * #1107: the desk's ear on one chat child turn while it runs (the streaming contract of src/lib/maya-text.ts, as a voice
 * call's `VoiceSay.part`): each checked sentence, with the child's name filled, in index order and once; a sentence given
 * is never taken back. The finished turn's reply holds the same sentences in the same order, then any that follow. A
 * listener that throws changes nothing of the turn.
 */
export interface TextSay { part(sentence: string, index: number, board?: Batch[]): void }

export interface MayaCalls {
  start(input: StartInput): Promise<CallResult>;
  /** Makes a voice call's record, not started: Maya's worker starts it when the child joins. */
  startVoice(input: StartInput): Promise<CallResult>;
  /** Opens a live voice call in the worker, with the providers that carry it. */
  openVoice(id: string, providers: { speechToText: string; voice: string }, childName: string | null): Promise<OpenVoiceResult>;
  /** `say` (#1107): hears a chat child turn's checked sentences while it runs; ignored for any other call or input. */
  input(id: string, revision: number, input: CallInput, childName: string | null, say?: TextSay): Promise<CallResult>;
  /**
   * Appends the child's ink events of a chat (#635): `events` (plain data, read here) at sequences `from`, `from + 1`, …;
   * the call keeps each sequence once. For a chat of this parent and child, live or ended a few minutes ago; never
   * raises the call's revision. `held` is the last sequence the call holds, which the desk sends on from.
   * `not_this_desk`: a chat of this family that is another child's (#652): an answer about the desk that asked, which
   * says nothing about the ink. `not_found`: no chat of this desk has this id (no call, another family's call or a call of
   * another kind, all alike, R654), so the ink can never go.
   */
  appendInk(id: string, owner: InkOwner, from: unknown, events: unknown): Promise<{ ok: true; held: number } | { ok: false; error: "invalid_input" | "not_found" | "not_this_desk" | "busy" | "closed" | "gap"; held: number }>;
  /**
   * A chat's ink log for its own desk (#635). `not_this_desk`: a chat of this family that is another child's (#652);
   * `not_found`: no chat of this desk has this id (another family's call and a call of another kind answer the same). A chat from before the log (R639-4) that has no event yet answers its
   * whole-board copy as a log; the store turns that copy into events before it appends the first new one, so the
   * sequences are the same.
   */
  readInk(id: string, owner: InkOwner): Promise<{ ok: true; events: InkEvent[] } | { ok: false; error: "not_found" | "not_this_desk" }>;
  view(id: string): Promise<CallView | null>;
}
