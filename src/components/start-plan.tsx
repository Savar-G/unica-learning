"use client";

import { adminStartCharge, familyPlanWords as w } from "@/lib/family-plan-words";

import { localDay, PACIFIC_ZONE } from "@/lib/family-time";

import { useEffect, useState } from "react";
import { DELIVERY_RECEIPT_TEXT, type StartPlanError } from "@/lib/plan-start-errors";
import type { FamilyPlanOffer } from "@/lib/family-plan-words";

const ERRORS: Record<StartPlanError, string> = {
  family_plan_upgrade_required: w.siblingStop,
  already: "This child already has a plan in Stripe. Open it in Stripe to check.",
  report_acceptance_required: "Saved from a v2 report before final acceptance. The parent must confirm again.",
  no_card: "No saved card was found for this child.",
  not_delivered: "Confirm that the first workbook has arrived at the family's home before starting the plan.",
  delivery_receipt_required: DELIVERY_RECEIPT_TEXT,
  unconfirmed: "We could not confirm that Stripe started this plan. Do not start another one. Reload this page in 15 minutes, or check the family in Stripe.",
  needs_team: "This start needs the team: Stripe did not answer it, and after 24 hours we still find no plan. Do not start another one. Reload this page to see what to do.",
  unavailable: "The plan service is unavailable. Try again later.",
  failed: "We could not confirm the plan start. Check this child's plan in Stripe before trying again.",
  delivery_confirmation_required: "The delivery confirmation was not sent correctly. Reload this page and confirm delivery again.",
  invalid: "The start request could not be read. Reload this page and try again.",
  restart_required: "This child's plan has ended. The parent can restart it from the Account tab, or the team can use Restart.",
  wrong_mode: "A restart for this child is in progress. Wait for it to finish before trying again.",
  family_unavailable: "This family is being deleted. A plan cannot be started.",
  payment_refused: "Stripe refused the saved card. Ask the parent to update it in the Account tab before trying again.",
  not_ended: "This child's plan is still running. It cannot be restarted yet.",
  offer_changed: "This family's price or free month changed after this page loaded. This press started no plan. Reload this page and read the new terms before you start a plan.",
  signup_discount: "This family signed up with the St. Matthew's discount: 50% off the first month. We can't add it to this plan yet, so this press started no plan and charged nothing. Ask the team to set up the discount in Stripe.",
  not_agreed: "This parent has not agreed to the current notice about how Maya works. This press started no plan and charged nothing. Ask the parent to open Plan and billing in their account and agree. Then try again.",
  not_saved: "We could not record this start, so this press started no plan and charged nothing. Try again in a few minutes.",
  placed_lower: "This child was placed below Level 3, and those workbooks aren't ready yet. This press started no plan. If an earlier press wasn't confirmed, check this child's plan in Stripe.",
};

export interface StartedAnswer {
  firstChargeAt: string;
  access: "open" | "pending";
  confirmation: string;
  monthlyPrice?: number | null;
}

export function StartedPlan({ firstChargeAt, access, confirmation, monthlyPrice }: StartedAnswer) {
  return <>
    <span className="adm-note">Started. {monthlyPrice != null && <>{w.monthly(monthlyPrice)} </>}First charge {localDay(firstChargeAt, PACIFIC_ZONE)}</span>
    {access === "pending" && <p role="alert" className="adm-note">The plan started in Stripe, but we could not confirm that this child can use Unica. Automatic checks will try again. Check this child&apos;s plan state later today. Do not start another plan.</p>}
    {confirmation !== "sent" && <p role="alert" className="adm-note">{w.emailUnconfirmed} If it was refused, we try again every 15 minutes. Reload this page later and check Workbook emails on this card. If it still did not go, send the parent its text by hand.</p>}
  </>;
}

export const START_REFUSED = "The start request was refused before it reached Stripe. Nothing started. Reload this page and press the button again.";
export const START_LOST = "The response was lost. Open the family in Stripe to check before trying again.";

const STARTED_EVENT = "unica:admin-plan-started";

export function StartPlan({ cardId, parentId, child, familyOffer = null }: { cardId: string; parentId: string; child: string; familyOffer?: FamilyPlanOffer | null }) {
  const [windowStale, setWindowStale] = useState(false);
  useEffect(() => {
    const stale = (event: Event) => {
      if ((event as CustomEvent<string>).detail === parentId) setWindowStale(true);
    };
    window.addEventListener(STARTED_EVENT, stale);
    return () => window.removeEventListener(STARTED_EVENT, stale);
  }, [parentId]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<StartedAnswer | null>(null);
  const [error, setError] = useState("");
  async function start() {
    if (busy) return;
    if (windowStale) { setError(ERRORS.offer_changed); return; }
    if (!window.confirm(`${w.adminConfirm(child)} Confirm only after delivery. ${adminStartCharge(familyOffer)}`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/cards/${cardId}/start`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deliveryConfirmed: true, offer: familyOffer }),
      });
      if (res.status === 404) { setError("This card is unavailable or your admin access has ended."); return; }
      if (res.status === 403) { setError(START_REFUSED); return; }
      const result = await res.json().catch(() => null);
      if (!result || typeof result !== "object") { setError(res.status >= 400 && res.status < 500 && res.status !== 409 ? START_REFUSED : START_LOST); return; }
      if (result.ok) { window.dispatchEvent(new CustomEvent(STARTED_EVENT, { detail: parentId })); setDone({ firstChargeAt: result.firstChargeAt, access: result.access === "open" ? "open" : "pending", confirmation: String(result.confirmation), monthlyPrice: result.monthlyPrice ?? null }); return; }
      setError(Object.hasOwn(ERRORS, result.error) ? ERRORS[result.error as StartPlanError] : ERRORS.failed);
    } catch { setError(START_LOST); }
    finally { setBusy(false); }
  }
  if (done) return <StartedPlan {...done} />;
  return <>
    <button type="button" className="btn adm-btn" onClick={start} disabled={busy}>{busy ? "Starting..." : w.adminAction}</button>
    {error && <p role="alert" className="adm-note">{error}</p>}
  </>;
}
