import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { saveEmailCopy } from "@/lib/email-copies";
import type { ReleasableLedger } from "@/lib/email-delivery";
import { loadFamilyChildren } from "@/lib/family-time-server";
import { CLAIM_LIMIT_MS, type DueMonthly, type MonthlyLogEntry, type MonthlyState, type MonthlyStore } from "@/lib/monthly-summary-email";
import { dashboardSwitchOpen } from "@/lib/parent-dashboard-access";
import { MAX_SEND_ATTEMPTS } from "@/lib/reminders";

const CHUNK = 100;
// External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
const PAGE = 1000;
const ACCESS_AT_ONCE = 10;
const RELEASE_LIMIT_MS = 3_000;
const RELEASED = "Not sent: the run ran out of time after the claim. A later run tries again.";

const EMPTY: MonthlyState = { parents: [], children: [], deliveries: [], corrections: [], log: [] };

const outsideEveryWindow = (now: number) => {
  const day = new Date(now).getUTCDate();
  return day > 8 && day < 28;
};

type Result<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

async function allPages<T>(read: (after: T | null) => Result<T>): Promise<T[]> {
  const out: T[] = [];
  let after: T | null = null;
  for (;;) {
    const { data, error } = await read(after);
    if (error) throw new Error(`monthly summary load: ${error.message}`);
    const page = data ?? [];
    out.push(...page);
    if (page.length < PAGE) return out;
    after = page[page.length - 1];
  }
}

async function inChunks<T>(ids: readonly string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await read(ids.slice(i, i + CHUNK))));
  return out;
}

type ReceiptRow = Pick<Database["public"]["Tables"]["workbook_delivery_receipts"]["Row"], "workbook_id" | "child_id" | "parent_id" | "delivered_at">;
type CorrectionRow = Pick<Database["public"]["Tables"]["workbook_delivery_corrections"]["Row"], "id" | "workbook_id" | "delivered_at" | "audit_id">;
type LogRow = Pick<Database["public"]["Tables"]["email_log"]["Row"], "id" | "kind" | "parent_id" | "summary_month" | "status" | "attempts">;

export function monthlySummaryEmailStore(
  admin: SupabaseClient<Database>,
  env: Readonly<Record<string, string | undefined>> = process.env,
  { claimLimitMs = CLAIM_LIMIT_MS }: { claimLimitMs?: number } = {},
): MonthlyStore {
  return {
    async load(now, given) {
      if (env.MONTHLY_SUMMARY_EMAIL_ENABLED !== "on" || outsideEveryWindow(now)) return EMPTY;
      const signal = given ?? new AbortController().signal;
      const receipts = await allPages<ReceiptRow>((after) => {
        const query = admin.from("workbook_delivery_receipts").select("workbook_id, child_id, parent_id, delivered_at").order("workbook_id").limit(PAGE).abortSignal(signal);
        return after ? query.gt("workbook_id", after.workbook_id) : query;
      });
      if (receipts.length === 0) return EMPTY;
      const parentIds = [...new Set(receipts.map((r) => r.parent_id))];
      const [corrections, parents, children, log] = await Promise.all([
        inChunks(receipts.map((r) => r.workbook_id), (ids) => allPages<CorrectionRow>((after) => {
          const query = admin.from("workbook_delivery_corrections").select("id, workbook_id, delivered_at, audit_id").in("workbook_id", ids).order("id").limit(PAGE).abortSignal(signal);
          return after ? query.gt("id", after.id) : query;
        })),
        inChunks(parentIds, async (ids) => {
          const { data, error } = await admin.from("parents").select("id, name, email, postal, time_zone").in("id", ids).abortSignal(signal);
          if (error) throw new Error(`monthly summary load: ${error.message}`);
          return data ?? [];
        }),
        loadFamilyChildren(admin, parentIds, signal),
        inChunks(parentIds, (ids) => allPages<LogRow>((after) => {
          const query = admin.from("email_log").select("id, kind, parent_id, summary_month, status, attempts")
            .in("kind", ["monthly_summary", "monthly_summary_unsubscribe"]).in("parent_id", ids).order("id").limit(PAGE).abortSignal(signal);
          return after ? query.gt("id", after.id) : query;
        })),
      ]);
      const open = new Set<string>();
      for (let i = 0; i < parents.length; i += ACCESS_AT_ONCE) {
        await Promise.all(parents.slice(i, i + ACCESS_AT_ONCE).map(async (p) => {
          if (await dashboardSwitchOpen(p.id, admin, env, signal)) open.add(p.id);
        }));
      }
      signal.throwIfAborted();
      return {
        parents: parents.map((p) => ({ id: p.id, name: p.name, email: p.email, postal: p.postal, timeZone: p.time_zone, dashboardOpen: open.has(p.id) })),
        children: children.map((c) => ({ id: c.id, parentId: c.parent_id, firstName: c.first_name, province: c.province, country: c.country, subdivision: c.subdivision, created_at: c.created_at })),
        deliveries: receipts.map((r) => ({ childId: r.child_id, workbookId: r.workbook_id, deliveredAt: r.delivered_at })),
        corrections: corrections.map((c) => ({ workbookId: c.workbook_id, deliveredAt: c.delivered_at, auditId: c.audit_id })),
        log: log.map((e) => ({ id: e.id, kind: e.kind as MonthlyLogEntry["kind"], parentId: e.parent_id, month: e.summary_month?.slice(0, 7) ?? null, status: e.status, attempts: e.attempts })),
      };
    },
    ledger: monthlyLedger(admin, claimLimitMs, env),
  };
}

