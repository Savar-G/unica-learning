import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { workbookProfileBuilder } from "@/lib/child-profile-server";
import { runFirstPagesJob, type AiCallCost, type FirstPagesOutcome } from "@/lib/first-pages";
import { firstPagesStore } from "@/lib/first-pages-store";
import { chromiumPrintEngine } from "@/lib/print-engine-chromium";
import { workbookAi } from "@/lib/workbook-ai";
import { workbookFakeAi, workbookFakeSolver } from "@/lib/workbook-ai-fake";
import { renderFitCheck } from "@/lib/workbook-fit";
import type { RunPlace } from "@/lib/workbook-job-deps";
import { workbookJobSource } from "@/lib/workbook-job-store";
import { workbookFiles } from "@/lib/workbook-store";
import { workbookTemplate } from "@/lib/workbook-template";
import { fixedTemplateFonts } from "@/lib/workbook-template-fonts";

export async function isFirstPages(admin: SupabaseClient<Database>, id: string): Promise<boolean> {
  const { data, error } = await admin.from("workbook_first_pages").select("id").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

export async function runFirstPagesWith(admin: SupabaseClient<Database>, id: string, place: Omit<RunPlace, "handOff" | "budgetMs">): Promise<FirstPagesOutcome> {
  const env = place.env ?? process.env;
  const template = workbookTemplate(await fixedTemplateFonts());
  const engine = chromiumPrintEngine();
  const fake = workbookFakeAi();
  const calls: AiCallCost[] = [];
  const owner = await (async () => admin.from("workbook_first_pages").select("parent_id, child_id").eq("id", id).abortSignal(AbortSignal.timeout(3_000)).maybeSingle())().catch(() => null);
  const live = fake ? null : workbookAi(env, {
    subscription: place.subscription, primary: place.primary,
    usage: { parentId: owner?.data?.parent_id ?? null, childId: owner?.data?.child_id ?? null, runId: id, kind: "first_pages" },
    onCall: (kind, r) => { if (r.outcome !== "started") calls.push({ kind: kind === "solve" ? "solve" : "writer", model: r.model, provider: r.provider, usd: r.usd, ms: Math.round(r.ms) }); },
  });
  return runFirstPagesJob(id, {
    store: firstPagesStore(admin),
    runner: place.subscription ? "mac" : "server",
    source: workbookJobSource(admin, workbookProfileBuilder(admin, env)),
    files: workbookFiles(admin),
    ai: fake ?? live!.ai,
    solver: fake ? workbookFakeSolver() : live!.solve?.solver ?? null,
    ...(live?.solve ? { solveCost: live.solve.cost } : {}),
    aiCalls: () => calls.splice(0, calls.length),
    template,
    fit: (parentId, signal) => renderFitCheck({ template, engine: { print: (job) => engine.print({ ...job, signal }) }, parentId, fullness: true }),
    engine,
    newId: randomUUID,
    qrToken: () => randomBytes(16).toString("base64url"),
    fileKey: () => randomBytes(6).toString("hex"),
    now: () => Date.now(),
    timeLimitMs: place.timeLimitMs,
    build: place.build,
  });
}
