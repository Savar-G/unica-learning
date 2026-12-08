import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { AiClient } from "@/lib/ai-client";
import { mayaAiClient, mayaTransport } from "@/lib/maya-ai-route";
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

// Maya's spending ledger on the server (D-290, D-291): the Supabase store with the secret key, the family's time zone
// from the parent's row (the shared family-zone rule), the monthly alert email to SIGNUP_NOTIFY_EMAIL, and the metered
// OpenRouter clients of Maya's model, her free-talk review and the call note. The web server and Maya's voice worker
// both use it through src/lib/maya-call-seams.ts.

type Env = Readonly<Record<string, string | undefined>>;

/** The family's time zone: parents.time_zone, else the postal code, else the oldest child's region, then province, else Pacific. */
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

/** The team's email when Maya's month reaches the alert amount. It stops nobody. Plain words, no family data. */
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

/** The spending ledger on a client with the secret key. `transport`: Resend when not given. */
export function mayaSpendLedger(db: SupabaseClient<Database>, options: { env?: Env; transport?: MailTransport; clock?: () => number } = {}): SpendLedger {
  const env = options.env ?? process.env;
  const config = spendConfig(env);
  const to = env.SIGNUP_NOTIFY_EMAIL?.trim() || null;
  return createSpendLedger({
    store: mayaSpendStore(db),
    clock: options.clock ?? Date.now,
    config,
    zone: familyZoneLookup(db),
    async alert(month) {
      if (!to) return console.error("[maya spend] the month's alert amount is reached; SIGNUP_NOTIFY_EMAIL is not set");
      const sent = await sendEmail({ sender: { to: "savar" }, to, ...spendAlertEmail(month, config.monthlyAlertMicros), log: { kind: "maya_spend_alert" } }, { transport: options.transport ?? resendTransport() });
      if (sent.status !== "sent") console.error("[maya spend] the monthly alert did not go", sent.status, sent.error);
    },
  });
}

/** The call seam of the spending ledger (src/lib/maya-call.ts `spend`). */
export function mayaCallSpend(ledger: SpendLedger, newId: () => string): CallSpend {
  return callSpend(ledger, { clock: Date.now, newId });
}

/**
 * An OpenRouter client behind the ledger: the model `model` (or AI_MODEL), charged to `charge`. Null without
 * MAYA_OPENROUTER_API_KEY.
 */
export function meteredClient(env: Env, ledger: SpendLedger, meter: { charge: Charge; callId: string | null; budgetKey?: string; newId: () => string; safetyRead?: boolean }, what: "model" | "review" | "note", model?: string): AiClient | null {
  if (!mayaAiClient(env, model)) return null;
  // Each answer's usage also goes to the AI usage ledger (D-330): the family, the child and the call, never the words.
  const usage: AiUsageTag = { feature: what === "model" ? "maya" : what === "review" ? "maya_review" : "maya_note", parentId: meter.charge.parentId, childId: meter.charge.childId, source: meter.callId ? { kind: "maya_call", id: meter.callId } : null };
  // D-352: the ledger's fetch wraps Maya's network fetch (LiveKit Inference for a `livekit/` model).
  return meteredAi((hooks) => mayaAiClient(env, model, { ...hooks, usage })!, { ledger, ...meter }, what, mayaTransport(env, model));
}

/** A speculative request uses its existing handle. It retains Maya's provider route and the AI usage log. */
export function preparedClient(env: Env, budget: CallBudget, handle: Handle, meter: { charge: Charge; callId: string | null; diagnosticHandleId?: string }, model?: string): AiClient | null {
  if (!budget.canSend(handle) || !mayaAiClient(env, model)) return null;
  const usage: AiUsageTag = { feature: "maya", parentId: meter.charge.parentId, childId: meter.charge.childId, source: meter.callId ? { kind: "maya_call", id: meter.callId } : null };
  return preparedAi((hooks) => mayaAiClient(env, model, { ...hooks, usage })!, budget, handle, mayaTransport(env, model), meter.diagnosticHandleId);
}
