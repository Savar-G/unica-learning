import "server-only";
import { liveReferralStarts } from "@/lib/referral-server";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { familyZone, localDay } from "@/lib/family-time";
import { stripePauses } from "@/lib/plan-pause-stripe";
import type { PauseContext, PauseOperation, PauseQuote, PauseSeams } from "@/lib/plan-pause";
import type { ParentPlan } from "@/lib/parent-plan";
import { planPrice } from "@/lib/subscription-plan";
import { lowerPlacement } from "@/lib/lower-placement";
import { customerSubscriptions, CARD_READ } from "@/lib/stripe-subscriptions";
import { planNotOver } from "@/lib/card-reconcile";
import { auditStartedPlanPlacement, releaseLowerPlacementHold } from "@/lib/plan-start-placement";
import { applyPlanStart } from "@/lib/plan-state";
import { stripePlanProvider, supabasePlanStore } from "@/lib/plan-state-server";
import { endCardOperation, holdPlanStart } from "@/lib/family-deletion-store";
import { supabaseCardRows } from "@/lib/card-reconcile-server";
import { reportCheckoutBilling } from "@/lib/report-checkout-store";
import { startPlan, stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase-auth";

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Plan control response unreadable");
  return value as Record<string, unknown>;
};
const str = (value: unknown): string => { if (typeof value !== "string") throw new Error("Plan control string unreadable"); return value; };
const nullable = (value: unknown) => value == null ? null : str(value);
const num = (value: unknown): number => { if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Plan control number unreadable"); return value; };
const array = (value: unknown): unknown[] => { if (!Array.isArray(value)) throw new Error("Plan controls unreadable"); return value; };
export const controlToken = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function readQuote(value: unknown): PauseQuote {
  const q = record(value);
  if (q.kind !== "trial" && q.kind !== "paid") throw new Error("Pause kind unreadable");
  const location = q.location == null ? null : record(q.location);
  // A quote stored before UNI-361 has no country or subdivision; keep it exactly as stored so its token is unchanged.
  return { ...(location ? { location: { timeZone: nullable(location.timeZone), postal: nullable(location.postal), province: nullable(location.province),
    ...(Object.hasOwn(location, "country") ? { country: nullable(location.country) } : {}),
    ...(Object.hasOwn(location, "subdivision") ? { subdivision: nullable(location.subdivision) } : {}) } } : {}), weeks: num(q.weeks), year: num(q.year), used: num(q.used), subscription: str(q.subscription), kind: q.kind,
    previousCharge: str(q.previousCharge), chargeAt: str(q.chargeAt), bookId: str(q.bookId), targetNumber: num(q.targetNumber), late: q.late === true,
    earliest: nullable(q.earliest), latest: nullable(q.latest), shippedAt: str(q.shippedAt), deliveredAt: nullable(q.deliveredAt), today: str(q.today) };
}
function readOperation(value: unknown): PauseOperation {
  const o = record(value);
  if (o.state !== "open" && o.state !== "applied" && o.state !== "refused") throw new Error("Pause state unreadable");
  return { id: str(o.id), state: o.state, quote: readQuote(o.quote), send: o.send === true };
}

export async function planControlContext(db: SupabaseClient<Database>, parent: string, card: string) {
  const { data, error } = await db.rpc("plan_control_context", { p_parent: parent, p_card: card });
  if (error) throw new Error(`plan control context: ${error.message}`);
  return data == null ? null : record(data);
}
export function supabasePauses(db: SupabaseClient<Database>, client: NonNullable<ReturnType<typeof stripe>>): PauseSeams {
  return {
    token: controlToken,
    store: {
      async context(parent, card, now): Promise<PauseContext | null> {
        const ctx = await planControlContext(db, parent, card);
        if (!ctx) return null;
        const family = record(ctx.family), b = ctx.book == null ? null : record(ctx.book);
        // The same oldest-child region as public._maya_family_window, so the quoted day matches admit_plan_pause (UNI-361).
        const zone = familyZone({ timeZone: nullable(family.timeZone), postal: nullable(family.postal), country: nullable(ctx.country), subdivision: nullable(ctx.subdivision), province: nullable(ctx.province) });
        const pauses = array(ctx.pauses).map(record), year = +localDay(now, zone).slice(0, 4);
        const pending = pauses.find(p => p.state === "open");
        // country and subdivision tell admit_plan_pause to judge this quote by the region window (UNI-361).
        return { location: { timeZone: nullable(family.timeZone), postal: nullable(family.postal), province: nullable(ctx.province), country: nullable(ctx.country), subdivision: nullable(ctx.subdivision) }, ...(pending ? { pending: { token: str(pending.token), weeks: num(pending.weeks) } } : {}), zone, book: b ? { id: str(b.id), number: num(b.number), shippedAt: str(b.shippedAt), deliveredAt: nullable(b.deliveredAt) } : null,
          firstDelivered: ctx.firstDelivered === true,
          used: pauses.filter(p => p.year === year).reduce((n, p) => n + num(p.weeks), 0),
          mailingWeeks: await childPauseMailing(db, parent, str(ctx.child), b ? num(b.number) + 1 : 0),
          blocked: ctx.blocked === true || ctx.cancelled === true };
      },
      async operation(parent, card, token) {
        const { data, error } = await db.rpc("plan_control_operation", { p_parent: parent, p_card: card, p_token: token });
        if (error) throw new Error(`pause read: ${error.message}`);
        return data == null ? null : readOperation(data);
      },
      async admit(parent, card, token, quote) {
        const { data, error } = await db.rpc("admit_plan_pause", { p_parent: parent, p_card: card, p_token: token, p_quote: { ...quote, location: quote.location ? { ...quote.location } : undefined } });
        if (error) throw new Error(`pause admission: ${error.message}`);
        return data == null ? null : readOperation(data);
      },
      async finish(id, state) { await finishControl(db, id, state); },
    },
    provider: stripePauses(client, async (parent, card) => {
      const { data, error } = await db.from("card_setups").select("stripe_customer_id").eq("id", card).eq("parent_id", parent).maybeSingle();
      if (error) throw new Error(`pause owner: ${error.message}`);
      return data?.stripe_customer_id ?? null;
    }),
  };
}
export function livePauses(): PauseSeams | null {
  const db = adminClient(), client = stripe();
  return db && client ? supabasePauses(db, client) : null;
}
export async function finishControl(db: SupabaseClient<Database>, id: string, state: "applied" | "refused") {
  const { error } = await db.rpc("finish_plan_control", { p_id: id, p_state: state });
  if (error) throw new Error(`plan control finish: ${error.message}`);
}

/** Server-only terms. The browser sends only the row and the opaque confirmation token. */
export async function restartFamilyPlan(parent: string, card: string, token?: string) {
  const db = adminClient();
  if (!db) return { ok: false as const, error: "unavailable" };
  const { data, error } = await db.from("card_setups").select("id,child_id,stripe_customer_id,card_saved_at,price,plan").eq("id", card).eq("parent_id", parent).maybeSingle();
  if (error) throw new Error(`restart owner: ${error.message}`);
  if (!data?.stripe_customer_id || !data.card_saved_at) return { ok: false as const, error: "not_found" };
  // UNI-383: lower placements may reconcile an existing hold, but never send another start to Stripe.
  const identity = { id: card, parent, child: data.child_id, customer: data.stripe_customer_id };
  if (await lowerPlacement(db, data.child_id)) {
    await releaseLowerPlacementHold(db, stripe, identity);
    return { ok: false as const, error: "placed_lower" };
  }
  const client = stripe();
  if (!client) return { ok: false as const, error: "unavailable" };
  const context = await planControlContext(db, parent, card);
  if (!context) return { ok: false as const, error: "not_found" };
  const agreed = planPrice(Number(data.price), data.plan), revision = nullable(context.revision) ?? "";
  const priced = await db.rpc("family_plan_price", { p_parent: parent, p_card: card, p_agreed_cents: Math.round(agreed * 100) });
  if (priced.error || typeof priced.data !== "number") throw new Error("Restart family price unavailable");
  const price = priced.data / 100;
  if (!Number.isFinite(price) || price <= 0) return { ok: false as const, error: "unavailable" };
  const rows = supabaseCardRows(db), row = await rows.cardRow(card);
  if (row?.planStart?.state === "open" && rows.startTerms) Object.assign(row.planStart, await rows.startTerms(card, row.planStart.generation));
  const recovering = row?.planStart?.state === "open" && row.planStart.purpose === "restart";
  const generation = row?.planStart?.state === "open" ? row.planStart.generation : (row?.planStart?.generation ?? 0) + 1;
  const expected = controlToken({ parent, card, price, revision, generation });
  if (!token && recovering) token = expected;
  if (!token) {
    if (context.blocked) return { ok: false as const, error: "pending" };
    const plans = await customerSubscriptions(client, data.stripe_customer_id, CARD_READ);
    if (plans.length === 0 || plans.some(p => planNotOver(p.status))) return { ok: false as const, error: "not_ended" };
    return { ok: true as const, state: "preview" as const, price, token: expected };
  }
  if (token !== expected) return { ok: false as const, error: "stale" };
  if (context.blocked && !recovering) return { ok: false as const, error: "pending" };
  // The hold covers the reads before admission. From admission on, the open plan record refuses deletion
  // until matching-key recovery or a team check closes it.
  const hold = await holdPlanStart(db, parent, card);
  if (hold === "fenced") return { ok: false as const, error: "pending" };
  let releaseHold = true;
  try {
    const billing = await reportCheckoutBilling(db, card);
    if (billing.status === "refused" && !recovering) return { ok: false as const, error: "pending" };
    const excludedMethods = billing.status === "legacy" ? billing.excludedMethods : undefined;
    const startedAt = Date.now();
    const latest = await lowerPlacement(db, data.child_id).catch((error) => {
      if (hold === "reused") releaseHold = false;
      throw error;
    });
    if (latest) {
      if (hold === "reused") {
        releaseHold = false;
        await releaseLowerPlacementHold(db, () => client, identity);
      }
      return { ok: false as const, error: "placed_lower" };
    }
    const result = await startPlan(client, {
      cardSetup: card, customer: data.stripe_customer_id, price, deliveryConfirmed: false,
      purpose: "restart", restartRevision: revision, excludedMethods, recoverOnly: billing.status === "refused",
      checkLegacyReportSave: billing.status === "legacy" && !billing.explicit,
    }, undefined, rows, liveReferralStarts(client));
    if (!result.ok) return result;
    // The plan is running. Open access and check placement independently, with no webhook wait.
    const [access] = await Promise.all([
      openRestartedPlan(db, client, { customer: data.stripe_customer_id, cardSetup: card, generation: result.generation, startedAt }),
      auditStartedPlanPlacement(db, data.child_id, card),
    ]);
    return { ok: true as const, state: "started" as const, price: result.monthlyPrice ?? price, access };
  } finally {
    if (releaseHold) await endCardOperation(db, card);
  }
}

/**
 * As the admin start route does. The plan has started, so a failed write must not read as a failed restart. After a failed write, the webhook
 * or the daily re-read tries again: the re-read takes a child whose newest plan start is `started` while its row is missing,
 * `not_started` or `ended` (#713, PLAN_START_READ_KINDS in src/lib/plan-state.ts), a few per run, for as long as Stripe answers.
 */
async function openRestartedPlan(db: SupabaseClient<Database>, client: NonNullable<ReturnType<typeof stripe>>, start: Parameters<typeof applyPlanStart>[0]): Promise<"open" | "pending"> {
  try {
    return await applyPlanStart(start, { store: supabasePlanStore(db), provider: stripePlanProvider(client) }) === "no_match" ? "pending" : "open";
  } catch (e) {
    console.error("[plan] plan state after a restart failed", e instanceof Error ? e.message : "failed");
    return "pending";
  }
}

/** Safe parent-visible facts from the private pause ledger. Never return a provider id or child profile. */
export async function childPauseMailing(db: SupabaseClient<Database>, parent: string, child: string, number: number): Promise<number> {
  const { data, error } = await db.rpc("plan_mailing_weeks", { p_parent: parent, p_child: child, p_number: number });
  if (error) throw new Error(`pause mailing: ${error.message}`);
  return num(data);
}

/** The stored plan and the pause quote write the same instant in different forms (`+00:00` and `.000Z`). */
const sameInstant = (a: string | null, b: string) => a !== null && Number.isFinite(Date.parse(a)) && Date.parse(a) === Date.parse(b);

/**
 * Confirmed pause dates remain visible while the provider's renewal boundary has not moved yet. After an applied Cancel, while
 * the stored plan has not caught up, the plan reads as ending: a free month at its trial end, which a free-month pause moved in
 * Stripe, and a paid plan at its period end, which a paid pause did not move, because Cancel releases the pause schedule first.
 */
export async function adjustedPlan(db: SupabaseClient<Database>, parent: string, card: string, plan: ParentPlan): Promise<ParentPlan> {
  if (plan.kind !== "paying" && plan.kind !== "free_month") return plan;
  const context = await planControlContext(db, parent, card);
  if (!context || context.blocked) return { kind: "unknown" };
  const pauses = array(context.pauses).map(record).filter(p => p.state === "applied").map(p => ({ retired: p.retired === true, quote: readQuote(p.quote) }));
  if (context.cancelled) {
    if (plan.kind === "free_month") {
      let endsOn = plan.firstCharge;
      for (const { quote } of pauses) if (quote.kind === "trial" && sameInstant(endsOn, quote.previousCharge)) endsOn = quote.chargeAt;
      return { kind: "ending", endsOn, free: true };
    }
    const nextCharge = plan.nextCharge;
    const paused = pauses.find(({ quote }) => quote.kind === "paid" && sameInstant(nextCharge, quote.chargeAt));
    if (!paused) return { kind: "ending", endsOn: nextCharge, free: false };
    // A pause that has not begun was released by the Cancel, so the plan ends where it would have renewed. A pause that has begun
    // may have resumed with a later period end the stored plan does not know yet: no date is shown rather than a wrong one.
    // Allow ten minutes for a slow server clock before treating the pause as not yet begun.
    return Date.parse(paused.quote.previousCharge) > Date.now() + 10 * 60_000 ? { kind: "ending", endsOn: paused.quote.previousCharge, free: false } : { kind: "unknown" };
  }
  if (plan.kind === "paying" && !plan.firstCharge) {
    const start = await db.from("plan_starts").select("first_charge_at").eq("parent_id", parent).eq("card_setup_id", card)
      .eq("state", "started").order("generation", { ascending: false }).limit(1).maybeSingle();
    if (start.error) throw new Error("Plan first charge unavailable");
    if (start.data?.first_charge_at) plan = { ...plan, firstCharge: start.data.first_charge_at };
  }
  for (const { retired, quote } of pauses) {
    if (retired) continue;
    if (plan.kind === "paying" && sameInstant(plan.nextCharge, quote.previousCharge)) plan = { ...plan, nextCharge: quote.chargeAt };
    if (plan.kind === "free_month" && sameInstant(plan.firstCharge, quote.previousCharge)) plan = { ...plan, firstCharge: quote.chargeAt };
  }
  return plan;
}

export async function pendingPlanControl(db: SupabaseClient<Database>, parent: string, card: string): Promise<"pause" | "restart" | "cancel" | null> {
  const context = await planControlContext(db, parent, card);
  const kind = context?.pendingKind;
  return kind === "pause" || kind === "restart" || kind === "cancel" ? kind : null;
}

export async function familyPendingControls(parent: string, cards: readonly string[]) {
  const db = adminClient();
  if (!db) return new Map<string, "pause" | "restart" | "cancel" | null>();
  return new Map(await Promise.all(cards.map(async card => [card, await pendingPlanControl(db, parent, card)] as const)));
}
