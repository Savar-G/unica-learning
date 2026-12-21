import type { Grade } from "./assessment";
import type { ChildLearnerProfile } from "./child-profile";
import type { Tables } from "./database";
import type { WorkbookInstructions } from "./workbook-instructions";
import type { PlanInput, WorkbookPlan } from "./workbook-plan-data";
import type { BookSignalsInput } from "./workbook-signals";
import type { SolveLog, SolveVerdict } from "./workbook-solve-check";

export const STALE_SECONDS = 360;

export type RunStatus = "queued" | "running" | "done" | "failed" | "stale";

export type RunStep = "plan" | "write" | "render" | "save";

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
  number: number;
  status: RunStatus;
  step: RunStep | null;
  attempts: number;
  maxAttempts: number;
  donePages: number | null;
  totalPages: number | null;
  heartbeatAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  errors: RunError[];
  draftId: string | null;
  draftKey: string;
  resumes: number;
  startedBy: { id: string | null; email: string | null };
  runner: RunRunner;
  stoppedBy?: string | null;
  snapshotId?: string | null;
}

export type RunRunner = "server" | "mac";

export const RUN_FRAME_VERSION = 1;

export interface RunFrame {
  version: number;
  itemPolicy?: "approved-v1";
  curriculum: string;
  units?: Record<string, string>;
  grade: Grade;
  profileRevision: number | null;
  countsCallEvents?: boolean;
  planning?: RunPlanningCapture;
  nextBook?: { snapshotId: string; planHash: string };
  workbooks: { number: number; levels: number[] }[];
  plan: WorkbookPlan;
  firstPages?: { id: string; pages: number[]; coverToken: string; decision?: "keep-plan" };
  versions: {
    curriculum: string;
    outline: string;
    model: string;
    solveModel: string;
    gateModel?: string | null;
    build: string | null;
  };
}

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
    reviews?: PlanInput["reviews"];
    instructions?: WorkbookInstructions;
  };
}

export interface RunSolve {
  callKey?: string;
  questionId: string;
  model: string;
  verdict: SolveVerdict["status"];
  ms: number;
  usd: number | null;
  log: Pick<SolveLog, "questions" | "key" | "verdict"> & { answers: string };
}

export const READ_PAGE = 1000;

export async function readPaged<T>(page: (from: number, to: number) => Promise<T[]>, size = READ_PAGE): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const rows = await page(from, from + size - 1);
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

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
