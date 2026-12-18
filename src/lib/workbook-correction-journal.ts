import "server-only";
import { isDeepStrictEqual as same } from "node:util";
import type { ItemIdentity, Observation } from "./scan-observation";
import type { ProgressOriginal } from "./workbook-progress";
import type { HistoryChangeRow, HistoryEventRow, HistoryMarkRow } from "./workbook-progress-history";
import { sourceHash } from "./workbook-progress-hash";

export const SECOND_TRY_ENGINE = "workbook-second-try/1";
export const CORRECTION_BOUNDARY_POLICY = "book1-prospective-ledger/1";

export interface SecondTryRow {
  id: string;
  baseline_id: string;
  parent_id: string;
  child_id: string;
  workbook_id: string;
  printed_revision: string;
  item_row_id: string;
  page_id: string;
  item_id: string;
  based_on_version: number;
  source: "child-written-answer";
  result: "right" | "wrong" | "blank";
  help: "none" | "math-help" | "unknown";
  evidence_reference: string;
  engine: typeof SECOND_TRY_ENGINE;
  recorded_at: string;
}
export interface Book1CorrectionSources {
  baselineId: string;
  boundaryAt: string;
  initialActivity: { items: number; changes: number; events: number; receipts: number; secondTries: number };
  count: number;
  rows: SecondTryRow[];
}
export type CorrectionRefusal = "boundary-invalid" | "activity-before-boundary" | "cutoff-before-boundary" | "ledger-incomplete"
  | "second-try-unlinked" | "second-try-version-conflict" | "second-try-not-a-correction";
export type CorrectionResult = { ok: false; reason: CorrectionRefusal } | {
  ok: true;
  corrections: { reference: string; completeThrough: number; rows: { identity: ItemIdentity; tries: ProgressOriginal["secondTries"] }[] };
  held: { reason: "after-cutoff" | "version-after-cutoff" | "other-step" | "undated-page"; id: string }[];
  boundaryAt: number;
};

const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
// External (PostgreSQL / JS Date): PostgreSQL timestamptz preserves microseconds whereas JS Date truncates to milliseconds.
export function ledgerTime(v: unknown): number {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)) throw Error("invalid-time");
  const fraction = v.match(/\.(\d+)/)?.[1] ?? "";
  const n = Date.parse(v) + (/[1-9]/.test(fraction.slice(3)) ? 1 : 0);
  if (!Number.isSafeInteger(n) || n < 0) throw Error("invalid-time");
  return n;
}
const resolvedMiss = (o: Observation) => (o.result === "wrong" || o.result === "blank")
  && (o.state === "parent-checked" || (o.state === "scored" && o.certainty === "certain"));

