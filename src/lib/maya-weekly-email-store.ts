import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { loadFamilyChildren } from "@/lib/family-time-server";
import { addDays, familyZone, localDay, oldestChildRegion, weekStartFor } from "@/lib/family-time";
import { saveEmailCopy } from "@/lib/email-copies";
import type { SendLedger } from "@/lib/email-delivery";
import { fromNoteRow } from "@/lib/maya-call-note-store";
import { NOTE_CALL_KINDS } from "@/lib/maya-call-note";
import { getsNoParentNotes } from "@/lib/maya-chat";
import { LOOKBACK_DAYS, type WeeklyLogEntry, type WeeklyStore, type DueWeekly } from "@/lib/maya-weekly-email";

const CHUNK = 100;
// External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
const PAGE = 1000;
const SLACK_DAYS = 2;

type CallRow = Pick<Database["public"]["Tables"]["maya_calls"]["Row"], "id" | "parent_id" | "child_id" | "ended_at" | "note_pending" | "kind" | "mode" | "connected_seconds">;
type NoteRow = Database["public"]["Tables"]["maya_call_notes"]["Row"];
type LogRow = Pick<Database["public"]["Tables"]["email_log"]["Row"], "id" | "kind" | "parent_id" | "week_start" | "status" | "attempts" | "call_ids">;

type Result<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