function monthlyLedger(admin: SupabaseClient<Database>, claimLimitMs: number, env: Readonly<Record<string, string | undefined>>): ReleasableLedger<DueMonthly, string> {
  const giveBack = async (d: DueMonthly, own: { column: "id" | "unsubscribe_hash"; value: string }): Promise<number | null> => {
    const signal = AbortSignal.timeout(RELEASE_LIMIT_MS);
    const { data, error } = d.retry
      ? await admin.from("email_log").update({ status: "failed", attempts: d.retry.attempts, error: RELEASED })
        .eq(own.column, own.value).eq("id", d.retry.logId).eq("kind", "monthly_summary").eq("status", "claimed").eq("attempts", d.retry.attempts + 1)
        .select("id").abortSignal(signal)
      : await admin.from("email_log").delete()
        .eq(own.column, own.value).eq("parent_id", d.parentId).eq("kind", "monthly_summary").eq("summary_month", `${d.month}-01`).eq("status", "claimed").eq("attempts", 1)
        .select("id").abortSignal(signal);
    if (error) {
      console.error("[monthly summary] release failed; the row stays claimed", d.month, error.message);
      return null;
    }
    return data?.length ?? 0;
  };
  return {
    async claim(d, { unsubscribe_hash }) {
      if (env.MONTHLY_SUMMARY_EMAIL_ENABLED !== "on") return null;
      const limit = AbortSignal.timeout(claimLimitMs);
      const timedOut = async () => {
        if (limit.aborted) await giveBack(d, { column: "unsubscribe_hash", value: unsubscribe_hash });
      };
      if (d.retry) {
        if (d.retry.attempts >= MAX_SEND_ATTEMPTS) return null;
        const { data, error } = await admin.from("email_log")
          .update({ status: "claimed", attempts: d.retry.attempts + 1, unsubscribe_hash, error: null, copy_child_ids: d.childIds })
          .eq("id", d.retry.logId).eq("kind", "monthly_summary").eq("status", "failed").eq("attempts", d.retry.attempts)
          .select("id").abortSignal(limit);
        if (error) {
          await timedOut();
          throw new Error(`monthly summary claim retry: ${error.message}`);
        }
        return data?.[0]?.id ?? null;
      }
      const { data, error } = await admin.from("email_log")
        .insert({ parent_id: d.parentId, kind: "monthly_summary", summary_month: `${d.month}-01`, status: "claimed", attempts: 1, unsubscribe_hash, copy_child_ids: d.childIds })
        .select("id").abortSignal(limit).single();
      if (error?.code === "23505") return null;
      if (error) {
        await timedOut();
        throw new Error(`monthly summary claim: ${error.message}`);
      }
      return data.id;
    },
    async sent(id, emailId) {
      const { error } = await admin.from("email_log").update({ status: "sent", sent_at: new Date().toISOString(), email_id: emailId.slice(0, 100), error: null }).eq("id", id);
      if (error) console.error("[monthly summary] sent mark failed; the row stays claimed", id, error.message);
    },
    async refused(id, message) {
      const { error } = await admin.from("email_log").update({ status: "failed", error: message.slice(0, 500) }).eq("id", id);
      if (error) console.error("[monthly summary] failed mark failed; the row stays claimed", id, error.message);
    },
    async unknown(id, message) {
      const { error } = await admin.from("email_log").update({ error: message.slice(0, 500) }).eq("id", id);
      if (error) console.error("[monthly summary] unknown mark failed; the row stays claimed", id, error.message);
    },
    release: async (id, d) => (await giveBack(d, { column: "id", value: id })) === 1,
    keepCopy: (id, d, copy) => saveEmailCopy(admin, { emailLogId: id }, d.parentId, copy),
  };
}
