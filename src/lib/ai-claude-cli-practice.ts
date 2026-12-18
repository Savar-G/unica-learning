import { spawn as nodeSpawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AiClient, AiJsonRequest } from "@/lib/ai-client";

export interface ClaudeRun {
  stdout: string;
  stderr: string;
  status: number | null;
  error?: { code?: string; message: string };
}

export type ClaudeSpawn = (args: string[], options: { input: string; env: Record<string, string | undefined>; cwd: string; timeoutMs: number; signal: AbortSignal }) => Promise<ClaudeRun>;

export class UsageLimitReached extends Error {
  constructor(readonly detail: string) {
    super(`the Claude subscription's usage limit is reached: ${detail}`);
  }
}

const short = (s: unknown, n = 300) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// External (Claude Code CLI): reports subscription usage limits only as unstructured prose strings without an error code.
const LIMIT_TEXT = /usage limit|hit your (usage |session |weekly )?limit|limit reached|limit will reset|out of (extra )?usage|rate[_ ]limit/i;

const PAID_ROUTE_KEYS = new Set(["AWS_BEARER_TOKEN_BEDROCK", "CLAUDE_CODE_SKIP_BEDROCK_AUTH", "CLAUDE_CODE_SKIP_VERTEX_AUTH", "CLAUDE_CODE_SKIP_FOUNDRY_AUTH", "CLOUD_ML_REGION", "VERTEX_REGION_CLAUDE_CODE"]);

// External (Claude Code CLI): claude -p accepts text-only stdin (no images) and routes to paid API/cloud billing if ANTHROPIC_*, CLAUDE_CODE_USE_*, Bedrock, Vertex, or Foundry env vars exist.
export function claudeEnv(env: Record<string, string | undefined>, configDir?: string | null): Record<string, string | undefined> {
  const out = { ...env };
  for (const k of Object.keys(out)) {
    if (k.startsWith("ANTHROPIC_") || k.startsWith("CLAUDE_CODE_USE_") || PAID_ROUTE_KEYS.has(k)) delete out[k];
  }
  out.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  if (configDir) out.CLAUDE_CONFIG_DIR = configDir;
  return out;
}

export const spawnClaude: ClaudeSpawn = (args, { input, env, cwd, timeoutMs, signal }) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let error: ClaudeRun["error"];
    const child = nodeSpawn("claude", args, { env: env as NodeJS.ProcessEnv, cwd, stdio: ["pipe", "pipe", "pipe"] });
    const kill = (why: { code: string; message: string }) => {
      error ??= why;
      child.kill("SIGTERM");
    };
    const timer = setTimeout(() => kill({ code: "ETIMEDOUT", message: `no answer in ${Math.round(timeoutMs / 1000)} s` }), timeoutMs);
    const onAbort = () => kill({ code: "ABORT_ERR", message: "aborted" });
    signal.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", (e: NodeJS.ErrnoException) => (error ??= { code: e.code, message: e.message }));
    child.on("close", (status) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve({ stdout, stderr, status, error });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });

export function claudeArgs(model: string, request: AiJsonRequest): string[] {
  return [
    "-p", "--output-format", "json", "--safe-mode", "--tools", "", "--no-session-persistence",
    "--model", model, ...(request.effort ? ["--effort", request.effort] : []),
    "--system-prompt", request.system, "--json-schema", JSON.stringify(request.schema),
  ];
}

function jsonIn(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error(`the output is not JSON: ${JSON.stringify(short(text))}`);
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch (e) {
      throw new Error(`the output is not valid JSON (${short(e instanceof Error ? e.message : e, 160)}): ${JSON.stringify(short(text))}`);
    }
  }
}

export function claudeCliClient({
  model,
  spawn = spawnClaude,
  env = process.env,
  configDir = null,
  cwd,
  timeoutMs = 300_000,
  onLimit,
}: {
  model: string;
  spawn?: ClaudeSpawn;
  env?: Record<string, string | undefined>;
  configDir?: string | null;
  cwd?: string;
  timeoutMs?: number;
  onLimit?: (detail: string) => void;
}): AiClient {
  const callEnv = claudeEnv(env, configDir);
  let folder = cwd;
  const limit = (detail: string): never => {
    onLimit?.(detail);
    throw new UsageLimitReached(detail);
  };
  return {
    model,
    async json(request: AiJsonRequest, signal: AbortSignal) {
      if (request.content.some((p) => p.type !== "text")) throw new Error("claude -p takes text only: this request has an image");
      if (signal.aborted) throw new Error("time is up");
      if (!folder) {
        folder = join(tmpdir(), "unica-claude-cli");
        mkdirSync(folder, { recursive: true });
      }
      const input = request.content.map((p) => (p.type === "text" ? p.text : "")).join("\n\n");
      const run = await spawn(claudeArgs(model, request), { input, env: callEnv, cwd: folder, timeoutMs, signal });
      if (run.error?.code === "ENOENT") throw new Error("claude did not run: is Claude Code installed and on PATH?");
      if (run.error?.code === "ETIMEDOUT" || run.error?.code === "ABORT_ERR" || signal.aborted) throw new Error("time is up");
      const out = run.stdout.trim();
      let envelope: Record<string, unknown>;
      try {
        envelope = JSON.parse(out) as Record<string, unknown>;
      } catch {
        const said = `${out} ${run.stderr}`;
        if (LIMIT_TEXT.test(said)) limit(short(said));
        if (run.error) throw new Error(`claude did not run: ${short(run.error.message)}`);
        throw new Error(out ? `claude -p output was not JSON: ${short(out)}` : `claude -p returned no output (exit ${run.status}): ${short(run.stderr)}`);
      }
      const result = String(envelope.result ?? "");
      if (envelope.is_error === true || envelope.subtype !== "success") {
        const status = envelope.api_error_status;
        const detail = short(`${result} ${String(envelope.api_error ?? "")}`) || String(envelope.subtype ?? "error");
        if (status === 429 || LIMIT_TEXT.test(`${result} ${String(envelope.api_error ?? "")} ${run.stderr}`)) limit(detail);
        throw new Error(`claude -p failed${status ? ` (${String(status)})` : ""}: ${detail}`);
      }
      if (envelope.structured_output !== undefined && envelope.structured_output !== null) return envelope.structured_output;
      if (!result.trim()) throw new Error("no output");
      return jsonIn(result);
    },
  };
}
