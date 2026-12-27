import { fullnessProblem } from "@/lib/workbook-template";
import type { MeasuredElement, PrintEngine } from "@/lib/workbook-render";
import type { FitCheck, GeneratedWorkbook } from "@/lib/workbook-generator";
import { renderWorkbook, type WorkbookDraft, type WorkbookTemplate } from "@/lib/workbook-render";

export function renderFitCheck(o: { template: WorkbookTemplate; engine: PrintEngine; parentId: string; fullness?: boolean; signal?: AbortSignal }): FitCheck {
  const fitsWith = (print: PrintEngine["print"]): FitCheck["fits"] => async (page, book) => {
    let measured: MeasuredElement[] = [];
    const engine: PrintEngine = { print: async job => { const result = await print(o.signal ? { ...job, signal: o.signal } : job); measured = result.measured; return result; } };
    const result = await renderWorkbook({ draft: { ...book, pages: [page] }, parentId: o.parentId, template: o.template, engine });
    if (result.status === "rendered") {
      const fullness = o.fullness ? fullnessProblem(page, new Map(measured.map(m=>[m.name,m]))) : null;
      return fullness ? {ok:false,problems:[{question:null,reason:fullness,kind:"fullness"}]} : { ok: true };
    }
    return { ok: false, problems: result.problems.map((p) => ({ question: p.question, reason: p.reason, ...(p.kind ? { kind: p.kind } : {}) })) };
  };
  return withTrials(fitsWith((job) => o.engine.print(job)), o.engine.trials && (() => {
    const engine = o.engine.trials!();
    return { fits: fitsWith((job) => engine.print(job)), fitsInked: fitsWith((job) => engine.printInked(job)), close: () => engine.close() };
  }));
}

export function guardedFitCheck(fit: FitCheck, guard: () => void): FitCheck {
  const guarded = (fits: FitCheck["fits"]): FitCheck["fits"] => async (page, book) => {
    guard();
    return fits(page, book);
  };
  return withTrials(guarded((page, book) => fit.fits(page, book)), fit.trials && (() => {
    const trials = fit.trials!();
    return { fits: guarded((page, book) => trials.fits(page, book)), fitsInked: guarded((page, book) => trials.fitsInked(page, book)), close: () => trials.close() };
  }));
}

const withTrials = (fits: FitCheck["fits"], trials: FitCheck["trials"]): FitCheck => ({ fits, ...(trials ? { trials } : {}) });

export function renderableDraft(d: GeneratedWorkbook): WorkbookDraft {
  return {
    id: d.id, childId: d.childId, number: d.number, levels: d.levels, profileBuild: d.profileBuild,
    pages: d.pages.map((p) => ({
      number: p.number, dayLabel: p.dayLabel, type: p.type, qrToken: p.qrToken,
      questions: p.questions.filter((q) => q.package).map((q) => ({ number: q.number, package: q.package! })),
      ...(p.content ? { content: p.content } : {}),
    })),
  };
}
