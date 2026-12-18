import { spawn as nodeSpawnProcess } from "node:child_process";
import { tmpdir } from "node:os";
import type { AiClient, AiJsonRequest } from "@/lib/ai-client";
import { recordAiUsage, type AiUsageTag } from "@/lib/ai-usage";

export const CLAUDE_CLI_DEFAULT_MODEL = "claude-sonnet-5-5";
export const CLAUDE_CLI_SOLVE_DEFAULT_MODEL = "claude-haiku-5-5";
export const CLAUDE_CLI_TIMEOUT_MS = 300_000;

export type UnavailableReason = "limit" | "missing" | "logged-out" | "crash" | "images";

export class SubscriptionUnavailable extends Error {
  constructor(readonly reason: UnavailableReason, message: string) {
    super(message);
  }
  get lasting(): boolean {
    return this.reason === "limit" || this.reason === "missing" || this.reason === "logged-out";
  }
}

export interface SpawnResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: { code?: string; message: string };
  timedOut?: boolean;
}

export type Spawner = (command: string, args: string[], o: { input: string; env: Record<string, string>; cwd: string; timeoutMs: number; signal: AbortSignal }) => Promise<SpawnResult>;

const MAX_OUTPUT = 32 * 1024 * 1024;

export const nodeSpawn: Spawner = (command, args, o) => new Promise((resolve) => {
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  let done = false;
  const child = nodeSpawnProcess(command, args, { env: o.env as NodeJS.ProcessEnv, cwd: o.cwd, stdio: ["pipe", "pipe", "pipe"] });
  const stop = () => {
    if (!child.killed) child.kill("SIGTERM");
    setTimeout(() => { if (child.exitCode === null) child.kill("SIGKILL"); }, 5_000).unref();
  };
  const timer = setTimeout(() => { timedOut = true; stop(); }, o.timeoutMs);
  const onAbort = () => stop();
  o.signal.addEventListener("abort", onAbort, { once: true });
  const finish = (r: SpawnResult) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    o.signal.removeEventListener("abort", onAbort);
    resolve(r);
  };
  child.stdout.setEncoding("utf8").on("data", (d: string) => { if (stdout.length < MAX_OUTPUT) stdout += d; });
  child.stderr.setEncoding("utf8").on("data", (d: string) => { if (stderr.length < MAX_OUTPUT) stderr += d; });
  child.on("error", (e: NodeJS.ErrnoException) => finish({ code: null, stdout, stderr, error: { code: e.code, message: e.message }, timedOut }));
  child.on("close", (code) => finish({ code, stdout, stderr, timedOut }));
  child.stdin.on("error", () => undefined);
  child.stdin.end(o.input);
  if (o.signal.aborted) stop();
});

// External (Claude Code CLI): routes to paid API/cloud billing if ANTHROPIC_*, CLAUDE_CODE_USE_*, Bedrock, Vertex, or Foundry env vars exist, requiring strict env scrubbing.
const PASSED_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "CLAUDE_CODE_OAUTH_TOKEN"];

export function claudeCliEnv(env: Record<string, string | undefined>, configDir?: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of PASSED_ENV) if (env[k]) out[k] = env[k]!;
  if (configDir?.trim()) out.CLAUDE_CONFIG_DIR = configDir.trim();
  return out;
}

interface Envelope {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  api_error_status?: number | null;
  stop_reason?: string | null;
  result?: unknown;
  errors?: string[];
  startup_failure_reason?: string;
  structured_output?: unknown;
  usage?: { input_tokens?: unknown; output_tokens?: unknown; cache_creation_input_tokens?: unknown; cache_read_input_tokens?: unknown } | null;
}

export interface CliUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}
const tokenCount = (n: unknown) => (typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0);
function usageOf(envelope: Envelope): CliUsage | null {
  const u = envelope.usage;
  if (!u || typeof u !== "object") return null;
  return { inputTokens: tokenCount(u.input_tokens) + tokenCount(u.cache_creation_input_tokens) + tokenCount(u.cache_read_input_tokens), outputTokens: tokenCount(u.output_tokens) };
}

const short = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

const LIMIT = /usage limit|limit reached|hit your (usage )?limit|reached your (usage )?limit|out of (extra )?usage|weekly limit|session limit|rate.?limit|too many requests/i;
const LOGGED_OUT = /not logged in|please run \/login|\/login|log ?in again|invalid api key|authentication|unauthori[sz]ed|oauth token|credentials/i;

