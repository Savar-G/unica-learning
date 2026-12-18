import { SUPABASE_URL } from "@/lib/supabase-public";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { AI_KEY_ALIASES, AI_USAGE_CONTEXTS, usageContext, type AiKeyAlias, type AiUsageContext } from "@/lib/ai-usage-context";
export const AI_FEATURES = [
  "workbook", "solve_check", "workbook_gate", "maya", "maya_review", "maya_note", "maya_speech", "child_profile",
  "learner_profile", "report", "work_review", "marking", "explain", "photo_check", "other",
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export type AiProviderKind = "openrouter" | "anthropic" | "subscription";

export interface AiUsageTag {
  feature: AiFeature;
  context?: AiUsageContext;
  parentId?: string | null;
  childId?: string | null;
  source?: { kind: string; id: string } | null;
}

export interface AiUsageReading {
  provider: AiProviderKind;
  model: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costUsd?: number | null;
  generationId?: string | null;
  calls?: number;
  keyAlias?: AiKeyAlias;
  keyId?: string;
  costBasis?: "provider" | "estimate" | "unknown";
}

export interface AiUsageRow {
  receipt_id: string;
  created_at: string;
  usage_context: AiUsageContext;
  run_id: string | null;
  key_alias: AiKeyAlias;
  key_id: string | null;
  cost_basis: "provider" | "estimate" | "unknown";
  feature: AiFeature;
  provider: AiProviderKind;
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  calls: number;
  generation_id: string | null;
  parent_id: string | null;
  child_id: string | null;
  source_kind: string | null;
  source_id: string | null;
}

export type AiUsageSink = (row: AiUsageRow) => Promise<void>;

const WRITE_LIMIT_MS = 5_000;

const count = (n: unknown): number | null => (typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null);
const money = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1_000_000 ? Math.round(n * 1e8) / 1e8 : null);
const text = (s: unknown, max: number): string | null => (typeof s === "string" && s.length > 0 ? s.slice(0, max) : null);

export function usageRow(tag: AiUsageTag, reading: AiUsageReading): AiUsageRow | null {
  const model = text(reading.model, 200);
  if (!model) return null;
  const parentId = text(tag.parentId, 64);
  const source = tag.source && text(tag.source.kind, 60) && text(tag.source.id, 200) ? tag.source : null;
  return {
    receipt_id: randomUUID(),
    created_at: new Date().toISOString(),
    usage_context: tag.context && AI_USAGE_CONTEXTS.includes(tag.context) ? tag.context : usageContext(),
    run_id: /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(process.env.AI_USAGE_RUN_ID ?? "") ? process.env.AI_USAGE_RUN_ID! : null,
    key_alias: AI_KEY_ALIASES.includes(reading.keyAlias!) ? reading.keyAlias! : "unknown",
    key_id: /^[0-9a-f]{64}$/.test(reading.keyId ?? "") ? reading.keyId! : null,
    cost_basis: reading.provider === "subscription" ? "unknown" : reading.costBasis === "provider" || reading.costBasis === "estimate" ? reading.costBasis : "unknown",
    feature: (AI_FEATURES as readonly string[]).includes(tag.feature) ? tag.feature : "other",
    provider: reading.provider,
    model,
    input_tokens: count(reading.inputTokens),
    output_tokens: count(reading.outputTokens),
    cost_usd: reading.provider === "subscription" ? null : money(reading.costUsd),
    calls: Math.min(1000, Math.max(1, Math.trunc(reading.calls ?? 1))),
    generation_id: text(reading.generationId, 200),
    parent_id: parentId,
    child_id: parentId ? text(tag.childId, 64) : null,
    source_kind: source ? source.kind.slice(0, 60) : null,
    source_id: source ? source.id.slice(0, 200) : null,
  };
}

export function usageImportNeedsOverlapCheck(row: AiUsageRow): boolean {
  return row.feature === "marking" || row.feature === "explain";
}

export async function insertUsageRow(row: AiUsageRow, o: { url: string; key: string; fetch?: typeof globalThis.fetch; imported?: boolean }): Promise<boolean> {
  if (o.imported && usageImportNeedsOverlapCheck(row)) {
    console.error("[ai-usage] import held: legacy spend overlap requires verification; retain the receipt");
    return false;
  }
  const res = await (o.fetch ?? globalThis.fetch)(`${o.url}/rest/v1/ai_usage_events`, {
    method: "POST",
    headers: { apikey: o.key, authorization: `Bearer ${o.key}`, "content-type": "application/json", prefer: "return=minimal" },
    body: JSON.stringify(o.imported ? { ...row, imported_at: new Date().toISOString() } : row),
    signal: AbortSignal.timeout(WRITE_LIMIT_MS),
  });
  if (res.ok) return true;
  if (res.status === 409) {
    try {
      const body = await res.json();
      if (body.code === "23505" && typeof body.message === "string" &&
        ((row.generation_id && body.message.includes("ai_usage_events_generation_key")) || body.message.includes("ai_usage_receipt_key"))) return true;
    } catch { }
  }
  console.error(`[ai-usage] write failed: ${res.status}`);
  return false;
}

let configured: { url: string; key: string } | null = null;
export function configureAiUsage(target: { url: string; key: string } | null): void {
  configured = target;
}

const supabaseSink: AiUsageSink = async (row) => {
  if (process.env.VITEST) return;
  const key = configured?.key ?? process.env.SUPABASE_SECRET_KEY?.trim();
  if (!key) return;
  await insertUsageRow(row, { url: configured?.url ?? (process.env.SUPABASE_URL?.trim() || SUPABASE_URL), key });
};

const pending = new Set<Promise<void>>();
const lifetimeKey = Symbol.for("unica.ai-usage.lifetime.v1");
const host = globalThis as typeof globalThis & { [lifetimeKey]?: ((write: Promise<void>) => void) | null };
export function configureAiUsageLifetime(retain: ((write: Promise<void>) => void) | null): void {
  host[lifetimeKey] = retain;
}

export function recordAiUsage(tag: AiUsageTag | null | undefined, reading: AiUsageReading, sink: AiUsageSink = supabaseSink): void {
  try {
    const row = usageRow(tag ?? { feature: "other" }, reading);
    if (!row) return;
    if (sink === supabaseSink && !process.env.VITEST && !process.env.VERCEL) {
      try {
        const path = resolve( process.env.AI_USAGE_RECEIPT_FILE?.trim() || ".ai-usage/receipts.jsonl");
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        appendFileSync(path, `${JSON.stringify(row)}\n`, { mode: 0o600 });
      } catch { console.error("[ai-usage] local receipt write failed"); }
    }
    const write: Promise<void> = Promise.resolve()
      .then(() => sink(row))
      .catch(() => { console.error("[ai-usage] write failed"); })
      .finally(() => { pending.delete(write); });
    pending.add(write);
    try { host[lifetimeKey]?.(write); } catch { }
  } catch {
  }
}

export async function flushAiUsage(): Promise<void> {
  await Promise.allSettled([...pending]);
}
