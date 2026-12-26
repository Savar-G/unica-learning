import { legacyReportCardStatus, reportCheckoutBilling } from "@/lib/report-checkout-store";
import { liveReferralStarts } from "@/lib/referral-server";
import { adminSession, type CardSetupRow } from "@/lib/admin-store";
import { lowerPlacement } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/assessment-store";
import { endCardOperation, holdPlanStart } from "@/lib/family-deletion-store";
import { auditStartedPlanPlacement, releaseLowerPlacementHold } from "@/lib/plan-start-placement";
import { applyPlanStart } from "@/lib/plan-state";
import { livePlanStates } from "@/lib/plan-state-server";
import { startPlan, stripe } from "@/lib/stripe";
import { offerTerms, sameOffer } from "@/lib/family-plan-words";
import { readFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import { isPlanCurrency } from "@/lib/site";
import { planPrice } from "@/lib/subscription-plan";
import type { StartPlanError } from "@/lib/plan-start-errors";
import { firstDelivery } from "@/lib/workbook-delivery";
import { workbookDeliveryStore } from "@/lib/workbook-delivery-store";
import { pressedAt } from "@/lib/pressed-at";
import { sendPlanStartEmail } from "@/lib/workbook-email-server";
import { workbookStore } from "@/lib/workbook-store";

const fail = (error: StartPlanError, status: number) => Response.json({ ok: false, error }, { status });

export async function POST(request: Request, ctx: RouteContext<"/api/admin/cards/[id]/start">) {
  const startedAt = +pressedAt(request);
  const admin = await adminSession();
  if (!admin) return new Response("Not found", { status: 404 });
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("delivery_confirmation_required", 415);
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  let body: unknown;
  try { body = await request.json(); }
  catch { return fail("invalid", 400); }
  if (!body || typeof body !== "object" || !("deliveryConfirmed" in body) || body.deliveryConfirmed !== true) {
    return fail("not_delivered", 409);
  }
  const { data, error } = await admin.db.rpc("admin_card_setups").select("*").eq("id", id.toLowerCase()).maybeSingle();
  if (error) return fail("unavailable", 503);
  const card = data as CardSetupRow | null;
  if (!card) return new Response("Not found", { status: 404 });
  if (!card.card_saved_at || !card.stripe_customer_id) return fail("no_card", 409);
  const { currency } = card;
  if (!isPlanCurrency(currency)) return fail("unavailable", 503);
  try {
    const receipt = await firstDelivery(workbookDeliveryStore(admin.db), await workbookStore(admin.db).childWorkbooks(card.child_id), card.parent_id, card.child_id);
    if (!receipt) return fail("delivery_receipt_required", 409);
    const service = adminClient();
    if (!service) return fail("unavailable", 503);
    const identity = { id: card.id, parent: card.parent_id, child: card.child_id, customer: card.stripe_customer_id };
    const lower = await lowerPlacement(service, card.child_id).catch(() => "unread" as const);
    if (lower === "unread") return fail("unavailable", 503);
    if (lower) {
      await releaseLowerPlacementHold(service, stripe, identity);
      return fail("placed_lower", 409);
    }
    const s = stripe();
    if (!s) return fail("unavailable", 503);
    const acceptance = await reportCheckoutBilling(service, card.id);
    if (acceptance.status === "refused") return fail("report_acceptance_required", 409);
    if (acceptance.status === "legacy" && !acceptance.explicit) {
      const legacy = await legacyReportCardStatus(s, card.stripe_customer_id);
      if (legacy !== "allowed") return fail(legacy, 409);
    }
    const offer = await readFamilyPlanOffer(service, card.parent_id, card.child_id).catch(() => "unread" as const);
    if (offer === "unread") return fail("unavailable", 503);
    if (!("offer" in body) || !sameOffer(body.offer, offer)) return fail("offer_changed", 409);
    const hold = await holdPlanStart(service, card.parent_id, card.id);
    if (hold === "fenced") return fail("family_unavailable", 409);
    let releaseHold = true;
    try {
      const price = planPrice(Number(card.price), card.plan, currency);
      const billingMethod = acceptance.status === "final" ? { acceptance }
        : acceptance.excludedMethods ? { excludedMethods: acceptance.excludedMethods } : {};
      const latest = await lowerPlacement(service, card.child_id).catch(() => "unread" as const);
      if (latest) {
        if (hold === "reused") {
          releaseHold = false;
          if (latest !== "unread") {
            await releaseLowerPlacementHold(service, () => s, identity);
          }
        }
        return latest === "unread" ? fail("unavailable", 503) : fail("placed_lower", 409);
      }
      const result = await startPlan(s, { cardSetup: card.id, customer: card.stripe_customer_id, price, currency, deliveryConfirmed: true, ...billingMethod, ...(offer && { expect: offerTerms(offer) }) }, undefined, undefined, liveReferralStarts(s));
      if (!result.ok) return Response.json(result, { status: 409 });
      const placementAudit = auditStartedPlanPlacement(service, card.child_id, card.id);
      // External (HTTP / Supabase client): race against a 300 ms timer in case the underlying transport ignores AbortSignal.
      let activityTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const audit = adminClient(AbortSignal.timeout(300), { retry: false });
        if (audit) await Promise.race([
          Promise.resolve(audit.rpc("record_customer_plan_actor", { p_card: card.id, p_generation: result.generation, p_actor: admin.userId }))
            .then(({ error }) => { if (error) console.error("[customer-activity] plan confirmation not recorded"); }),
          new Promise<void>(resolve => { activityTimer = setTimeout(() => { console.error("[customer-activity] plan confirmation timed out"); resolve(); }, 300); }),
        ]);
      } catch { console.error("[customer-activity] plan confirmation not recorded"); }
      finally { clearTimeout(activityTimer); }
      const access = await openAccess({ customer: card.stripe_customer_id, cardSetup: card.id, generation: result.generation, startedAt });
      const confirmation = await confirm(card.id, result.generation, result.monthlyPrice ?? price, result.firstChargeAt, new URL(request.url).origin);
      await placementAudit;
      return Response.json({ ...result, currency, access, confirmation });
    } finally {
      if (releaseHold) await endCardOperation(service, card.id);
    }
  } catch (e) {
    console.error("[stripe] start plan failed", e instanceof Error ? e.message : "failed");
    if (e instanceof Error && e.message.includes("family_plan_upgrade_required")) return fail("family_plan_upgrade_required", 409);
    return fail("failed", 502);
  }
}

async function openAccess(start: Parameters<typeof applyPlanStart>[0]): Promise<"open" | "pending"> {
  try {
    const states = livePlanStates();
    if (!states) return "pending";
    return await applyPlanStart(start, states) === "no_match" ? "pending" : "open";
  } catch (e) {
    console.error("[stripe] plan state after start failed", e instanceof Error ? e.message : "failed");
    return "pending";
  }
}

async function confirm(cardId: string, generation: number, price: number, firstChargeAt: string, origin: string) {
  const db = adminClient();
  if (!db) return "not_sent";
  try {
    return (await sendPlanStartEmail(db, { cardId, generation, price, firstChargeAt, origin })).status;
  } catch (e) {
    console.error("[stripe] plan start email failed", e instanceof Error ? e.message : "failed");
    return "not_sent";
  }
}
