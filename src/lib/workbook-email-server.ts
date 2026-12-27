import "server-only";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { sendEmailOnce, sendEmailOnceInTime, type DeliveryOutcome, type EmailMessage, type MailTransport, type ReleasableLedger, type SendLedger, type TimedDeliveryOutcome } from "@/lib/email-delivery";
import { planReminderDue } from "@/lib/plan-reminder";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { recoverSavedCard, type SavedCards } from "@/lib/saved-card";
import { tellFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import { savedCards } from "@/lib/saved-card-server";
import { familyZone, formatInZone } from "@/lib/family-time";
import { isPlanCurrency } from "@/lib/site";
import { loadFamilyRegion } from "@/lib/family-time-server";
import { markingAccess } from "@/lib/scan-marking-access";
import { explanationAvailable } from "@/lib/parent-problem-explanation-ai";
import { PARENT_NOTICE_SENDER } from "@/lib/parent-notice-email";
import { planStartEmail, workbookEmail, type WorkbookDelivery, type WorkbookEmailKind, type WorkbookNoticeKind } from "@/lib/workbook-email";

interface WorkbookEmailKey {
  cardId: string;
  kind: WorkbookEmailKind;
  workbookNumber: number;
  delivery: WorkbookDelivery | null;
}
export interface WorkbookNotice extends WorkbookEmailKey {
  kind: WorkbookNoticeKind;
}
type Claim = { id: string; token: string };

export function workbookEmailLedger(db: SupabaseClient<Database>, message: EmailMessage): SendLedger<WorkbookEmailKey, Claim> {
  async function outcome(c: Claim, fields: Database["public"]["Tables"]["workbook_emails"]["Update"]) {
    try {
      const { error } = await db.from("workbook_emails").update({ ...fields, updated_at: new Date().toISOString() })
        .eq("id", c.id).eq("claim_token", c.token).eq("status", "sending");
      if (error) console.error("[workbook email] outcome not recorded; claim remains held", c.id, error.message);
    } catch { console.error("[workbook email] outcome write failed; claim remains held", c.id); }
  }
  return {
    async claim(key) {
      const token = randomUUID();
      const { data, error } = await db.rpc("claim_workbook_email", {
        p_card_setup_id: key.cardId, p_kind: key.kind, p_workbook_number: key.workbookNumber,
        p_delivery: key.delivery ?? {}, p_token: token,
        p_message: { to: message.to, subject: message.subject, text: message.text, html: message.html ?? null },
      });
      if (error) throw Error(error.message);
      const row = data?.[0];
      return row ? { id: row.id, token: row.claim_token } : null;
    },
    sent: (c, emailId) => outcome(c, { status: "sent", sent_at: new Date().toISOString(), email_id: emailId.slice(0, 100), error: null }),
    refused: (c, error) => outcome(c, { status: "failed", error: error.slice(0, 500) }),
    unknown: (c, error) => outcome(c, { status: "unknown", error: error.slice(0, 500) }),
  };
}

export async function sendWorkbookNotice(db: SupabaseClient<Database>, key: WorkbookNotice, transport?: MailTransport): Promise<DeliveryOutcome> {
  const { data: card, error } = await db.from("card_setups").select("parent_id, child_id, card_saved_at").eq("id", key.cardId).maybeSingle();
  if (error) throw Error("store_failed");
  if (!card?.card_saved_at) throw Error("card_not_saved");
  const [parent, child] = await Promise.all([
    db.from("parents").select("name, email").eq("id", card.parent_id).maybeSingle(),
    db.from("children").select("first_name").eq("id", card.child_id).eq("parent_id", card.parent_id).maybeSingle(),
  ]);
  if (parent.error || child.error || !parent.data || !child.data) throw Error("store_failed");
  const offer = key.kind === "welcome" ? await tellFamilyPlanOffer(db, card.parent_id, card.child_id).catch(() => null) : null;
  const message: EmailMessage = {
    sender: PARENT_NOTICE_SENDER, to: parent.data.email, replyTo: SUPPORT_EMAIL,
    ...workbookEmail({ parentName: parent.data.name, childName: child.data.first_name, kind: key.kind, workbookNumber: key.workbookNumber, delivery: key.delivery, terms: { kind: "card_saved", offer } }),
  };
  return sendEmailOnce(workbookEmailLedger(db, message), key, message, { transport });
}

interface PlanEmailKey { cardId: string; generation: number }

function planStartEmailLedger(db: SupabaseClient<Database>, message: EmailMessage): ReleasableLedger<PlanEmailKey, PlanEmailKey & { token: string }> {
  async function outcome(c: PlanEmailKey & { token: string }, status: "sent" | "failed" | "unknown", emailId: string | null, error: string | null) {
    try {
      const { error: failed } = await db.rpc("note_plan_start_email_send", { p_card: c.cardId, p_generation: c.generation, p_token: c.token, p_status: status, p_email_id: emailId, p_error: error });
      if (failed) console.error("[plan start email] outcome not recorded; claim remains held", c.cardId, failed.message);
    } catch { console.error("[plan start email] outcome write failed; claim remains held", c.cardId); }
  }
  return {
    async claim(key) {
      const token = randomUUID();
      const { data, error } = await db.rpc("claim_plan_start_email", {
        p_card: key.cardId, p_generation: key.generation, p_token: token,
        p_message: { to: message.to, subject: message.subject, text: message.text, html: message.html ?? null },
      });
      if (error) throw Error(error.message);
      return data ? { ...key, token } : null;
    },
    sent: (c, emailId) => outcome(c, "sent", emailId, null),
    refused: (c, error) => outcome(c, "failed", null, error),
    unknown: (c, error) => outcome(c, "unknown", null, error),
    async release(c) {
      try {
        const { data, error } = await db.rpc("release_plan_start_email", { p_card: c.cardId, p_generation: c.generation, p_token: c.token });
        if (error) console.error("[plan start email] release failed; claim remains held", c.cardId, error.message);
        return !error && data === true;
      } catch {
        console.error("[plan start email] release failed; claim remains held", c.cardId);
        return false;
      }
    },
  };
}

export type MarkingRead = (db: SupabaseClient<Database>, parentId: string, childId: string) => Promise<boolean>;
const productMarking: MarkingRead = (db, parentId, childId) => markingAccess(db, parentId, process.env, { child: childId });
const MARKING_READ_MS = 3000;

async function markingOpen(read: MarkingRead, db: SupabaseClient<Database>, parentId: string, childId: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([read(db, parentId, childId), new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), MARKING_READ_MS); })]);
    return answer === true;
  } catch {
    return false;
  } finally { clearTimeout(timer); }
}

