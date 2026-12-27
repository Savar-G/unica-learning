import type { AiClient } from "@/lib/ai-client";
import { bookPageContent } from "@/lib/workbook-book";
import type { WorkbookFiles } from "@/lib/workbook-content";
import {
  CapacityProblem,
  firstPagesOf,
  generateWorkbookPages,
  pagesDigest,
  ResumeMismatch,
  type AttemptLedger,
  type CallStore,
  type FitCheck,
  type GeneratedPage,
  type PageStore,
  type StoredCall,
} from "@/lib/workbook-generator";
import {
  frameInput,
  frameProblem,
  makeRunFrame,
  SLOT_ATTEMPTS,
  SOLVE_ANSWERS_MOST,
  STALE_SECONDS,
  WorkbookRefusal,
  type FrameTarget,
  type RunError,
  type RunFrame,
  type RunRunner,
  type RunSolve,
  type WorkbookJobSource,
} from "@/lib/workbook-job";
import { guardedFitCheck } from "@/lib/workbook-fit";
import { withWorkbookMayaOperation } from "@/lib/workbook-maya-operation";
import { renderedPages, renderWorkbook, type DraftPage, type PrintEngine, type WorkbookTemplate } from "@/lib/workbook-render";
import type { SolveLog, Solver, SolveVerdict } from "@/lib/workbook-solve-check";

export const FIRST_PAGES_ATTEMPTS = 2;
export const FIRST_DAY_PAGES = 3;

export type FirstPagesStatus = "queued" | "running" | "ready" | "failed" | "unavailable" | "hidden";

export interface AiCallCost {
  kind: "writer" | "solve";
  model: string;
  provider: string | null;
  usd: number | null;
  ms: number;
}

export interface FirstPagesResult {
  version: 1;
  numbers: { lesson: number; practice: [number, number] };
  cover: GeneratedPage;
  pages: GeneratedPage[];
  digest: string;
  files: { pdf: { path: string; sha256: string | null; bytes: number }; images: { number: number; path: string; width: number; height: number }[] };
  counts: FirstPagesCounts;
}

export interface FirstPagesCounts {
  dayPages: number;
  writerCalls: number;
  solveChecks: number;
  usd: number | null;
  calls: AiCallCost[];
}

export interface FirstPagesRow {
  id: string;
  assessmentId: string;
  parentId: string;
  childId: string;
  workbookId: string;
  status: FirstPagesStatus;
  runner: RunRunner;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  heartbeatAt: string | null;
  readyAt: string | null;
  error: string | null;
  errors: RunError[];
  frame: RunFrame | null;
  result: FirstPagesResult | null;
  keptBy: string | null;
  decision: "keep-plan" | "drop" | null;
}

export interface FirstPagesStore {
  get(id: string): Promise<FirstPagesRow | null>;
  claim(id: string, lease: string, runner: RunRunner, staleSeconds: number): Promise<FirstPagesRow | null>;
  renew(id: string, lease: string): Promise<boolean>;
  saveFrame(id: string, lease: string, frame: RunFrame): Promise<boolean>;
  pages(id: string): Promise<GeneratedPage[]>;
  savePage(id: string, lease: string, page: GeneratedPage): Promise<boolean>;
  attempts(id: string): Promise<Map<string, number>>;
  useAttempts(id: string, lease: string, page: number, slots: string[], max: number): Promise<{ refused: string[] } | null>;
  calls(id: string, pages: number[]): Promise<{ page: number; seq: number; call: StoredCall }[]>;
  saveCall(id: string, lease: string, page: number, seq: number, call: StoredCall): Promise<boolean>;
  solves(id: string): Promise<Map<string, SolveVerdict>>;
  saveSolve(id: string, lease: string, solve: RunSolve & { callKey: string }): Promise<boolean>;
  solveCosts(id: string): Promise<{ count: number; usd: number | null }>;
  finish(id: string, lease: string, result: FirstPagesResult, calls: AiCallCost[]): Promise<boolean>;
  end(id: string, lease: string, o: { outcome: "failed" | "unavailable" | "retry"; error: string; calls: AiCallCost[] }): Promise<boolean>;
  reseed(id: string, lease: string, o: { error: string; calls: AiCallCost[] }): Promise<boolean>;
}

