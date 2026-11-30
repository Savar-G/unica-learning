import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { MailTransport, SendLedger } from "@/lib/email-delivery";
import { sendEmailOnce } from "@/lib/email-delivery";
import { SITE_URL } from "@/lib/metadata";
import { sheetHelpEmail } from "@/lib/sheet-help-email";
import { adminClient } from "@/lib/supabase-auth";

type DB = SupabaseClient<Database>;
type Notice = Database["public"]["Tables"]["sheet_help_notices"]["Row"];
const DASHBOARD_COLUMNS = "id, child_id, skill";
const CALL_COLUMNS = "id, child_id, workbook_id, page_number, question_number, skill";
const RETRY_MS = 60 * 60 * 1000;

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

async function recipient(db: DB, notice: Pick<Notice, "parent_id" | "child_id">) {
  const [parent, test, deleting] = await Promise.all([
    db.from("parents").select("email, deletion_requested_at").eq("id", notice.parent_id).maybeSingle(),
    db.from("test_accounts").select("parent_id").eq("parent_id", notice.parent_id).maybeSingle(),
    db.from("child_deletions").select("child_id").eq("child_id", notice.child_id).maybeSingle(),
  ]);
  if (parent.error || test.error || deleting.error) throw new Error("sheet_help_recipient");
  return parent.data?.email && !parent.data.deletion_requested_at && !test.data && !deleting.data
    ? parent.data.email : null;
}

function sheetHelpLedger(db: DB): SendLedger<string, string> {
  const finish = async (id: string, patch: Database["public"]["Tables"]["sheet_help_notices"]["Update"]) => {
    const { error } = await db.from("sheet_help_notices").update(patch).eq("id", id).eq("email_state", "sending");
    if (error) console.error("[sheet help] could not record email outcome", error.code);
  };
  return {
    async claim(id) {
      const { data, error } = await db.from("sheet_help_notices").update({ email_state: "sending" })
        .eq("id", id).eq("email_state", "pending").lte("email_due_at", new Date().toISOString()).select("id").maybeSingle();
      if (error) throw new Error("sheet_help_claim");
      return data?.id ?? null;
    },
    sent: (id, emailId) => finish(id, { email_state: "sent", provider_email_id: emailId }),
    refused: (id) => finish(id, { email_state: "pending", email_due_at: new Date(Date.now() + RETRY_MS).toISOString() }),
    unknown: (id) => finish(id, { email_state: "unknown" }),
  };
}

/** Called after marking and by the scan recovery cron. A durable claim prevents duplicate delivery across both. */
export async function sendSheetHelpNotices(db: DB, options: { child?: string; transport?: MailTransport } = {}) {
  if (!enabled()) return;
  const query = db.from("sheet_help_notices").select("id, parent_id, child_id, skill").eq("email_state", "pending")
    .lte("email_due_at", new Date().toISOString());
  const { data, error } = await (options.child ? query.eq("child_id", options.child) : query)
    .order("email_due_at").order("id").limit(4);
  if (error) throw new Error("sheet_help_outbox");
  const ledger = sheetHelpLedger(db);
  for (const notice of data) {
    const to = await recipient(db, notice);
    if (!to) {
      const update = await db.from("sheet_help_notices").update({ email_state: "skipped" })
        .eq("id", notice.id).eq("email_state", "pending");
      if (update.error) throw new Error("sheet_help_skip");
      continue;
    }
    await sendEmailOnce(ledger, notice.id, { sender: { to: "parent" }, to, ...sheetHelpEmail(notice, SITE_URL) }, {
      transport: options.transport,
      admit: async () => enabled() && await recipient(db, notice) === to,
    });
  }
}

export async function deliverSheetHelpNotices(db: DB, child?: string) {
  try {
    await sendSheetHelpNotices(db, { child });
  } catch {
    console.error("[sheet help] outbox delivery failed");
  }
}
