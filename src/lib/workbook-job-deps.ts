import { runWorkbookEditWith } from "@/lib/workbook-edit-deps";
import { isFirstPages, runFirstPagesWith } from "@/lib/first-pages-deps";
import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { workbookProfileBuilder } from "@/lib/child-profile-server";
import { chromiumPrintEngine } from "@/lib/print-engine-chromium";
import { workbookAi, type WorkbookAiOptions } from "@/lib/workbook-ai";
import { workbookFakeAi, workbookFakeSolver } from "@/lib/workbook-ai-fake";
import { workbookDraftStore } from "@/lib/workbook-draft-store";
import { renderFitCheck } from "@/lib/workbook-fit";
import { runWorkbookJob, type JobOutcome, type WorkbookJobDeps } from "@/lib/workbook-job";
import { excludeRunProvider, loadRunProviderGate, runAiCallLog, saveRunAiCalls, workbookJobSource, workbookRunStore } from "@/lib/workbook-job-store";
import { workbookFiles } from "@/lib/workbook-store";
import { workbookTemplate } from "@/lib/workbook-template";
import { decisionGateChecker } from "@/lib/workbook-run-gates";
import { decisionPageGateChecker } from "@/lib/workbook-page-gates";
import { fixedTemplateFonts } from "@/lib/workbook-template-fonts";

const qrToken = () => randomBytes(16).toString("base64url");

export interface RunPlace {
  subscription: boolean;
  primary?: WorkbookAiOptions["primary"];
  build: string;
  budgetMs?: number;
  timeLimitMs: number;
  handOff?: WorkbookJobDeps["handOff"];
  env?: Record<string, string | undefined>;
}

export async function runUsage(admin: SupabaseClient<Database>, runId: string): Promise<{ parentId: string | null; childId: string | null; runId: string }> {
  try {
    const { data } = await admin.from("workbook_runs").select("parent_id, child_id").eq("id", runId).abortSignal(AbortSignal.timeout(3_000)).maybeSingle();
    return { parentId: data?.parent_id ?? null, childId: data?.child_id ?? null, runId };
  } catch {
    return { parentId: null, childId: null, runId };
  }
}

export async function runWorkbookJobWith(admin: SupabaseClient<Database>, runId: string, place: RunPlace, o: { resume?: boolean } = {}): Promise<JobOutcome> {
  if (await isFirstPages(admin, runId)) {
    const outcome = await runFirstPagesWith(admin, runId, place);
    return outcome === "ready" ? "done" : outcome === "stale" || outcome === "not-claimed" ? outcome : "failed";
  }
  const edit = await admin.from("workbook_edits").select("id").eq("id", runId).maybeSingle();
  if (edit.error) throw new Error(edit.error.message);
  if (edit.data) return runWorkbookEditWith(admin, runId, place);
  const env = place.env ?? process.env;
  const template = workbookTemplate(await fixedTemplateFonts());
  const engine = chromiumPrintEngine();
  const fake = workbookFakeAi();
  const log = runAiCallLog(saveRunAiCalls(admin, runId));
  const usage = await runUsage(admin, runId);
  const live = fake ? null : workbookAi(env, { subscription: place.subscription, primary: place.primary, onCall: log.add, onStart: log.add,
    usage,
    gate: await loadRunProviderGate(admin, runId),
    onExclude: (provider, reason) => excludeRunProvider(admin, runId, provider, reason) });
  try {
    return await runWorkbookJob(runId, {
      runs: workbookRunStore(admin),
      runner: place.subscription ? "mac" : "server",
      source: workbookJobSource(admin, workbookProfileBuilder(admin, env)),
      drafts: workbookDraftStore(admin),
      files: workbookFiles(admin),
      ai: fake ?? live!.ai,
      solver: fake ? workbookFakeSolver() : live!.solve?.solver ?? null,
      gates: fake ? null : decisionGateChecker(env, { feature: "workbook_gate", parentId: usage.parentId, childId: usage.childId, source: { kind: "workbook_run", id: runId } }),
      pageGates: fake ? null : decisionPageGateChecker(env, { feature: "workbook_gate", parentId: usage.parentId, childId: usage.childId, source: { kind: "workbook_run", id: runId } }),
      ...(live?.solve ? { solveCost: live.solve.cost } : {}),
      template,
      fit: (parentId, signal) => renderFitCheck({ template, engine: { print: (job) => engine.print({ ...job, signal }) }, parentId, fullness: true }),
      engine,
      newId: randomUUID,
      qrToken,
      fileKey: () => randomBytes(6).toString("hex"),
      now: () => Date.now(),
      timeLimitMs: place.timeLimitMs,
      handOff: place.handOff,
      build: place.build,
      budgetMs: place.budgetMs,
    }, o);
  } finally {
    await log.flush();
  }
}
