import "server-only";
import { monitorProduct } from "@/lib/product-monitoring";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childPlanAccess, markingDecision, markingMode, type ChildPlanAccess, type Env } from "@/lib/scan-marking-access";
import { markingCommand, scanMarkingStore } from "@/lib/scan-marking-store";
import { markingAiClient, markingClientReady, markingEscalationClient } from "@/lib/scan-marking-ai";
import { MARKING_MODEL, MARKING_PROMPT_VERSION, markingPageView, runScanMarking } from "@/lib/scan-marking";
import { SCAN_MARKING_LAUNCH_EVIDENCE, scanMarkingLaunchReadiness } from "@/lib/scan-marking-launch";
import { rebuildChildProfile } from "@/lib/child-profile";
import { childProfileStore } from "@/lib/child-profile-store";
import { learningEventStore } from "@/lib/learning-events-store";
import { readPageExplanations } from "@/lib/parent-problem-explanation-page-server";
import { deliverSheetHelpNotices } from "@/lib/sheet-help-server";
import { hasV2Books, rebuildV2SheetResults } from "@/lib/workbook-v2-results/server";

export { markingAccess, markingDecision, type ChildPlanAccess, type ChildPlanAccessDeps, type ChildPlanReason, type MarkingDecision, type MarkingScope } from "@/lib/scan-marking-access";

export function scanMarkingServerReadiness(env: Env = process.env, now: string = new Date().toISOString()) {
  const saved = SCAN_MARKING_LAUNCH_EVIDENCE;
  const current = saved.candidate ? { ...saved.candidate, model: env.SCAN_MARKING_MODEL?.trim() || MARKING_MODEL, prompt: MARKING_PROMPT_VERSION } : null;
  const evidence = scanMarkingLaunchReadiness(current, saved, now);
  return {
    mode: markingMode(env),
    familyReady: false as const,
    blockers: [...evidence.blockers, "family-release-held"],
  };
}

