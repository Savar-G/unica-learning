import "server-only";
import { resolveV2Question, supabaseV2ItemReader, type V2ItemReader } from "@/lib/maya-workbook-v2";
import { v2TeachingPackage, type MethodSources } from "@/lib/maya-v2-teaching";
import { serverMethodSources } from "@/lib/maya-v2-teaching-server";
import { mayaTeaches } from "@/lib/maya-workbook-question";
import { monitorProduct } from "@/lib/product-monitoring";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { localDateTime, weekOf, type FamilyZone } from "@/lib/family-time";
import { mayaCalls, recordView, type CallRecord, type CallStore, type MayaCalls } from "@/lib/maya-call";
import { callSeams } from "@/lib/maya-call-seams";
import { mayaCallStore } from "@/lib/maya-call-store";
import { chatServesGrade } from "@/lib/maya-chat";
import { chatGate, type ChatContext } from "@/lib/maya-chat-server";
import { mayaNotice, type MayaNotice } from "@/lib/maya-notice";
import { noticeStore } from "@/lib/maya-notice-store";
import { livekitProject } from "@/lib/maya-voice";
import { deskVoiceCall, VOICE_WEEK_SECONDS, voiceCallLimitMs, voiceSwitchOpen, voiceUsage, voiceUsedSeconds, voiceWeekLeft, type DeskVoiceReply, type VoiceAction, type VoiceUsage } from "@/lib/maya-voice-desk";
import { mintVoiceToken } from "@/lib/maya-voice-token";
import { adminClient } from "@/lib/supabase-auth";
import type { WorkbookStore } from "@/lib/workbook-content";
import { workbookStore } from "@/lib/workbook-store";

type DB = SupabaseClient<Database>;

