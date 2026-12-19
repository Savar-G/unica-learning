import { voiceDisconnectReason, type VoiceDisconnectReason } from "./maya-voice-close-reason";

export const VOICE_START_MARK_VERSION = 1;

export type VoiceStartEvent =
  | "prepare_requested"
  | "ticket_begin" | "ticket_end"
  | "module_ready"
  | "room_connect_begin" | "room_connect_end"
  | "prepare_ready"
  | "prepare_dropped"
  | "agent_present"
  | "agent_track_subscribed"
  | "call_start_begin" | "call_start_end"
  | "tap"
  | "prejoin_decision"
  | "prejoin_wait_end"
  | "mic_begin" | "mic_end"
  | "start_audio_begin" | "start_audio_end"
  | "remote_playback"
  | "hang_up_button" | "hang_up_requested" | "hang_up_rpc_begin" | "hang_up_rpc_end"
  | "component_close" | "call_replaced" | "page_lifecycle"
  | "sdk_reconnecting" | "sdk_signal_reconnecting" | "sdk_reconnected" | "sdk_disconnected"
  | "maya_live";

export type VoiceTapLabel = "connect" | "connect_again" | "start_the_call" | "try_again";
export type PrejoinDecision = "reuse_ready" | "reuse_pending" | "fresh";
export type PrejoinReason =
  | "ready"
  | "pending"
  | "not_prepared"
  | "other_call"
  | "closed"
  | "prejoin_failed"
  | "prejoin_timeout";
export type PrejoinStage = "none" | "ticket" | "module" | "connect" | "ready";
export type PrejoinDropReason = "left" | "expired" | "disconnected" | "failed" | "other_call" | "abandoned";
export type PremadeState = "ready" | "starting" | "none";

export interface VoiceStartDetail {
  ok?: boolean;
  disconnectReason?: VoiceDisconnectReason;
  lifecycle?: "pagehide" | "beforeunload" | "freeze";
  label?: VoiceTapLabel;
  decision?: PrejoinDecision;
  reason?: PrejoinReason;
  prejoin?: PrejoinStage;
  drop?: PrejoinDropReason;
  premade?: PremadeState;
}

export interface VoiceStartMark extends VoiceStartDetail {
  v: typeof VOICE_START_MARK_VERSION;
  clock: "browser";
  callId: string;
  attempt: string | null;
  seq: number;
  event: VoiceStartEvent;
  at: number;
  origin: number;
}

export const MAX_MARKS = 400;

export interface VoiceStartTrace {
  mark(callId: string, attempt: string | null, event: VoiceStartEvent, detail?: VoiceStartDetail): VoiceStartMark;
  marks(): VoiceStartMark[];
  clear(): void;
}

const DETAIL_KEYS = ["ok", "label", "decision", "reason", "prejoin", "drop", "premade"] as const;

export function createVoiceStartTrace(deps: { now(): number; origin(): number; max?: number }): VoiceStartTrace {
  const ring: VoiceStartMark[] = [];
  const max = deps.max ?? MAX_MARKS;
  let seq = 0;
  return {
    mark(callId, attempt, event, detail = {}) {
      const m: VoiceStartMark = { v: VOICE_START_MARK_VERSION, clock: "browser", callId, attempt, seq: ++seq, event, at: Math.round(deps.now() * 10) / 10, origin: deps.origin() };
      for (const k of DETAIL_KEYS) if (detail[k] !== undefined) (m as unknown as Record<string, unknown>)[k] = detail[k];
      if (detail.disconnectReason !== undefined) {
        const allowed = Array.from({ length: 17 }, (_, n) => voiceDisconnectReason(n));
        m.disconnectReason = allowed.includes(detail.disconnectReason) ? detail.disconnectReason : "unknown";
      }
      if (["pagehide", "beforeunload", "freeze"].includes(detail.lifecycle ?? "")) m.lifecycle = detail.lifecycle;
      ring.push(m);
      if (ring.length > max) ring.splice(0, ring.length - max);
      return m;
    },
    marks: () => ring.slice(),
    clear: () => { ring.length = 0; },
  };
}

let shared: VoiceStartTrace | null = null;

export function voiceStartTrace(): VoiceStartTrace {
  if (shared) return shared;
  const perf = typeof performance !== "undefined" ? performance : null;
  shared = createVoiceStartTrace({ now: () => perf?.now() ?? 0, origin: () => perf?.timeOrigin ?? 0 });
  if (typeof window !== "undefined") {
    const trace = shared;
    try { Object.defineProperty(window, "__unicaVoiceStartMarks", { configurable: true, get: () => trace.marks() }); } catch {}
  }
  return shared;
}

export const voiceStartMarks = (): VoiceStartMark[] => voiceStartTrace().marks();

export function newAttemptId(): string {
  try { return crypto.randomUUID(); } catch { return `a-${Math.random().toString(36).slice(2, 12)}`; }
}
