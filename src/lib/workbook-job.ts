import { type DraftRendering, draftPage } from "./stored-workbook";
export { type DraftRendering, draftPage } from "./stored-workbook";
import {
  STALE_SECONDS, type RunStep, type RunActor, type WorkbookRun, type RunRunner, RUN_FRAME_VERSION,
  type RunFrame, type RunPlanningCapture, type RunSolve,
} from "./workbook-run-record";
export {
  STALE_SECONDS, type RunStatus, type RunStep, type RunError, type RunActor, type WorkbookRun,
  type RunRunner, RUN_FRAME_VERSION, type RunFrame, type RunPlanningCapture, type RunSolve, READ_PAGE,
  readPaged, type RunState, runState,
} from "./workbook-run-record";
import { WORKBOOK_COUNTS_CALL_EVENTS } from "@/lib/workbook-call-policy";
import { isGrade, type Grade } from "@/lib/assessment";
import type { AiClient } from "@/lib/ai-client";
import { WorkbookAiUnavailable } from "@/lib/workbook-ai-unavailable";
import type { ChildLearnerProfile } from "@/lib/child-profile";
import type { WorkbookFile, WorkbookFiles } from "@/lib/workbook-content";
import { curriculumFor, curriculumVersion } from "@/lib/workbook-curriculum";
import {
  bookOutline,
  workbookCapacityPlan,
  prepareWorkbookCapacity,
  generateWorkbook,
  runWorkbookPool,
  pagesDigest,
  ResumeMismatch,
  CapacityProblem,
  type AttemptLedger,
  type CallStore,
  type FitCheck,
  type GeneratedPage,
  type GeneratedWorkbook,
  type GenerateInput,
  type PageStore,
  type StoredCall,
  type WorkbookDraftStore,
} from "@/lib/workbook-generator";
import type { ReviewCandidate } from "./maya-outcomes";
import { planNextWorkbook, placeChild } from "@/lib/workbook-placement";
import { draftReviewProblems } from "@/lib/workbook-print-rules";
import { instructionsEmpty, type WorkbookInstructions } from "@/lib/workbook-instructions";
import { skillUnits } from "@/lib/workbook-teaching-frame";
import type { WorkbookPlan, PlanInput } from "@/lib/workbook-plan";
import { guardedFitCheck } from "@/lib/workbook-fit";
import type { SolveLog, Solver, SolveVerdict } from "@/lib/workbook-solve-check";
import { openQuestionGateRun, type QuestionGateChecker, type StoredQuestionGate } from "@/lib/workbook-run-gates";
import { checkRenderedPages, pageGateMark, type PageGateChecker, type StoredPageGate } from "@/lib/workbook-page-gates";
import { IMAGE_SCALE, PRINT_PAGE, proofPages, renderedPages, renderWorkbook, type DraftPage, type PrintEngine, type RenderProblem, type WorkbookTemplate } from "@/lib/workbook-render";

export const RUN_ATTEMPTS = 2;

export const PAGE_CONCURRENCY = 4;
export const CALL_BUDGET_MS = 240_000;
export const STOP_CHECK_MS = 10_000;
const PAGE_MARGIN_MS = 150_000;
const RENDER_MS = 150_000;

export type StartResult =
  | { status: "started"; runId: string }
  | { status: "busy"; runId: string }
  | { status: "stalled"; runId: string }
  | { status: "refused"; reason: string };

export type StopResult = "stopped" | "already" | "done" | "failed" | "stale" | "not_found";

