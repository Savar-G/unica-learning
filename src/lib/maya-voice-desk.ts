import { weekOf, type FamilyZone } from "@/lib/family-time";
import { TIME_LIMITS } from "@/lib/maya";
import { childChatView, type ChatView } from "@/lib/maya-chat";
import type { CallStatus, CallView } from "@/lib/maya-call";
import type { VoiceTicket } from "@/lib/maya-voice";
export type { VoiceTicket };
import type { WorkbookQuestionRef } from "@/lib/question-package";

export const VOICE_WEEK_SECONDS = 1800;
export const VOICE_MIN_START_SECONDS = 60;
export const VOICE_CALL_SECONDS = TIME_LIMITS.endAtMs / 1000;

export interface VoiceUsage {
  usedSeconds: number;
  leftSeconds: number;
  limitSeconds: number;
  resetsAt: string;
  zone: FamilyZone;
}

export const voiceWeekLeft = (usedSeconds: number): number => Math.max(0, VOICE_WEEK_SECONDS - Math.max(0, Math.floor(usedSeconds)));

export function voiceCallLimitMs(leftSeconds: number): number | null {
  if (!(leftSeconds >= VOICE_MIN_START_SECONDS)) return null;
  return Math.min(TIME_LIMITS.endAtMs, Math.floor(leftSeconds) * 1000);
}

export interface VoiceCallUse {
  status: CallStatus;
  connectedSeconds: number | null;
  endAtMs?: number | null;
}

export function voiceUsedSeconds(calls: readonly VoiceCallUse[]): number {
  let used = 0;
  for (const c of calls) {
    if (c.status === "live") {
      const own = typeof c.endAtMs === "number" && Number.isFinite(c.endAtMs) && c.endAtMs > 0 ? Math.ceil(c.endAtMs / 1000) : VOICE_CALL_SECONDS;
      used += Math.min(VOICE_CALL_SECONDS, own);
    } else used += Math.max(0, Math.floor(c.connectedSeconds ?? 0));
  }
  return used;
}

export function voiceUsage(usedSeconds: number, now: number, zone: FamilyZone): VoiceUsage {
  const used = Math.max(0, Math.floor(usedSeconds));
  const left = voiceWeekLeft(used);
  return {
    usedSeconds: used,
    leftSeconds: left,
    limitSeconds: Math.min(VOICE_CALL_SECONDS, left),
    resetsAt: new Date(weekOf(now, zone).resetsAt).toISOString(),
    zone,
  };
}

export function voiceSwitchOpen(family: { test: boolean }, env: Readonly<Record<string, string | undefined>>): boolean {
  return family.test || env.MAYA_VOICE_ENABLED === "on";
}

export type VoiceAction =
  | { type: "start"; id: string; question: WorkbookQuestionRef }
  | { type: "token"; id: string }
  | { type: "read"; id: string }
  | { type: "cancel"; id: string };

export type DeskVoiceCall = ChatView & { mode: "voice"; started: boolean; status: CallStatus };

export function deskVoiceCall(view: CallView, childName?: string | null): DeskVoiceCall {
  return { ...childChatView(view, childName), mode: "voice", started: view.startedAt !== null, status: view.status };
}

export interface DeskVoiceReply {
  call: DeskVoiceCall | null;
  ticket?: VoiceTicket;
  usage: VoiceUsage | null;
  error?: string;
}
