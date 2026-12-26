#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = "Savar-G/unica-learning";
const BRANCH = /^claude\/blog-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTIONS_APP = "github-actions";

export const EXIT = { published: 0, failed: 1, waiting: 3, conflict: 4 };

export function testState(checkRuns) {
  const runs = checkRuns.filter((run) => run.name === "test" && run.app?.slug === ACTIONS_APP);
  const latest = runs.sort((a, b) => b.id - a.id)[0];
  if (!latest || latest.status !== "completed") return "pending";
  return latest.conclusion === "success" ? "passed" : "failed";
}

export async function publish({ branch, head, title, body, api, prepare, log, sleep, waitMs, pollMs = 20_000 }) {
  if (!BRANCH.test(branch)) throw new Error(`${branch} is not a claude/blog-<slug> branch`);

  const owner = REPO.split("/")[0];
  const pulls = api("GET", `pulls?state=all&base=main&head=${owner}:${branch}`);
  const merged = pulls.find((pull) => pull.merged_at && pull.head.sha === head);
  if (merged) {
    log(`PUBLISHED: ${merged.html_url} is already merged.`);
    return EXIT.published;
  }
  prepare();
  const open = pulls.find((item) => item.state === "open");
  const closed = pulls.find((item) => item.state === "closed" && !item.merged_at);
  if (!open && closed) throw new Error(closedBySomeone(closed));
  const pull = open ?? api("POST", "pulls", { title, body, head: branch, base: "main" });
  log(`Pull request: ${pull.html_url}`);

  for (let waited = 0; ; waited += pollMs) {
    const current = api("GET", `pulls/${pull.number}`);
    if (current.merged) {
      log(`PUBLISHED: ${pull.html_url} is merged.`);
      return EXIT.published;
    }
    if (current.state !== "open") throw new Error(closedBySomeone(pull));
    if (current.mergeable === false) {
      log("CONFLICT: main changed the same lines. Merge origin/main into this branch, fix the conflict, push, and run this again.");
      return EXIT.conflict;
    }
    const state = current.head.sha === head
      ? testState(api("GET", `commits/${head}/check-runs?check_name=test&per_page=100`).check_runs)
      : "pending";
    if (state === "passed" && current.mergeable) {
      api("PUT", `pulls/${pull.number}/merge`, { sha: head, merge_method: "merge" });
      log(`PUBLISHED: ${pull.html_url} is merged. The site updates in a few minutes.`);
      try {
        api("DELETE", `git/refs/heads/${branch}`);
      } catch {
        log(`${branch} is still on GitHub and can be deleted.`);
      }
      return EXIT.published;
    }
    if (state === "failed") {
      const run = latestCi(api("GET", `actions/runs?head_sha=${head}&event=pull_request&per_page=50`).workflow_runs);
      if (!run) throw new Error("The test check failed, but its CI run was not found.");
      if (run.status === "completed") {
        reportFailure({ run, api, log });
        return EXIT.failed;
      }
    }
    if (waited >= waitMs) {
      log("WAITING: the checks are still running. Run this again.");
      return EXIT.waiting;
    }
    await sleep(pollMs);
  }
}

const closedBySomeone = (pull) => `CLOSED: someone closed ${pull.html_url}. Leave it closed.`;

const latestCi = (runs) => runs.filter((run) => run.name === "CI").sort((a, b) => b.id - a.id)[0];

function reportFailure({ run, api, log }) {
  log(`FAILED: ${run.html_url}`);
  const jobs = api("GET", `actions/runs/${run.id}/jobs?per_page=100`).jobs;
  const failed = jobs.filter((job) => !["success", "skipped", null].includes(job.conclusion));
  const causes = failed.filter((job) => job.name !== "test");
  for (const job of causes.length ? causes : failed) {
    const step = job.steps?.find((item) => item.conclusion === "failure")?.name ?? "no failed step recorded";
    log(`- ${job.name} (${job.conclusion}): ${step}. Log: gh api repos/${REPO}/actions/jobs/${job.id}/logs`);
  }
  log(`Try the failed jobs again: gh api -X POST repos/${REPO}/actions/runs/${run.id}/rerun-failed-jobs`);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function githubApi(method, path, input) {
  const args = ["api", "-X", method, `repos/${REPO}/${path}`];
  if (input) args.push("--input", "-");
  const out = execFileSync("gh", args, { encoding: "utf8", input: input ? JSON.stringify(input) : undefined, maxBuffer: 32 * 1024 * 1024 });
  return out ? JSON.parse(out) : undefined;
}

async function main() {
  const branch = git("branch", "--show-current");
  const head = git("rev-parse", "HEAD");
  if (git("status", "--porcelain")) throw new Error("Commit or remove your local changes first.");
  git("fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main");

  process.exitCode = await publish({
    branch,
    head,
    title: git("log", "--format=%s", "--grep=^Blog: ", "-1", "origin/main..HEAD") || `Blog: ${branch.slice("claude/blog-".length)}`,
    body: "Weekly blog post. It merges when the `test` check passes.",
    api: githubApi,
    prepare: () => {
      const remote = git("ls-remote", "origin", `refs/heads/${branch}`).split(/\s/)[0];
      if (remote !== head) throw new Error(`Push ${branch} first: GitHub does not have ${head}.`);
      execFileSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "blog-publish-guard.mjs"), "origin/main", head], { stdio: "inherit" });
    },
    log: console.log,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    waitMs: 7 * 60_000,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  });
}