export interface WorkbookRunStore {
  start(childId: string, by: RunActor, o: { maxAttempts: number; staleSeconds: number }): Promise<StartResult>;
  claim(runId: string, lease: string, runner?: RunRunner): Promise<WorkbookRun | null>;
  resume(runId: string, lease: string, staleSeconds: number, runner?: RunRunner): Promise<WorkbookRun | null>;
  renew(runId: string, lease: string): Promise<boolean>;
  yield(runId: string, lease: string): Promise<boolean>;
  progress(runId: string, lease: string, p: { step: RunStep; done?: number; total?: number }): Promise<boolean>;
  saveDraft(runId: string, lease: string, draft: GeneratedWorkbook): Promise<"saved" | "lost" | "used" | { refused: string }>;
  pages(runId: string): Promise<GeneratedPage[]>;
  attempts(runId: string): Promise<Map<string, number>>;
  useAttempts(runId: string, lease: string, page: number, slots: string[]): Promise<{ refused: string[] } | null>;
  calls(runId: string, pages: number[]): Promise<{ page: number; seq: number; call: StoredCall }[]>;
  saveCall(runId: string, lease: string, page: number, seq: number, call: StoredCall): Promise<boolean>;
  saveSolves(runId: string, lease: string, solves: RunSolve[]): Promise<boolean>;
  solves(runId: string): Promise<Map<string, SolveVerdict>>;
  saveGates(runId: string, lease: string, gates: (StoredQuestionGate | StoredPageGate)[]): Promise<boolean>;
  gates(runId: string): Promise<(StoredQuestionGate | StoredPageGate)[]>;
  frame(runId: string): Promise<RunFrame | null>;
  hasStoredWork(runId: string): Promise<boolean>;
  saveFrame(runId: string, lease: string, frame: RunFrame): Promise<boolean>;
  adoptFirstPages?(runId: string, lease: string, firstPagesId: string, frame: RunFrame): Promise<AdoptResult>;
  savePage(runId: string, lease: string, page: GeneratedPage): Promise<boolean>;
  retry(runId: string, lease: string, error: string): Promise<boolean>;
  fail(runId: string, lease: string, error: string): Promise<boolean>;
  finish(runId: string, lease: string, o: { draftId: string; rendering: DraftRendering | null; problems: RenderProblem[] }): Promise<boolean>;
  run(runId: string): Promise<WorkbookRun | null>;
  stop(runId: string, by: RunActor): Promise<StopResult>;
}

export interface ChildInputs {
  parentId: string;
  name: string;
  grade: Grade;
  province: string;
  profile: { revision: number; profile: ChildLearnerProfile } | null;
  workbooks: { number: number; levels: number[] }[];
  instructions?: WorkbookInstructions | null;
}

export type NextBookRunBook =
  | { ok: true; snapshotId: string; planHash: string; planInput: PlanInput; plan: WorkbookPlan }
  | { ok: false; reason: string };

export interface WorkbookJobSource {
  dueReviews?(parent: string, child: string): Promise<ReviewCandidate[]>;
  nextBookPlan?(snapshotId: string): Promise<NextBookRunBook>;
  planningMetadata?(assessmentId: string): Promise<Pick<import("./workbook-signals").BookSignalsInput, "report" | "device">>;
  placedLower(childId: string): Promise<string | null>;
  inputs(childId: string): Promise<ChildInputs | null>;
  prepareProfile(childId: string): Promise<{ ok: true; profile: ChildInputs["profile"] } | { ok: false }>;
  firstPages?(childId: string): Promise<ReadyFirstPages | null>;
}

export const SOLVE_ANSWERS_MOST = 4000;

export const SOLVE_BATCH = 500;

export interface WorkbookJobDeps {
  itemPolicy?: "approved-v1" | "legacy";
  runs: WorkbookRunStore;
  runner?: RunRunner;
  source: WorkbookJobSource;
  drafts: WorkbookDraftStore;
  files: WorkbookFiles;
  ai: AiClient | null;
  solver: Solver | null;
  gates?: QuestionGateChecker | null;
  pageGates?: PageGateChecker | null;
  solveCost?(log: SolveLog): number | null;
  template: WorkbookTemplate;
  fit: (parentId: string, signal?: AbortSignal) => FitCheck;
  engine: PrintEngine;
  newId(): string;
  qrToken(): string;
  fileKey(): string;
  now(): number;
  stopCheckMs?: number;
  concurrency?: number;
  budgetMs?: number;
  handOff?(runId: string): Promise<void>;
  timeLimitMs?: number;
  build?: string | null;
}

export type JobOutcome = "done" | "failed" | "stale" | "handed-on" | "not-claimed";

export const SLOT_ATTEMPTS = 3;

export const startWorkbookRun = (runs: WorkbookRunStore, childId: string, by: RunActor) =>
  runs.start(childId, by, { maxAttempts: RUN_ATTEMPTS, staleSeconds: STALE_SECONDS });

class Refusal extends Error {}
export { Refusal as WorkbookRefusal };

class Stopped extends Error {}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const changed = (what: string, was: string | null, is: string | null) =>
  new Refusal(`The run cannot go on: ${what} changed since it started (${was ?? "none"} then, ${is ?? "none"} now). Start a new run.`);

const CURRICULUM_KEYS: Record<string, string> = { BC: "bc" };

const RENDER_ROUNDS = 3;
const UPLOADS_AT_ONCE = 8;

