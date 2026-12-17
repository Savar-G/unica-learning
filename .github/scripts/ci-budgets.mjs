import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Match the setup boundary in the baseline audit. A new installer needs a timing test.
const setup = /^(?:Set up job|Initialize containers|Run actions\/(?:checkout|setup-node)|Run npm ci|Install the pinned Typst|Install dependencies|Unpack Chromium|Install pinned PostgREST|Run \.\/\.github\/actions\/dependencies)/;
const phases = [
  ["lint", 1, /^(?:Fast lint|Full lint|Voice worker lint)/],
  ["format", 1, /^(?:Format|Run bun fmt)/],
  ["typecheck", 5, /type check/i],
  ["tests", 30, /^(?:Engine tests|Run npm test|Run affected unit tests|Run dynamically-referenced consumer tests|Voice worker tests|Maya behaviour gate|CI tooling self-tests)/],
];

export function overruns({ total_count: count, jobs }, now = Date.now()) {
  if (!Array.isArray(jobs) || !count || jobs.length !== count || jobs.some(job => !Number.isSafeInteger(job.id))
      || new Set(jobs.map(job => job.id)).size !== count) {
    throw new Error("Missing, truncated or duplicate job data");
  }
  const failures = [];
  for (const job of jobs) {
    if (job.conclusion === "skipped") continue;
    const check = (label, ms, limit) => {
      if (!Number.isFinite(ms) || ms < 0) failures.push(job.name + " / " + label + " has invalid timing");
      else if (ms >= limit * 1000) failures.push(job.name + " / " + label + " took " + ms / 1000 + "s, must be below " + limit + "s");
    };
    const start = Date.parse(job.started_at);
    check("wait", start - Date.parse(job.created_at), 5);
    // The required job is still running when it reads the completed jobs.
    if (job.name === "test" && job.status === "in_progress") {
      check("elapsed", now - start, 35);
      continue;
    }
    if (job.status && job.status !== "completed") failures.push(job.name + " has not finished");
    check("total", Date.parse(job.completed_at) - start, 35);
    const steps = job.steps.filter(step => step.conclusion !== "skipped");
    const work = steps.find(step => !setup.test(step.name));
    check("setup", Date.parse(work?.started_at) - start, 15);
    for (const [label, limit, pattern] of phases) {
      const matched = steps.filter(step => pattern.test(step.name));
      if (matched.length) check(label, matched.reduce((ms, step) =>
        ms + Date.parse(step.completed_at) - Date.parse(step.started_at), 0), limit);
    }
  }
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(readFileSync(0, "utf8"));
  const failures = overruns(data);
  if (!data.jobs.some(job => job.name === "Change scope" && job.status === "completed")
      || !data.jobs.some(job => job.name === "test")) {
    throw new Error("The current workflow attempt is missing the classifier or the required job");
  }
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
}
