import "server-only";
import { randomUUID } from "node:crypto";
import { adminClient } from "@/lib/supabase-auth";
import type { JobOutcome } from "@/lib/workbook-job";
import { runWorkbookJobWith } from "@/lib/workbook-job-deps";

const CODE_LOAD = `load-${randomUUID()}`;

export const resumePath = (runId: string) => `/api/workbook-runs/${runId}/resume`;

async function handOff(origin: string, runId: string): Promise<void> {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET is not set");
  const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  const res = await fetch(`${origin}${resumePath(runId)}`, { method: "POST", headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`the resume route answered ${res.status}`);
}

export async function runWorkbookJobNow(runId: string, o: { origin: string; resume?: boolean }): Promise<JobOutcome | null> {
  const admin = adminClient();
  if (!admin) return null;
  try {
    return await runWorkbookJobWith(admin, runId, {
      subscription: false,
      timeLimitMs: 60_000,
      handOff: (id) => handOff(o.origin, id),
      build: process.env.VERCEL_GIT_COMMIT_SHA || CODE_LOAD,
      budgetMs: process.env.NODE_ENV !== "production" && Number(process.env.WORKBOOK_CALL_BUDGET_MS) > 0 ? Number(process.env.WORKBOOK_CALL_BUDGET_MS) : undefined,
    }, { resume: o.resume });
  } catch (e) {
    console.error("[workbook job] failed", runId, e instanceof Error ? e.message : String(e));
    return null;
  }
}