const PROOF_SIZE = { width: Math.round(PRINT_PAGE.width * IMAGE_SCALE), height: Math.round(PRINT_PAGE.height * IMAGE_SCALE) };

export { draftReviewProblems };

async function renderDraft(draft: GeneratedWorkbook, parentId: string, deps: WorkbookJobDeps, signal: AbortSignal) {
  const problems: RenderProblem[] = draftReviewProblems(draft);
  const book = { id: draft.id, childId: draft.childId, number: draft.number, levels: draft.levels, profileBuild: draft.profileBuild };
  const marked = new Set(problems.map((p) => p.page));
  let pages = draft.pages.map(draftPage);
  const key = deps.fileKey();
  const stored: string[] = [];
  const upload = async (files: WorkbookFile[]) => {
    await runWorkbookPool(files, UPLOADS_AT_ONCE, file => {
      stored.push(file.path);
      return deps.files.put(file);
    }, () => signal.aborted);
    signal.throwIfAborted();
  };
  const proofs: DraftRendering["pages"] = [];
  const proof = async (failing: DraftPage[], found: RenderProblem[], tag: string) => {
    const shots = await proofPages({ draft: { ...book, pages: failing }, template: deps.template, engine: deps.engine, problems: found });
    await upload(shots.map(shot => {
      const path = `${parentId}/${draft.id}/proof-${shot.page}-${key}${tag}.png`;
      proofs.push({ number: shot.page, image: { path, ...PROOF_SIZE }, questions: [], proof: true });
      return { path, contentType: "image/png", bytes: shot.png };
    }));
  };
  try {
    if (marked.size > 0) {
      await proof(pages.filter((p) => marked.has(p.number)), problems, "q");
      pages = pages.filter((p) => !marked.has(p.number));
    }
    for (let round = 0; round < RENDER_ROUNDS && pages.length > 0; round++) {
      const result = await renderWorkbook({ draft: { ...book, pages }, parentId, template: deps.template, engine: deps.engine, fileKey: `${key}r${round}` });
      if (result.status === "failed") {
        problems.push(...result.problems);
        const bad = new Set(result.problems.map((p) => p.page));
        await proof(pages.filter((p) => bad.has(p.number)), result.problems, `r${round}`);
        pages = pages.filter((p) => !bad.has(p.number));
        continue;
      }
      await upload(result.files);
      const rendered: DraftRendering["pages"] = renderedPages(result);
      const images = new Map(result.files.map((f) => [f.path, f.bytes]));
      const pngs = rendered.flatMap((p) => { const png = images.get(p.image.path); return png ? [{ number: p.number, png }] : []; });
      return { rendering: { pdfPath: result.workbook.pdfPath!, pdfSha256: result.workbook.pdfSha256 ?? null, pages: [...rendered, ...proofs].sort((a, b) => a.number - b.number) }, problems, paths: stored, pngs };
    }
  } catch (e) {
    await deps.files.remove(stored).catch(() => undefined);
    throw e;
  }
  return { rendering: proofs.length ? { pdfPath: null, pages: proofs.sort((a, b) => a.number - b.number) } : null, problems, paths: stored, pngs: [] };
}

