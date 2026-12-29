import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AiClient } from "@/lib/ai-client";
import { mayaAiClient } from "@/lib/maya-ai-route";
import type { AiUsageTag } from "@/lib/ai-usage";
import { resendTransport } from "@/lib/email-resend";
import { sendEmail, type MailTransport } from "@/lib/email-delivery";
import { familyZone, formatInZone, type FamilyZone } from "@/lib/family-time";
import { loadFamilyRegion } from "@/lib/family-time-server";
import { callSpend, createSpendLedger, spendConfig, MICROS_PER_CAD, SPEND_MONTH_ZONE, type CallSpend, type Charge, type SpendLedger } from "@/lib/maya-spend";
import { meteredAi } from "@/lib/maya-spend-ai";
import { preparedAi } from "@/lib/maya-prepared-ai";
import type { CallBudget, Handle } from "@/lib/maya-spend-block";
import { mayaSpendStore } from "@/lib/maya-spend-store";

type Env = Readonly<Record<string, string | undefined>>;

export function familyZoneLookup(db: SupabaseClient<Database>): (parentId: string) => Promise<FamilyZone> {
  const known = new Map<string, Promise<FamilyZone>>();
  return (parentId) => {
    let zone = known.get(parentId);
    if (!zone) {
      zone = (async () => {
        const [{ data, error }, region] = await Promise.all([
          db.from("parents").select("time_zone, postal").eq("id", parentId).maybeSingle(),
          loadFamilyRegion(db, parentId),
        ]);
        if (error) throw new Error(`family time zone: ${error.message}`);
        return familyZone({ timeZone: data?.time_zone, postal: data?.postal, ...region });
      })();
      zone.catch(() => known.delete(parentId));
      known.set(parentId, zone);
    }
    return zone;
  };
}

export function spendAlertEmail(month: string, alertMicros: number): { subject: string; text: string } {
  const name = formatInZone(Date.parse(`${month}T12:00:00Z`), SPEND_MONTH_ZONE, { month: "long", year: "numeric" });
  const cad = (alertMicros / MICROS_PER_CAD).toFixed(2);
  return {
    subject: "Maya's spending this month reached the alert amount",
    text: [
      `Maya's spending for ${name} reached the alert amount of CAD ${cad}.`,
      "Nothing changes for families: Maya keeps working, and each child's limit of CAD 10 a week still applies.",
      "The amount is MAYA_MONTHLY_ALERT_CAD in Vercel and in the voice worker's settings. Practice runs and admin tests count in it.",
      "This email is sent once a month.",
    ].join("\n\n"),
  };
}

export function mayaSpendLedger(db: SupabaseClient<Database>, options: { env?: Env; transport?: MailTransport; clock?: () => number; zone?: (parentId: string) => Promise<FamilyZone> } = {}): SpendLedger {
  const env = options.env ?? process.env;
  const config = spendConfig(env);
  const to = env.SIGNUP_NOTIFY_EMAIL?.trim() || null;
  return createSpendLedger({
    store: mayaSpendStore(db),
    clock: options.clock ?? Date.now,
    config,
    zone: options.zone ?? familyZoneLookup(db),
    async alert(month) {
      if (!to) return console.error("[maya spend] the month's alert amount is reached; SIGNUP_NOTIFY_EMAIL is not set");
      const sent = await sendEmail({ sender: { to: "savar" }, to, ...spendAlertEmail(month, config.monthlyAlertMicros), log: { kind: "maya_spend_alert" } }, { transport: options.transport ?? resendTransport() });
      if (sent.status !== "sent") console.error("[maya spend] the monthly alert did not go", sent.status, sent.error);
    },
  });
}

export function mayaCallSpend(ledger: SpendLedger, newId: () => string): CallSpend {
  return callSpend(ledger, { clock: Date.now, newId });
}

export function meteredClient(env: Env, ledger: SpendLedger, meter: { charge: Charge; callId: string | null; budgetKey?: string; newId: () => string; safetyRead?: boolean }, what: "model" | "review" | "note", model?: string): AiClient | null {
  if (!mayaAiClient(env, model)) return null;
  const usage: AiUsageTag = { feature: what === "model" ? "maya" : what === "review" ? "maya_review" : "maya_note", parentId: meter.charge.parentId, childId: meter.charge.childId, source: meter.callId ? { kind: "maya_call", id: meter.callId } : null };
  return meteredAi((hooks) => mayaAiClient(env, model, { ...hooks, usage })!, { ledger, ...meter }, what);
}

export function preparedClient(env: Env, budget: CallBudget, handle: Handle, meter: { charge: Charge; callId: string | null; diagnosticHandleId?: string }, model?: string): AiClient | null {
  if (!budget.canSend(handle) || !mayaAiClient(env, model)) return null;
  const usage: AiUsageTag = { feature: "maya", parentId: meter.charge.parentId, childId: meter.charge.childId, source: meter.callId ? { kind: "maya_call", id: meter.callId } : null };
  return preparedAi((hooks) => mayaAiClient(env, model, { ...hooks, usage })!, budget, handle, undefined, meter.diagnosticHandleId);
}
