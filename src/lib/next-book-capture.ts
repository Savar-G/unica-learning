import "server-only";
import { book1BindingProblem, readBook1Baseline } from "./workbook-book1-baseline";
import { expectedItems, type ItemIdentity } from "./scan-observation";
import type { CurriculumKey } from "./workbook-curriculum/types";
import type { HistoryFence, FrozenHistoryRows, WorkbookProgressHistoryInput } from "./workbook-progress-history";
import { readFrozenWorkbookReviewHistory } from "./workbook-progress-history";
import { sourceHash } from "./workbook-progress-hash";
import { ledgerTime } from "./workbook-correction-journal";
import { validateCatalog, type FrozenWorkbookSourcesV2, type WorkbookPreviewRequest, type WorkbookSourceRequest } from "./workbook-progress-source";
import type { CaptureAnswer, CaptureRequest } from "./next-book-snapshot";

const compare = (a: unknown, b: unknown) => { const x = JSON.stringify(a), y = JSON.stringify(b); return x < y ? -1 : x > y ? 1 : 0; };

export function sourcesRequest(r: CaptureRequest): WorkbookSourceRequest {
  return { version: 1, requestId: r.snapshotId, parentId: r.parentId, childId: r.childId, workbookId: r.workbookId,
    printedRevision: r.printedRevision, cutoff: r.cutoff, scope: r.scope };
}

export function captureNextBookEvidence(r: CaptureRequest, sources: FrozenWorkbookSourcesV2): CaptureAnswer {
  const unavailable = (reason: string): CaptureAnswer => ({ status: "unavailable", reason });
  try {
    const f = sources.book1;
    if (sources.version !== 2 || !f || f.version !== 1) return unavailable("book1-sources-unavailable");
    const baseline = readBook1Baseline(f.baseline);
    if (!baseline || baseline.id !== f.baseline.id) return unavailable("baseline-invalid");
    if (baseline.parentId !== r.parentId || baseline.childId !== r.childId || sources.parentId !== r.parentId || sources.childId !== r.childId) {
      return unavailable("baseline-owner");
    }
    const book = sources.books.find(b => b.book.id === r.workbookId);
    if (!book || sources.books.length !== 1 || book.book.number !== 1 || book.book.printed_revision !== r.printedRevision) return unavailable("not-book2-scope");
    const binding = book1BindingProblem(baseline, book);
    if (binding) return unavailable(`baseline-binding-${binding}`);
    const initial = baseline.initialIssues.map(i => i.selection).sort(compare)[0];
    const skill = initial && baseline.curriculum.skills.find(s => s.skill.id === initial.skill && s.skill.unit === initial.unit);
    if (!initial || !skill) return unavailable("baseline-invalid");
    const request: WorkbookPreviewRequest = { ...sourcesRequest(r), selection: { unit: initial.unit, skill: initial.skill, step: initial.step } };
    const catalog = validateCatalog(request, sources);
    const pages = catalog.pages.get(book.book.id)!, off = catalog.undated.get(book.book.id)!;
    const scope = catalog.outcome.scope.find(s => s.workbookId === book.book.id);
    if (!scope) return unavailable("scope-unavailable");
    const dated = book.items.filter(m => !off.pageIds.has(m.page_id));
    if (!dated.length) return { status: "held", reason: "no-marked-scans" };
    const firstAt = (m: (typeof dated)[number]) => {
      const first = book.changes.filter(c => c.item_id === m.id).sort((a, b) => a.to_version - b.to_version)[0];
      return ledgerTime(first ? (first.previous as unknown as { evidence_at: string }).evidence_at : m.evidence_at);
    };
    const items = dated.filter(m => firstAt(m) <= r.cutoff), ids = new Set(items.map(m => m.id));
    const changes = book.changes.filter(c => ids.has(c.item_id));
    const events = book.events.filter(e => e.workbook_page === null || !off.numbers.has(e.workbook_page));
    const approval = book.approvals.filter(a => a.action === "workbook-approved").sort((a, b) => a.id - b.id).at(-1);
    const manifest = book.book.print_manifest;
    if (!approval || !manifest) return unavailable("approval-unavailable");
    const printedRevision = book.book.printed_revision!;
    const days = new Set(scope.days);
    const sample: ItemIdentity[] = pages.filter(p => days.has(p.day)).flatMap(p => expectedItems(p).map(e => e.identity));
    const evidence = `workbook_book1_baselines:${baseline.id}:${f.baseline.hash}`;
    const input: WorkbookProgressHistoryInput = { version: 1,
      snapshot: { version: 1, id: r.snapshotId, parentId: r.parentId, childId: r.childId, cutoff: r.cutoff,
        selection: { ...initial, approvalReference: `workbook_audit:${approval.id}` },
        curriculum: { key: manifest.curriculum.key as CurriculumKey, version: manifest.curriculum.version },
        priorMastery: { passedSteps: baseline.planning.input.passed[initial.skill] ?? 0, evidenceReference: evidence },
        scope: catalog.outcome.scope, reviews: [], missedReviews: [] },
      curriculum: { key: baseline.curriculum.key as CurriculumKey, version: baseline.curriculum.version, skill: skill.skill, steps: skill.steps },
      books: [{ workbookId: book.book.id, printedRevision, manifest, pages }], sample,
      proof: { frozenPackages: `workbook-preview-sources:${sourceHash(catalog.outcome.sources)}`, priorMastery: evidence,
        issuedHistory: `book1-initial-issues:${baseline.id}`, issuedDecisions: [], corrections: "unavailable", causes: "unavailable" },
      selection: r.scope === "day7" ? { kind: "day7", currentWorkbookId: book.book.id } : { kind: r.scope, reference: `snapshot:${r.snapshotId}` } };
    const fence: HistoryFence = { parentId: r.parentId, childId: r.childId, markingRevision: sources.markingRevision,
      books: [{ workbookId: book.book.id, printedRevision, manifest, counts: { items: items.length, changes: changes.length, events: events.length } }] };
    const rows: FrozenHistoryRows = { fence, books: [{ workbookId: book.book.id, items, changes, events }] };
    const retained = readFrozenWorkbookReviewHistory(input, rows);
    if (!retained.ok) return unavailable(`history-${retained.reason}`);
    return { status: "captured", sources, fence, snapshot: retained.snapshot, history: retained.history, held: retained.held };
  } catch (e) {
    return unavailable(e instanceof Error && e.message === "invalid-source" ? "invalid-source" : "source-error");
  }
}
