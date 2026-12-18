import { workbookProblem, type WorkbookInput, type WorkbookStore, type WorkbookStatus } from "@/lib/workbook-content";
import { isLocked, V2_FAMILY_LEFT, type DraftForApproval, type ShipActor, type WorkbookShipStore } from "@/lib/workbook-ship";

export interface MemoryShipAudit {
  at: string;
  workbookId: string;
  actor: ShipActor;
  action: "workbook-approved" | "workbook-printed" | "workbook-shipped";
  detail: Record<string, unknown>;
}

export function memoryShipStore(o: {
  workbooks: WorkbookStore & { setStatus(id: string, status: WorkbookStatus): void; applyPrintContract(workbook: WorkbookInput): void };
  drafts: Map<string, DraftForApproval>;
  now: () => Date;
  v2Books?: ReadonlySet<string>;
  v2Families?: ReadonlySet<string>;
}): WorkbookShipStore & { audit: MemoryShipAudit[]; addRevision(runId: string): Promise<{ status: "added"; revision: number } | { status: "refused"; reason: string }> } {
  const audit: MemoryShipAudit[] = [];
  const statusOf = async (id: string) => (await o.workbooks.workbook(id))?.status ?? null;
  const order: Record<WorkbookStatus, number> = { draft: 0, approved: 1, printed: 2, shipped: 3, voided: 9 };
  const behind = async (childId: string, number: number, to: WorkbookStatus, only: (id: string) => boolean = () => true) => (await o.workbooks.childWorkbooks(childId))
    .filter((w) => w.number < number && order[w.status] < order[to] && only(w.id)).sort((a, b) => a.number - b.number)[0] ?? null;

  return {
    audit,

    async draftForApproval(runId) {
      const d = o.drafts.get(runId);
      return d ? structuredClone(d) : null;
    },

    async approve({ draftId, revision, workbook, actor }) {
      const d = [...o.drafts.values()].find((x) => x.draftId === draftId);
      if (!d) return { status: "refused", reason: "the draft is not known" };
      if (d.revision !== revision) return { status: "refused", reason: `version ${revision} is not the current version (${d.revision}): reload the page` };
      if (workbook.id !== draftId || workbook.childId !== d.draft.childId || workbook.number !== d.draft.number) {
        return { status: "refused", reason: "the workbook is not this draft" };
      }
      const problem = workbookProblem(workbook);
      if (problem) return { status: "refused", reason: problem };
      if ((await statusOf(draftId)) === "draft") o.workbooks.applyPrintContract(workbook);
      else {
        const written = await o.workbooks.write(workbook);
        if (written.status !== "written") return written;
      }
      o.workbooks.setStatus(draftId, "approved");
      audit.push({ at: o.now().toISOString(), workbookId: draftId, actor, action: "workbook-approved", detail: { revision, number: workbook.number, printedRevision: workbook.printedRevision ?? null } });
      return { status: "approved", workbookId: draftId };
    },

    async mark({ workbookId, to, actor }) {
      const book = await o.workbooks.workbook(workbookId);
      if (!book) return { status: "not-found" };
      const from = to === "printed" ? "approved" : "printed";
      if (book.status !== from) return { status: "refused", reason: `the workbook is ${book.status}, not ${from}` };
      const v2 = o.v2Books ?? new Set<string>();
      const late = await behind(book.childId, book.number, to, v2.has(workbookId) ? undefined : (id) => v2.has(id));
      if (late) return { status: "refused", reason: `workbook ${late.number} is still ${late.status}: move it to ${to} first` };
      const firstShipped = to === "shipped" && !(await o.workbooks.childWorkbooks(book.childId)).some((w) => w.status === "shipped" && w.id !== workbookId);
      o.workbooks.setStatus(workbookId, to);
      const at = o.now().toISOString();
      audit.push({ at, workbookId, actor, action: `workbook-${to}`, detail: { number: book.number, ...(to === "shipped" ? { firstShipped } : {}) } });
      return { status: "marked", to, at, firstShipped };
    },

    async approveV2({ workbookId, actor }) {
      const book = await o.workbooks.workbook(workbookId);
      if (!book) return { status: "not-found" };
      if (!o.v2Books?.has(workbookId)) return { status: "refused", reason: "the workbook is not a v2 book: approve its draft on the run page" };
      if (book.status !== "draft") return { status: "refused", reason: `the workbook is ${book.status}, not a draft` };
      if (!book.pdfPath) return { status: "refused", reason: "the workbook has no PDF" };
      if ([...o.drafts.values()].some((d) => d.draftId === workbookId)) return { status: "refused", reason: "the workbook has a run: approve its draft on the run page" };
      if (o.v2Families && !o.v2Families.has(book.parentId)) return { status: "refused", reason: V2_FAMILY_LEFT };
      const late = await behind(book.childId, book.number, "approved");
      if (late) return { status: "refused", reason: `workbook ${late.number} is still a draft: approve it first` };
      o.workbooks.setStatus(workbookId, "approved");
      const at = o.now().toISOString();
      audit.push({ at, workbookId, actor, action: "workbook-approved", detail: { number: book.number, generator: "v2", printedRevision: book.printedRevision ?? null } });
      return { status: "approved", workbookId, at };
    },

    async addRevision(runId) {
      const d = o.drafts.get(runId);
      if (!d) return { status: "refused", reason: "the draft is not known" };
      const status = await statusOf(d.draftId);
      if (status && isLocked(status)) return { status: "refused", reason: `workbook ${d.draftId} is ${status}: it cannot change` };
      d.revision += 1;
      return { status: "added", revision: d.revision };
    },
  };
}