export interface ProcessMarkingOptions {
  aiTimeLeftMs?: () => number;
  deferRebuild?: (child: string) => void;
  onNoClient?: () => void;
  onRateLimit?: (retryAfterMs: number | null) => void;
}
export async function processScanMarking(db: SupabaseClient<Database>, parent: string, photo: string, env: Env = process.env, plan: ChildPlanAccess = childPlanAccess, options: ProcessMarkingOptions = {}) {
  const decision = await markingDecision(db, parent, env, { photo }, plan);
  if (!decision.open) {
    if (markingMode(env) === "families" && decision.reason !== "off" && decision.reason !== "child_unknown") await publishCommitted(db, parent, photo, options);
    return "off";
  }
  if (!markingClientReady(env)) options.onNoClient?.();
  const row = await db.from("scan_photos").select("child_id").eq("id", photo).eq("parent_id", parent).maybeSingle();
  if (row.error || !row.data) return "terminal";
  const store = scanMarkingStore(db), child = row.data.child_id;
  await store.publish(parent, child);
  const result = await runScanMarking(store, { parent, photo }, crypto.randomUUID(), markingAiClient(env, undefined, undefined, { feature: "marking", parentId: parent, childId: child, source: { kind: "scan_photo", id: photo } }), () => new Date().toISOString(),
    { aiTimeLeftMs: options.aiTimeLeftMs, onRateLimit: options.onRateLimit,
      escalate: markingEscalationClient(env, undefined, { feature: "marking", parentId: parent, childId: child, source: { kind: "scan_photo", id: photo } }) });
  await rebuildOrDefer(db, child, options);
  return result;
}
async function publishCommitted(db: SupabaseClient<Database>, parent: string, photo: string, options: ProcessMarkingOptions) {
  const row = await db.from("scan_photos").select("child_id").eq("id", photo).eq("parent_id", parent).maybeSingle();
  if (row.error || !row.data) return;
  const child = row.data.child_id;
  if (await scanMarkingStore(db).publish(parent, child) > 0) {
    await rebuildOrDefer(db, child, options);
    return;
  }
  const pending = await db.from("scan_marking_revisions").select("revision,profile_revision,sheet_results_revision")
    .eq("parent_id", parent).eq("child_id", child).maybeSingle();
  if (pending.error) throw new Error("marking_profile_revision");
  const profileBehind = Boolean(pending.data && pending.data.profile_revision < pending.data.revision);
  const sheetResultsBehind = Boolean(pending.data && typeof pending.data.sheet_results_revision === "number" && pending.data.sheet_results_revision < pending.data.revision);
  if (profileBehind || (sheetResultsBehind && await sheetResultsEligible(db, child))) await rebuildOrDefer(db, child, options);
}
async function sheetResultsEligible(db: SupabaseClient<Database>, child: string): Promise<boolean> {
  try { return await hasV2Books(db, child); }
  catch {
    monitorProduct("scan.recovery_failed", { step: "sheet_results_lookup" });
    return false;
  }
}
async function rebuildOrDefer(db: SupabaseClient<Database>, child: string, options: ProcessMarkingOptions) {
  if (options.deferRebuild) { options.deferRebuild(child); return; }
  await rebuildChildNow(db, child);
}
async function rebuildChildNow(db: SupabaseClient<Database>, child: string) {
  const rebuilt = await rebuildChildProfile(child, { profiles: childProfileStore(db), events: learningEventStore(db) });
  const v2Pending = await rebuildV2Results(db, child);
  if (!rebuilt.built && rebuilt.reason !== "nothing_to_build") throw new Error("marking_profile_pending");
  if (v2Pending) throw new Error("marking_sheet_results_pending");
}
async function rebuildV2Results(db: SupabaseClient<Database>, child: string): Promise<boolean> {
  try {
    const rebuilt = await rebuildV2SheetResults(db, child);
    if (rebuilt.status === "no-v2-books") return false;
    if (rebuilt.status === "written" && rebuilt.written > 0) await deliverSheetHelpNotices(child);
    if (rebuilt.status === "books-unavailable") {
      monitorProduct("scan.recovery_failed", { step: "sheet_results_lookup" });
      return false;
    }
    if (rebuilt.status === "refused" || rebuilt.problems.length > 0) {
      monitorProduct("scan.recovery_failed", { step: "sheet_results" });
      return true;
    }
    return false;
  } catch {
    monitorProduct("scan.recovery_failed", { step: "sheet_results" });
    return true;
  }
}
export async function readScanMarking(db: SupabaseClient<Database>, parent: string, photo: string) {
  const row = await db.from("scan_photos").select("id,child_id,workbook_id,page_id,printed_revision,state,expires_at").eq("id", photo).eq("parent_id", parent).maybeSingle();
  if (row.error || !row.data) return null;
  const p = row.data;
  const marks = (await scanMarkingStore(db).effective(parent, p.child_id, [{ workbookId: p.workbook_id, pageId: p.page_id, printedRevision: p.printed_revision }])).filter((m) => m.expected.identity.workbookId === p.workbook_id && m.expected.identity.pageId === p.page_id && m.expected.identity.printedRevision === p.printed_revision);
  const detail = await markingCommand(db)("detail", parent, photo, null);
  const held = detail && typeof detail === "object" && "job" in detail && detail.job && typeof detail.job === "object" && "blocked_reason" in detail.job ? detail.job.blocked_reason : null;
  const view = markingPageView(marks);
  const evidenceIds = [...new Set(view.items.flatMap((i) => i.evidencePhoto ? [i.evidencePhoto] : []))];
  const evidence = evidenceIds.length ? await db.from("scan_photos").select("id,state,expires_at").eq("parent_id", parent).in("id", evidenceIds) : { data: [], error: null };
  if (evidence.error) throw new Error("marking_evidence_state");
  const activeEvidence = new Set((evidence.data ?? []).filter((p) => p.state === "saved" && Date.parse(p.expires_at) > Date.now()).map((p) => p.id));
  const items = (await readPageExplanations(db, parent, p, view)).map((i) => ({ ...i, photoAvailable: i.evidencePhoto !== null && activeEvidence.has(i.evidencePhoto) }));
  return { ...view, items, budgetHeld: held === "budget", unfinished: held === "unfinished", photoAvailable: p.state === "saved" && Date.parse(p.expires_at) > Date.now(), marks, detail };
}
export const RECOVERY_START_MS = 40_000;
export const RECOVERY_DB_LIMIT_MS = 170_000;
export const RECOVERY_AFTER_AI_MS = 25_000;
export const RECOVERY_REBUILD_MARGIN_MS = 5_000;
export const RECOVERY_MAX_PHOTOS = 100;
export type RecoveryResult = Awaited<ReturnType<typeof processScanMarking>> | "error";
export interface RecoveryDeps {
  startedAt?: number;
  now?: () => number;
  mark?: typeof processScanMarking;
  rebuild?: (child: string) => Promise<void>;
  limit?: typeof familyJobLimit;
}
export const MARKING_AT_ONCE = 4;
export async function familyJobLimit(db: SupabaseClient<Database>): Promise<number> {
  try {
    const row = await db.from("scan_limits").select("active_jobs").maybeSingle();
    return row.error || !row.data ? 1 : row.data.active_jobs;
  } catch { return 1; }
}
export const markingAtOnce = (limit: number) => Math.min(MARKING_AT_ONCE, Math.max(1, limit - 1));
export async function rebuildMarkedChildren(db: SupabaseClient<Database>, children: Iterable<string>, timeLeftMs: () => number, rebuild = (child: string) => rebuildChildNow(db, child)): Promise<number> {
  let pending = 0;
  for (const child of children) {
    if (timeLeftMs() < RECOVERY_REBUILD_MARGIN_MS) { pending++; continue; }
    try { await rebuild(child); }
    catch { monitorProduct("scan.recovery_failed", { step: "profile" }); pending++; }
  }
  return pending;
}
export async function recoverScanMarking(db: SupabaseClient<Database>, env: Env = process.env, plan: ChildPlanAccess = childPlanAccess, deps: RecoveryDeps = {}) {
  if (markingMode(env) === "off") return { status: "off" };
  const now = deps.now ?? Date.now, mark = deps.mark ?? processScanMarking, startedAt = deps.startedAt ?? now();
  const results: RecoveryResult[] = [], seen = new Set<string>(), children = new Set<string>();
  const options: ProcessMarkingOptions = {
    aiTimeLeftMs: () => startedAt + RECOVERY_DB_LIMIT_MS - RECOVERY_AFTER_AI_MS - now(),
    deferRebuild: (child) => { children.add(child); },
  };
  let noClient = false;
  options.onNoClient = () => { noClient = true; };
  let rateLimited: number | null | undefined;
  options.onRateLimit = (retryAfterMs) => { rateLimited = retryAfterMs; };
  let restarted = false, wrapped = false;
  const next = async (): Promise<{ parent: string; photo: string } | null> => {
    while (!wrapped && !noClient && rateLimited === undefined && seen.size < RECOVERY_MAX_PHOTOS && now() - startedAt < RECOVERY_START_MS) {
      const rows = await db.rpc("recover_scan_marking_oldest", { p_limit: 1 });
      if (rows.error) throw new Error("marking_recovery");
      const value: unknown = rows.data;
      if (!Array.isArray(value)) throw new Error("marking_recovery_shape");
      if (!value.length) {
        if (restarted) { wrapped = true; break; }
        restarted = true;
        continue;
      }
      const ref: unknown = value[0];
      if (!ref || typeof ref !== "object" || !("parent" in ref) || !("photo" in ref) || typeof ref.parent !== "string" || typeof ref.photo !== "string") throw new Error("marking_recovery_shape");
      if (seen.has(ref.photo)) { wrapped = true; break; }
      seen.add(ref.photo);
      return { parent: ref.parent, photo: ref.photo };
    }
    return null;
  };
  let turn: Promise<unknown> = Promise.resolve();
  const take = () => {
    const taken = turn.then(next);
    turn = taken.catch(() => { wrapped = true; });
    return taken;
  };
  const worker = async () => {
    for (let ref = await take(); ref; ref = await take()) {
      try { results.push(await mark(db, ref.parent, ref.photo, env, plan, options)); }
      catch { monitorProduct("scan.recovery_failed", { photoId: ref.photo, step: "marking" }); results.push("error"); }
    }
  };
  const workers = await Promise.allSettled(Array.from({ length: markingAtOnce(await (deps.limit ?? familyJobLimit)(db)) }, worker));
  for (const w of workers) if (w.status === "rejected") throw w.reason;
  const profilesPending = await rebuildMarkedChildren(db, children, () => startedAt + RECOVERY_DB_LIMIT_MS - now(), deps.rebuild);
  const counts: Record<string, number> = {};
  for (const r of results) counts[r] = (counts[r] ?? 0) + 1;
  if (profilesPending) counts.profile_pending = profilesPending;
  if (rateLimited !== undefined) { counts.rate_limited = 1; if (rateLimited !== null) counts.retry_after_s = Math.ceil(rateLimited / 1000); }
  console.info("[scan-marking-recovery]", JSON.stringify(counts));
  return { status: "processed", results };
}

export async function publishMarkChange(db: SupabaseClient<Database>, parent: string, child: string): Promise<boolean> {
  try {
    await scanMarkingStore(db).publish(parent, child);
    const rebuilt = await rebuildChildProfile(child, { profiles: childProfileStore(db), events: learningEventStore(db) });
    const v2Pending = await rebuildV2Results(db, child);
    const profilePending = (!rebuilt.built && rebuilt.reason !== "nothing_to_build") || (rebuilt.built && rebuilt.skillStates.outcome === "failed");
    return profilePending || v2Pending;
  } catch {
    return true;
  }
}
