import { dayOf, familyWhen, formatInZone, localDateTime, type FamilyZone } from "@/lib/family-time";
import type { Batch } from "@/lib/board";
import { SAFETY_GUIDANCE } from "@/lib/maya/safety-guidance";
import type { CallView, TranscriptLine } from "@/lib/maya-call";
import type { WorkbookQuestionRef } from "@/lib/question-package";
import { childSpendLine, type SpendState } from "@/lib/maya-spend";

export const CHAT_MESSAGES = 60;
export interface ChatUsage {
  used: number; left: number; resetsAt: number; backAt: string;
  spend?: ChatSpend | null;
}
export interface ChatSpend { state: SpendState; notice: boolean; resetsAt: number; zone: FamilyZone }
export const chatSpendLine = (usage: ChatUsage | null): string | null =>
  usage?.spend ? childSpendLine(usage.spend.state, usage.spend.resetsAt, usage.spend.zone) : null;
export interface ChatView {
  id: string; revision: number; ended: boolean; transcript: TranscriptLine[]; batches: Batch[];
  question?: WorkbookQuestionRef;
  pending?: boolean;
  hint: number; safetyMessage: string | null;
}
export interface ChatReply { usage: ChatUsage; chat: ChatView | null; error?: string; errorLine?: string; admission?: "accepted" | "refused" }

export function chatWindow(now: number, zone: FamilyZone) {
  const day = dayOf(now, zone);
  return { start: localDateTime(day.start, zone), end: day.resetsAt };
}
export function chatUsage(used: number, now: number, zone: FamilyZone): ChatUsage {
  const { end } = chatWindow(now, zone);
  return { used, left: Math.max(0, CHAT_MESSAGES - used), resetsAt: end, backAt: familyWhen(end, zone) };
}
export const chatCapLine = () => "You used all your messages for today. We can chat again tomorrow.";

export function showName(text: string, name: string | null | undefined): string {
  const n = name?.trim();
  return n ? text.split("{name}").join(n) : text.replace(/,? ?\{name\}/g, "").replace(/\s{2,}/g, " ").trim();
}

export function childChatView(view: CallView, childName?: string | null): ChatView {
  return {
    id: view.id, revision: view.revision, ended: view.status === "ended",
    ...(view.question.source === "workbook" ? { question: view.question } : {}),
    transcript: view.transcript.filter((t) => t.speaker !== "note").map((t) => ({ ...t, text: showName(t.text, childName) })), batches: view.batches,
    hint: Math.min(3, view.outcome?.highestHint ?? 0),
    safetyMessage: view.outcome?.safetyFlag ? SAFETY_GUIDANCE[view.outcome.safetySeverity ?? "concern"] : null,
  };
}
export const CHAT_MIN_GRADE = 3;
export const chatServesGrade = (grade: number | null | undefined): boolean => typeof grade === "number" && grade >= CHAT_MIN_GRADE;
export function chatLimitLabel(usage: ChatUsage | null, note: string | null, planClosed = false): string {
  if (usage) return `${usage.left} left today`;
  if (planClosed) return "Closed";
  return note ? "Grade 3 and up" : `${CHAT_MESSAGES} messages a day`;
}
export function chatPlanClosedLine(closed: { reason: string; resumesOn?: string | null }, zone: FamilyZone, now: number): string | null {
  switch (closed.reason) {
    case "no_plan":
    case "open":
    case "ending_until_end": return null;
    case "ended": return "Chat with Maya is closed because your family's plan has ended. Ask a grown-up.";
    case "payment_failed": return "Chat with Maya is paused because the last payment did not go through. Ask a grown-up.";
    case "paused": {
      const at = closed.resumesOn ? Date.parse(closed.resumesOn) : Number.NaN;
      if (Number.isFinite(at) && at > now) return `Chat with Maya is paused because your family paused the plan. It starts again on ${formatInZone(closed.resumesOn!, zone, { year: "numeric", month: "long", day: "numeric" })}.`;
      return "Chat with Maya is paused because your family paused the plan. Ask a grown-up.";
    }
    default: return "Chat with Maya is closed because your family's plan is not running. Ask a grown-up.";
  }
}
export const chatGradeLine = () => "Chat and calls with Maya are for Grade 3 and up.";

export function chatFamilyGate(family: { test: boolean; listed: boolean; planOpen?: boolean }, env: Record<string, string | undefined>): "test" | "open_plan" | "plan" | "closed" {
  if (family.test) return "test";
  if (env.MAYA_CHAT_ENABLED === "off") return "closed";
  if (family.planOpen) return "open_plan";
  return family.listed && env.MAYA_CHAT_ENABLED === "on" ? "plan" : "closed";
}

export const getsNoParentNotes = (family: { test: boolean; rehearsal: boolean }): boolean => family.test && !family.rehearsal;

export function rehearsalRefusal(family: { test: boolean; listed: boolean }): "not_test_family" | "not_listed" | null {
  if (!family.test) return "not_test_family";
  return family.listed ? null : "not_listed";
}
