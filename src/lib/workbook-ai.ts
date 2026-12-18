import { AI_DEFAULT_MODEL, AI_SOLVE_DEFAULT_MODEL, type AiClient } from "@/lib/ai-client";
import { CLAUDE_CLI_DEFAULT_MODEL, CLAUDE_CLI_SOLVE_DEFAULT_MODEL, CLAUDE_CLI_TIMEOUT_MS, claudeCliClient, type Spawner } from "@/lib/ai-claude-cli";
import { CODEX_SUBSCRIPTION_MODEL, codexCliClient, codexCliPreflight } from "@/lib/ai-codex-cli";
import { isAbsolute } from "node:path";
import { fallbackAiClient, newGate, type AiCallRecord, type AiProvider, type ProviderGate } from "@/lib/ai-fallback";
import { costingFetch, openRouterClient } from "@/lib/ai-openrouter";
import type { AiFeature, AiUsageTag } from "@/lib/ai-usage";
import { productKey } from "@/lib/ai-product-keys";
import { aiSolver, type SolveLog, type Solver } from "@/lib/workbook-solve-check";

type Env = Record<string, string | undefined>;

export type WorkbookRunner = "mac" | "server";

export const workbookRunner = (env: Env = process.env): WorkbookRunner => (env.WORKBOOK_RUNNER?.trim().toLowerCase() === "server" ? "server" : "mac");

export function workbookSubscriptionProvider(env: Env = process.env): "claude" | "codex" {
  const provider = env.WORKBOOK_SUBSCRIPTION_PROVIDER?.trim().toLowerCase() ?? "claude";
  if (provider !== "claude" && provider !== "codex") throw new Error("WORKBOOK_SUBSCRIPTION_PROVIDER must be claude or codex");
  if (provider === "codex" && !isAbsolute(env.WORKBOOK_CODEX_HOME?.trim() ?? "")) {
    throw new Error("WORKBOOK_CODEX_HOME must be an explicit absolute Codex account directory");
  }
  return provider;
}

export async function workbookAiPreflight(env: Env = process.env, options: { spawn?: Spawner; signal?: AbortSignal } = {}): Promise<void> {
  if (workbookSubscriptionProvider(env) === "codex") {
    await codexCliPreflight({ configDir: env.WORKBOOK_CODEX_HOME!.trim(), env, ...options });
  }
}

export const workbookAiPrimary = (env: Env = process.env): AiProvider => (workbookSubscriptionProvider(env) !== "codex" && env.WORKBOOK_AI_PRIMARY?.trim().toLowerCase() === "api" ? "api" : "subscription");