export interface FirstPagesJobDeps {
  store: FirstPagesStore;
  runner: RunRunner;
  source: WorkbookJobSource;
  files: WorkbookFiles;
  ai: AiClient | null;
  solver: Solver | null;
  solveCost?(log: SolveLog): number | null;
  aiCalls?(): AiCallCost[];
  template: WorkbookTemplate;
  fit: (parentId: string, signal?: AbortSignal) => FitCheck;
  engine: PrintEngine;
  newId(): string;
  qrToken(): string;
  fileKey(): string;
  now(): number;
  build?: string | null;
  itemPolicy?: "approved-v1" | "legacy";
  concurrency?: number;
  timeLimitMs?: number;
}

export type FirstPagesOutcome = "ready" | "failed" | "unavailable" | "retry" | "stale" | "not-claimed";

class Lost extends Error {}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function firstPagesProblem(pages: readonly GeneratedPage[]): string | null {
  if (pages.length !== FIRST_DAY_PAGES) return `${pages.length} day pages were written, not ${FIRST_DAY_PAGES}`;
  for (const p of pages) {
    if (p.questions.length === 0) return `page ${p.number} has no questions`;
    if (p.fit.status !== "fits") return `page ${p.number} does not fit: ${p.fit.status === "failed" ? p.fit.problems.map((x) => x.reason).join("; ") : "not checked"}`;
    for (const q of p.questions) {
      if (!q.package) return `page ${p.number}, question ${q.number} has no question`;
      if (q.check.status !== "checked") return `page ${p.number}, question ${q.number} is ${q.check.status === "failed" ? "failed" : "not checked by code"}: ${q.check.reason ?? ""}`;
    }
  }
  return null;
}

const draftPage = (p: GeneratedPage): DraftPage => ({
  number: p.number, dayLabel: p.dayLabel, type: p.type, qrToken: p.qrToken,
  questions: p.questions.flatMap((q) => (q.package ? [{ number: q.number, package: q.package }] : [])),
  content: p.content,
});

