import { STALE_SECONDS, type WorkbookRun } from "@/lib/workbook-run-record";

export interface RunActivity {
  pageTimes: string[];
  lastWorkAt: string | null;
  writingStartedAt?: string | null;
  resumedAt?: string | null;
}

export interface RunProgressView {
  step: string;
  pages: { done: number; total: number } | null;
  tries: string | null;
  retry: string | null;
  signal: { warn: boolean; text: string };
  timeLeft: string;
}

type ProgressRun = Pick<WorkbookRun, "step" | "attempts" | "maxAttempts" | "donePages" | "totalPages" | "heartbeatAt" | "createdAt" | "startedAt" | "resumes" | "errors">;

export const WARN_SECONDS = 120;
const PACE_PAGES = 8;
const PACE_SPAN_SECONDS = 60;
const PACE_BREAK_SECONDS = 300;
const PLAN_MINUTES = 8;
const AFTER_PAGES_SECONDS = 120;

const STEP: Record<NonNullable<WorkbookRun["step"]>, string> = {
  plan: "Planning the two weeks", write: "Writing and checking pages", render: "Making the PDF and page images", save: "Saving the draft",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const span = (seconds: number) => (seconds < 60 ? plural(Math.floor(seconds), "second") : plural(Math.floor(seconds / 60), "minute"));

const STOP_MINUTES = STALE_SECONDS / 60;

const newestTime = (...values: (string | null | undefined)[]) => {
  const times = values.map((value) => value ? Date.parse(value) : NaN).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
};

const REASONS: [RegExp, string][] = [
  [/browser process|WS endpoint|chrom(e|ium)|puppeteer/i, "the program that prints the pages did not start"],
  [/protocol error|target closed|session closed/i, "the program that prints the pages stopped"],
  [/timed? ?out|aborted/i, "a step took too long"],
  [/storage|upload|bucket/i, "a file did not save"],
  [/violates|relation "|database|workbook run [a-z ]+:/i, "a database write failed"],
];

export function plainRunError(error: string): string {
  return REASONS.find(([rule]) => rule.test(error))?.[1] ?? error.split("\n")[0].trim().replace(/[.:]$/, "");
}

function secondsPerPage(run: ProgressRun, activity: RunActivity): number | null {
  if (run.resumes > 0 && newestTime(activity.resumedAt) === null) return null;
  const retried = newestTime(...run.errors.map((e) => e.at), activity.resumedAt, activity.writingStartedAt) ?? 0;
  const times = activity.pageTimes.map(Date.parse).filter(Number.isFinite).sort((a, b) => a - b);
  let first = times.length - 1;
  while (first > 0 && times[first - 1] > retried && times[first] - times[first - 1] <= PACE_BREAK_SECONDS * 1000) first--;
  const pages = first < 0 ? [] : times.slice(first).filter((t) => t > retried);
  if (pages.length < PACE_PAGES) return null;
  const seconds = (pages[pages.length - 1] - pages[0]) / 1000;
  return seconds < PACE_SPAN_SECONDS ? null : seconds / (pages.length - 1);
}

export function runProgress(run: ProgressRun, activity: RunActivity | undefined, now: Date): RunProgressView {
  const saved = activity ?? { pageTimes: [], lastWorkAt: null };
  const age = (at: number) => Math.max(0, (now.getTime() - at) / 1000);
  const done = run.donePages ?? 0;
  const total = run.totalPages ?? 0;
  const lastError = [...run.errors].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
  const writing = run.step === "write" && total > 0 && done < total;
  const allWritten = run.step === "write" && total > 0 && done >= total;

  const heard = age(Date.parse(run.heartbeatAt ?? run.createdAt));
  const waitingFrom = newestTime(lastError?.at, saved.resumedAt, saved.writingStartedAt) ?? Date.parse(run.startedAt ?? run.createdAt);
  const actualWorkAt = newestTime(saved.lastWorkAt);
  const workAt = actualWorkAt !== null && actualWorkAt >= waitingFrom ? actualWorkAt : null;
  const waiting = age(workAt ?? waitingFrom);
  const silent = heard >= WARN_SECONDS;
  const stuck = !silent && writing && activity !== undefined && waiting >= WARN_SECONDS;

  const signal = silent
    ? { warn: true, text: `No signal from the job for ${span(heard)}. If nothing moves for ${STOP_MINUTES} minutes, pressing Prepare next workbook again takes the run up again.` }
    : stuck
      ? { warn: true, text: `The job is still running, but no new page or AI answer has been saved for ${span(waiting)}. It may be waiting on a slow AI call. If the job sends no signal for ${STOP_MINUTES} minutes, pressing Prepare next workbook again takes the run up again.` }
      : writing && workAt !== null
        ? { warn: false, text: `Working. Last saved work ${span(age(workAt))} ago.` }
        : writing && activity !== undefined
          ? { warn: false, text: `Working. No new page or AI answer has been saved yet. Last signal from the job ${span(heard)} ago.` }
        : { warn: false, text: `Working. Last signal from the job ${span(heard)} ago.` };

  let timeLeft: string;
  if (silent || stuck) timeLeft = "Time left is not known until the run moves again.";
  else if (writing) {
    const pace = secondsPerPage(run, saved);
    timeLeft = pace === null ? "Working out the time left." : `About ${plural(Math.max(1, Math.ceil(((total - done) * pace + AFTER_PAGES_SECONDS) / 60)), "minute")} left.`;
  } else if (allWritten) timeLeft = "No time estimate for this step.";
  else if (run.step === "render" || run.step === "save") timeLeft = `No page count for this step. It took under ${AFTER_PAGES_SECONDS / 60} minutes on past runs.`;
  else timeLeft = `Working out the time left. Planning can take ${PLAN_MINUTES} minutes or more on a busy Mac, and no pages show until it ends.`;

  return {
    step: allWritten ? "Checking the whole book and storing the draft" : run.step ? STEP[run.step] : "Starting",
    pages: total > 0 ? { done, total } : null,
    tries: run.attempts > 1 ? `Try ${run.attempts} of ${run.maxAttempts}` : null,
    retry: lastError && lastError.attempt < run.attempts ? `Try ${lastError.attempt} stopped: ${plainRunError(lastError.error)}. Trying again.` : null,
    signal,
    timeLeft,
  };
}