export function readBook1Corrections(o: {
  sources: Book1CorrectionSources;
  baselineId: string;
  parentId: string;
  childId: string;
  workbookId: string;
  printedRevision: string;
  cutoff: number;
  selection: { unit: string; skill: string; step: number };
  items: readonly HistoryMarkRow[];
  changes: readonly HistoryChangeRow[];
  events: readonly HistoryEventRow[];
  undatedPages?: ReadonlySet<string>;
}): CorrectionResult {
  const refuse = (reason: CorrectionRefusal): CorrectionResult => ({ ok: false, reason });
  try {
    const s = o.sources;
    if (!s || s.baselineId !== o.baselineId || !same(s.initialActivity, { items: 0, changes: 0, events: 0, receipts: 0, secondTries: 0 })) return refuse("boundary-invalid");
    const boundary = ledgerTime(s.boundaryAt);
    if (o.cutoff < boundary) return refuse("cutoff-before-boundary");
    const first = (m: HistoryMarkRow) => {
      const chain = o.changes.filter(c => c.item_id === m.id).sort((a, b) => a.to_version - b.to_version);
      return chain.length ? (chain[0].previous as unknown as HistoryMarkRow).evidence_at : m.evidence_at;
    };
    if (o.items.some(m => ledgerTime(first(m)) < boundary || ledgerTime(m.evidence_at) < boundary)
      || o.changes.some(c => ledgerTime(c.changed_at) < boundary) || o.events.some(e => ledgerTime(e.occurred_at) < boundary)) return refuse("activity-before-boundary");
    if (!Number.isSafeInteger(s.count) || s.count !== s.rows.length || new Set(s.rows.map(r => r.id)).size !== s.rows.length) return refuse("ledger-incomplete");
    const rows = new Map<string, { identity: ItemIdentity; tries: ProgressOriginal["secondTries"][number][] }>();
    const held: Extract<CorrectionResult, { ok: true }>["held"] = [];
    for (const r of s.rows) {
      if (!uuid(r.id) || r.baseline_id !== o.baselineId || r.parent_id !== o.parentId || r.child_id !== o.childId || r.workbook_id !== o.workbookId
        || r.printed_revision !== o.printedRevision || r.engine !== SECOND_TRY_ENGINE) return refuse("second-try-unlinked");
      if (r.source !== "child-written-answer" || !["right", "wrong", "blank"].includes(r.result) || !["none", "math-help", "unknown"].includes(r.help)
        || typeof r.evidence_reference !== "string" || !r.evidence_reference.trim()) return refuse("second-try-not-a-correction");
      const mark = o.items.find(m => m.id === r.item_row_id);
      if (!mark || mark.page_id !== r.page_id || mark.item_id !== r.item_id || mark.workbook_id !== r.workbook_id
        || mark.printed_revision !== r.printed_revision || mark.parent_id !== o.parentId || mark.child_id !== o.childId) return refuse("second-try-unlinked");
      const chain = o.changes.filter(c => c.item_id === mark.id).sort((a, b) => a.to_version - b.to_version);
      const versions: { version: number; at: number; observation: Observation }[] = [];
      const start = chain.length ? chain[0].previous as unknown as HistoryMarkRow : mark;
      versions.push({ version: start.result_version, at: ledgerTime(start.evidence_at), observation: start.observation as unknown as Observation });
      for (const c of chain) versions.push({ version: c.to_version, at: ledgerTime(c.changed_at), observation: c.current as unknown as Observation });
      const at = versions.findIndex(v => v.version === r.based_on_version);
      if (at < 0) return refuse("second-try-version-conflict");
      const based = versions[at], next = versions[at + 1], recorded = ledgerTime(r.recorded_at);
      if (recorded < based.at || (next && recorded >= next.at) || !resolvedMiss(based.observation)) return refuse("second-try-version-conflict");
      const identity = based.observation.identity;
      if (!identity || identity.workbookId !== o.workbookId || identity.printedRevision !== o.printedRevision || identity.pageId !== mark.page_id
        || identity.itemId !== mark.item_id) return refuse("second-try-unlinked");
      if (o.undatedPages?.has(mark.page_id)) { held.push({ reason: "undated-page", id: r.id }); continue; }
      const step = based.observation.teaching?.itemStep;
      if (!step || step.unit !== o.selection.unit || step.skill !== o.selection.skill || step.step !== o.selection.step) { held.push({ reason: "other-step", id: r.id }); continue; }
      if (based.at > o.cutoff) { held.push({ reason: "version-after-cutoff", id: r.id }); continue; }
      if (recorded > o.cutoff) { held.push({ reason: "after-cutoff", id: r.id }); continue; }
      const key = JSON.stringify([identity.workbookId, identity.printedRevision, identity.pageId, identity.itemId]);
      const row = rows.get(key) ?? { identity: { workbookId: identity.workbookId, printedRevision: identity.printedRevision, pageId: identity.pageId, itemId: identity.itemId }, tries: [] };
      row.tries.push({ id: r.id, at: recorded, basedOnResultVersion: r.based_on_version, result: r.result, help: r.help });
      rows.set(key, row);
    }
    const out = [...rows.entries()].sort(([a], [b]) => a < b ? -1 : 1)
      .map(([, r]) => ({ identity: r.identity, tries: r.tries.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)) }));
    return structuredClone({ ok: true as const, boundaryAt: boundary, held: held.sort((a, b) => a.id < b.id ? -1 : 1),
      corrections: { reference: `workbook_second_tries:${o.baselineId}:${sourceHash(JSON.parse(JSON.stringify(out)))}`, completeThrough: o.cutoff, rows: out } });
  } catch { return refuse("ledger-incomplete"); }
}
