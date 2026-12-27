import "server-only";
import { monitorProduct } from "@/lib/product-monitoring";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childPlanRead, familyOpenPlanChildren } from "@/lib/plan-access";
import { adminClient } from "@/lib/supabase-auth";
import { stripe } from "@/lib/stripe";
import { readBookingCustomers } from "@/lib/retention-stripe";
import { chatFamilyGate, chatGradeLine, chatPlanClosedLine, chatServesGrade, chatUsage, chatWindow, childChatView, type ChatUsage, type ChatReply } from "@/lib/maya-chat";
import { mayaCalls, recordView, type CallRecord, type TextSay } from "@/lib/maya-call";
import { readFateReports, type BoardFateReport } from "@/lib/maya-text";
import { callSeams } from "@/lib/maya-call-seams";
import { mayaCallStore } from "@/lib/maya-call-store";
import { mayaNotice } from "@/lib/maya-notice";
import { noticeStore } from "@/lib/maya-notice-store";
import { workbookStore } from "@/lib/workbook-store";
import { weekOf, type FamilyZone } from "@/lib/family-time";
import { mayaSpendLedger } from "@/lib/maya-spend-server";
import type { ChatSpend } from "@/lib/maya-chat";
import type { WorkbookQuestionRef } from "@/lib/question-package";
import { supabaseV2ItemReader } from "@/lib/maya-workbook-v2";
import { familyWorkbookIsShipped, selectFamilyWorkbookQuestion, type FamilyWorkbookReader } from "@/lib/maya-workbook-question";

type DB = SupabaseClient<Database>;

function admittedChild(raw: { text?: unknown; fates?: unknown }): { type: "child"; text: string; fates: BoardFateReport[] } {
  const fates = raw.fates == null ? [] : readFateReports(raw.fates);
  if (typeof raw.text !== "string" || raw.text.length > 500 || raw.text.trim().length === 0 || fates === null) {
    throw Error("Chat payload cannot be read");
  }
  return { type: "child", text: raw.text, fates };
}
async function chatChecker(db: DB, parent: string): Promise<(child?: string) => boolean | Promise<boolean>> {
  const [{ data: test, error }, { data: listed, error: listError }, open] = await Promise.all([
    db.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle(),
    db.from("maya_chat_families").select("parent_id").eq("parent_id", parent).maybeSingle(),
    familyOpenPlanChildren({ parentId: parent }, { db }),
  ]);
  if (error || listError) throw Error((error ?? listError)!.message);
  let running: Promise<boolean> | null = null;
  return (child) => {
    const gate = chatFamilyGate({ test: !!test, listed: !!listed, planOpen: child ? open.has(child) : open.size > 0 }, process.env);
    if (gate === "closed") return false;
    if (gate !== "plan") return true;
    running ??= familyRunningPlan(db, parent);
    return running;
  };
}

export async function chatAccess(db: DB, parent: string, child?: string): Promise<boolean> {
  return (await chatChecker(db, parent))(child);
}

async function familyRunningPlan(db: DB, parent: string): Promise<boolean> {
  const s = stripe();
  if (!s) return false;
  const { data, error: cardsError } = await db.rpc("family_retention_cards", { p: parent });
  if (cardsError || !Array.isArray(data)) throw Error("Plan could not be read");
  const customers = new Set<string>();
  for (const value of data) {
    const card = value as { customer?: string | null; booking?: { email: string; ref: string } | null };
    if (card.customer) customers.add(card.customer);
    if (card.booking) {
      for (const id of await readBookingCustomers(s, card.booking, () => ({ timeout: 10_000, maxNetworkRetries: 0 }))) customers.add(id);
    }
  }
  for (const customer of customers) {
    for await (const sub of s.subscriptions.list({ customer, status: "all", limit: 100 }, { timeout: 10_000, maxNetworkRetries: 0 })) {
      if ((typeof sub.customer === "string" ? sub.customer : sub.customer.id) !== customer) throw Error("Plan scope changed");
      if (sub.status === "trialing" || sub.status === "active") return true;
    }
  }
  return false;
}