async function allPages<T>(read: (after: T | null) => Result<T>): Promise<T[]> {
  const out: T[] = [];
  let after: T | null = null;
  for (;;) {
    const { data, error } = await read(after);
    if (error) throw new Error(`maya weekly load: ${error.message}`);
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

export function mayaWeeklyStore(admin: SupabaseClient<Database>): WeeklyStore {
  return {
    async load(now) {
      const since = new Date(now - (LOOKBACK_DAYS + SLACK_DAYS) * 24 * 60 * 60_000).toISOString();
      const allCallRows = await allPages<CallRow>((after) => {
        const query = admin.from("maya_calls").select("id, parent_id, child_id, ended_at, note_pending, kind, mode, connected_seconds")
          .eq("status", "ended").gte("ended_at", since).order("ended_at").order("id").limit(PAGE);
        return after ? query.or(`ended_at.gt.${after.ended_at},and(ended_at.eq.${after.ended_at},id.gt.${after.id})`) : query;
      });
      const callParentIds = [...new Set(allCallRows.map((c) => c.parent_id))];
      const [tests, rehearsals] = await Promise.all([
        inChunks(callParentIds, async (ids) => {
          const { data, error } = await admin.from("test_accounts").select("parent_id").in("parent_id", ids);
          if (error) throw new Error(`maya weekly load: ${error.message}`);
          return data ?? [];
        }),
        inChunks(callParentIds, async (ids) => {
          const { data, error } = await admin.from("maya_chat_families").select("parent_id").eq("rehearsal", true).in("parent_id", ids);
          if (error) throw new Error(`maya weekly load: ${error.message}`);
          return data ?? [];
        }),
      ]);
      const testIds = new Set(tests.map((t) => t.parent_id)), rehearsalIds = new Set(rehearsals.map((r) => r.parent_id));
      const noNotes = (parentId: string) => getsNoParentNotes({ test: testIds.has(parentId), rehearsal: rehearsalIds.has(parentId) });
      const callRows = allCallRows.filter((c) => !noNotes(c.parent_id));
      if (!callRows.length) return { parents: [], children: [], calls: [], notes: [], log: [] };
      const noteRows = await allPages<NoteRow>((after) => {
        const query = admin.from("maya_call_notes").select("*").gte("call_ended_at", since).order("call_ended_at").order("call_id").limit(PAGE);
        return after ? query.or(`call_ended_at.gt.${after.call_ended_at},and(call_ended_at.eq.${after.call_ended_at},call_id.gt.${after.call_id})`) : query;
      });
      const notes = noteRows.map(fromNoteRow);
      const calls = callRows.map((c) => ({ callId: c.id, parentId: c.parent_id, childId: c.child_id, endedAt: c.ended_at!, notePending: c.note_pending !== null, kind: c.kind,
        noTalk: c.mode === "voice" && !(Number(c.connected_seconds) > 0) }));
      const parentIds = [...new Set(calls.map((c) => c.parentId))];
      const [parents, children, unsubscribes] = await Promise.all([
        inChunks(parentIds, async (ids) => {
          const { data, error } = await admin.from("parents").select("id, name, email, postal, time_zone").in("id", ids);
          if (error) throw new Error(`maya weekly load: ${error.message}`);
          return data ?? [];
        }),
        loadFamilyChildren(admin, parentIds),
        inChunks(parentIds, (ids) => allPages<LogRow>((after) => {
          const query = admin.from("email_log").select("id, kind, parent_id, week_start, status, attempts, call_ids").eq("kind", "maya_unsubscribe").in("parent_id", ids).order("id").limit(PAGE);
          return after ? query.gt("id", after.id) : query;
        })),
      ]);
      const coverage = await inChunks(calls.filter((c) => (NOTE_CALL_KINDS as readonly string[]).includes(c.kind)).map((c) => c.callId), (ids) => allPages<LogRow>((after) => {
        const query = admin.from("email_log").select("id, kind, parent_id, week_start, status, attempts, call_ids")
          .eq("kind", "maya_weekly").in("status", ["claimed", "sent"]).overlaps("call_ids", ids).order("id").limit(PAGE);
        return after ? query.gt("id", after.id) : query;
      }));
      const slots = new Map<string, string[]>();
      for (const p of parents) {
        const zone = familyZone({ timeZone: p.time_zone, postal: p.postal, ...oldestChildRegion(children.filter((c) => c.parent_id === p.id)) });
        const week = addDays(weekStartFor(localDay(now, zone)), -7);
        slots.set(week, [...(slots.get(week) ?? []), p.id]);
      }
      const current: LogRow[] = [];
      for (const [week, parentIds] of slots) {
        current.push(...await inChunks(parentIds, (ids) => allPages<LogRow>((after) => {
          const query = admin.from("email_log").select("id, kind, parent_id, week_start, status, attempts, call_ids")
            .eq("kind", "maya_weekly").eq("week_start", week).in("parent_id", ids).order("id").limit(PAGE);
          return after ? query.gt("id", after.id) : query;
        })));
      }
      const weekly = [...new Map([...coverage, ...current].map((e) => [e.id, e])).values()];
      return {
        parents: parents.map((p) => ({ id: p.id, name: p.name, email: p.email, postal: p.postal, timeZone: p.time_zone, test: noNotes(p.id) })),
        children: children.map((c) => ({ id: c.id, parentId: c.parent_id, firstName: c.first_name, province: c.province, country: c.country, subdivision: c.subdivision, created_at: c.created_at })),
        calls,
        notes,
        log: [...unsubscribes, ...weekly].map((e) => ({ id: e.id, kind: e.kind as WeeklyLogEntry["kind"], parentId: e.parent_id, weekStart: e.week_start, status: e.status, attempts: e.attempts, callIds: e.call_ids ?? [] })),
      };
    },
    ledger: mayaWeeklyLedger(admin),
  };
}

function mayaWeeklyLedger(admin: SupabaseClient<Database>): SendLedger<DueWeekly, string> {
  return {
    async claim(d, { unsubscribe_hash }) {
      const { data, error } = await admin.rpc("claim_maya_weekly", {
        p_parent: d.parentId, p_week: d.weekStart, p_calls: d.callIds,
        p_hash: unsubscribe_hash, p_retry: d.retry?.logId ?? null, p_attempts: d.retry?.attempts ?? 0,
      });
      if (error) throw new Error(`maya weekly claim: ${error.message}`);
      return data;
    },
    async sent(id, emailId) {
      const { error } = await admin.from("email_log").update({ status: "sent", sent_at: new Date().toISOString(), email_id: emailId.slice(0, 100), error: null }).eq("id", id);
      if (error) console.error("[maya weekly] sent mark failed; the row stays claimed", id, error.message);
    },
    async refused(id, message) {
      const { error } = await admin.from("email_log").update({ status: "failed", error: message.slice(0, 500) }).eq("id", id);
      if (error) console.error("[maya weekly] failed mark failed; the row stays claimed", id, error.message);
    },
    async unknown(id, message) {
      const { error } = await admin.from("email_log").update({ error: message.slice(0, 500) }).eq("id", id);
      if (error) console.error("[maya weekly] unknown mark failed; the row stays claimed", id, error.message);
    },
    keepCopy: (id, d, copy) => saveEmailCopy(admin, { emailLogId: id }, d.parentId, copy),
  };
}
