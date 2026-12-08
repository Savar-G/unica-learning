import type { Grade } from "./assessment";
import type { ChildLearnerProfile } from "./child-profile";
import type { Tables } from "./database";
import type { WorkbookInstructions } from "./workbook-instructions";
import type { PlanInput, WorkbookPlan } from "./workbook-plan-data";
import type { BookSignalsInput } from "./workbook-signals";
import type { SolveLog, SolveVerdict } from "./workbook-solve-check";

/** A run whose holder made no progress for this long has stopped: past the 300 s function limit, with a margin. */
export const STALE_SECONDS = 360;

export type RunStatus = "queued" | "running" | "done" | "failed" | "stale";

export type RunStep = "plan" | "write" | "render" | "save";

/** Who starts a run: the admin. */
export interface RunActor {
  id: string;
  email: string;
}

export interface RunError {
  attempt: number;
  at: string;
  error: string;
}

export interface WorkbookRun {
  id: string;
  createdAt: string;
  parentId: string;
  childId: string;
  /** The workbook number the run makes: the child's highest stored workbook number plus 1. */
  number: number;
  status: RunStatus;
  step: RunStep | null;
  attempts: number;
  maxAttempts: number;
  /** Day pages written, of all; null before the writing starts. */
  donePages: number | null;
  totalPages: number | null;
  heartbeatAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  errors: RunError[];
  draftId: string | null;
  /** The id of the draft the run writes, fixed when it starts. */
  draftKey: string;
  /** How many times a new job call took the run up again. */
  resumes: number;
  startedBy: { id: string | null; email: string | null };
  /** Where the run is made (D-200): on the server (Vercel, the API) or by the workbook worker on Savar's Mac. */
  runner: RunRunner;
  /** The admin who stopped the run with the Stop button; its time is `finishedAt`. */
  stoppedBy?: string | null;
  /**
   * The next-book snapshot the run was admitted from (#476, admit_next_book_run): its first job call makes the book from
   * the snapshot's saved plan input, never from the child read now. Absent or null: an ordinary run.
   */
  snapshotId?: string | null;
}

/** Where a run is made: "server" (the site, on Vercel) or "mac" (the workbook worker, src/lib/workbook-worker.ts). */
export type RunRunner = "server" | "mac";

/** The shape version of a stored RunFrame. */
export const RUN_FRAME_VERSION = 1;

/**
 * What a run is made from, stored once by its first job call (R379-8-2), so every later call makes the same book: the
 * child's inputs the plan read (grade, curriculum, profile revision, stored workbooks; never the child's name), the plan
 * itself, and the fingerprints a later call must find unchanged. Since #472 it also keeps the planning capture: the
 * frozen profile and report signals the planner read, and its exact PlanInput (admins only, deleted with the family).
 */
export interface RunFrame {
  version: number;
  /** Old frames retain the original item pipeline. New frames pin the approved policy. */
  itemPolicy?: "approved-v1";
  /** The curriculum key ("bc"). */
  curriculum: string;
  /** Each skill's unit in that curriculum, frozen for the print contract's teaching context (#536); absent on older frames. */
  units?: Record<string, string>;
  grade: Grade;
  /** The child profile revision the plan was made from, or null. */
  profileRevision: number | null;
  /** Absent on older frames, which counted call events. */
  countsCallEvents?: boolean;
  /**
   * The planner's exact input, captured at the public planning boundary before it ran, and the placement facts it was
   * made from (#472 Book 1 baseline). Admins read it; it is never shown to a parent. Absent on frames stored before it.
   * It holds the frozen child profile the plan read, because the current profile changes and cannot prove it later.
   */
  planning?: RunPlanningCapture;
  /** A next-book run (#476): the snapshot whose saved plan input made this plan, and that plan's hash. */
  nextBook?: { snapshotId: string; planHash: string };
  workbooks: { number: number; levels: number[] }[];
  plan: WorkbookPlan;
  /**
   * Workbook 1 keeps the first pages its parent saw (docs/first-pages.md): their row, the day pages kept exactly, the
   * cover's QR code, and "keep-plan" when the admin chose their plan after a refusal. Absent on other runs.
   */
  firstPages?: { id: string; pages: number[]; coverToken: string; decision?: "keep-plan" };
  versions: {
    /** curriculumVersion of the curriculum. */
    curriculum: string;
    /** bookOutline of the planned book: its pages, layouts, rooms and planned slots. */
    outline: string;
    /** The AI model and the solve check's model. */
    model: string;
    solveModel: string;
    /** The quality-gate model, or null when this run asks no gates. Absent on a frame stored before gates. */
    gateModel?: string | null;
    /** The deployed code's version (WorkbookJobDeps.build); null where none is known (development). */
    build: string | null;
  };
}