function unavailable(text: string, status: number | null | undefined): SubscriptionUnavailable | null {
  if (status === 429 || LIMIT.test(text)) return new SubscriptionUnavailable("limit", `the Claude subscription hit its usage limit: ${short(text)}`);
  if (status === 401 || status === 403 || LOGGED_OUT.test(text)) return new SubscriptionUnavailable("logged-out", `claude is not logged in: ${short(text)}`);
  return null;
}

function output(envelope: Envelope): unknown {
  if (envelope.structured_output !== undefined && envelope.structured_output !== null) return envelope.structured_output;
  const text = typeof envelope.result === "string" ? envelope.result.trim() : "";
  if (!text) throw new Error("no output");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("the output is not valid JSON");
  }
}

function cliArgs(model: string, request: AiJsonRequest): string[] {
  return [
    "-p", "--output-format", "json", "--safe-mode", "--tools", "", "--no-session-persistence",
    "--model", model, "--system-prompt", request.system, "--json-schema", JSON.stringify(request.schema),
    ...(request.effort && request.effort !== "none" && request.effort !== "minimal" ? ["--effort", request.effort] : []),
  ];
}

export function claudeCliClient({
  model = CLAUDE_CLI_DEFAULT_MODEL,
  command = "claude",
  spawn = nodeSpawn,
  env = process.env,
  configDir,
  timeout = CLAUDE_CLI_TIMEOUT_MS,
  onUsage,
  usage,
}: {
  model?: string;
  command?: string;
  spawn?: Spawner;
  env?: Record<string, string | undefined>;
  configDir?: string | null;
  timeout?: number;
  onUsage?: (usage: CliUsage) => void;
  usage?: AiUsageTag;
} = {}): AiClient {
  const childEnv = claudeCliEnv(env, configDir);
  return {
    model,
    async json(request, signal) {
      if (request.content.some((p) => p.type !== "text")) throw new SubscriptionUnavailable("images", "claude -p takes text only; this request has an image");
      if (signal.aborted) throw new Error("time is up");
      const input = request.content.map((p) => (p.type === "text" ? p.text : "")).join("\n\n");
      const run = await spawn(command, cliArgs(model, request), { input, env: childEnv, cwd: tmpdir(), timeoutMs: timeout, signal });
      if (signal.aborted) throw new Error("time is up");
      if (run.error) {
        if (run.error.code === "ENOENT") throw new SubscriptionUnavailable("missing", `claude is not installed or not on PATH (${short(run.error.message)})`);
        throw new SubscriptionUnavailable("crash", `claude did not start: ${short(run.error.message)}`);
      }
      if (run.timedOut) throw new Error(`claude -p did not answer in time (${timeout} ms)`);
      const out = run.stdout.trim();
      let envelope: Envelope | null = null;
      try {
        envelope = out ? (JSON.parse(out) as Envelope) : null;
      } catch {
        envelope = null;
      }
      if (!envelope || typeof envelope !== "object") {
        const words = `${run.stderr} ${out}`;
        throw unavailable(words, null) ?? new SubscriptionUnavailable("crash", `claude -p ${out ? "answered with something that is not JSON" : "returned no output"} (exit ${run.code ?? "by signal"}): ${short(words)}`);
      }
      const used = usageOf(envelope);
      if (used && !(envelope.is_error && !used.inputTokens && !used.outputTokens)) {
        recordAiUsage(usage ?? { feature: "other" }, { provider: "subscription", model, inputTokens: used.inputTokens, outputTokens: used.outputTokens });
        try { onUsage?.(used); } catch { }
      }
      if (envelope.is_error || (envelope.subtype && envelope.subtype !== "success")) {
        const words = [envelope.result, ...(Array.isArray(envelope.errors) ? envelope.errors : []), envelope.startup_failure_reason, run.stderr].join(" ");
        if (envelope.stop_reason === "refusal") throw new Error("the model refused");
        if (envelope.subtype === "error_max_structured_output_retries") throw new Error("the output did not match the schema");
        const lost = unavailable(words, envelope.api_error_status);
        if (lost) throw lost;
        if (envelope.subtype === "error_during_execution") throw new SubscriptionUnavailable("crash", `claude -p could not execute: ${short(words)}`);
        const status = envelope.api_error_status ?? 0;
        if (status >= 500) throw new SubscriptionUnavailable("crash", `the Claude service answered ${status}: ${short(envelope.result)}`);
        throw new Error(`claude -p failed (${short(envelope.subtype) || "error"}${status ? `, ${status}` : ""}): ${short(envelope.result)}`);
      }
      if (envelope.stop_reason === "refusal") throw new Error("the model refused");
      return output(envelope);
    },
  };
}