export async function runWorkbookJob(runId: string, deps: WorkbookJobDeps, o: { resume?: boolean } = {}): Promise<JobOutcome> {
  const { runs } = deps;
  const lease = deps.newId();
  const started = deps.now();
  const budget = deps.budgetMs ?? CALL_BUDGET_MS;
  let run: WorkbookRun | null;
  try {
    run = o.resume ? await runs.resume(runId, lease, STALE_SECONDS, deps.runner ?? "server") : await runs.claim(runId, lease, deps.runner ?? "server");
  } catch (e) {
    console.error("[workbook job] claim failed", runId, message(e));
    return "not-claimed";
  }
  if (!run) return "not-claimed";
  const claimed = run;

  let lost = false;
  const stop = new AbortController();
  const loseLease = () => { lost = true; stop.abort(); };
  let renewing: Promise<void> | null = null;
  const renew = () => renewing ??= (async () => {
    try {
      if (!(await runs.renew(runId, lease))) loseLease();
    } catch {
      loseLease();
    }
  })().finally(() => { renewing = null; });
  const timer = setInterval(() => { void renew(); }, 30_000);
  const stopTimer = setInterval(() => {
    void runs.run(runId).then((r) => { if (r && r.status !== "running") loseLease(); }).catch(() => undefined);
  }, deps.stopCheckMs ?? STOP_CHECK_MS);
  const stoppable: WorkbookJobDeps = {
    ...deps,
    engine: { print: (job) => deps.engine.print({ ...job, signal: stop.signal }) },
    fit: (parentId) => guardedFitCheck(deps.fit(parentId, stop.signal), () => {
      if (lost) throw new Stopped("the run was taken up by another call");
    }),
  };
  let pending: Promise<void> = Promise.resolve();
  const progress = (p: Parameters<WorkbookRunStore["progress"]>[2]) => {
    pending = pending.then(async () => {
      if (lost) return;
      try {
        if (!(await runs.progress(runId, lease, p))) loseLease();
      } catch (e) {
        console.error("[workbook job] progress failed", runId, message(e));
        loseLease();
      }
    });
    return pending;
  };
  const check = async () => {
    await pending;
    if (lost) throw new Stopped("the run was taken up by another call");
  };
  const handOn = async (): Promise<JobOutcome> => {
    await pending;
    if (lost || !(await runs.yield(runId, lease))) return "stale";
    try {
      await deps.handOff?.(runId);
    } catch (e) {
      console.error("[workbook job] hand-over failed", runId, message(e));
    }
    return "handed-on";
  };
  const left = () => budget - (deps.now() - started);

  try {
    for (;;) {
      try {
        const lower = await deps.source.placedLower(claimed.childId);
        if (lower) throw new Refusal(lower);
        let draft = await deps.drafts.draft(claimed.draftKey);
        if (draft) {
          const frame = await runs.frame(runId);
          if (frame && frame.versions.build !== (deps.build ?? null)) throw changed("the site's code", frame.versions.build, deps.build ?? null);
        } else {
          const written = await write(claimed, stoppable, lease, progress, check, () => lost, (v) => { if (v) loseLease(); }, () => left() < PAGE_MARGIN_MS, stop.signal, renew);
          if (written === "paused") return await handOn();
          draft = (await deps.drafts.draft(claimed.draftKey)) ?? written;
        }
        if (left() < RENDER_MS) return await handOn();
        await progress({ step: "render" });
        await check();
        const rendered = await renderDraft(draft, claimed.parentId, stoppable, stop.signal);
        if (deps.pageGates && rendered.rendering && rendered.pngs.length) {
          const stored = (await runs.gates(runId)).filter((r): r is StoredPageGate => r.callKey.startsWith("page:"));
          const { rows, unavailable } = await checkRenderedPages(deps.pageGates, stored, rendered.pngs, async (row) => {
            if (lost || !(await runs.saveGates(runId, lease, [row]))) { loseLease(); throw new Stopped("the run was taken up by another call"); }
          }, stop.signal);
          for (const page of rendered.rendering.pages) {
            const row = rows.get(page.number);
            if (page.proof) continue;
            const mark = row ? pageGateMark(row) : unavailable ? { outcome: "unknown" as const, flags: [], reason: "The page layout gate stopped answering before this page, so it was not checked and is flagged for review." } : null;
            if (mark) page.layoutGate = mark;
          }
        }
        await progress({ step: "save" });
        const finished = await runs.finish(runId, lease, { draftId: draft.id, rendering: rendered.rendering, problems: rendered.problems });
        if (!finished) {
          await deps.files.remove(rendered.paths).catch(() => undefined);
          return "stale";
        }
        return "done";
      } catch (e) {
        if (e instanceof Stopped || lost) return "stale";
        const error = e instanceof ResumeMismatch ? `The run cannot go on: ${e.message}. Start a new run.` : message(e);
        try {
          if (e instanceof Refusal || e instanceof ResumeMismatch || e instanceof CapacityProblem || e instanceof WorkbookAiUnavailable) return (await runs.fail(runId, lease, error)) ? "failed" : "stale";
          console.error("[workbook job] attempt failed", runId, error);
          if (await runs.retry(runId, lease, error)) continue;
          return (await runs.fail(runId, lease, error)) ? "failed" : "stale";
        } catch (e2) {
          console.error("[workbook job] could not store the failure", runId, message(e2));
          return "failed";
        }
      }
    }
  } finally {
    clearInterval(timer);
    clearInterval(stopTimer);
    await renewing;
  }
}

export interface FrameTarget {
  childId: string;
  parentId: string;
  number: number;
  workbookId: string;
}