/** What planNextWorkbook read and the PlanInput it gave planWorkbook, frozen once with the run's plan. */
export interface RunPlanningCapture {
  version: 1;
  input: PlanInput;
  placement: {
    curriculum: { key: string; version: string };
    grade: Grade;
    profile: ChildLearnerProfile | null;
    report?: BookSignalsInput["report"];
    device?: BookSignalsInput["device"];
    workbooks: { number: number; levels: number[] }[];
    number: number;
    /** The admin's book instructions the plan read; absent when there were none. */
    instructions?: WorkbookInstructions;
  };
}

/**
 * One solve check as the run stores it: the question's package id, the reader's model, the verdict, its time, its cost
 * in US dollars (null when the provider did not say) and what the reader saw, answered and was compared with.
 */
export interface RunSolve {
  /** Its key on the run (solveKey: call and question, R379-8-1); a resume reads its verdict instead of checking again. */
  callKey?: string;
  questionId: string;
  model: string;
  verdict: SolveVerdict["status"];
  ms: number;
  usd: number | null;
  /** `answers`: what the reader answered, as JSON text (at most SOLVE_ANSWERS_MOST characters; "null" for nothing). */
  log: Pick<SolveLog, "questions" | "key" | "verdict"> & { answers: string };
}

/** Rows a paged read asks for at a time: the database answers at most 1000 rows a request. */
export const READ_PAGE = 1000;

/**
 * Every row of an ordered read, page by page (R379-3-1): one request returns at most `size` rows (the server's row
 * limit), so it reads until a page comes back short.
 */
export async function readPaged<T>(page: (from: number, to: number) => Promise<T[]>, size = READ_PAGE): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const rows = await page(from, from + size - 1);
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

/**
 * What a run looks like now: a running run with no progress for STALE_SECONDS has stopped, even before a start marks it.
 * A queued run for the Mac (D-200) waits for the workbook worker however long that takes: it has not stopped.
 */
export type RunState = "waiting" | "preparing" | "stopped" | "failed" | "done";

export function runState(run: Pick<WorkbookRun, "status" | "heartbeatAt" | "createdAt"> & { runner?: RunRunner }, now: Date): RunState {
  if (run.status === "done") return "done";
  if (run.status === "failed") return "failed";
  if (run.status === "stale") return "stopped";
  if (run.status === "queued" && run.runner === "mac") return "waiting";
  const last = Date.parse(run.heartbeatAt ?? run.createdAt);
  if (now.getTime() - last > STALE_SECONDS * 1000) return "stopped";
  return run.status === "queued" ? "waiting" : "preparing";
}

export const RUN_COLUMNS = "id, created_at, parent_id, child_id, number, status, step, attempts, max_attempts, done_pages, total_pages, heartbeat_at, started_at, finished_at, error, errors, draft_id, draft_key, resumes, started_by, started_by_email, runner, stopped_by_email, snapshot_id";

type RunRow = Pick<Tables<"workbook_runs">, "id" | "created_at" | "parent_id" | "child_id" | "number" | "status" | "step" | "attempts" | "max_attempts"
  | "done_pages" | "total_pages" | "heartbeat_at" | "started_at" | "finished_at" | "error" | "errors" | "draft_id" | "draft_key" | "resumes" | "started_by" | "started_by_email" | "runner" | "stopped_by_email">
  & Partial<Pick<Tables<"workbook_runs">, "snapshot_id">>;

export const runFromRow = (r: RunRow): WorkbookRun => ({
  id: r.id, createdAt: r.created_at, parentId: r.parent_id, childId: r.child_id, number: r.number, status: r.status, step: r.step,
  attempts: r.attempts, maxAttempts: r.max_attempts, donePages: r.done_pages, totalPages: r.total_pages, heartbeatAt: r.heartbeat_at,
  startedAt: r.started_at, finishedAt: r.finished_at, error: r.error, errors: r.errors, draftId: r.draft_id, draftKey: r.draft_key, resumes: r.resumes,
  startedBy: { id: r.started_by, email: r.started_by_email }, runner: r.runner, stoppedBy: r.stopped_by_email, snapshotId: r.snapshot_id ?? null,
});
