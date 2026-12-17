import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isClearlyRushed } from "@/lib/assessment-v2-attempt/report-reliability";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { toJson, type Database } from "@/lib/database";
import { lowerPlacement } from "@/lib/lower-placement";
import { monitorProduct } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-admin";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { DEFAULT_NEXT_BOOK_POLICY } from "@/lib/workbook-v2-publish/next-book-policy";
import { readLevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { supabaseV2ChildReader } from "./child-reader";
import type { ReportPlanningInput } from "./planning";
import { supabaseReportPlanningStore } from "./planning-store";
import { readReportRetake } from "./rush-server";
import { reportTopicLabel } from "./topic-labels";
import { planWorkbook1, type Workbook1Plan } from "./workbook-plan";

type DB = SupabaseClient<Database>;

interface PreviewContext {
  input: ReportPlanningInput;
  plan: Workbook1Plan;
  inputKey: string;
  pagesPerDay: number;
  snapshot: Record<string, unknown>;
  store: ReturnType<typeof supabaseReportPlanningStore>;
}

async function currentPreview(db: DB, parentId: string, attemptId: string): Promise<PreviewContext | null> {
  if (process.env.REPORT_V2_ENABLED !== "on") return null;
  const [test, stored] = await Promise.all([
    db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle(),
    supabaseAssessmentV2Store(db).readAttempt(attemptId),
  ]);
  if (test.error) throw test.error;
  if (!test.data || !stored) return null;
  const { attempt } = stored;
  const childId = attempt.childId;
  const result = attempt.result;
  if (attempt.parentId !== parentId || !childId || attempt.status !== "completed" || attempt.reportOnly
    || !result?.start || result.status === "clear") return null;
  if (await lowerPlacement(db, childId)) return null;
  if (isClearlyRushed(stored)) {
    if (!attempt.rushedSeenAt) return null;
    const retake = await readReportRetake(db, parentId, attemptId);
    if (!retake?.seen || retake.latest !== attemptId || retake.openId) return null;
  }
  const bank = supabaseBankStore(db);
  const store = supabaseReportPlanningStore(db, bank);
  const child = await supabaseV2ChildReader(db)(parentId, childId);
  if (!child) return null;
  const input: ReportPlanningInput = {
    attemptId, parentId, childId, result, pins: attempt.ladderVersions,
    topicTitles: {}, schoolGrade: attempt.grade, postal: child.postal,
  };
  const { enrolment, committed } = await store.state(input);
  if (enrolment !== "none") return null;

  const levelId = committed?.levelId ?? result.start.levelId;
  const live = (await bank.readLevels()).find(({ id }) => id === levelId);
  if (live?.status !== "live") return null;
  const latest = (await bank.readSnapshots(levelId)).at(-1);
  if (!latest) return null;
  const read = await readSnapshot(bank, latest.id);
  if (!read.ok) throw new Error("The preview snapshot could not be read.");
  const snapshot = validateSnapshot(read.snapshot);
  if (!snapshot.ok) throw new Error("The preview snapshot could not be checked.");
  const pace = readLevelConfig(DEFAULT_NEXT_BOOK_POLICY.levelConfig(snapshot.snapshot.level.name));
  if (!pace.ok) return null;
  const plan = planWorkbook1({
    childId, ...snapshot, snapshotHash: read.hash, start: committed ?? result.start, postal: child.postal,
    interests: snapshot.snapshot.stories ? await store.interests(input) : [],
  });
  if (!plan) return null;
  const pagesPerDay = pace.config.pagesPerDay;
  const inputKey = sha256(canonicalJson({ plan, pagesPerDay, engine: ENGINE_VERSION }));
  return { input, plan, inputKey, pagesPerDay, snapshot: read.snapshot, store };
}

export const reportPreviewRunPath = (id: string) => `/api/report-preview/${id}/run`;

async function dispatchPreview(origin: string, id: string) {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("The report preview runner is not configured.");
  const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  const response = await fetch(new URL(reportPreviewRunPath(id), origin), { method: "POST", headers, signal: AbortSignal.timeout(10_000) });
  if (response.status !== 202) throw new Error("The report preview runner did not accept the job.");
}

/** Identify the deployment without forwarding a secret to a request-controlled Host header. */
function previewOrigin() {
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_ENV === "production" ? "https://unicalearning.com" : null);
}

const PREVIEW_RETRY_MS = 15 * 60_000;
const PREVIEW_LIMIT = 3;
const PREVIEW_WINDOW_MS = 30 * 24 * 60 * 60_000;

/**
 * Whether a report visit should plan and dispatch a preview: not while a failed set waits out its retry delay, and
 * not for an account at the rolling limit (an attempt that already had a preview never counts again). This mirrors
 * queue_report_workbook_preview so a refused request is not made on every page view.
 */
