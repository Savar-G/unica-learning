// Keeping secrets and the child's name out of Maya's trace text, split out of src/lib/maya-trace.ts: the secret
// patterns and values, and the question's own sentences that keep a name.
import type { MayaTrace } from "@/lib/maya-trace";

/**
 * Secrets that can turn up in an error message, in any shape: provider keys (sk-..., sk_..., rk_..., pk_..., whsec_...),
 * bearer tokens and Authorization headers, key and token parameters, JWTs, and any long run of base64 or hex.
 */
const SECRETS: [RegExp, string][] = [
  [/(authorization\s*[:=]\s*)(?:(?:bearer|basic|token)\s+)?[^\s,;"']+/gi, "$1[secret]"],
  [/\bbearer\s+[^\s,;"']+/gi, "Bearer [secret]"],
  [/\b((?:x-)?api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|key|secret)(\s*[=:]\s*)["']?[^\s&"',;]+/gi, "$1$2[secret]"],
  [/\b(?:sk|rk|pk)[-_][A-Za-z0-9_-]{6,}/g, "[secret]"],
  [/\bwhsec_[A-Za-z0-9+/=_-]{6,}/g, "[secret]"],
  [/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[secret]"],
  [/[A-Za-z0-9+/_-]{32,}={0,2}/g, "[secret]"],
];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Environment variables whose values are secrets: redacted wherever they appear, whatever their shape. */
const SECRET_ENV = ["MAYA_OPENROUTER_API_KEY", "WORKBOOK_OPENROUTER_API_KEY", "ASSESSMENT_OPENROUTER_API_KEY", "PROFILE_OPENROUTER_API_KEY", "SCAN_MARKING_OPENROUTER_API_KEY", "PARENT_EXPLANATION_API_KEY", "DECISIONS_OPENROUTER_API_KEY", "OPENROUTER_BILLING_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "SUPABASE_SECRET_KEY", "STRIPE_SECRET_KEY", "RESEND_API_KEY", "CRON_SECRET", "LIVEKIT_API_SECRET", "LIVEKIT_API_KEY"];

/** The configured secret values now (from the environment), longest first. */
export function configuredSecrets(env: Record<string, string | undefined> = process.env): string[] {
  return SECRET_ENV.map((k) => env[k]?.trim() ?? "").filter((v) => v.length >= 6).sort((a, b) => b.length - a.length);
}

/**
 * Text with the child's name as {name} and every secret as [secret]: the configured secret values first (whatever
 * their shape), then the secret patterns. Redact before cutting text short, so a cut never leaves part of a key.
 */
export function redactText(text: string, childName: string | null = null, secrets: readonly string[] = configuredSecrets(), keep: readonly string[] = []): string {
  let out = secrets.reduce((t, v) => t.split(v).join("[secret]"), text);
  out = SECRETS.reduce((t, [re, to]) => t.replace(re, to), out);
  const name = childName?.trim();
  if (!name) return out;
  // The question's own words keep a name they hold (F1, practice PTP4: "Leo has 32 beads ..." read back to a child named
  // Leo). The question is printed in the workbook and stored in the trace as it is, so this hides nothing more.
  const kept: string[] = [];
  for (const phrase of keep) {
    if (!phrase) continue;
    out = out.split(phrase).join(`\u0000${kept.length}\u0000`);
    kept.push(phrase);
  }
  out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "giu"), "{name}");
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)]);
}

/** The sentences of the question's own text that hold the child's name: what Maya reads back keeps them (redactText). */
export function questionPhrases(trace: MayaTrace, childName: string | null): string[] {
  const name = childName?.trim();
  const text = (trace as { question?: { text?: string } | null }).question?.text ?? "";
  if (!name || !text) return [];
  const holds = new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "iu");
  // Whole sentences only, with or without their end mark, longest first: a name-only clause ("Ana, Ben and Cy", "Mia:")
  // would let the name through in Maya's other words ("Hi Ana!"), so it is never kept on its own (re-review).
  const sentences = text.split(/(?<=[.?!])\s+/).map((x) => x.trim()).filter(Boolean);
  const pieces = sentences.flatMap((x) => [x, x.replace(/[.?!]+$/, "")]).filter((x) => x.replace(holds, "").replace(/[^\p{L}\p{N}]+/gu, "").length > 0);
  return [...new Set(pieces.filter((x) => holds.test(x)))].sort((a, b) => b.length - a.length);
}
