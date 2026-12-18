import type { ScopeRefusal } from "@/lib/maya";

export function callRefusals(r: {
  trace: { scopeRefusals?: ScopeRefusal[] } | null;
  live: { text: { session: { scopeRefusals?: ScopeRefusal[] } } } | null;
}): { refusals: readonly ScopeRefusal[] | null | undefined } {
  return { refusals: r.trace ? r.trace.scopeRefusals : r.live?.text.session.scopeRefusals };
}

export function scopeSummary(records: readonly { refusals: readonly ScopeRefusal[] | null | undefined }[]) {
  const refusals = records.flatMap(r => r.refusals ?? []);
  return { count: refusals.length, reasons: Object.fromEntries([...new Set(refusals.map(r => r.reason))].map(reason => [reason, refusals.filter(r => r.reason === reason).length])) };
}