export async function readChatUsage(db: DB, parent: string, child: string, zone: FamilyZone, now = Date.now()): Promise<ChatUsage> {
  const window = chatWindow(now, zone);
  const [{ count, error }, spend] = await Promise.all([
    db.from("maya_chat_messages").select("id", { count: "exact", head: true })
      .eq("parent_id", parent).eq("child_id", child).gte("received_at", new Date(window.start).toISOString()).lt("received_at", new Date(window.end).toISOString()),
    readChatSpend(parent, child, zone, now),
  ]);
  if (error || count === null) throw Error("Chat usage could not be read");
  return { ...chatUsage(count, now, zone), spend };
}

async function readChatSpend(parent: string, child: string, zone: FamilyZone, now: number): Promise<ChatSpend> {
  try {
    const admin = adminClient();
    if (!admin) throw Error("no secret key");
    const week = await mayaSpendLedger(admin).week({ parentId: parent, childId: child });
    return { state: week.state, notice: week.notice, resetsAt: week.resetsAt, zone: week.zone };
  } catch {
    monitorProduct("maya.recovery_failed", { step: "usage" });
    return { state: "paused", notice: false, resetsAt: weekOf(now, zone).resetsAt, zone };
  }
}

export async function chatGate(db: DB, parent: string, grade: number | null | undefined, child?: string): Promise<"open" | "too_young" | "closed"> {
  if (!await chatAccess(db, parent, child)) return "closed";
  return chatServesGrade(grade) ? "open" : "too_young";
}

export async function parentChatUsage(session: DB, parent: string, children: readonly { id: string; grade: number }[], zone: FamilyZone): Promise<Map<string, ChatUsage>> {
  try {
    const admin = adminClient();
    if (!admin) return new Map();
    const open = await parentChatChildren(admin, parent, children);
    return new Map(await Promise.all(children.filter((c) => open.has(c.id))
      .map(async (c) => [c.id, await readChatUsage(session, parent, c.id, zone)] as const)));
  } catch { monitorProduct("dashboard.request_failed", { step: "usage" }); return new Map(); }
}

export async function parentChatChildren(db: DB, parent: string, children: readonly { id: string; grade: number }[]): Promise<ReadonlySet<string>> {
  const check = await chatChecker(db, parent);
  const served = children.filter((c) => chatServesGrade(c.grade));
  const open = await Promise.all(served.map((c) => check(c.id)));
  return new Set(served.filter((_, i) => open[i]).map((c) => c.id));
}

export async function deskChat(session: DB, parent: string, child: { id: string; grade: number }, zone: FamilyZone, now = Date.now()): Promise<{ usage: ChatUsage | null; note: string | null; planClosed: boolean }> {
  const admin = adminClient();
  let gate: Awaited<ReturnType<typeof chatGate>> = "closed";
  try { if (admin) gate = await chatGate(admin, parent, child.grade, child.id); } catch { monitorProduct("dashboard.request_failed", { step: "chat" }); }
  if (gate === "too_young") return { usage: null, note: chatGradeLine(), planClosed: false };
  if (gate === "open") {
    try { return { usage: await readChatUsage(session, parent, child.id, zone), note: null, planClosed: false }; } catch { monitorProduct("dashboard.request_failed", { step: "usage" }); }
    return { usage: null, note: null, planClosed: false };
  }
  const { access, resumesOn } = await childPlanRead({ parentId: parent, childId: child.id }, { db: admin, now: () => now });
  const note = chatPlanClosedLine({ reason: access.reason, resumesOn }, zone, now);
  return { usage: null, note, planClosed: note !== null };
}

export interface ChatContext { db: DB; parent: string; child: string; name: string; grade?: number; zone: FamilyZone }
export type ChatAction = { type: "start"; id: string; question: WorkbookQuestionRef; workbookId?: never; reference?: never } |
  { type: "start"; id: string; workbookId: string; reference: string; question?: never } | { type: "read"; id: string } |
  { type: "child"; id: string; messageId: string; revision: number; text: string; fates?: BoardFateReport[] } | { type: "end"; id: string; revision: number };