const sameModel = (cli: string, api: string) => api.replace(/^anthropic\//, "").replace(/\./g, "-") === cli;

export const runModelName = (cli: string, api: string) => (sameModel(cli, api) ? api : `${cli} or ${api}`);

export function workbookModels(env: Env = process.env) {
  const cli = env.WORKBOOK_CLAUDE_MODEL?.trim() || CLAUDE_CLI_DEFAULT_MODEL;
  const cliSolve = env.WORKBOOK_CLAUDE_SOLVE_MODEL?.trim() || CLAUDE_CLI_SOLVE_DEFAULT_MODEL;
  const api = env.AI_MODEL?.trim() || AI_DEFAULT_MODEL;
  const apiSolve = env.AI_SOLVE_MODEL?.trim() || AI_SOLVE_DEFAULT_MODEL;
  if (workbookSubscriptionProvider(env) === "codex") {
    return { cli: CODEX_SUBSCRIPTION_MODEL, cliSolve: CODEX_SUBSCRIPTION_MODEL, api, apiSolve, write: CODEX_SUBSCRIPTION_MODEL, solve: CODEX_SUBSCRIPTION_MODEL };
  }
  return { cli, cliSolve, api, apiSolve, write: runModelName(cli, api), solve: runModelName(cliSolve, apiSolve) };
}

export type AiCallKind = "write" | "solve";

export interface WorkbookAi {
  ai: AiClient | null;
  solve: { solver: Solver; cost(log: SolveLog): number | null } | null;
  gate: ProviderGate;
}

export interface WorkbookAiOptions {
  subscription: boolean;
  singleDispatch?: boolean;
  primary?: AiProvider;
  spawn?: Spawner;
  fetch?: typeof globalThis.fetch;
  onCall?: (kind: AiCallKind, record: AiCallRecord) => unknown | Promise<unknown>;
  onStart?: (kind: AiCallKind, record: AiCallRecord) => unknown | Promise<unknown>;
  onExclude?: (provider: AiProvider, reason: string) => unknown | Promise<unknown>;
  gate?: ProviderGate;
  now?: () => number;
  usage?: { parentId: string | null; childId: string | null; runId: string; kind?: "workbook_run" | "first_pages" | "workbook" };
}

const API_TIMEOUT_MS = 200_000;
const API_SOLVE_TIMEOUT_MS = 60_000;

export function workbookAi(env: Env, o: WorkbookAiOptions): WorkbookAi {
  const codex = workbookSubscriptionProvider(env) === "codex";
  if (codex && !o.subscription) throw new Error("The selected Codex subscription cannot run here; API fallback is disabled");
  const models = workbookModels(env);
  const gate = o.gate ?? newGate();
  const primary = codex ? "subscription" : o.primary ?? workbookAiPrimary(env);
  const binding = codex ? null : productKey("workbook", env);
  const base = o.fetch ?? globalThis.fetch;
  const timeout = Number(env.WORKBOOK_CLAUDE_TIMEOUT_MS) > 0 ? Number(env.WORKBOOK_CLAUDE_TIMEOUT_MS) : CLAUDE_CLI_TIMEOUT_MS;
  const tagOf = (feature: AiFeature): AiUsageTag => ({ feature, parentId: o.usage?.parentId, childId: o.usage?.childId, source: o.usage ? { kind: o.usage.kind ?? "workbook_run", id: o.usage.runId } : null });
  const cli = (model: string, feature: AiFeature) => o.subscription
    ? codex
      ? codexCliClient({ configDir: env.WORKBOOK_CODEX_HOME!.trim(), spawn: o.spawn, env, usage: tagOf(feature) })
      : claudeCliClient({ model, command: env.WORKBOOK_CLAUDE_COMMAND?.trim() || "claude", spawn: o.spawn, env, configDir: env.WORKBOOK_CLAUDE_CONFIG_DIR, timeout,
          usage: tagOf(feature) })
    : null;
  const api = (model: string, ms: number, feature: AiFeature) => binding
    ? (onCost: (usd: number) => void, onRequest: () => Promise<void>, onDispatch: () => void) => openRouterClient({ ...binding, model, feature, fetch: costingFetch(onCost, base), timeout: ms, maxRetries: o.singleDispatch ? 0 : 1, onRequest, onDispatch,
        usage: tagOf(feature) })
    : null;
  const writeCli = cli(models.cli, "workbook");
  const writeApi = api(models.api, API_TIMEOUT_MS, "workbook");
  if (!writeCli && !writeApi) return { ai: null, solve: null, gate };
  const ai = fallbackAiClient({
    primary, singleDispatch: o.singleDispatch, subscription: writeCli, api: writeApi, model: models.write, gate, now: o.now,
    onCall: (r) => o.onCall?.("write", r),
    ...(o.onStart ? { onStart: (r: AiCallRecord) => o.onStart!("write", r) } : {}),
    onExclude: o.onExclude,
  });
  const solveCli = cli(models.cliSolve, "solve_check");
  const solveApi = api(models.apiSolve, API_SOLVE_TIMEOUT_MS, "solve_check");
  const costs = new Map<string, number[]>();
  const keyOf = (questions: SolveLog["questions"]) => JSON.stringify(questions);
  const solver: Solver = {
    model: models.solve,
    async solve(request, signal) {
      let usd: number | null = null;
      const client = fallbackAiClient({
        primary, singleDispatch: o.singleDispatch, subscription: solveCli, api: solveApi, model: models.solve, gate, now: o.now,
        ...(o.onStart ? { onStart: (r: AiCallRecord) => o.onStart!("solve", r) } : {}),
        onExclude: o.onExclude,
        onCall: async (r) => {
          if (r.usd !== null) usd = (usd ?? 0) + r.usd;
          await o.onCall?.("solve", r);
        },
      });
      try {
        return await aiSolver(client).solve(request, signal);
      } finally {
        if (usd !== null) {
          const key = keyOf(request.questions);
          costs.set(key, [...(costs.get(key) ?? []), usd]);
        }
      }
    },
  };
  return {
    ai, gate,
    solve: {
      solver,
      cost(log) {
        const key = keyOf(log.questions);
        const [first, ...rest] = costs.get(key) ?? [];
        if (first === undefined) return null;
        if (rest.length) costs.set(key, rest);
        else costs.delete(key);
        return first;
      },
    },
  };
}

export interface AiCallSummary {
  subscription: { calls: number; failed: number };
  incomplete: number;
  retries: number;
  api: { calls: number; failed: number; usd: number; noCost: number };
  unavailable: { subscription: number; api: number; last: string | null };
}

export function summarizeAiCalls(rows: { provider: AiProvider; outcome: AiCallRecord["outcome"]; usd: number | null; note: string | null; requests?: number | null }[]): AiCallSummary {
  const s: AiCallSummary = { incomplete: 0, retries: 0, subscription: { calls: 0, failed: 0 }, api: { calls: 0, failed: 0, usd: 0, noCost: 0 }, unavailable: { subscription: 0, api: 0, last: null } };
  for (const r of rows) {
    s.retries += Math.max(0, (r.requests ?? 1) - 1);
    if (r.provider === "api") {
      if (r.usd === null) s.api.noCost++;
      else s.api.usd += r.usd;
    }
    if (r.outcome === "started") { s.incomplete++; continue; }
    if (r.outcome === "unavailable") {
      s.unavailable[r.provider]++;
      s.unavailable.last = r.note;
      continue;
    }
    const p = s[r.provider];
    p.calls++;
    if (r.outcome === "failed") p.failed++;
  }
  return s;
}