export async function sendPlanStartEmail(db: SupabaseClient<Database>, p: { cardId: string; generation: number; price: number; firstChargeAt: string; origin: string }, transport?: MailTransport, inTime: () => boolean = () => true, marking: MarkingRead = productMarking, explain: () => boolean = () => explanationAvailable()): Promise<TimedDeliveryOutcome> {
  const { data: card, error } = await db.from("card_setups").select("parent_id, child_id, currency").eq("id", p.cardId).maybeSingle();
  if (error || !card || !isPlanCurrency(card.currency)) throw Error("store_failed");
  const [parent, child, region] = await Promise.all([
    db.from("parents").select("name, email, postal, time_zone").eq("id", card.parent_id).maybeSingle(),
    db.from("children").select("first_name, grade").eq("id", card.child_id).eq("parent_id", card.parent_id).maybeSingle(),
    loadFamilyRegion(db, card.parent_id).catch(() => { throw Error("store_failed"); }),
  ]);
  if (parent.error || child.error || !parent.data || !child.data) throw Error("store_failed");
  const zone = familyZone({ timeZone: parent.data.time_zone, postal: parent.data.postal, ...region });
  const terms = await db.from("plan_starts").select("monthly_cents,first_charge_at,family_terms,trial_end").eq("card_setup_id", p.cardId).eq("generation", p.generation).maybeSingle();
  if (terms.error) throw Error("store_failed");
  if (terms.data?.family_terms && (terms.data.monthly_cents == null || !terms.data.first_charge_at)) throw Error("Plan start terms incomplete");
  const price = terms.data?.monthly_cents == null ? p.price : terms.data.monthly_cents / 100;
  const chargeAt = terms.data?.first_charge_at ?? p.firstChargeAt;
  const free = (!terms.data?.family_terms || !!terms.data.trial_end) && Date.parse(chargeAt) > Date.now();
  const reminder = !terms.data?.family_terms || !!terms.data.trial_end && planReminderDue(Date.now(), Date.parse(terms.data.trial_end));
  const firstCharge = formatInZone(chargeAt, zone, { year: "numeric", month: "long", day: "numeric" });
  const marks = await markingOpen(marking, db, card.parent_id, card.child_id);
  let explains = false;
  try { explains = marks && explain() === true; } catch { explains = false; }
  const message: EmailMessage = {
    sender: { to: "parent" }, to: parent.data.email, replyTo: SUPPORT_EMAIL,
    ...planStartEmail({ parentName: parent.data.name, childName: child.data.first_name, grade: child.data.grade, price, currency: card.currency, firstCharge, marking: marks, explain: explains, free, ...(terms.data?.family_terms ? { sharedWindow: true, reminder } : {}) }),
    log: { kind: "plan_start", parentId: card.parent_id, childId: card.child_id },
  };
  return sendEmailOnceInTime(planStartEmailLedger(db, message), { cardId: p.cardId, generation: p.generation }, message, { transport, inTime });
}

const SENDING_STOPPED_MS = 10 * 60 * 1000;

