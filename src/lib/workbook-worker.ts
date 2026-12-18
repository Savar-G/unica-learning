import { STALE_SECONDS } from "@/lib/workbook-run-record";
import type { JobOutcome } from "@/lib/workbook-job";

export interface WorkerCandidate {
  id: string;
  resume: boolean;
}

export interface WorkerQueue {
  candidates(staleSeconds: number): Promise<WorkerCandidate[]>;
  beat(state: { runId: string | null; started: boolean; note: string | null }): Promise<void>;
}

export interface WorkerDeps {
  queue: WorkerQueue;
  runJob(runId: string, resume: boolean): Promise<JobOutcome | null>;
  keepAwake(): () => void;
  shouldExit?(): Promise<boolean>;
  idleWork?(): Promise<void>;
  log?(line: string): void;
}

export type TickResult = { ran: string; outcome: JobOutcome | null } | "idle" | "exit";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function workbookWorker(deps: WorkerDeps) {
  const log = deps.log ?? (() => undefined);
  let current: string | null = null;
  let started = true;
  let note: string | null = null;
  let checkUpdate = false;

  const beat = async () => {
    try {
      await deps.queue.beat({ runId: current, started, note });
      started = false;
    } catch (e) {
      log(`heartbeat failed: ${message(e)}`);
    }
  };

  async function tick(): Promise<TickResult> {
    try {
      if (checkUpdate && await deps.shouldExit?.()) return "exit";
    } catch (e) {
      log(`update check failed: ${message(e)}`);
    }
    checkUpdate = false;
    let candidates: WorkerCandidate[];
    try {
      candidates = await deps.queue.candidates(STALE_SECONDS);
    } catch (e) {
      log(`could not read the queue: ${message(e)}`);
      return "idle";
    }
    for (const c of candidates) {
      current = c.id;
      note = null;
      await beat();
      const release = deps.keepAwake();
      let outcome: JobOutcome | null = null;
      try {
        log(`run ${c.id}: ${c.resume ? "taking it up again" : "starting"}`);
        outcome = await deps.runJob(c.id, c.resume);
        log(`run ${c.id}: ${outcome ?? "the job did not run"}`);
      } catch (e) {
        log(`run ${c.id}: the job threw: ${message(e)}`);
      } finally {
        release();
        current = null;
        await beat();
      }
      if (outcome !== "not-claimed") {
        checkUpdate = true;
        return { ran: c.id, outcome };
      }
    }
    try {
      if (await deps.shouldExit?.()) return "exit";
    } catch (e) {
      log(`update check failed: ${message(e)}`);
    }
    try {
      await deps.idleWork?.();
    } catch (e) {
      log(`idle work failed: ${message(e)}`);
    }
    return "idle";
  }

  async function run(o: { stop: AbortSignal; pollMs: number; heartbeatMs: number; sleep?: (ms: number, signal: AbortSignal) => Promise<void> }): Promise<"stopped" | "exit"> {
    const sleep = o.sleep ?? ((ms, signal) => new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const t = setTimeout(done, ms);
      signal.addEventListener("abort", done, { once: true });
      if (signal.aborted) done();
    }));
    await beat();
    const timer = setInterval(() => { void beat(); }, o.heartbeatMs);
    try {
      while (!o.stop.aborted) {
        const r = await tick();
        if (r === "exit") return "exit";
        if (r === "idle" || r.outcome === null) await sleep(o.pollMs, o.stop);
      }
      return "stopped";
    } finally {
      clearInterval(timer);
      note = "stopped";
      await beat();
    }
  }

  return { tick, run, beat, setNote: (n: string | null) => { note = n; } };
}

export const WORKER_ONLINE_MS = 360_000;
export const workerOnline = (seenAt: string | null, now: Date, withinMs = WORKER_ONLINE_MS) =>
  !!seenAt && now.getTime() - Date.parse(seenAt) <= withinMs;
