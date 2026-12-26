import "server-only";
import { sendPlanStartAlert } from "@/lib/card-plan-alert";
import { CARD_WATCH_MS, sweepCards, sweepPlanReads, writeWindow, type CardCheckSeams, type CardSweep, type PlanReadSweep } from "@/lib/card-reconcile";
import { supabaseCardRows } from "@/lib/card-reconcile-server";
import type { MailTransport } from "@/lib/email-delivery";
import { lowerPlacement } from "@/lib/lower-placement";
import { applyPlanStart } from "@/lib/plan-state";
import { stripePlanProvider, supabasePlanReads, supabasePlanStore } from "@/lib/plan-state-server";
import { monitorProduct } from "@/lib/product-monitoring";
import { stripe, stripeWithin } from "@/lib/stripe";
import { stripeCards } from "@/lib/stripe-subscriptions";
import { isPlanCurrency } from "@/lib/site";
import { planPrice } from "@/lib/subscription-plan";
import { adminClient } from "@/lib/supabase-auth";
import { planStartEmailClaim, sendPlanStartEmail } from "@/lib/workbook-email-server";

const SWEEP_START_MS = 25_000;
const SWEEP_WRITE_MS = 30_000;
export const SWEEP_END_MS = 45_000;

export function liveCardChecks(origin: string, { canWrite = writeWindow(), signal, transport }: { canWrite?: () => boolean; signal?: AbortSignal; transport?: MailTransport } = {}): CardCheckSeams | null {
  const db = adminClient(signal);
  const client = signal ? stripeWithin(signal) : stripe();
  if (!db || !client) return null;
  const rows = supabaseCardRows(db);
  const tellStaffPlacedLower = async (cardId: string) => {
    let reason: "plan_started" | "placement_unread" = "plan_started";
    try {
      const { data, error } = await db.from("card_setups").select("child_id").eq("id", cardId).maybeSingle();
      if (error || !data) throw new Error("Card setup read failed");
      if (!await lowerPlacement(db, data.child_id, signal)) return;
    } catch (e) {
      reason = "placement_unread";
      console.error("[billing] placement of a started plan not read", e instanceof Error ? e.message : "failed");
    }
    monitorProduct("billing.lower_placement_hold", { reason, cardId });
  };
  const mail: MailTransport | undefined = transport && { send: (message, options) => transport.send(message, { signal, mayStart: canWrite, ...options }) };
  return {
    rows,
    stripe: stripeCards(client),
    canWrite,
    async announcePlan(row, start) {
      if (!start.firstCharge) throw new Error("The plan has no first charge date");
      const { data, error } = await db.from("card_setups").select("plan, price, currency").eq("id", row.cardId).maybeSingle();
      if (error || !data || !isPlanCurrency(data.currency)) throw new Error("Card setup read failed");
      const sent = await sendPlanStartEmail(db, { cardId: row.cardId, generation: start.generation, price: planPrice(Number(data.price), data.plan, data.currency), firstChargeAt: start.firstCharge, origin }, mail, canWrite);
      if (sent.status !== "sent") console.warn("[billing] plan start email", sent.status);
      return sent;
    },
    planEmailClaim: (cardId, generation) => planStartEmailClaim(db, cardId, generation),
    planStarted: async (row, start) => {
      const told = tellStaffPlacedLower(row.cardId);
      try {
        await applyPlanStart({ customer: row.customer, cardSetup: row.cardId, generation: start.generation, startedAt: start.at }, { store: supabasePlanStore(db), provider: stripePlanProvider(client) });
      } finally {
        await told;
      }
    },
    alertTeam: (row, start) => sendPlanStartAlert(rows, row, start, { to: process.env.SIGNUP_NOTIFY_EMAIL || null, origin, transport: mail }),
  };
}

export async function sweepCardsNow({ origin, startedAt, transport }: { origin: string; startedAt: number; transport: MailTransport }): Promise<((CardSweep | { error: "run_failed" }) & { planReads: PlanReadSweep | { error: "run_failed" } }) | { error: "run_failed" } | { error: "not_configured" }> {
  const end = new AbortController();
  const timer = setTimeout(() => end.abort(new Error("The sweep's time is over")), Math.max(0, startedAt + SWEEP_END_MS - Date.now()));
  try {
    const seams = liveCardChecks(origin, { canWrite: writeWindow(SWEEP_WRITE_MS, startedAt), signal: end.signal, transport });
    const db = adminClient(end.signal);
    const client = stripeWithin(end.signal);
    if (!seams || !db || !client) return { error: "not_configured" };
    const time = { now: () => Date.now(), startBy: startedAt + SWEEP_START_MS, signal: end.signal };
    const [cards, planReads] = await Promise.all([
      sweepCards(seams, time).then((result): CardSweep | { error: "run_failed" } => {
        if (result.corrected > 0 || result.plans > 0 || result.emails > 0 || result.needsTeam > 0 || result.failed > 0 || result.outOfTime) console.info("[card sweep] run", JSON.stringify(result));
        return result;
      }, (e): { error: "run_failed" } => {
        console.error("[card sweep] run failed", e instanceof Error ? e.message : e);
        return { error: "run_failed" };
      }),
      sweepPlanReads(supabasePlanReads(db), { store: supabasePlanStore(db), provider: stripePlanProvider(client) }, time).then((result): PlanReadSweep | { error: "run_failed" } => {
        if (result.changed > 0 || result.unclear > 0 || result.failed > 0 || result.outOfTime) console.info("[plan state] re-read run", JSON.stringify(result));
        return result;
      }, (e): { error: "run_failed" } => {
        console.error("[plan state] re-read run failed", e instanceof Error ? e.message : e);
        return { error: "run_failed" };
      }),
    ]);
    return { ...cards, planReads };
  } catch (e) {
    console.error("[card sweep] run failed", e instanceof Error ? e.message : e);
    return { error: "run_failed" };
  } finally {
    clearTimeout(timer);
  }
}

export async function dueCardCount(now: number): Promise<number> {
  const db = adminClient();
  return db ? (await supabaseCardRows(db).dueCardRows(now - CARD_WATCH_MS, 1000)).length : 0;
}

export async function duePlanReadCount(): Promise<number> {
  const db = adminClient();
  if (!db) return 0;
  const rows = supabasePlanReads(db);
  const [due, starts] = await Promise.all([rows.duePlanReads(1000), rows.dueStartReads(1000)]);
  return due.length + starts.length;
}
