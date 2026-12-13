// The workbook worker (D-200): a long-running process on Savar's Mac that makes the workbooks "Prepare next workbook"
// queued for the Mac, on the selected subscription. Claude can fall back to OpenRouter; Codex cannot. See
// docs/workbook-worker.md for setup (a dedicated checkout that follows origin/main, a LaunchAgent that starts it at
// login and restarts it, logs in ~/Library/Logs).
//
// Usage: npm run workbooks:worker -- [--once] [--follow-main]
//   --once         one turn: make the oldest waiting run (if any), then stop.
//   --follow-main  between runs, every 5 minutes, fetch origin/main; when it moved, exit so the launcher pulls the new
//                  code and starts the worker again (scripts/workbook-worker.sh passes it).
// Settings (environment, or the file WORKBOOK_WORKER_ENV, default ~/.config/unica/workbook-worker.env):
//   SUPABASE_SECRET_KEY: else the Supabase Management API with SUPABASE_ACCESS_TOKEN or the Keychain item
//     "supabase-pagewise". No key is printed.
//   WORKBOOK_SUBSCRIPTION_PROVIDER (claude|codex), WORKBOOK_CODEX_HOME (explicit absolute account home for Codex),
//   WORKBOOK_AI_PRIMARY (subscription|api), WORKBOOK_CLAUDE_MODEL, WORKBOOK_CLAUDE_SOLVE_MODEL, WORKBOOK_CLAUDE_CONFIG_DIR,
//     WORKBOOK_CLAUDE_COMMAND, WORKBOOK_CLAUDE_TIMEOUT_MS: src/lib/workbook-ai.ts.
//   WORKBOOK_OPENROUTER_API_KEY (the fallback; without it a subscription failure fails the call), AI_MODEL, AI_SOLVE_MODEL.
//   WORKBOOK_WORKER_ID: the heartbeat's name (default this Mac's host name). CHROMIUM_PATH: else Google Chrome.
//   Sentry: every 5 minutes the worker checks in with the Sentry monitor "workbook-worker" (docs/sentry.md), so Sentry
//     tells the team when the worker has been offline for an hour. NEXT_PUBLIC_SENTRY_DSN set to "" turns it off.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { workbookAiPreflight, workbookAiPrimary, workbookModels, workbookSubscriptionProvider } from "@/lib/workbook-ai";
import { configureAiUsage, flushAiUsage } from "@/lib/ai-usage";
import { runWorkbookJobWith } from "@/lib/workbook-job-deps";
import { workbookWorkerQueue } from "@/lib/workbook-job-store";
import { indexNextLookAlikeBook } from "@/lib/scan-look-alike-job";
import { workbookWorker } from "@/lib/workbook-worker";
import { sentryCheckInUrl } from "@/lib/sentry-options";

const PROJECT = "cdjobwsyzndtltzfpyqa";
const { values } = parseArgs({ options: { once: { type: "boolean", default: false }, "follow-main": { type: "boolean", default: false } } });

