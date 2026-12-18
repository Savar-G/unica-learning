import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, TablesInsert } from "@/lib/database";
import { hideTokens } from "@/lib/email-copies";
import { isSecretSendKind, keepsNoSendCopy, type SendTag } from "@/lib/email-send-kinds";
import { SUPABASE_URL } from "@/lib/supabase-public";

export interface SendAttempt {
  outcome: "sent" | "refused" | "unknown";
  emailId: string | null;
  error: string | null;
  from: string | null;
}

interface LoggedMessage { to: string; subject: string; text: string; html?: string; replyTo?: string }

const cut = (s: string | null | undefined, n: number) => (s ? s.slice(0, n) : null);

export function sendRow(tag: SendTag, message: LoggedMessage, attempt: SendAttempt): TablesInsert<"email_sends"> {
  const secret = keepsNoSendCopy(tag.kind);
  const sent = attempt.outcome === "sent";
  return {
    kind: tag.kind,
    parent_id: tag.parentId ?? null,
    child_id: secret ? null : (tag.childId ?? null),
    outcome: attempt.outcome,
    email_id: sent && attempt.emailId && attempt.emailId !== "sent" ? attempt.emailId.slice(0, 100) : null,
    error: sent ? null : isSecretSendKind(tag.kind) ? attempt.outcome : cut(attempt.error ?? "No error was given", 500),
    from_address: cut(attempt.from, 320),
    to_address: secret ? null : cut(message.to, 320),
    reply_to: secret ? null : cut(message.replyTo, 320),
    subject: secret ? null : cut(message.subject, 500),
    text_body: secret ? null : hideTokens(message.text).slice(0, 200_000),
    html_body: secret || !message.html ? null : hideTokens(message.html).slice(0, 500_000),
  };
}

export type SendRecorder = (row: TablesInsert<"email_sends">) => Promise<void>;

const WRITE_MS = 2000;

let client: SupabaseClient<Database> | null = null;

export const supabaseSendRecorder: SendRecorder = async (row) => {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) return;
  try {
    client ??= createClient<Database>(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false }, db: { retry: false } });
    const { error } = await client.from("email_sends").insert(row).abortSignal(AbortSignal.timeout(WRITE_MS));
    if (error) console.error("[email] send log row not written", row.kind, error.message);
  } catch (e) {
    console.error("[email] send log row not written", row.kind, e instanceof Error ? e.message : e);
  }
};
