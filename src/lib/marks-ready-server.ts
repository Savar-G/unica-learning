import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { sendEmailOnce, type MailTransport, type SendLedger } from "@/lib/email-delivery";
import { marksReadyEmail, type MarksReadyCounts } from "@/lib/marks-ready-email";
import { SITE_URL } from "@/lib/metadata";
import { PARENT_NOTICE_SENDER } from "@/lib/parent-notice-email";
import { monitorProduct } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-auth";

type DB = SupabaseClient<Database>;
type Notices = Database["public"]["Tables"]["marks_ready_notices"];
type Notice = Notices["Row"];
type Claim = Pick<Notice, "id" | "email_state" | "email_due_at" | "email_first_attempt_at">;

export const MARKS_READY_GRACE_MS = 60_000;
export const MARKS_READY_STUCK_MS = 30 * 60_000;
export const MARKS_READY_EXPIRE_MS = 24 * 60 * 60_000;
const RETRY_MS = 60 * 60_000;
// External (Resend): retains Idempotency-Key records for 24 hours.
const RETRY_WINDOW_MS = 23 * RETRY_MS;
const SEND_MARGIN_MS = 15_000;
const NOTICES_PER_RUN = 100;
const PAGES_PER_READ = 40;
const UNIQUE_VIOLATION = "23505";
const COLUMNS = "id,parent_id,child_id,sent_from,ready_at,email_state,email_due_at,email_first_attempt_at";
type OpenNotice = Pick<Notice, "id" | "parent_id" | "child_id" | "sent_from" | "ready_at" | "email_state" | "email_due_at" | "email_first_attempt_at">;

export function marksReadyEmailOn(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.MARKS_READY_EMAIL === "on";
}

const failed = () => monitorProduct("scan.recovery_failed", { step: "notice" });

export async function openMarksReadyNotice(db: DB, parent: string, child: string, photos: readonly string[]): Promise<void> {
  if (!marksReadyEmailOn() || !photos.length) return;
  try {
    const first = await db.from("scan_photos").select("sent_at").eq("parent_id", parent).eq("child_id", child).in("id", [...photos])
      .not("sent_at", "is", null).order("sent_at").limit(1).maybeSingle();
    if (first.error) throw new Error("marks_ready_sent_at");
    if (!first.data?.sent_at) return;
    const { error } = await db.from("marks_ready_notices").insert({ parent_id: parent, child_id: child, sent_from: first.data.sent_at });
    if (error && error.code !== UNIQUE_VIOLATION) throw new Error("marks_ready_open");
  } catch { failed(); }
}

interface Progress extends MarksReadyCounts { waiting: number; lastSentAt: number }

async function progressOf(db: DB, notice: Pick<Notice, "parent_id" | "child_id" | "sent_from">): Promise<Progress> {
  const photos = await db.from("scan_photos").select("id,page_id,sent_at").eq("parent_id", notice.parent_id).eq("child_id", notice.child_id)
    .eq("state", "saved").gte("sent_at", notice.sent_from);
  if (photos.error) throw new Error("marks_ready_photos");
  const progress: Progress = { marked: 0, total: photos.data.length, waiting: 0, lastSentAt: Date.parse(notice.sent_from) };
  for (let i = 0; i < photos.data.length; i += PAGES_PER_READ) {
    const some = photos.data.slice(i, i + PAGES_PER_READ);
    const [jobs, marks] = await Promise.all([
      db.from("scan_marking_jobs").select("photo_id").eq("parent_id", notice.parent_id).eq("state", "finished").in("photo_id", some.map((p) => p.id)),
      db.from("scan_marking_items").select("page_id").eq("parent_id", notice.parent_id).eq("child_id", notice.child_id)
        .in("page_id", some.flatMap((p) => p.page_id ? [p.page_id] : [])).not("observation->>result", "is", null),
    ]);
    if (jobs.error || marks.error) throw new Error("marks_ready_marks");
    const finished = new Set(jobs.data.map((j) => j.photo_id)), marked = new Set(marks.data.map((m) => m.page_id));
    for (const p of some) {
      if (!finished.has(p.id)) progress.waiting++;
      else if (p.page_id && marked.has(p.page_id)) progress.marked++;
      if (p.sent_at) progress.lastSentAt = Math.max(progress.lastSentAt, Date.parse(p.sent_at));
    }
  }
  return progress;
}

export function marksReadyVerdict(p: Progress, now: number): "ready" | "waiting" | "nothing" {
  const age = now - p.lastSentAt;
  if (p.marked && (!p.waiting || age >= MARKS_READY_STUCK_MS)) return "ready";
  return p.waiting && age < MARKS_READY_EXPIRE_MS ? "waiting" : "nothing";
}

function update(db: DB, notice: Claim, patch: Notices["Update"]) {
  return db.from("marks_ready_notices").update(patch).eq("id", notice.id).eq("email_state", notice.email_state).eq("email_due_at", notice.email_due_at);
}

async function change(db: DB, notice: Claim, patch: Notices["Update"]): Promise<void> {
  const { error } = await update(db, notice, patch);
  if (error) throw new Error("marks_ready_update");
}