const targetOf = (run: WorkbookRun): FrameTarget => ({ childId: run.childId, parentId: run.parentId, number: run.number, workbookId: run.draftKey });

export const frameInput = (t: FrameTarget, frame: RunFrame, name: string): GenerateInput => ({
  workbookId: t.workbookId, childId: t.childId, book: { child: name }, number: t.number,
  profileBuild: frame.profileRevision !== null ? `child profile revision ${frame.profileRevision}` : null,
  plan: frame.plan, curriculum: curriculumFor(frame.curriculum)!, itemPolicy: frame.itemPolicy,
  schoolGrade: frame.grade,
});

export type FrameDeps = Pick<WorkbookJobDeps, "source" | "fit" | "build" | "itemPolicy" | "gates"> & { ai: Pick<AiClient, "model">; solver: Pick<Solver, "model"> };

export async function makeRunFrame(t: FrameTarget, deps: FrameDeps, name: string, inputs: ChildInputs): Promise<RunFrame> {
  const key = CURRICULUM_KEYS[inputs.province];
  const curriculum = key ? curriculumFor(key) : null;
  if (!key || !curriculum) throw new Refusal(`There is no workbook curriculum for ${inputs.province} yet. Only BC has one.`);
  const prepared = await deps.source.prepareProfile(t.childId);
  if (!prepared.ok) throw new Refusal(`We couldn't build ${name}'s profile from the assessment. Try again, or check the admin profile page.`);
  inputs = { ...inputs, profile: prepared.profile };
  const assessmentId = inputs.profile?.profile.assessment?.assessmentId;
  const metadata = assessmentId ? await deps.source.planningMetadata?.(assessmentId) : undefined;
  const instructions = instructionsEmpty(inputs.instructions) ? undefined : inputs.instructions!;
  const base = { ...metadata, curriculum, grade: inputs.grade, profile: inputs.profile?.profile ?? null, workbooks: inputs.workbooks, number: t.number, instructions };
  const reviews: PlanInput["reviews"][number][] = [];
  if (t.number > 1 && t.parentId === inputs.parentId && inputs.workbooks.length && deps.source.dueReviews) {
    const due = await deps.source.dueReviews(t.parentId, t.childId).catch(() => []);
    const level = placeChild(base).level;
    for (const r of due) {
      if (!("skill" in r) || r.curriculum.key !== key || r.curriculum.version !== curriculumVersion(key) ||
        curriculum.skill(r.skill)?.unit !== r.unit || reviews.some(x => x.skill === r.skill)) continue;
      const from = curriculum.levelOfSkill(r.skill);
      const step = curriculum.skillSteps(r.skill)?.find(s => s.number === r.step);
      if (!from || from.number > level.number || from.schoolGrade > inputs.grade || !step?.templates?.length) continue;
      reviews.push({ skill: r.skill, step: r.step, interval: r.days === 90 ? 3 : r.days === 30 ? 2 : 0, due: 1 + reviews.length * 2 });
      if (reviews.length >= 3) break;
    }
  }
  const reviewInput = reviews.length ? { reviews } : {};
  const placement: RunPlanningCapture["placement"] = structuredClone({ ...metadata, ...reviewInput, curriculum: { key, version: curriculumVersion(key)! },
    grade: inputs.grade, profile: inputs.profile?.profile ?? null, workbooks: inputs.workbooks, number: t.number, ...(instructions ? { instructions } : {}) });
  let input: PlanInput | undefined;
  const planned = planNextWorkbook({ ...base, ...reviewInput }, captured => { input = captured; });
  if (!planned.ok) throw new Refusal(`The plan could not be made: ${planned.reason}.`);
  const made: RunFrame = {
    version: RUN_FRAME_VERSION, ...(deps.itemPolicy === "legacy" ? {} : { itemPolicy: "approved-v1" as const }), curriculum: key, units: skillUnits(curriculum), grade: inputs.grade, profileRevision: inputs.profile?.revision ?? null, countsCallEvents: WORKBOOK_COUNTS_CALL_EVENTS, workbooks: inputs.workbooks,
    ...(input ? { planning: { version: 1 as const, input, placement } } : {}),
    plan: deps.itemPolicy === "legacy" ? planned.plan : workbookCapacityPlan(curriculum, planned.plan), versions: { curriculum: "", outline: "", model: deps.ai.model, solveModel: deps.solver.model, gateModel: deps.gates?.model ?? null, build: deps.build ?? null },
  };
  if (made.itemPolicy === "approved-v1") made.plan = await prepareWorkbookCapacity(frameInput(t, made, name), deps.fit(t.parentId));
  made.versions.curriculum = curriculumVersion(key)!;
  made.versions.outline = bookOutline(frameInput(t, made, name));
  return made;
}

