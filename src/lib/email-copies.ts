import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, TablesInsert } from "@/lib/database";
import { createHash } from "node:crypto";
import type { EmailCopy } from "@/lib/email-delivery";

export type CopyTarget = { emailLogId: string } | { reportId: string; reportEmail: "parent" | "alert" };

const TOKEN = /((?:\?|&amp;|&)(?:t|token|token_hash)=)[^&"'\s<>]+/g;
export const hideTokens = (s: string) => s.replace(TOKEN, "$1hidden");

export function copyRow(target: CopyTarget, parentId: string, copy: EmailCopy): TablesInsert<"email_copies"> {
  const { message: m } = copy;
  return {
    parent_id: parentId,
    ...("emailLogId" in target ? { email_log_id: target.emailLogId } : { report_id: target.reportId, report_email: target.reportEmail }),
    outcome: copy.outcome,
    email_id: copy.emailId && copy.emailId !== "sent" ? copy.emailId.slice(0, 100) : null,
    from_address: copy.from?.slice(0, 320) ?? null,
    to_address: m.to.slice(0, 320),
    reply_to: m.replyTo?.slice(0, 320) ?? null,
    subject: m.subject.slice(0, 500),
    text_body: hideTokens(m.text).slice(0, 200_000),
    html_body: m.html ? hideTokens(m.html).slice(0, 500_000) : null,
    attachments: m.attachments?.length ? m.attachments.map((a) => ({ filename: a.filename.slice(0, 200), contentType: a.contentType, bytes: a.content.length,
      sha256: createHash("sha256").update(a.content).digest("hex") })) : null,
    updated_at: new Date().toISOString(),
  };
}

export async function saveEmailCopy(admin: SupabaseClient<Database>, target: CopyTarget, parentId: string, copy: EmailCopy): Promise<void> {
  try {
    const onConflict = "emailLogId" in target ? "email_log_id" : "report_id,report_email";
    const { error } = await admin.from("email_copies").upsert(copyRow(target, parentId, copy), { onConflict });
    if (error) console.error("[email] copy not kept", onConflict, error.message);
  } catch (e) {
    console.error("[email] copy not kept", e instanceof Error ? e.message : e);
  }
}