export async function marksSeen(db: DB, parent: string, seen: { child: string } | { photo: string }, now = Date.now()): Promise<void> {
  if (!marksReadyEmailOn()) return;
  try {
    let child: string | undefined;
    if ("child" in seen) child = seen.child;
    else {
      const photo = await db.from("scan_photos").select("child_id").eq("parent_id", parent).eq("id", seen.photo).maybeSingle();
      if (photo.error) throw new Error("marks_ready_seen");
      child = photo.data?.child_id;
    }
    if (!child) return;
    const open = await db.from("marks_ready_notices").select(COLUMNS).eq("parent_id", parent).eq("child_id", child).eq("email_state", "pending").maybeSingle();
    if (open.error) throw new Error("marks_ready_seen");
    if (open.data && marksReadyVerdict(await progressOf(db, open.data), now) === "ready") await change(db, open.data, { email_state: "skipped" });
  } catch { failed(); }
}

async function recipient(db: DB, notice: Pick<Notice, "parent_id" | "child_id">) {
  const [parent, test, deleting, child] = await Promise.all([
    db.from("parents").select("email,name,deletion_requested_at").eq("id", notice.parent_id).maybeSingle(),
    db.from("test_accounts").select("parent_id").eq("parent_id", notice.parent_id).maybeSingle(),
    db.from("child_deletions").select("child_id").eq("child_id", notice.child_id).maybeSingle(),
    db.from("children").select("first_name").eq("id", notice.child_id).eq("parent_id", notice.parent_id).maybeSingle(),
  ]);
  if (parent.error || test.error || deleting.error || child.error) throw new Error("marks_ready_recipient");
  if (!parent.data?.email || parent.data.deletion_requested_at || test.data || deleting.data || !child.data?.first_name) return null;
  return { to: parent.data.email, parentName: parent.data.name, child: child.data.first_name };
}

function ledger(db: DB, notice: OpenNotice, now: number): SendLedger<string, Claim> {
  return {
    async claim() {
      const claim: Claim = { id: notice.id, email_state: "sending", email_due_at: new Date(now + RETRY_MS).toISOString(),
        email_first_attempt_at: notice.email_first_attempt_at ?? new Date(now).toISOString() };
      const { data, error } = await update(db, notice, claim).select("id").maybeSingle();
      if (error) throw new Error("marks_ready_claim");
      return data ? claim : null;
    },
    sent: (claim, emailId) => change(db, claim, { email_state: "sent", provider_email_id: emailId }),
    async refused() {
    },
    async unknown() {
    },
  };
}

type Step = "sent" | "counting" | "waiting" | "closed";

async function deliver(db: DB, notice: OpenNotice, now: number, transport?: MailTransport): Promise<Step> {
  const retry = notice.email_state === "sending";
  const close = async (state: "skipped" | "unknown"): Promise<Step> => { await change(db, notice, { email_state: state }); return "closed"; };
  if (retry && (!notice.email_first_attempt_at || now - Date.parse(notice.email_first_attempt_at) >= RETRY_WINDOW_MS)) return close("unknown");
  const progress = await progressOf(db, notice), verdict = marksReadyVerdict(progress, now);
  if (verdict === "nothing") return close(retry ? "unknown" : "skipped");
  if (!retry) {
    if (verdict === "waiting") {
      if (notice.ready_at) await change(db, notice, { ready_at: null });
      return "waiting";
    }
    if (!notice.ready_at) {
      await change(db, notice, { ready_at: new Date(now).toISOString(), email_due_at: new Date(now + MARKS_READY_GRACE_MS).toISOString() });
      return "counting";
    }
    if (Date.parse(notice.email_due_at) > now) return "counting";
  }
  const address = await recipient(db, notice);
  if (!address) return close(retry ? "unknown" : "skipped");
  const { to, ...names } = address;
  const message = { sender: PARENT_NOTICE_SENDER, to, idempotencyKey: `marks-ready/${notice.id}`,
    ...marksReadyEmail({ ...names, childId: notice.child_id, marked: progress.marked, total: progress.total }, SITE_URL) };
  const outcome = await sendEmailOnce(ledger(db, notice, now), notice.id, message, {
    transport, admit: async () => marksReadyEmailOn() && (await recipient(db, notice))?.to === to,
  });
  return outcome.status === "sent" ? "sent" : "closed";
}

export interface MarksReadyRun { parent?: string; transport?: MailTransport; now?: () => number }

export async function sendMarksReady(db: DB, o: MarksReadyRun = {}): Promise<{ sent: number; counting: number }> {
  const result = { sent: 0, counting: 0 }, now = o.now ?? Date.now;
  if (!marksReadyEmailOn()) return result;
  const at = new Date(now()).toISOString();
  let query = db.from("marks_ready_notices").select(COLUMNS).or(`email_state.eq.pending,and(email_state.eq.sending,email_due_at.lte."${at}")`);
  if (o.parent) query = query.eq("parent_id", o.parent);
  const { data, error } = await query.order("email_due_at").order("id").limit(NOTICES_PER_RUN);
  if (error) throw new Error("marks_ready_outbox");
  for (const notice of data) {
    try {
      const step = await deliver(db, notice, now(), o.transport);
      if (step === "sent" || step === "counting") result[step]++;
    } catch { failed(); }
  }
  return result;
}

export async function deliverMarksReady(timeLeftMs: () => number, o: MarksReadyRun & { db?: DB; sleep?: (ms: number) => Promise<void> } = {}): Promise<void> {
  if (!marksReadyEmailOn() || timeLeftMs() <= 0) return;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  try {
    const db = o.db ?? adminClient(AbortSignal.timeout(timeLeftMs()), { retry: false });
    if (!db) return;
    const first = await sendMarksReady(db, o);
    if (!first.counting || timeLeftMs() < MARKS_READY_GRACE_MS + SEND_MARGIN_MS) return;
    await sleep(MARKS_READY_GRACE_MS);
    await sendMarksReady(db, o);
  } catch { failed(); }
}