export async function planStartEmailClaim(db: SupabaseClient<Database>, cardId: string, generation: number, now = Date.now()): Promise<"pending" | "sent" | "unknown"> {
  const state = (status: string | null | undefined, claimedAt: string | null | undefined): "pending" | "sent" | "unknown" => {
    if (status === "sent") return "sent";
    if (status === "unknown" || status === "skipped") return "unknown";
    if (status === "sending" && claimedAt && now - Date.parse(claimedAt) >= SENDING_STOPPED_MS) return "unknown";
    return "pending";
  };
  if (generation > 0) {
    const { data, error } = await db.from("plan_starts").select("email_send_status, email_claimed_at, email_state").eq("card_setup_id", cardId).eq("generation", generation).maybeSingle();
    if (error) throw Error("store_failed");
    if (data?.email_state === "sent" || data?.email_state === "unknown") return data.email_state;
    if (data?.email_send_status) return state(data.email_send_status, data.email_claimed_at);
    if (generation > 1) return "pending";
  }
  const { data, error } = await db.from("workbook_emails").select("status, claimed_at").eq("card_setup_id", cardId).eq("kind", "plan_start").eq("workbook_number", 0).maybeSingle();
  if (error) throw Error("store_failed");
  return state(data?.status, data?.claimed_at);
}

async function testFamilies(db: SupabaseClient<Database>): Promise<string[]> {
  // External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
  const out: string[] = [];
  for (let from = 0; ; from += TEST_PAGE) {
    const { data, error } = await db.from("test_accounts").select("parent_id").order("parent_id").range(from, from + TEST_PAGE - 1);
    if (error) throw Error("store_failed");
    out.push(...(data ?? []).map((r) => r.parent_id));
    if ((data?.length ?? 0) < TEST_PAGE) return out;
  }
}
const TEST_PAGE = 1000;

async function isTestFamily(db: SupabaseClient<Database>, parentId: string): Promise<boolean> {
  const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle();
  if (error) throw Error("store_failed");
  return !!data;
}

export async function sendQueuedWorkbookWelcome(db: SupabaseClient<Database>, cardId: string, transport?: MailTransport) {
  const { data, error } = await db.from("workbook_emails").select("id, parent_id").eq("card_setup_id", cardId).eq("kind", "welcome")
    .in("status", ["pending", "failed"]).lt("attempts", 3).maybeSingle();
  if (error) throw Error("store_failed");
  if (!data || await isTestFamily(db, data.parent_id)) return null;
  return sendWorkbookNotice(db, { cardId, kind: "welcome", workbookNumber: 0, delivery: null }, transport);
}

export async function runWorkbookWelcomes(db: SupabaseClient<Database>, { transport, dry = false, cards: suppliedCards }: { transport?: MailTransport; dry?: boolean; cards?: SavedCards } = {}) {
  const tests = await testFamilies(db);
  const eligible = (head = false) => {
    const q = db.from("workbook_emails")
      .select("card_setup_id, parent:parents!inner(deletion_requested_at)", { count: "exact", head })
      .eq("kind", "welcome").in("status", ["pending", "failed"]).lt("attempts", 3).is("parent.deletion_requested_at", null);
    return tests.length ? q.not("parent_id", "in", `(${tests.join(",")})`) : q;
  };
  const pending = await eligible(true);
  if (pending.error) throw Error("store_failed");
  if (dry) return { pending: pending.count ?? 0, checked: 0, sent: 0 };
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  const s = stripeKey ? new Stripe(stripeKey, { timeout: 4000, maxNetworkRetries: 0 }) : null;
  const cards = suppliedCards ?? (s ? savedCards(db, s) : null);
  let checked = 0;
  if (cards) {
    const scan = db.from("card_setups").select("id, stripe_customer_id, parent:parents!inner(deletion_requested_at)").eq("workbook_welcome_enabled", true)
      .is("card_saved_at", null).not("stripe_customer_id", "is", null).is("parent.deletion_requested_at", null);
    const candidates = await (tests.length ? scan.not("parent_id", "in", `(${tests.join(",")})`) : scan)
      .order("workbook_email_checked_at", { nullsFirst: true }).order("id").limit(2);
    if (candidates.error) throw Error("store_failed");
    const v2 = await db.rpc("due_report_checkouts", { p_limit: 2 });
    if (v2.error && v2.error.code !== "PGRST202") throw Error("store_failed");
    const v1 = candidates.data ?? [];
    const [firstV2, ...otherV2] = v2.data ?? [];
    const rows = [...new Map([...(firstV2 ? [firstV2] : []), ...v1, ...otherV2].map((row) => [row.id, row])).values()].slice(0, 2);
    for (const row of rows) {
      const touched = await db.from("card_setups").update({ workbook_email_checked_at: new Date().toISOString() }).eq("id", row.id);
      if (touched.error) continue;
      await recoverSavedCard(row, cards, 6000);
      checked++;
    }
  }
  const queued = await eligible().order("created_at").order("id").limit(2);
  if (queued.error) throw Error("store_failed");
  let sent = 0;
  for (const [i, row] of (queued.data ?? []).entries()) {
    if (i) await new Promise((resolve) => setTimeout(resolve, 600));
    try {
      const result = await sendQueuedWorkbookWelcome(db, row.card_setup_id, transport);
      if (result?.status === "sent") sent++;
    } catch {
      console.error("[workbook email] welcome remains queued", row.card_setup_id);
    }
  }
  return { pending: pending.count ?? 0, checked, sent };
}
