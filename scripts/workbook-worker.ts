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
delete process.env.WORKBOOK_AI_FAKE;
// External (Claude Code CLI): claude switches to paid API billing if ANTHROPIC_API_KEY is set in the environment, so delete it.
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

function build(): string {
  try {
    const sha = git("rev-parse", "HEAD");
    return git("status", "--porcelain", "--untracked-files=no") ? `local-${randomUUID()}` : sha;
  } catch {
    return `local-${randomUUID()}`;
  }
}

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

let lastCheck = 0;
async function newerMain(): Promise<boolean> {
  if (!values["follow-main"] || Date.now() - lastCheck < 5 * 60_000) return false;
  lastCheck = Date.now();
  git("fetch", "--quiet", "origin", "main");
  return git("rev-parse", "origin/main") !== git("rev-parse", "HEAD");
}

const EMPTY_LOOK_ALIKE_CLAIM_PAUSE_MS = 10 * 60_000;
let nextLookAlikeClaim = 0;

const code = build();
await workbookAiPreflight();
const provider = workbookSubscriptionProvider();
const primary = workbookAiPrimary();
const id = process.env.WORKBOOK_WORKER_ID?.trim() || hostname().replace(/\.local$/, "");
const url = process.env.SUPABASE_URL || `https://${PROJECT}.supabase.co`;
const serviceKey = await secretKey();
const admin = createClient<Database>(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
configureAiUsage({ url, key: serviceKey });
if (provider === "codex") log("Codex subscription only: API fallback is disabled.");
else if (!process.env.WORKBOOK_OPENROUTER_API_KEY) log("WORKBOOK_OPENROUTER_API_KEY is not set: there is no API fallback, so a call the subscription cannot take fails.");
log(`workbook worker ${id} on ${code.slice(0, 12)}: ${primary === "subscription" ? `the ${provider} subscription first` : "the API first"}; writer ${workbookModels().write}; solver ${workbookModels().solve}`);

const worker = workbookWorker({
  queue: workbookWorkerQueue(admin, { id, build: code, primary }),
  runJob: async (runId, resume) => {
    await workbookAiPreflight();
    try {
      return await runWorkbookJobWith(admin, runId, { subscription: true, build: code, budgetMs: 6 * 3_600_000, timeLimitMs: 10 * 60_000 }, { resume });
    } finally {
      await flushAiUsage();
    }
  },
  idleWork: async () => {
    if (Date.now() < nextLookAlikeClaim) return;
    const claimed = await indexNextLookAlikeBook((signal) => createClient<Database>(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { retry: false },
      global: { fetch: (input, init) => fetch(input, {
        ...init,
        signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]),
      }) },
    }));
    if (claimed === false) nextLookAlikeClaim = Date.now() + EMPTY_LOOK_ALIKE_CLAIM_PAUSE_MS;
  },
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