export async function appendChatInk(ctx: ChatContext, id: string, from: unknown, events: unknown): ReturnType<ReturnType<typeof mayaCalls>["appendInk"]> {
  const { db, parent, child } = ctx;
  return mayaCalls({ ...callSeams(db), canChat: async (p, c) => p === parent && c === child }).appendInk(id, { parentId: parent, childId: child }, from, events);
}

export async function readChatInk(ctx: ChatContext, id: string): ReturnType<ReturnType<typeof mayaCalls>["readInk"]> {
  const { db, parent, child } = ctx;
  return mayaCalls({ ...callSeams(db), canChat: async (p, c) => p === parent && c === child }).readInk(id, { parentId: parent, childId: child });
}

export async function runChat(ctx: ChatContext, action: ChatAction, options: { say?: TextSay } = {}): Promise<ChatReply> {
  const { db, parent, child, name, zone } = ctx;
  const store = mayaCallStore(db);
  const seams = callSeams(db);
  const books = workbookStore(db);
  const workbookReader: FamilyWorkbookReader = { books, pageExists: async (workbookId, page) => {
    const { data, error } = await db.from("workbook_pages").select("id").eq("workbook_id", workbookId).eq("page_number", page).maybeSingle();
    if (error) throw Error("Chat page could not be read");
    return data !== null;
  }, v2: supabaseV2ItemReader(db) };
  const calls = mayaCalls({ ...seams, canChat: async (p, c) => p === parent && c === child });
  const usage = () => readChatUsage(db, parent, child, zone);
  const owned = (r: CallRecord | null): r is CallRecord => !!r && r.kind === "chat" && r.parentId === parent && r.childId === child;
  const shipped = async (r: CallRecord) => r.question.source === "workbook" && await familyWorkbookIsShipped(parent, child, r.question.workbookId, workbookReader);
  let childPending = false;
  const recoverChild = async (): Promise<boolean> => {
    const { data, error } = await db.rpc("recover_maya_chat_message", { p_parent: parent, p_child: child });
    if (error) throw Error(error.message);
    const recovered = data as { status: string; id?: string; callId?: string; revision?: number; text?: unknown; fates?: unknown };
    childPending = recovered.status !== "none";
    if (recovered.status !== "accepted" || !recovered.callId || recovered.revision === undefined) return recovered.status !== "none";
    const input = admittedChild(recovered);
    const original = await store.get(recovered.callId);
    if (!owned(original)) throw Error("Chat recovery is no longer available");
    if (!await shipped(original)) {
      const ended = await calls.input(recovered.callId, recovered.revision, { type: "end" }, name);
      if (!ended.ok) throw Error(`Chat recovery: ${ended.error}`);
      childPending = false;
      return true;
    }
    const result = await calls.input(recovered.callId, recovered.revision, input, name);
    if (!result.ok) throw Error(`Chat recovery: ${result.error}`);
    const saved = await store.get(recovered.callId);
    if (saved?.status === "live" && (await usage()).left === 0) await calls.input(saved.id, saved.revision, { type: "end" }, name);
    childPending = false;
    return true;
  };
  const claimed = async (r: CallRecord): Promise<boolean> => {
    const { data, error } = await db.from("maya_chat_messages").select("id").eq("call_id", r.id).eq("claim_revision", r.revision).limit(1);
    if (error) throw Error(error.message);
    return !!data?.length;
  };
  const reply = async (r: CallRecord | null, error?: string, admission?: ChatReply["admission"], used?: ChatUsage): Promise<ChatReply> => {
    const view = r && recordView(r);
    const chat = view ? childChatView(view, name) : null;
    const [now, waiting] = await Promise.all([used ?? usage(), chat && r?.status === "live" ? claimed(r) : false]);
    if (chat && r?.status === "live") chat.pending = childPending || waiting;
    if (chat && r?.live) chat.hint = Math.min(3, r.live.text.session.highestHint ?? 0);
    return { usage: now, chat, ...(error ? { error } : {}), ...(admission ? { admission } : {}) };
  };
  let record = await store.get(action.id);
  if (record && !owned(record)) return reply(null, "not_found", "refused");
  if (action.type === "start") {
    if (!record && !await mayaNotice(noticeStore(db)).accepted(parent)) return reply(null, "notice_required", "refused");
    if (action.question !== undefined && (action.reference !== undefined || action.workbookId !== undefined)) return reply(null, "reference_again", "refused");
    const selected = await selectFamilyWorkbookQuestion(parent, child, action.question
      ? { workbookId: action.question.workbookId, page: action.question.page, question: action.question.question }
      : { workbookId: action.workbookId, reference: action.reference }, workbookReader);
    if (!selected.ok) return { ...await reply(null, selected.error, "refused"), errorLine: selected.say };
    const ref = selected.ref;
    await recoverChild();
    if (record) {
      record = await store.get(record.id);
      if (!record) return reply(null, "not_found");
      if (JSON.stringify(record.question) !== JSON.stringify(ref)) return reply(null, "conflict");
      return reply(record);
    }
    if ((await usage()).left === 0) return reply(null, "cap");
    if (!await familyWorkbookIsShipped(parent, child, ref.workbookId, workbookReader)) return reply(null, "not_found", "refused");
    const result = await calls.start({ id: action.id, kind: "chat", parentId: parent, childId: child, childName: name, grade: ctx.grade, startedBy: parent, package: selected.package, confirmWorkbook: true });
    return result.ok ? reply(await store.get(result.view.id)) : reply(null, result.error);
  }
  if (!owned(record)) return reply(null, "not_found", "refused");
  if (action.type !== "end" && !await shipped(record)) return reply(null, "not_found", "refused");
  if (await recoverChild() || action.type === "read") {
    record = await store.get(action.id);
    if (!owned(record)) return reply(null, "not_found", "refused");
    if (action.type !== "end" && !await shipped(record)) return reply(null, "not_found", "refused");
  }
  if (action.type === "read") return reply(record);
  if (action.type === "child") {
    const fates = action.fates === undefined ? [] : readFateReports(action.fates);
    if (fates === null) return reply(record, "invalid", "refused");
    const now = Date.now(), window = chatWindow(now, zone);
    const { data, error } = await db.rpc("take_maya_chat_message", {
      p_id: action.messageId, p_parent: parent, p_child: child, p_call: record.id, p_revision: action.revision,
      p_text: action.text, p_fingerprint: createHash("sha256").update(action.text).digest("hex"), p_start: new Date(window.start).toISOString(), p_end: new Date(window.end).toISOString(),
      p_fates: fates,
    });
    if (error) throw Error(error.message);
    const claim = data as { status: string; revision?: number; admitted?: boolean; text?: unknown; fates?: unknown };
    if (claim.status === "done") return reply(await store.get(record.id), undefined, "accepted");
    if (claim.status !== "accepted" || claim.revision === undefined) {
      childPending = claim.status === "busy" || claim.status === "recover";
      return reply(await store.get(record.id), claim.status, claim.admitted ? "accepted" : "refused");
    }
    const result = await calls.input(record.id, claim.revision, admittedChild(claim), name, options.say);
    const [saved, used] = await Promise.all([store.get(record.id), usage()]);
    record = saved;
    if (result.ok && record?.status === "live" && used.left === 0) {
      await calls.input(record.id, record.revision, { type: "end" }, name);
      record = await store.get(record.id);
    }
    return reply(record, result.ok ? undefined : result.error, "accepted", used);
  }
  if (childPending) return reply(record, "busy");
  const { data: pending, error: pendingError } = await db.from("maya_chat_messages").select("id").eq("call_id", record.id).eq("claim_revision", record.revision).limit(1);
  if (pendingError) throw Error(pendingError.message);
  if (record.status === "live" && pending?.length) return reply(record, "busy");
  const result = await calls.input(record.id, action.revision, { type: "end" }, name);
  return reply(await store.get(record.id), result.ok ? undefined : result.error);
}