export async function voiceGate(db: DB, parent: string, grade: number | null | undefined, child: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<"open" | "too_young" | "closed"> {
  if (!livekitProject(env)) return "closed";
  if (!chatServesGrade(grade)) return "too_young";
  const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle();
  if (error) throw Error(`voice test family check: ${error.message}`);
  if (!voiceSwitchOpen({ test: !!data }, env)) return "closed";
  return (await chatGate(db, parent, grade, child)) === "open" ? "open" : "closed";
}

const USAGE_ROWS = 2000;

export async function readVoiceUsedSeconds(db: DB, parent: string, child: string, zone: FamilyZone, now = Date.now()): Promise<number> {
  const week = weekOf(now, zone);
  const { data, error, count } = await db.from("maya_calls")
    .select("status, connected_seconds, end_at_ms:live->text->session->limits->endAtMs", { count: "exact" })
    .eq("parent_id", parent).eq("child_id", child).eq("kind", "family")
    .gte("created_at", new Date(localDateTime(week.start, zone)).toISOString()).lt("created_at", new Date(week.resetsAt).toISOString())
    .or("status.eq.live,connected_seconds.gt.0")
    .limit(USAGE_ROWS);
  if (error || !data) throw Error(`voice usage: ${error?.message ?? "no rows"}`);
  if (count === null || count > data.length) throw Error("voice usage: the week has more calls than one read holds");
  return voiceUsedSeconds(data.map((r) => ({ status: r.status, connectedSeconds: r.connected_seconds, endAtMs: typeof r.end_at_ms === "number" ? r.end_at_ms : null })));
}

export async function deskVoice(session: DB, parent: string, child: { id: string; grade: number }, zone: FamilyZone, now = Date.now()): Promise<{ usage: VoiceUsage } | null> {
  void session;
  try {
    const admin = adminClient();
    if (!admin || await voiceGate(admin, parent, child.grade, child.id) !== "open") return null;
    return { usage: voiceUsage(await readVoiceUsedSeconds(admin, parent, child.id, zone, now), now, zone) };
  } catch {
    monitorProduct("dashboard.request_failed", { step: "voice" });
    return null;
  }
}

export interface VoiceDeps {
  calls: MayaCalls;
  store: Pick<CallStore, "get">;
  books: Pick<WorkbookStore, "workbook" | "question">;
  v2: V2ItemReader;
  methods: MethodSources;
  notice: Pick<MayaNotice, "accepted">;
  project: ReturnType<typeof livekitProject>;
  usedSeconds(): Promise<number>;
  now(): number;
}

export function serverVoiceDeps(ctx: ChatContext): VoiceDeps {
  const { db, parent, child, zone } = ctx;
  const calls = mayaCalls({ ...callSeams(db), canCallVoice: async (p, c) => p === parent && c === child });
  return { calls, store: mayaCallStore(db), books: workbookStore(db), v2: supabaseV2ItemReader(db), methods: serverMethodSources(db), notice: mayaNotice(noticeStore(db)), project: livekitProject(process.env), usedSeconds: () => readVoiceUsedSeconds(db, parent, child, zone), now: Date.now };
}

export async function runVoice(ctx: ChatContext, action: VoiceAction, deps: VoiceDeps = serverVoiceDeps(ctx)): Promise<DeskVoiceReply> {
  const { parent, child, name, zone } = ctx;
  const owned = (r: CallRecord | null): r is CallRecord => !!r && r.kind === "family" && r.mode === "voice" && r.parentId === parent && r.childId === child;
  const usage = async (): Promise<VoiceUsage | null> => {
    try { return voiceUsage(await deps.usedSeconds(), deps.now(), zone); } catch {
      monitorProduct("dashboard.request_failed", { step: "usage" });
      return null;
    }
  };
  const reply = async (r: CallRecord | null, more: { ticket?: DeskVoiceReply["ticket"]; error?: string } = {}): Promise<DeskVoiceReply> => {
    const view = r && recordView(r);
    return { call: view ? deskVoiceCall(view, name) : null, ...(more.ticket ? { ticket: more.ticket } : {}), usage: await usage(), ...(more.error ? { error: more.error } : {}) };
  };
  const ticket = async (r: CallRecord) => {
    if (!deps.project) return { error: "unavailable" } as const;
    const minted = await mintVoiceToken({ call: { id: r.id, parentId: r.parentId, childId: r.childId, kind: r.kind, mode: r.mode, status: r.status }, notice: deps.notice, parentId: parent, childId: child, project: deps.project, name, now: deps.now() });
    return minted.ok ? { ticket: minted.ticket } : { error: minted.error };
  };
  const admit = async (r: CallRecord): Promise<"busy" | "unavailable" | null> => {
    let used: number;
    try { used = await deps.usedSeconds(); } catch {
      monitorProduct("maya.recovery_failed", { callId: r.id, mode: "voice", step: "usage" });
      if (r.startedAt === null) await end(r).catch(() => undefined);
      return "unavailable";
    }
    if (used <= VOICE_WEEK_SECONDS) return null;
    if (r.startedAt === null) await end(r).catch(() => undefined);
    return "busy";
  };
  const answer = async (r: CallRecord): Promise<DeskVoiceReply> => {
    if (r.status !== "live") return reply(r);
    const refused = await admit(r);
    if (refused) return reply((await deps.store.get(r.id)) ?? r, { error: refused });
    const t = await ticket(r);
    return "ticket" in t ? reply(r, { ticket: t.ticket }) : reply(r, { error: t.error });
  };
  const end = (r: CallRecord) => deps.calls.input(r.id, r.revision, { type: "end" }, name);

  let record = await deps.store.get(action.id);
  if (record && !owned(record)) return reply(null, { error: "not_found" });

  if (action.type === "read") return record ? reply(record) : reply(null, { error: "not_found" });

  if (action.type === "token") {
    if (!record) return reply(null, { error: "not_found" });
    return record.status === "live" ? answer(record) : reply(record, { error: "ended" });
  }

  if (action.type === "cancel") {
    if (!record) return reply(null, { error: "not_found" });
    for (let tries = 0; tries < 2 && record.status === "live"; tries++) {
      if (record.startedAt !== null) return reply(record, { error: "already_started" });
      const result = await end(record);
      if (result.ok) break;
      if (result.error !== "conflict") return reply(await deps.store.get(record.id), { error: result.error === "voice_call" ? "already_started" : result.error });
      record = (await deps.store.get(record.id)) ?? record;
    }
    record = await deps.store.get(action.id);
    if (record?.status === "live") return reply(record, { error: record.startedAt !== null ? "already_started" : "conflict" });
    return reply(record);
  }

  const ref = action.question;
  if (record) {
    if (JSON.stringify(record.question) !== JSON.stringify(ref)) return reply(null, { error: "conflict" });
    return answer(record);
  }
  if (!await deps.notice.accepted(parent)) return reply(null, { error: "notice_required" });
  const book = await deps.books.workbook(ref.workbookId);
  if (!book || book.childId !== child || book.parentId !== parent || book.status !== "shipped") return reply(null, { error: "not_found" });
  const question = await deps.books.question(ref);
  if (question.status !== "found") return reply(null, { error: "invalid_question" });
  const v2 = await resolveV2Question(deps.v2, { parent, child, workbook: ref.workbookId, page: ref.page, question: ref.question }, question.package);
  if (v2.kind === "refused") return reply(null, { error: "invalid_question" });
  if (v2.kind === "v2" && !mayaTeaches(question.package)) return reply(null, { error: "invalid_question" });
  const pkg = await v2TeachingPackage(question.package, v2.kind === "v2" ? v2.item : undefined, deps.methods);
  const limitMs = voiceCallLimitMs(voiceWeekLeft(await deps.usedSeconds()));
  if (limitMs === null) return reply(null, { error: "voice_week_used" });
  let started: Awaited<ReturnType<MayaCalls["startVoice"]>>;
  try {
    started = await deps.calls.startVoice({ id: action.id, kind: "family", parentId: parent, childId: child, childName: name, grade: ctx.grade, startedBy: parent, package: pkg, limitMs });
  } catch (e) {
    const raced = await deps.store.get(action.id);
    if (owned(raced)) return answer(raced);
    if (e instanceof Error && e.message.includes("maya_calls_one_live_family_call")) return reply(null, { error: "busy" });
    throw e;
  }
  if (!started.ok) return reply(null, { error: started.error === "not_test_family" ? "unavailable" : started.error });
  const made = await deps.store.get(started.view.id);
  if (!made) return reply(null, { error: "unavailable" });
  const refused = await admit(made);
  if (refused) return reply((await deps.store.get(made.id)) ?? made, { error: refused });
  const t = await ticket(made);
  if ("ticket" in t) return reply(made, { ticket: t.ticket });
  await end(made).catch(() => undefined);
  return reply(await deps.store.get(made.id), { error: t.error });
}