export function nextBookRefusal(reason: string): string {
  if (reason === "curriculum-changed") return "The next book's saved plan was made on another version of the workbook curriculum, so the book cannot be made from it. Prepare the next book from the snapshot again.";
  if (reason === "curriculum-unrecorded") return "The next book's saved plan does not record the curriculum version it was made on, so the book cannot be made from it.";
  if (reason === "plan-mismatch") return "The next book's saved plan does not make the plan it was saved with, so the book cannot be made from it.";
  return `The next book's saved plan cannot be read (${reason}), so the book cannot be made from it.`;
}

export async function makeNextBookFrame(t: FrameTarget, snapshotId: string, deps: FrameDeps, name: string, inputs: ChildInputs): Promise<RunFrame> {
  if (!deps.source.nextBookPlan) throw new Refusal("This place cannot read the next book's saved plan. Run it on the workbook worker.");
  const key = CURRICULUM_KEYS[inputs.province];
  const curriculum = key ? curriculumFor(key) : null;
  if (!key || !curriculum) throw new Refusal(`There is no workbook curriculum for ${inputs.province} yet. Only BC has one.`);
  const saved = await deps.source.nextBookPlan(snapshotId);
  if (!saved.ok) throw new Refusal(nextBookRefusal(saved.reason));
  if (saved.snapshotId !== snapshotId) throw new Refusal(nextBookRefusal("not-found"));
  if (saved.planInput.curriculum?.key !== key) throw new Refusal(`The next book's saved plan is for another curriculum (${saved.planInput.curriculum?.key ?? "none"}) than ${name}'s (${key}).`);
  const grade = saved.planInput.grade;
  if (!isGrade(grade)) throw new Refusal(nextBookRefusal("plan-mismatch"));
  const made: RunFrame = {
    version: RUN_FRAME_VERSION, ...(deps.itemPolicy === "legacy" ? {} : { itemPolicy: "approved-v1" as const }), curriculum: key, units: skillUnits(curriculum), grade,
    profileRevision: inputs.profile?.revision ?? null, countsCallEvents: WORKBOOK_COUNTS_CALL_EVENTS, workbooks: inputs.workbooks,
    nextBook: { snapshotId, planHash: saved.planHash },
    plan: deps.itemPolicy === "legacy" ? saved.plan : workbookCapacityPlan(curriculum, saved.plan),
    versions: { curriculum: "", outline: "", model: deps.ai.model, solveModel: deps.solver.model, gateModel: deps.gates?.model ?? null, build: deps.build ?? null },
  };
  if (made.itemPolicy === "approved-v1") made.plan = await prepareWorkbookCapacity(frameInput(t, made, name), deps.fit(t.parentId));
  made.versions.curriculum = curriculumVersion(key)!;
  made.versions.outline = bookOutline(frameInput(t, made, name));
  return made;
}

export function frameProblem(t: FrameTarget, frame: RunFrame, deps: FrameDeps, name: string): string | null {
  const refusal = (() => {
    if (frame.version !== RUN_FRAME_VERSION || !isGrade(frame.grade) || !frame.plan) return new Refusal("The run's stored plan is of another shape. Start a new run.");
    if ((frame.countsCallEvents ?? true) !== WORKBOOK_COUNTS_CALL_EVENTS) return new Refusal("The workbook call event policy changed. Start a new run.");
    const now = curriculumVersion(frame.curriculum);
    if (!now) return new Refusal(`There is no workbook curriculum ${frame.curriculum} any more. Start a new run.`);
    if (now !== frame.versions.curriculum) return changed("the curriculum", frame.versions.curriculum, now);
    if ((deps.build ?? null) !== frame.versions.build) return changed("the site's code", frame.versions.build, deps.build ?? null);
    if (deps.ai.model !== frame.versions.model) return changed("the AI model", frame.versions.model, deps.ai.model);
    if (deps.solver.model !== frame.versions.solveModel) return changed("the solve check's model", frame.versions.solveModel, deps.solver.model);
    if ((frame.versions.gateModel ?? null) !== (deps.gates?.model ?? null)) return changed("the quality gate's model", frame.versions.gateModel ?? null, deps.gates?.model ?? null);
    const outline = bookOutline(frameInput(t, frame, name));
    if (outline !== frame.versions.outline) return changed("the planned book (its pages, layouts or rooms)", frame.versions.outline, outline);
    return null;
  })();
  return refusal?.message ?? null;
}

