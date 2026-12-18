import { isUuid, type WorkbookInput, type WorkbookStatus } from "@/lib/workbook-content";
import type { DraftRendering, StoredWorkbook } from "@/lib/stored-workbook";
import { blockingFit } from "@/lib/workbook-print-rules";
export { blockingFit, pageWarnings } from "@/lib/workbook-print-rules";
import {
  pageContentFingerprint,
  printedRevision,
  scanManifest,
  teachingContext,
  type TeachingFrame,
} from "@/lib/workbook-print-contract";
import type { RenderProblem } from "@/lib/workbook-render";

export interface ShipActor {
  id: string;
  email: string;
}

export interface DraftForApproval {
  runId: string;
  runDone: boolean;
  draftId: string;
  revision: number;
  oldFormat: boolean;
  draft: StoredWorkbook;
  rendering: DraftRendering | null;
  renderProblems: RenderProblem[];
  frame?: TeachingFrame | null;
}

export type ApproveResult =
  | { status: "approved"; workbookId: string }
  | { status: "refused"; reasons: string[] }
  | { status: "not-found" };

export type MarkResult =
  | { status: "marked"; to: "printed" | "shipped"; at: string; firstShipped: boolean }
  | { status: "refused"; reason: string }
  | { status: "not-found" };

export const V2_FAMILY_LEFT = "the family no longer gets v2 workbooks: turn v2 workbooks on for the family to approve this book";

export type ApproveV2Result =
  | { status: "approved"; workbookId: string; at: string }
  | { status: "refused"; reason: string }
  | { status: "not-found" };

export interface WorkbookShipStore {
  draftForApproval(runId: string): Promise<DraftForApproval | null>;
  approve(o: { draftId: string; revision: number; workbook: WorkbookInput; actor: ShipActor }): Promise<{ status: "approved"; workbookId: string } | { status: "refused"; reason: string }>;
  mark(o: { workbookId: string; to: "printed" | "shipped"; actor: ShipActor }): Promise<MarkResult>;
  approveV2(o: { workbookId: string; actor: ShipActor }): Promise<ApproveV2Result>;
}

export const isLocked = (status: WorkbookStatus) => status === "printed" || status === "shipped" || status === "voided";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function approvalProblems(d: DraftForApproval, seenRevision: number = d.revision): string[] {
  if (!d.runDone) return ["The run is not done."];
  if (d.oldFormat) return ["The draft is in an old format. Prepare a new draft."];
  const problems: string[] = [];
  if (seenRevision !== d.revision) problems.push(`Version ${seenRevision} is not the current version (${d.revision}). Reload the page.`);
  const pages = d.draft.pages;
  const noTemplate = pages.filter((p) => !p.content);
  if (noTemplate.length) problems.push(`${plural(noTemplate.length, "page")} ${noTemplate.length === 1 ? "is" : "are"} not laid out with the real templates.`);
  const failed = pages.flatMap((p) => p.questions.filter((q) => q.check.status === "failed" || !q.package));
  if (failed.length) problems.push(`${plural(failed.length, "question")} failed ${failed.length === 1 ? "its check" : "their checks"} and ${failed.length === 1 ? "is" : "are"} still on the page.`);
  const empty = pages.filter((p) => p.content?.kind === "day" && !p.questions.some((q) => q.package && q.check.status !== "failed"));
  if (empty.length) problems.push(`${plural(empty.length, "day page")} ${empty.length === 1 ? "has" : "have"} no question to print.`);
  const unfit = pages.filter((p) => blockingFit(p).length > 0);
  if (unfit.length) problems.push(`${plural(unfit.length, "page")} failed the fit check.`);
  const r = d.rendering;
  if (!r || !r.pdfPath) {
    problems.push("The draft has no PDF.");
  } else {
    const rendered = new Map(r.pages.filter((p) => !p.proof).map((p) => [p.number, p]));
    const missing = pages.filter((p) => !rendered.has(p.number));
    const notRendered = new Set([...missing.map((p) => p.number), ...d.renderProblems.map((x) => x.page)]);
    if (notRendered.size) problems.push(`${plural(notRendered.size, "page")} ${notRendered.size === 1 ? "is" : "are"} not in the PDF.`);
    const unboxed = pages.flatMap((p) => {
      const boxes = new Set(rendered.get(p.number)?.questions.map((q) => q.number) ?? []);
      return rendered.has(p.number) ? p.questions.filter((q) => !boxes.has(q.number)) : [];
    });
    if (unboxed.length) problems.push(`${plural(unboxed.length, "question")} ${unboxed.length === 1 ? "has" : "have"} no place measured on ${unboxed.length === 1 ? "its" : "their"} page.`);
  }
  return problems;
}

