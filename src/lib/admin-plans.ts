import type { CardSetupRow } from "@/lib/admin-store";
import { shownWorkbookEmailStatus } from "@/lib/workbook-email";

export type PlanState = "not_saved" | "card_saved" | "free_month" | "paying" | "payment_failed" | "paused" | "cancelled" | "check";

export const PLAN_STATE_TEXT: Record<PlanState, string> = {
  not_saved: "Card not saved", card_saved: "Card saved", free_month: "Free month", paying: "Paying",
  payment_failed: "Payment failed", paused: "Paused", cancelled: "Cancelled", check: "Check in Stripe",
};

type PlanCard = Pick<CardSetupRow, "card_saved_at" | "planStarted" | "planKind">;

export function planState(c: PlanCard): PlanState {
  switch (c.planKind) {
    case "free_month": return "free_month";
    case "paying": return "paying";
    case "payment_failed": return "payment_failed";
    case "paused": return "paused";
    case "ending": case "ended": return "cancelled";
  }
  if (!c.card_saved_at) return "not_saved";
  return c.planStarted === false ? "card_saved" : "check";
}

const FAMILY_RANK: PlanState[] = ["paying", "free_month", "payment_failed", "paused", "card_saved", "check", "cancelled", "not_saved"];
const SUMMARY: PlanState[] = ["card_saved", "free_month", "paying", "cancelled", "not_saved", "payment_failed", "paused", "check"];
const ALWAYS = new Set<PlanState>(["card_saved", "free_month", "paying", "cancelled"]);

export function familyPlanCounts(cards: readonly (PlanCard & Pick<CardSetupRow, "parent_id">)[], isTest: (parentId: string) => boolean) {
  const family = new Map<string, PlanState>();
  for (const c of cards) {
    if (isTest(c.parent_id)) continue;
    const s = planState(c), was = family.get(c.parent_id);
    if (!was || FAMILY_RANK.indexOf(s) < FAMILY_RANK.indexOf(was)) family.set(c.parent_id, s);
  }
  const n = (s: PlanState) => [...family.values()].filter((v) => v === s).length;
  return { total: family.size, states: SUMMARY.map((state) => ({ state, text: PLAN_STATE_TEXT[state], n: n(state) })).filter((s) => ALWAYS.has(s.state) || s.n > 0) };
}

export type NeedReason = "start_stuck" | "start_due" | "email";
type NeedCard = PlanCard & Pick<CardSetupRow, "id" | "stripe_customer_id" | "stuckPlanStart" | "firstWorkbook" | "workbookEmails" | "workbookEmailsReadAt">;

export function emailsToCheck(c: Pick<CardSetupRow, "workbookEmails" | "workbookEmailsReadAt">, now: number) {
  return (c.workbookEmails ?? []).filter((r) => ["failed", "unknown"].includes(shownWorkbookEmailStatus(r, c.workbookEmailsReadAt ?? now)));
}

export function needReasons(c: NeedCard, now: number): NeedReason[] {
  const out: NeedReason[] = [];
  if (c.stuckPlanStart) out.push("start_stuck");
  else if (c.planStarted === false && c.card_saved_at && c.stripe_customer_id && c.firstWorkbook?.delivered === true) out.push("start_due");
  if (emailsToCheck(c, now).length > 0) out.push("email");
  return out;
}

export function needsYou<C extends NeedCard>(cards: readonly C[], now: number) {
  const groups: Record<NeedReason, { card: C; reasons: NeedReason[] }[]> = { start_stuck: [], start_due: [], email: [] };
  for (const card of cards) {
    const reasons = needReasons(card, now);
    if (reasons.length) groups[reasons[0]].push({ card, reasons });
  }
  return groups;
}