export async function previewRequestable(db: DB, parentId: string, attemptId: string, now = Date.now()): Promise<boolean> {
  try {
    const current = await db.from("report_workbook_previews").select("failed_at")
      .eq("attempt_id", attemptId).eq("parent_id", parentId).is("superseded_at", null).maybeSingle();
    if (current.error) throw current.error;
    if (current.data?.failed_at && Date.parse(current.data.failed_at) > now - PREVIEW_RETRY_MS) return false;
    const admitted = await db.from("report_workbook_preview_admissions").select("attempt_id")
      .eq("parent_id", parentId).gt("queued_at", new Date(now - PREVIEW_WINDOW_MS).toISOString());
    if (admitted.error) throw admitted.error;
    return admitted.data.some((row) => row.attempt_id === attemptId) || admitted.data.length < PREVIEW_LIMIT;
  } catch {
    monitorProduct("report_preview_failed");
    return false;
  }
}

export async function queueWorkbookPreview(parentId: string, attemptId: string) {
  const db = adminClient();
  if (!db) return;
  try {
    const context = await currentPreview(db, parentId, attemptId);
    if (!context) return;
    const user = await db.auth.admin.getUserById(parentId);
    if (user.error || !user.data.user?.email_confirmed_at) return;
    // A valid stored plan always wins: it is the plan the report shows and the parent's start. Plan only when it is
    // missing or unusable. A newer snapshot leaves the stored plan alone, and no preview is built for a plan the report
    // does not show.
    const saved = await context.store.planOnce(context.input, async () => context.plan);
    if (saved.status !== "ready" || canonicalJson(saved.plan) !== canonicalJson(context.plan)) return;
    const { data, error } = await db.rpc("queue_report_workbook_preview", {
      p_attempt: attemptId, p_parent: parentId, p_child: context.input.childId, p_input_key: context.inputKey, p_plan: toJson(saved.plan),
    });
    if (error) throw error;
    const origin = previewOrigin();
    if (data && origin) await dispatchPreview(origin, data);
  } catch {
    monitorProduct("report_preview_failed");
  }
}

export async function runWorkbookPreview(id: string) {
  const db = adminClient();
  if (!db) return;
  const lease = await db.rpc("claim_report_workbook_preview", { p_id: id });
  if (lease.error) {
    monitorProduct("report_preview_failed");
    return;
  }
  const claimedAt = lease.data;
  if (!claimedAt) return;
  const owner = db.from("report_workbook_previews");
  const hold = () => owner.update({ claimed_at: null }).eq("id", id).eq("claimed_at", claimedAt).is("superseded_at", null);
  try {
    const row = await owner.select("attempt_id, parent_id, input_key").eq("id", id).maybeSingle();
    if (row.error) throw row.error;
    if (!row.data) return;
    const context = await currentPreview(db, row.data.parent_id, row.data.attempt_id);
    if (!context || context.inputKey !== row.data.input_key) {
      await owner.update({ superseded_at: new Date().toISOString(), claimed_at: null })
        .eq("id", id).eq("claimed_at", claimedAt).is("superseded_at", null);
      return;
    }
    const [{ renderReportPreview }, { serverDeps }] = await Promise.all([import("./preview-render"), import("@/lib/workbook-v2-publish/server")]);
    const renderer = await serverDeps()?.renderer();
    if (!renderer) throw new Error("The preview renderer is unavailable.");
    const images = await renderReportPreview({ ...context, childId: context.input.childId, renderer });
    const write = await owner.update({
      images: toJson(images.map(({ image }) => ({ image: Buffer.from(image).toString("base64") }))),
      claimed_at: null,
    }).eq("id", id).eq("claimed_at", claimedAt).is("superseded_at", null);
    if (write.error) throw write.error;
  } catch {
    monitorProduct("report_preview_failed");
    await owner.update({ failed_at: new Date().toISOString(), claimed_at: null })
      .eq("id", id).eq("claimed_at", claimedAt).is("superseded_at", null);
  } finally {
    await hold();
  }
}

export async function workbookPreviewFor(db: DB, parentId: string, attemptId: string, storedPlan: Workbook1Plan | null) {
  try {
    const context = await currentPreview(db, parentId, attemptId);
    if (!context || !storedPlan || canonicalJson(context.plan) !== canonicalJson(storedPlan)) return null;
    const { data, error } = await db.from("report_workbook_previews").select("id")
      .eq("attempt_id", attemptId).eq("parent_id", parentId).eq("input_key", context.inputKey)
      .not("images", "is", null).is("superseded_at", null).is("failed_at", null).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return context.plan.topics.map(({ code, title }, index) => ({
      title: reportTopicLabel(code, title), href: `/api/account/report-preview/${data.id}/${index}`,
    }));
  } catch {
    monitorProduct("report_preview_failed");
    return null;
  }
}

export async function workbookPreviewPage(db: DB, parentId: string, id: string, index: number): Promise<string | null> {
  const row = await db.from("report_workbook_previews").select("attempt_id, input_key")
    .eq("id", id).eq("parent_id", parentId).is("superseded_at", null).maybeSingle();
  if (row.error || !row.data) return null;
  const context = await currentPreview(db, parentId, row.data.attempt_id);
  if (!context || row.data.input_key !== context.inputKey || index >= context.plan.topics.length) return null;
  const { data, error } = await db.rpc("read_report_workbook_preview_page", {
    p_id: id, p_parent: parentId, p_input_key: context.inputKey, p_page: index,
  });
  return error ? null : data;
}
