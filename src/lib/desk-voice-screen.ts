import { applyBatch, boardView, createScene } from "@/lib/board";
import type { BoardSnapshot } from "@/lib/board-protocol";
import { fitView, type PlayStep } from "@/lib/board-svg";
import { formatInZone } from "@/lib/family-time";
import { MAYA_NOTICE_DESK_LINE } from "@/lib/maya-notice";
import type { VoiceUsage } from "@/lib/maya-voice-desk";

export type VoiceFlow = "idle" | "mic" | "starting" | "call" | "after";
export type RoomPhase = "ready" | "connecting" | "waiting" | "live" | "ending" | "ended" | "failed";
export type VoiceScreen = "idle" | "mic" | "starting" | "connecting" | "joining" | "live" | "ending" | "retry" | "after";

export function voiceScreen(i: { flow: VoiceFlow; phase: RoomPhase; callEnded: boolean; hungUp: boolean; error: string | null }): VoiceScreen {
  if (i.flow !== "call") return i.flow;
  if (i.callEnded || i.phase === "ended" || i.error === "ended") return "after";
  if (i.hungUp) return "ending";
  switch (i.phase) {
    case "ready":
    case "connecting": return "connecting";
    case "waiting": return "joining";
    case "live": return "live";
    case "ending": return "ending";
    case "failed": return "retry";
  }
}

export const wholeMinutes = (seconds: number): number => Math.floor(Math.max(0, seconds) / 60);

export function voiceLeftLine(leftSeconds: number): string | null {
  const m = wholeMinutes(leftSeconds);
  return m < 1 ? null : `${m} ${m === 1 ? "minute" : "minutes"} left this week`;
}

export const leftWhileLive = (usage: Pick<VoiceUsage, "leftSeconds">, liveSeconds: number): number => Math.max(0, usage.leftSeconds - Math.max(0, liveSeconds));

export const voiceWeekUsed = (usage: Pick<VoiceUsage, "leftSeconds"> | null): boolean => !!usage && usage.leftSeconds < 60;

function backOn(usage: Pick<VoiceUsage, "resetsAt" | "zone">): string {
  const at = Date.parse(usage.resetsAt);
  if (!Number.isFinite(at)) return "next week";
  try { return `on ${formatInZone(at, usage.zone, { weekday: "long" })}`; } catch { return "next week"; }
}
export const voiceWeekUsedLine = (usage: Pick<VoiceUsage, "resetsAt" | "zone">): string =>
  `You've used Maya's call time for this week. She'll be back ${backOn(usage)}.`;

export type MicKind = "idle" | "asking" | "working" | "blocked" | "none" | "failed";
export const MIC_LINE: Record<MicKind, string> = {
  idle: "Check your microphone first.",
  asking: "Your browser will ask to use the microphone. Tap Allow.",
  working: "Your microphone works. Say hello. The bar moves when it hears you.",
  blocked: "The microphone is turned off for this page. Tap the lock or microphone icon near the address bar. Choose Allow. Then tap Check again.",
  none: "We cannot find a microphone. Plug one in. Then tap Check again.",
  failed: "The microphone did not start. Close other apps that use it. Then tap Check again.",
};

const UNAVAILABLE = "Calls with Maya do not work right now. Try again in a moment.";
export function startErrorLine(code: string | undefined, usage: Pick<VoiceUsage, "resetsAt" | "zone"> | null): string {
  switch (code) {
    case "notice_required": return MAYA_NOTICE_DESK_LINE;
    case "voice_week_used": return usage ? voiceWeekUsedLine(usage) : "You've used Maya's call time for this week.";
    case "not_found":
    case "invalid_question": return "Maya cannot call about this question. Pick another question.";
    case "cap":
    case "busy": return "Maya cannot take a call right now. Try again later.";
    case "unavailable": return UNAVAILABLE;
    default: return "The call did not start. Try again in a moment.";
  }
}

export function roomErrorLine(code: string | null): string | null {
  switch (code) {
    case null: return null;
    case "voice_unavailable": return UNAVAILABLE;
    case "ended": return "This call is over.";
    case "technical_issue": return "The call stopped working. Tap Try again.";
    case "disconnected": return "The call was cut off. Tap Try again.";
    case "no_maya": return "Maya did not join. Wait a minute. Then tap Try again.";
    case "failed": return "Something went wrong. Tap Try again.";
    default: return "We could not connect. Check the internet. Then tap Try again.";
  }
}

export const afterCallLine = (call: { safetyMessage: string | null } | null): string =>
  call?.safetyMessage ?? "The call is over. Look at our board. Then write your answer on your paper.";

export function boardOfSnapshot(snapshot: BoardSnapshot): { steps: PlayStep[]; viewBox: string } | null {
  let scene = createScene();
  const steps: PlayStep[] = [];
  for (const event of snapshot.events) {
    if (event.kind !== "batch") continue;
    const r = applyBatch(scene, { transactionId: event.batchId, commands: event.commands });
    if (!r.ok) return null;
    scene = r.scene;
    steps.push({ drawn: r.drawn, erased: r.erased, view: boardView(scene) });
  }
  return { steps, viewBox: fitView(steps.flatMap((s) => s.drawn), 0.03) };
}
