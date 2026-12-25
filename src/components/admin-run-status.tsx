import Link from "next/link";
import type { ReactNode } from "react";
import type { DraftCounts, RunListRow, WorkerStatus } from "@/lib/admin-store";
import { adminWorkbookRunPath, when } from "@/lib/admin-view";
import { runState, STALE_SECONDS, type RunState, type WorkbookRun } from "@/lib/workbook-run-record";
import { plainRunError, runProgress, type RunActivity } from "@/lib/workbook-run-progress";
import { Chip, Table, type Tone } from "@/components/admin";
import { RunRefresh } from "@/components/admin-run-refresh";
import { StopWorkbookRun } from "@/components/stop-workbook-run";
import "./admin-workbook.css";

const STATE: Record<RunState, [string, Tone]> = {
  waiting: ["Waiting to start", "info"], preparing: ["Preparing", "info"], stopped: ["Stopped", "warn"], failed: ["Failed", "bad"], done: ["Draft ready", "ok"],
};

export const RunStateChip = ({ state, run }: { state: RunState; run: WorkbookRun }) => {
  const active = run.status === "queued" || run.status === "running";
  const text = active && state === "stopped" ? "No progress for 6 minutes" : state === "waiting" && run.runner === "mac" ? "Waiting for the workbook computer" : STATE[state][0];
  return <Chip tone={run.stoppedBy ? "muted" : STATE[state][1]}>{text}</Chip>;
};

export const activeRun = (run: WorkbookRun) => run.status === "queued" || run.status === "running";

export function waitingLine(run: WorkbookRun, worker: WorkerStatus | null | undefined) {
  if (run.runner !== "mac") return "Starting on the server.";
  if (worker === undefined) return "Waiting for the workbook computer.";
  if (!worker) return "Waiting for the workbook computer. It has never run.";
  if (worker.online) return worker.runId && worker.runId !== run.id
    ? "Waiting for the workbook computer. It is making another workbook."
    : "Waiting for the workbook computer. It is online.";
  return `Waiting for the workbook computer. It is offline, last seen ${when(worker.seenAt)} (Pacific).`;
}

export const stoppedLine = (run: WorkbookRun) => `Stopped by ${run.stoppedBy}${run.finishedAt ? ` at ${when(run.finishedAt)} (Pacific)` : ""}.`;

export const StopButton = ({ run }: { run: WorkbookRun }) => run.status === "queued" || run.status === "running"
  ? <StopWorkbookRun runId={run.id} started={run.status === "running"} pages={run.donePages ?? 0} />
  : null;

export function RunProgress({ run, activity, now, worker }: { run: WorkbookRun; activity?: RunActivity; now: Date; worker?: WorkerStatus | null }) {
  if (runState(run, now) === "waiting") return <span className="adm-wb-progress"><span className="adm-sub">{waitingLine(run, worker)}</span></span>;
  const v = runProgress(run, activity, now);
  return <span className="adm-wb-progress">
    <span className="adm-sub">{[v.step, v.pages && `${v.pages.done} of ${v.pages.total} day pages`, v.tries].filter(Boolean).join(" · ")}</span>
    {v.pages && <progress max={v.pages.total} value={v.pages.done} aria-label={`${v.pages.done} of ${v.pages.total} day pages written`} />}
    {v.retry && <span className="adm-sub">{v.retry}</span>}
    <span className={`adm-sub${v.signal.warn ? " adm-wb-signal-warn" : ""}`} role={v.signal.warn ? "status" : undefined}>{v.signal.text}</span>
    <span className="adm-sub adm-wb-left">{v.timeLeft}</span>
  </span>;
}

export function ChecksCell({ counts, notRendered, oldFormat = false }: { counts: DraftCounts | null; notRendered: number | null; oldFormat?: boolean }): ReactNode {
  if (!counts) return <span className="adm-sub">No draft yet</span>;
  if (oldFormat) return <span className="adm-wb-checks"><Chip tone="muted">Old draft format</Chip><span className="adm-sub">Made before the page layouts. Prepare a new draft to review it.</span></span>;
  const checked = counts.questions - counts.failed - counts.notChecked;
  return <span className="adm-wb-checks">
    {counts.failed > 0 ? <Chip tone="bad">{counts.failed} {counts.failed === 1 ? "question needs" : "questions need"} fixing</Chip> : <Chip tone="ok">No questions need fixing</Chip>}
    {counts.failedPages > 0 && <Chip tone="bad">{counts.failedPages} {counts.failedPages === 1 ? "page does" : "pages do"} not fit</Chip>}
    {counts.notChecked > 0 && <Chip tone="warn">{counts.notChecked} to check by hand</Chip>}
    {notRendered ? <Chip tone="bad">{notRendered} {notRendered === 1 ? "page" : "pages"} missing from the PDF</Chip> : null}
    <span className="adm-sub">Math check passed for {checked} of {counts.questions} questions</span>
  </span>;
}

export const STOPPED_TEXT = `It stopped without finishing: no signal from the job for ${STALE_SECONDS / 60} minutes.`;

function StateCell({ row, now, worker }: { row: RunListRow; now: Date; worker?: WorkerStatus | null }) {
  const { run, activity } = row;
  const state = runState(run, now);
  return <>
    <RunStateChip state={state} run={run} />
    {(state === "preparing" || state === "waiting") && <RunProgress run={run} activity={activity} now={now} worker={worker} />}
    {run.stoppedBy
      ? <span className="adm-sub">{stoppedLine(run)}</span>
      : (state === "failed" || (state === "stopped" && !activeRun(run))) && <span className="adm-sub">{run.error ? plainRunError(run.error) : STOPPED_TEXT}</span>}
    <StopButton run={run} />
  </>;
}

export function ChildRunsTable({ runs, now, worker }: { runs: RunListRow[]; now: Date; worker?: WorkerStatus | null }) {
  const preparing = runs.some((r) => activeRun(r.run));
  return <>{preparing && <RunRefresh />}<Table label="Workbook drafts" head={["Draft", "Status", "Checks", "Started (Pacific)", "By"]} empty="No drafts yet.">
    {runs.map((r) => <tr key={r.run.id}>
      <td className="adm-nowrap"><Link href={adminWorkbookRunPath(r.run.id)}>Draft of workbook {r.run.number}</Link></td>
      <td><StateCell row={r} now={now} worker={worker} /></td>
      <td><ChecksCell counts={r.counts} notRendered={r.notRendered} oldFormat={r.oldFormat} /></td>
      <td className="adm-nowrap">{when(r.run.createdAt)}</td>
      <td className="adm-sub">{r.run.startedBy.email ?? "Unknown"}</td>
    </tr>)}
  </Table></>;
}

export function WorkerLine({ worker }: { worker: WorkerStatus | null }) {
  if (!worker) return <span className="adm-wb-worker"><Chip tone="warn">Workbook computer offline</Chip><span className="adm-sub">It has never run.</span></span>;
  return worker.online
    ? <span className="adm-wb-worker"><Chip tone="ok">Workbook computer online</Chip><span className="adm-sub">Seen {when(worker.seenAt)}{worker.runId ? " · making a workbook" : " · ready"} · {worker.primaryAi === "api" ? "API first" : "Subscription first"}</span></span>
    : <span className="adm-wb-worker"><Chip tone="warn">Workbook computer offline</Chip><span className="adm-sub">Not seen since {when(worker.seenAt)}</span></span>;
}
