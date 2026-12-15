import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const oid = value => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;

// A squash changes the commit SHA. Match the tree and first parent recorded
// by the final gate on the actual PR merge checkout. No artifacts are executed.
export async function verifiedRun({ repo, sha, base, tree, get }) {
  if (![sha, base, tree].every(oid)) return null;
  const pulls = await get("commits/" + sha + "/pulls");
  const matches = pulls.filter(p => p.merge_commit_sha === sha && p.merged_at && positive(p.number)
    && p.base?.ref === "main" && p.base.repo?.full_name === repo && p.head?.repo?.full_name === repo);
  if (matches.length !== 1) return null;
  const [pr] = matches;
  const head = pr.head.sha;
  if (!oid(head)) return null;
  const { workflow_runs: runs } = await get("actions/workflows/ci.yml/runs?event=pull_request&head_sha=" + head);
  const candidates = runs.filter(r => r.path === ".github/workflows/ci.yml" && r.event === "pull_request"
    && r.head_sha === head && r.head_repository?.full_name === repo);
  if (candidates.length !== 1) return null;
  const [run] = candidates;
  if (!positive(run.id) || run.run_attempt !== 1 || run.status !== "completed" || run.conclusion !== "success") return null;
  const age = Date.parse(pr.merged_at) - Date.parse(run.created_at);
  if (!(age >= 0 && age <= 24 * 3600_000)) return null;
  const { jobs } = await get("actions/runs/" + run.id + "/attempts/1/jobs?per_page=100");
  const stamp = `Full suite v1 ${pr.number} ${base} ${head} ${tree}`;
  return jobs.some(job => job.name === "test" && job.run_id === run.id && job.conclusion === "success"
    && job.steps?.some(step => step.name === stamp && step.conclusion === "success")) ? run.id : null;
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

export async function checkPush(env, readGit = git, request = fetch) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, EVENT_BEFORE: base, GH_TOKEN: token } = env;
  if (env.GITHUB_EVENT_NAME !== "push" || env.GITHUB_REF !== "refs/heads/main" || env.GITHUB_RUN_ATTEMPT !== "1"
    || !token || !repo || !oid(sha) || !oid(base)) return null;
  try {
    const [commit, parents, tree] = readGit("show", "-s", "--format=%H%n%P%n%T", "HEAD").split("\n");
    if (sha !== commit || parents !== base) return null;
    const signal = AbortSignal.timeout(10000);
    const get = async path => {
      const response = await request("https://api.github.com/repos/" + repo + "/" + path, {
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" }, signal, redirect: "error",
      });
      if (!response.ok) throw Error("GitHub metadata unavailable");
      return response.json();
    };
    return await verifiedRun({ repo, sha, base, tree, get });
  } catch {
    console.warn("Could not verify the previous run. Running the full suite.");
    return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const id = await checkPush(process.env);
  console.log("run=" + (id ?? ""));
}