async function runFrame(run: WorkbookRun, deps: WorkbookJobDeps & { ai: AiClient; solver: Solver }, lease: string, name: string, inputs: ChildInputs): Promise<RunFrame> {
  let frame = await deps.runs.frame(run.id);
  if (!frame) {
    if (await deps.runs.hasStoredWork(run.id)) {
      throw new Refusal("This run has no stored plan, so it cannot resume safely. Start a new run.");
    }
    const sample = run.number === 1 && !run.snapshotId ? await deps.source.firstPages?.(run.childId) ?? null : null;
    if (run.snapshotId) {
      const made = await makeNextBookFrame(targetOf(run), run.snapshotId, deps, name, inputs);
      if (!(await deps.runs.saveFrame(run.id, lease, made))) throw new Stopped("the run was taken up by another call");
    } else if (sample && sample.decision !== "drop") {
      await adoptFirstPages(run, deps, lease, name, inputs, sample);
    } else {
      const made = await makeRunFrame(targetOf(run), deps, name, inputs);
      if (!(await deps.runs.saveFrame(run.id, lease, made))) throw new Stopped("the run was taken up by another call");
    }
    frame = await deps.runs.frame(run.id);
    if (!frame) throw new Error("the run's plan was not stored");
  }
  const problem = frameProblem(targetOf(run), frame, deps, name);
  if (problem) throw new Refusal(problem);
  return frame;
}

export interface ReadyFirstPages {
  id: string;
  workbookId: string;
  frame: RunFrame;
  coverToken: string;
  pages: number[];
  digest: string;
  decision: "keep-plan" | "drop" | null;
}

export type AdoptResult = "adopted" | "lost" | { refused: string };

export const FIRST_PAGES_CHANGED = "The first pages we showed the parent are not in this plan any more: the child's profile, the book instructions or the code changed since they were made. On the child's page, choose \"Use the first pages' plan\" or \"Make it without the first pages\", then start the run again.";

async function adoptFirstPages(run: WorkbookRun, deps: WorkbookJobDeps & { ai: AiClient; solver: Solver }, lease: string, name: string, inputs: ChildInputs, sample: ReadyFirstPages) {
  if (!deps.runs.adoptFirstPages) throw new Refusal("This store cannot keep the first pages. Make the book without them.");
  const t: FrameTarget = { ...targetOf(run), workbookId: sample.workbookId };
  let made: RunFrame;
  if (sample.decision === "keep-plan") {
    made = structuredClone(sample.frame);
    made.versions = { ...made.versions, model: deps.ai.model, solveModel: deps.solver.model, build: deps.build ?? null, curriculum: curriculumVersion(made.curriculum) ?? "", outline: "" };
    made.versions.outline = bookOutline(frameInput(t, made, name));
  } else {
    made = await makeRunFrame(t, deps, name, inputs);
  }
  if (pagesDigest(frameInput(t, made, name), sample.pages) !== sample.digest) throw new Refusal(FIRST_PAGES_CHANGED);
  made.firstPages = { id: sample.id, pages: [...sample.pages], coverToken: sample.coverToken, ...(sample.decision === "keep-plan" ? { decision: "keep-plan" as const } : {}) };
  const adopted = await deps.runs.adoptFirstPages(run.id, lease, sample.id, made);
  if (adopted === "lost") throw new Stopped("the run was taken up by another call");
  if (typeof adopted === "object") throw new Refusal(`The first pages could not be kept: ${adopted.refused}. On the child's page, choose "Make it without the first pages", then start the run again.`);
  run.draftKey = sample.workbookId;
}