const envFile = process.env.WORKBOOK_WORKER_ENV || join(homedir(), ".config/unica/workbook-worker.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
process.env.AI_USAGE_CONTEXT = "production";
// The worker never makes a run with the fakes: WORKBOOK_AI_FAKE is for the dev server.
delete process.env.WORKBOOK_AI_FAKE;
// `claude` must use its own login, never an API key (the adapter passes it no key either).
delete process.env.ANTHROPIC_API_KEY;

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

async function secretKey(): Promise<string> {
  if (process.env.SUPABASE_SECRET_KEY) return process.env.SUPABASE_SECRET_KEY;
  const token = process.env.SUPABASE_ACCESS_TOKEN
    || execFileSync("security", ["find-generic-password", "-s", "supabase-pagewise", "-w"], { encoding: "utf8" }).trim();
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Supabase api keys: HTTP ${res.status}`);
  const keys = await res.json() as { name: string; type: string; api_key: string | null }[];
  const key = keys.find((k) => k.type === "secret")?.api_key ?? keys.find((k) => k.type === "legacy" && k.name === "service_role")?.api_key;
  if (!key) throw new Error("no Supabase secret key");
  return key;
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/**
 * This checkout's code: its commit when nothing tracked is changed, so a run can go on on the server's deploy of the
 * same commit; else a value of its own (R379-9-1), so a run never goes on across changed code.
 */
function build(): string {
  try {
    const sha = git("rev-parse", "HEAD");
    return git("status", "--porcelain", "--untracked-files=no") ? `local-${randomUUID()}` : sha;
  } catch {
    return `local-${randomUUID()}`;
  }
}

/** Keeps the Mac awake (no idle sleep, no system sleep on power) while a run is made; ends with this process too. */
function keepAwake(): () => void {
  try {
    const child = spawn("caffeinate", ["-i", "-s", "-w", String(process.pid)], { stdio: "ignore" });
    child.on("error", (e) => log(`caffeinate failed: ${e.message}`));
    return () => { child.kill(); };
  } catch (e) {
    log(`caffeinate failed: ${e instanceof Error ? e.message : String(e)}`);
    return () => undefined;
  }
}

/** True when origin/main has a newer commit than this checkout (checked at most every 5 minutes). */
let lastCheck = 0;
async function newerMain(): Promise<boolean> {
  if (!values["follow-main"] || Date.now() - lastCheck < 5 * 60_000) return false;
  lastCheck = Date.now();
  git("fetch", "--quiet", "origin", "main");
  return git("rev-parse", "origin/main") !== git("rev-parse", "HEAD");
}

const code = build();
// Fail before any service access or claim if the explicitly selected provider is not configured here.
await workbookAiPreflight();
const provider = workbookSubscriptionProvider();
const primary = workbookAiPrimary();
const id = process.env.WORKBOOK_WORKER_ID?.trim() || hostname().replace(/\.local$/, "");
const url = process.env.SUPABASE_URL || `https://${PROJECT}.supabase.co`;
const serviceKey = await secretKey();
const admin = createClient<Database>(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
// The AI usage ledger (D-330) writes with this key too: the worker's key is not in process.env.
configureAiUsage({ url, key: serviceKey });
if (provider === "codex") log("Codex subscription only: API fallback is disabled.");
else if (!process.env.WORKBOOK_OPENROUTER_API_KEY) log("WORKBOOK_OPENROUTER_API_KEY is not set: there is no API fallback, so a call the subscription cannot take fails.");
log(`workbook worker ${id} on ${code.slice(0, 12)}: ${primary === "subscription" ? `the ${provider} subscription first` : "the API first"}; writer ${workbookModels().write}; solver ${workbookModels().solve}`);

const worker = workbookWorker({
  queue: workbookWorkerQueue(admin, { id, build: code, primary }),
  // No Vercel time limit: one job call makes the whole run (6 hours at most, then it is taken up again).
  runJob: async (runId, resume) => {
    // Recheck between jobs. A lost login or removed CLI must not consume the next queued family run.
    await workbookAiPreflight();
    try {
      return await runWorkbookJobWith(admin, runId, { subscription: true, build: code, budgetMs: 6 * 3_600_000, timeLimitMs: 10 * 60_000 }, { resume });
    } finally {
      await flushAiUsage();
    }
  },
  idleWork: () => indexNextLookAlikeBook((signal) => createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { retry: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init,
      signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]),
    }) },
  })),
  keepAwake,
  shouldExit: newerMain,
  log,
});

if (values.once) {
  const r = await worker.tick();
  log(`one turn: ${typeof r === "string" ? r : `${r.ran} ${r.outcome}`}`);
  worker.setNote("stopped");
  await worker.beat();
  process.exit(0);
}

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log(`${signal}: stopping after the current run`);
    stop.abort();
  });
}
// The Sentry heartbeat (docs/sentry.md): one check-in now and every 5 minutes while the process lives. A failed
// check-in only logs; it never stops the worker.
const checkIn = sentryCheckInUrl("workbook-worker");
const sentryBeat = async () => {
  if (!checkIn) return;
  try { await fetch(`${checkIn}?status=ok`, { signal: AbortSignal.timeout(10_000) }); }
  catch (e) { log(`sentry check-in failed: ${e instanceof Error ? e.message : String(e)}`); }
};
void sentryBeat();
const sentryTimer = setInterval(() => { void sentryBeat(); }, 5 * 60_000);
const ended = await worker.run({ stop: stop.signal, pollMs: 60_000, heartbeatMs: 120_000 });
clearInterval(sentryTimer);
log(ended === "exit" ? "origin/main moved: exiting so the launcher starts the new code" : "stopped");
process.exit(0);