export async function runFirstPagesJob(id: string, deps: FirstPagesJobDeps): Promise<FirstPagesOutcome> {
  const { store } = deps;
  const lease = deps.newId();
  let row: FirstPagesRow | null;
  try {
    row = await store.claim(id, lease, deps.runner, STALE_SECONDS);
  } catch (e) {
    console.error("[first pages] claim failed", id, message(e));
    return "not-claimed";
  }
  if (!row) return "not-claimed";
  const set = row;
  let lost = false;
  const stop = new AbortController();
  const lose = (): never => {
    lost = true;
    stop.abort();
    throw new Lost("another call took the first pages");
  };
  const renewTimer = setInterval(() => {
    void store.renew(id, lease).then((held) => { if (!held) { lost = true; stop.abort(); } }).catch(() => { lost = true; stop.abort(); });
  }, 30_000);
  const costs = () => deps.aiCalls?.() ?? [];
  const end = async (outcome: "failed" | "unavailable" | "retry", error: string): Promise<FirstPagesOutcome> => {
    if (lost) return "stale";
    try {
      const ended = await store.end(id, lease, { outcome, error, calls: costs() });
      if (!ended) return "stale";
      if (outcome !== "retry") return outcome;
      const now = await store.get(id);
      return now?.status === "queued" ? "retry" : "failed";
    } catch (e) {
      console.error("[first pages] could not store the outcome", id, message(e));
      return "failed";
    }
  };
  const stored: string[] = [];
  let finishing: string | null = null;
  const removeFiles = async () => {
    if (stored.length) await deps.files.remove(stored).catch(() => undefined);
  };
  const settleFinish = async (): Promise<FirstPagesOutcome> => {
    const retired = await store.end(id, lease, { outcome: "retry", error: "The answer to the ready write was lost.", calls: [] }).catch(() => null);
    if (retired === true) {
      await removeFiles();
      return (await store.get(id).catch(() => null))?.status === "queued" ? "retry" : "failed";
    }
    const now = await store.get(id).catch(() => undefined);
    return now?.status === "ready" && now.result?.files.pdf.path === finishing ? "ready" : "stale";
  };
  try {
    if (!deps.ai || !deps.solver) return await end("retry", "The AI is off here: no Claude subscription and no WORKBOOK_OPENROUTER_API_KEY.");
    const lower = await deps.source.placedLower(set.childId);
    if (lower) return await end("unavailable", lower);
    const inputs = await deps.source.inputs(set.childId);
    if (!inputs) return await end("unavailable", "The child is not known.");
    if (inputs.parentId !== set.parentId) return await end("unavailable", "The child belongs to another family.");
    if (inputs.workbooks.length > 0) return await end("unavailable", "The child already has a workbook: first pages are for Workbook 1 only.");
    const target: FrameTarget = { childId: set.childId, parentId: set.parentId, number: 1, workbookId: set.workbookId };
    const fit = (parentId: string) => guardedFitCheck(deps.fit(parentId, stop.signal), () => { if (lost) lose(); });
    const frameDeps = { source: deps.source, fit, build: deps.build ?? null, itemPolicy: deps.itemPolicy, ai: deps.ai, solver: deps.solver };
    let frame = set.frame;
    if (!frame) {
      frame = await makeRunFrame(target, frameDeps, inputs.name, inputs);
      if (!(await store.saveFrame(id, lease, frame))) lose();
      frame = (await store.get(id))?.frame ?? null;
      if (!frame) throw new Error("the first pages' plan was not stored");
    }
    const problem = frameProblem(target, frame, frameDeps, inputs.name);
    if (problem) return await end("failed", problem);
    const input = frameInput(target, frame, inputs.name);
    const first = firstPagesOf(input);
    if (!first) return await end("unavailable", "Workbook 1 has no first lesson page with two practice pages after it on the same topic.");
    const numbers = [first.lesson, ...first.practice];

    const ai = deps.ai;
    const solver = deps.solver;
    const guardedAi: AiClient = {
      model: ai.model,
      json: async (request, signal) => {
        if (lost) lose();
        return ai.json(request, AbortSignal.any([signal, stop.signal]));
      },
    };
    const guardedSolver: Solver = {
      model: solver.model,
      solve: async (request, signal) => {
        if (lost) lose();
        return solver.solve(request, AbortSignal.any([signal, stop.signal]));
      },
    };
    const attempts: AttemptLedger = {
      max: SLOT_ATTEMPTS,
      load: () => store.attempts(id),
      async use(page, slots) {
        const counted = lost ? null : await store.useAttempts(id, lease, page, slots, SLOT_ATTEMPTS);
        return counted ?? lose();
      },
    };
    const calls: CallStore = {
      load: (pages) => store.calls(id, pages),
      async save(page, seq, call) {
        if (lost || !(await store.saveCall(id, lease, page, seq, call))) lose();
      },
      async solves(pages) {
        const wanted = new Set(pages);
        return new Map([...await store.solves(id)].filter(([key]) => wanted.has(Number(key.slice(0, key.indexOf(":"))))));
      },
      async saveSolve(callKey, log) {
        const solve = {
          callKey, questionId: log.id, model: log.model, verdict: log.verdict.status, ms: Math.max(0, Math.round(log.ms)), usd: deps.solveCost?.(log) ?? null,
          log: { questions: log.questions, answers: (JSON.stringify(log.answers ?? null) ?? "null").slice(0, SOLVE_ANSWERS_MOST), key: log.key, verdict: log.verdict },
        };
        if (lost || !(await store.saveSolve(id, lease, solve))) lose();
      },
    };
    const pageStore: PageStore = {
      load: () => store.pages(id),
      async save(page) {
        if (lost || !(await store.savePage(id, lease, page))) lose();
      },
    };
    const written = await generateWorkbookPages(input, {
      ai: guardedAi, solver: guardedSolver, fit: fit(set.parentId),
      store: { save: async () => ({ status: "refused", reason: "first pages store no draft" }), draft: async () => null },
      qrToken: deps.qrToken, pages: pageStore, attempts, calls, concurrency: deps.concurrency ?? FIRST_DAY_PAGES,
      timeLimitMs: deps.timeLimitMs, now: deps.now,
    }, numbers);
    if (lost) lose();
    if (written.status === "refused") return await end("unavailable", `The pages could not be written: ${written.reason}.`);
    if (written.status === "paused") return await end("retry", "The pages stopped before they were all written.");
    const notReady = firstPagesProblem(written.pages);
    if (notReady) return await end("failed", `A page did not pass its checks: ${notReady}.`);

    const how: DraftPage = { number: 2, dayLabel: null, type: "how-plan", qrToken: written.cover.qrToken, questions: [],
      content: bookPageContent({ curriculum: input.curriculum, plan: input.plan, child: inputs.name, workbook: 1, type: "how-plan", number: 2 }) };
    const pages = [written.cover, ...written.pages].map(draftPage);
    const book = { id: set.workbookId, childId: set.childId, number: 1, levels: [input.plan.level], profileBuild: input.profileBuild };
    const rendered = await renderWorkbook({
      draft: { ...book, pages }, book: { ...book, pages: [pages[0], how, ...pages.slice(1)] },
      parentId: set.parentId, template: deps.template, engine: { print: (job) => deps.engine.print({ ...job, signal: stop.signal }) },
      fileKey: `first-${deps.fileKey()}`,
    });
    if (lost) lose();
    if (rendered.status === "failed") return await end("failed", `The pages did not print: ${rendered.problems.map((p) => `page ${p.page}: ${p.reason}`).join("; ")}.`);
    for (const file of rendered.files) {
      stored.push(file.path);
      await deps.files.put(file);
    }
    const pdf = rendered.files.find((f) => f.contentType === "application/pdf")!;
    const solves = await store.solveCosts(id);
    const writerCalls = (await store.calls(id, numbers)).length;
    const calls_ = costs();
    const known = [...calls_.filter((c) => c.kind === "writer").map((c) => c.usd), solves.usd].filter((x): x is number => x !== null);
    const result: FirstPagesResult = {
      version: 1,
      numbers: { lesson: first.lesson, practice: first.practice },
      cover: written.cover,
      pages: written.pages.map((p) => ({ ...p, questions: p.questions.map((q) => ({ ...q, package: q.package ? withWorkbookMayaOperation(q.package) : null })) })),
      digest: pagesDigest(input, numbers),
      files: {
        pdf: { path: pdf.path, sha256: rendered.workbook.pdfSha256 ?? null, bytes: pdf.bytes.length },
        images: renderedPages(rendered).map((p) => ({ number: p.number, path: p.image.path, width: p.image.width, height: p.image.height })),
      },
      counts: { dayPages: written.pages.length, writerCalls, solveChecks: solves.count, usd: known.length ? known.reduce((a, b) => a + b, 0) : null, calls: calls_ },
    };
    finishing = pdf.path;
    if (!(await store.finish(id, lease, result, calls_))) {
      await removeFiles();
      return "stale";
    }
    return "ready";
  } catch (e) {
    if (finishing) return await settleFinish();
    await removeFiles();
    if (e instanceof Lost || lost) return "stale";
    if (e instanceof WorkbookRefusal) return await end("unavailable", e.message);
    if (e instanceof CapacityProblem) {
      const error = `Workbook 1's pages could not be planned: ${e.message}.`;
      if (lost) return "stale";
      try {
        if (await store.reseed(id, lease, { error, calls: costs() })) return (await store.get(id))?.status === "queued" ? "retry" : "unavailable";
      } catch (e2) {
        console.error("[first pages] could not take a new id", id, message(e2));
      }
      return await end("unavailable", error);
    }
    if (e instanceof ResumeMismatch) return await end("failed", `What was stored does not fit the plan: ${e.message}.`);
    console.error("[first pages] attempt failed", id, message(e));
    return await end("retry", message(e));
  } finally {
    clearInterval(renewTimer);
  }
}