async function write(
  run: WorkbookRun, deps: WorkbookJobDeps, lease: string,
  progress: (p: Parameters<WorkbookRunStore["progress"]>[2]) => Promise<void>, check: () => Promise<void>,
  isLost: () => boolean, setLost: (v: boolean) => void, outOfTime: () => boolean,
  leaseSignal: AbortSignal, renew: () => Promise<void>,
): Promise<GeneratedWorkbook | "paused"> {
  await progress({ step: "plan" });
  await check();
  if (!deps.ai) throw new Refusal("The AI is off: no Claude subscription here and no WORKBOOK_OPENROUTER_API_KEY.");
  if (!deps.solver) throw new Refusal("The solve check is off: no Claude subscription here and no WORKBOOK_OPENROUTER_API_KEY.");
  const inputs = await deps.source.inputs(run.childId);
  if (!inputs) throw new Refusal("The child is not known.");
  const frame = await runFrame(run, { ...deps, ai: deps.ai, solver: deps.solver }, lease, inputs.name, inputs);

  const ai = deps.ai;
  const guardedAi: AiClient = {
    model: ai.model,
    json: async (request, signal) => {
      await renew();
      if (isLost()) throw new Stopped("the run was taken up by another call");
      return ai.json(request, AbortSignal.any([signal, leaseSignal]));
    },
  };
  const guardedDrafts: WorkbookDraftStore = {
    draft: (id) => deps.drafts.draft(id),
    async save(d) {
      await check();
      const saved = await deps.runs.saveDraft(run.id, lease, d);
      if (saved === "lost") {
        setLost(true);
        return { status: "refused", reason: "the run was taken up by another call" };
      }
      if (typeof saved === "object") return { status: "refused", reason: saved.refused };
      return { status: "saved", draftId: d.id };
    },
  };
  const solver = deps.solver;
  const guardedSolver: Solver = {
    model: solver.model,
    solve: async (request, signal) => {
      await renew();
      if (isLost()) throw new Stopped("the run was taken up by another call");
      return solver.solve(request, AbortSignal.any([signal, leaseSignal]));
    },
  };
  const lose = () => {
    setLost(true);
    throw new Stopped("the run was taken up by another call");
  };
  const attempts: AttemptLedger = {
    max: SLOT_ATTEMPTS,
    load: () => deps.runs.attempts(run.id),
    async use(page, slots) {
      const counted = isLost() ? null : await deps.runs.useAttempts(run.id, lease, page, slots);
      return counted ?? lose();
    },
  };
  const calls: CallStore = {
    load: (numbers) => deps.runs.calls(run.id, numbers),
    async save(page, seq, call) {
      if (isLost() || !(await deps.runs.saveCall(run.id, lease, page, seq, call))) lose();
    },
    async solves(numbers) {
      const wanted = new Set(numbers);
      return new Map([...await deps.runs.solves(run.id)].filter(([key]) => wanted.has(Number(key.slice(0, key.indexOf(":"))))));
    },
    async saveSolve(callKey, log) {
      const solve: RunSolve = {
        callKey, questionId: log.id, model: log.model, verdict: log.verdict.status, ms: Math.max(0, Math.round(log.ms)), usd: deps.solveCost?.(log) ?? null,
        log: { questions: log.questions, answers: (JSON.stringify(log.answers ?? null) ?? "null").slice(0, SOLVE_ANSWERS_MOST), key: log.key, verdict: log.verdict },
      };
      if (isLost() || !(await deps.runs.saveSolves(run.id, lease, [solve]))) lose();
    },
  };
  const pages: PageStore = {
    load: () => deps.runs.pages(run.id),
    async save(page) {
      if (isLost() || !(await deps.runs.savePage(run.id, lease, page))) lose();
    },
  };
  const result = await generateWorkbook(frameInput(targetOf(run), frame, inputs.name), {
    ...(frame.firstPages ? { sample: { coverToken: frame.firstPages.coverToken, pages: frame.firstPages.pages } } : {}),
    ai: guardedAi, fit: deps.fit(run.parentId), store: guardedDrafts, qrToken: deps.qrToken, pages, attempts, calls,
    concurrency: deps.concurrency ?? PAGE_CONCURRENCY, stop: () => isLost() || outOfTime(), timeLimitMs: deps.timeLimitMs,
    progress: (done, total) => { void progress({ step: "write", done, total }); },
    solver: guardedSolver, now: deps.now,
    ...(deps.gates ? { questionGates: openQuestionGateRun(deps.gates, (await deps.runs.gates(run.id)).filter((r): r is StoredQuestionGate => !r.callKey.startsWith("page:")), async (row) => {
      if (isLost() || !(await deps.runs.saveGates(run.id, lease, [row]))) lose();
    }) } : {}),
  });
  if (isLost()) throw new Stopped("the run was taken up by another call");
  if (result.status === "paused") return "paused";
  if (result.status === "refused") throw new Refusal(result.reason.endsWith(".") ? result.reason : `The draft was not stored: ${result.reason}.`);
  return result.draft;
}
