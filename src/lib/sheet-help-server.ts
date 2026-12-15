import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { MailTransport, SendLedger } from "@/lib/email-delivery";
import { sendEmailOnce } from "@/lib/email-delivery";
import { SITE_URL } from "@/lib/metadata";
import { PARENT_NOTICE_SENDER } from "@/lib/parent-notice-email";
import { sheetHelpEmail } from "@/lib/sheet-help-email";
import { adminClient } from "@/lib/supabase-auth";

type DB = SupabaseClient<Database>;
type Notice = Database["public"]["Tables"]["sheet_help_notices"]["Row"];
type DeliveryNotice = Pick<Notice, "id" | "email_state" | "email_first_attempt_at" | "email_due_at">;
const DASHBOARD_COLUMNS = "id, child_id, skill, child:children!inner(first_name)";
const CALL_COLUMNS = "id, child_id, workbook_id, page_number, question_number, skill, child:children!inner(first_name)";
const RETRY_MS = 60 * 60 * 1000;
// Resend retains a request key for 24 hours. The margin covers clock skew and request time.
const RETRY_WINDOW_MS = 23 * RETRY_MS;

function enabled() {
  return process.env.SHEET_HELP_NOTICES === "on";
}

export async function parentSheetHelp(parent: string, child?: string) {
  const db = enabled() ? adminClient() : null;
  if (!db) return [];
  const query = db.from("sheet_help_notices").select(DASHBOARD_COLUMNS).eq("parent_id", parent);
  const { data, error } = await (child ? query.eq("child_id", child) : query)
    .order("created_at", { ascending: false }).order("id").limit(50);
  return error ? [] : data;
}

export async function sheetHelpCall(parent: string, id: string) {
  const db = enabled() ? adminClient() : null;
  if (!db) return null;
  const { data, error } = await db.from("sheet_help_notices").select(CALL_COLUMNS).eq("parent_id", parent).eq("id", id).maybeSingle();
  return error ? null : data;
}

async function recipient(db: DB, notice: Pick<Notice, "id" | "parent_id" | "child_id">) {
  const [parent, test, deleting] = await Promise.all([
    db.from("parents").select("email, name, deletion_requested_at").eq("id", notice.parent_id).maybeSingle(),
    db.from("test_accounts").select("parent_id").eq("parent_id", notice.parent_id).maybeSingle(),
    db.from("child_deletions").select("child_id").eq("child_id", notice.child_id).maybeSingle(),
  ]);
  if (parent.error || test.error || deleting.error) throw new Error("sheet_help_recipient");
  if (!parent.data?.email || parent.data.deletion_requested_at || test.data || deleting.data) return null;
  // A completed child deletion removes both the deletion marker and the notice.
  // Read the live notice and its child after reading the markers, including on admission.
  const { data, error } = await db.from("sheet_help_notices").select("child:children!inner(first_name)")
    .eq("id", notice.id).eq("parent_id", notice.parent_id).eq("child_id", notice.child_id).maybeSingle();
  if (error) throw new Error("sheet_help_recipient_notice");
  return data?.child.first_name ? { to: parent.data.email, child: data.child.first_name, parentName: parent.data.name } : null;
}

function updateNotice(db: DB, notice: DeliveryNotice, patch: Database["public"]["Tables"]["sheet_help_notices"]["Update"]) {
  // The due time also identifies the claim, so a stale worker cannot update a later attempt.
  return db.from("sheet_help_notices").update(patch).eq("id", notice.id)
    .eq("email_state", notice.email_state).eq("email_due_at", notice.email_due_at);
}

function sheetHelpLedger(db: DB, notice: DeliveryNotice, now: number): SendLedger<string, DeliveryNotice> {
  const finish = async (claim: DeliveryNotice, patch: Database["public"]["Tables"]["sheet_help_notices"]["Update"]) => {
    const { error } = await updateNotice(db, claim, patch);
    if (error) console.error("[sheet help] could not record email outcome", error.code);
  };
  return {
    async claim() {
      const claim: DeliveryNotice = {
        id: notice.id,
        email_state: "sending",
        email_due_at: new Date(now + RETRY_MS).toISOString(),
        email_first_attempt_at: notice.email_first_attempt_at ?? new Date(now).toISOString(),
      };
      const { data, error } = await updateNotice(db, notice, claim).select("id").maybeSingle();
      if (error) throw new Error("sheet_help_claim");
      return data ? claim : null;
    },
    sent: (claim, emailId) => finish(claim, { email_state: "sent", provider_email_id: emailId }),
    async refused(claim) {
      // A refused retry says nothing about the earlier request. Keep its original deadline and key.
      if (notice.email_state === "pending") await finish(claim, { email_state: "pending", email_first_attempt_at: null });
    },
    async unknown() {
      // A run that loses the provider response or the outcome write leaves the same recoverable claim.
    },
  };
}

/** Retry unfinished claims with the same provider key while its guarantee holds. */
export async function sendSheetHelpNotices(db: DB, options: { child?: string; transport?: MailTransport; now?: () => number } = {}) {
  if (!enabled()) return;
  const now = options.now ?? Date.now;
  const query = db.from("sheet_help_notices")
    .select("id, parent_id, child_id, skill, email_state, email_due_at, email_first_attempt_at")
    .in("email_state", ["pending", "sending"]).lte("email_due_at", new Date(now()).toISOString());
  const { data, error } = await (options.child ? query.eq("child_id", options.child) : query)
    .order("email_due_at").order("id").limit(4);
  if (error) throw new Error("sheet_help_outbox");
  for (const notice of data) {
    const started = now();
    const isRetry = notice.email_state === "sending";
    if (isRetry && (!notice.email_first_attempt_at || started - Date.parse(notice.email_first_attempt_at) >= RETRY_WINDOW_MS)) {
      const update = await updateNotice(db, notice, { email_state: "unknown" });
      if (update.error) throw new Error("sheet_help_expire_claim");
      continue;
    }
    const address = await recipient(db, notice);
    if (!address) {
      const update = await updateNotice(db, notice, { email_state: isRetry ? "unknown" : "skipped" });
      if (update.error) throw new Error("sheet_help_skip");
      continue;
    }
    const { to, child, parentName } = address;
    const message = { sender: PARENT_NOTICE_SENDER, to, idempotencyKey: `sheet-help/${notice.id}`, ...sheetHelpEmail({ ...notice, child, parentName }, SITE_URL) };
    await sendEmailOnce(sheetHelpLedger(db, notice, started), notice.id, message, {
      transport: options.transport,
      admit: async () => {
        if (!enabled()) return false;
        const latest = await recipient(db, notice);
        return latest?.to === to && latest.child === child;
      },
    });
  }
}

export async function deliverSheetHelpNotices(child?: string) {
  if (!enabled()) return;
  try {
    const db = adminClient(AbortSignal.timeout(75_000), { retry: false });
    if (db) await sendSheetHelpNotices(db, { child });
  } catch {
    console.error("[sheet help] outbox delivery failed");
  }
}