export function approvedWorkbook(d: DraftForApproval): WorkbookInput {
  const r = d.rendering!;
  const rendered = new Map(r.pages.map((p) => [p.number, p]));
  const contracted = d.draft.pages.every((p) => {
    const contract = rendered.get(p.number)?.printContract;
    return !!contract && contract.workbookId === d.draftId && contract.page === p.number && contract.day === p.day && contract.pageOfDay === p.pageOfDay
      && contract.fingerprints.content === pageContentFingerprint({
      number: p.number, dayLabel: p.dayLabel, type: p.type, qrToken: p.qrToken, content: p.content,
      questions: p.questions.flatMap((q) => (q.package ? [{ number: q.number, package: q.package }] : [])),
    });
  });
  const manifest = d.frame ? scanManifest(d.frame, d.draft.pages).manifest : null;
  const whole = contracted && !!manifest && !!r.pdfSha256;
  const workbook: WorkbookInput = {
    id: d.draftId, childId: d.draft.childId, number: d.draft.number, levels: d.draft.levels, pdfPath: r.pdfPath,
    profileBuild: d.draft.profileBuild,
    pdfSha256: whole ? r.pdfSha256 : null, printManifest: whole ? manifest : null,
    pages: d.draft.pages.map((p) => {
      const page = rendered.get(p.number)!;
      const boxes = new Map(page.questions.map((q) => [q.number, q]));
      return {
        number: p.number, dayLabel: p.dayLabel, type: p.type, image: page.image, qrToken: p.qrToken,
        printContract: whole ? page.printContract : null,
        questions: p.questions.filter((q) => q.package && q.check.status !== "failed" && boxes.has(q.number)).map((q) => ({
          number: q.number, box: boxes.get(q.number)!.box, package: q.package!,
          regions: whole ? boxes.get(q.number)!.regions ?? null : null,
          teaching: d.frame ? teachingContext(d.frame, p, { ...q, package: q.package! }) : null,
        })),
      };
    }),
  };
  return { ...workbook, printedRevision: printedRevision(workbook) };
}

export async function approveDraft(store: WorkbookShipStore, o: { runId: string; revision: number; actor: ShipActor }): Promise<ApproveResult> {
  const d = await store.draftForApproval(o.runId);
  if (!d) return { status: "not-found" };
  const problems = approvalProblems(d, o.revision);
  if (problems.length) return { status: "refused", reasons: problems };
  const done = await store.approve({ draftId: d.draftId, revision: o.revision, workbook: approvedWorkbook(d), actor: o.actor });
  return done.status === "approved" ? done : { status: "refused", reasons: [done.reason] };
}

export async function approveV2Draft(store: WorkbookShipStore, o: { workbookId: string; actor: ShipActor }): Promise<ApproveV2Result> {
  if (!isUuid(o.workbookId)) return { status: "not-found" };
  return store.approveV2(o);
}

export function markWorkbook(store: WorkbookShipStore, o: { workbookId: string; to: "printed" | "shipped"; actor: ShipActor }): Promise<MarkResult> {
  return store.mark(o);
}
