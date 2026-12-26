import assert from "node:assert/strict";
import test from "node:test";
import { verifiedRun } from "./verified-push.mjs";

const sha = "a".repeat(40), base = "b".repeat(40), head = "c".repeat(40), tree = "d".repeat(40);
const repo = "example/project";
const pr = { merged_at: "2026-01-01T10:20:00Z", merge_commit_sha: sha, number: 12,
  base: { ref: "main", repo: { full_name: repo } }, head: { sha: head, repo: { full_name: repo } } };
const run = { id: 98, event: "pull_request", status: "completed", conclusion: "success", head_sha: head,
  created_at: "2026-01-01T10:00:00Z", path: ".github/workflows/ci.yml", head_repository: { full_name: repo }, run_attempt: 1 };
const stamp = { name: `Full suite v1 12 ${base} ${head} ${tree}`, conclusion: "success" };
const job = { name: "test", run_id: 98, conclusion: "success", steps: [stamp] };

function check({ input, pull, workflow, gate, proof, missing, duplicate } = {}) {
  const get = async path => {
    if (path === "commits/" + sha + "/pulls") return [{ ...pr, ...pull }];
    if (path === "actions/workflows/ci.yml/runs?event=pull_request&head_sha=" + head) {
      return { workflow_runs: duplicate ? [run, run] : [{ ...run, ...workflow }] };
    }
    assert.equal(path, "actions/runs/98/attempts/1/jobs?per_page=100");
    return { jobs: missing ? [] : [{ ...job, steps: [{ ...stamp, ...proof }], ...gate }] };
  };
  return verifiedRun({repo, sha, base, tree, get, ...input});
}

test("only a full successful run of this exact merged pull request is reusable", async () => {
  assert.equal(await check(), 98);
  for (const invalid of [
    { input: {tree: head} }, { input: {base: head} }, { pull: { merged_at: null } },
    { pull: {merge_commit_sha: head} }, { pull: {number: 99} }, { pull: {base: {...pr.base,ref:"other"}} },
    { pull: {head: {sha: head,repo:{ full_name:"fork/test" }}} },
    { workflow: {head_sha: base} }, { workflow: {path: ".github/workflows/other.yml"} },
    { workflow: {event: "push"} }, { workflow: {conclusion: "failure"} }, { workflow: {run_attempt:2} },
    { workflow: {created_at: "2025-12-10T10:00:00Z"} }, { missing:true }, { duplicate:true },
    { gate:{name:"optional"} }, { gate:{conclusion:"cancelled"} }, {gate:{run_id:1}},
    { proof:{conclusion:"skipped"} }, { proof:{name:"Full suite"} },
  ]) assert.equal(await check(invalid), null, JSON.stringify(invalid));
});

test("manual runs, reruns, ambiguous history and API failures always fall back to fresh tests", async () => {
  const { checkPush } = await import("./verified-push.mjs");
  const env = { GITHUB_EVENT_NAME:"push", GITHUB_REF:"refs/heads/main", GITHUB_RUN_ATTEMPT:"1",
    GITHUB_REPOSITORY:repo, GITHUB_SHA:sha, EVENT_BEFORE:base, GH_TOKEN:"fixture" };
  const read = () => [sha,base,tree].join("\n");
  let calls = 0;
  const offline = () => { calls++; throw Error("offline"); };
  for (const override of [{GITHUB_EVENT_NAME:"workflow_dispatch"}, {GITHUB_RUN_ATTEMPT:"2"},
    {GITHUB_REF:"refs/heads/topic"}, {EVENT_BEFORE:head}, {GITHUB_SHA:tree}, { GH_TOKEN:"" }]) {
    assert.equal(await checkPush({...env, ...override}, read, offline), null);
  }
  for (const parents of ["", head + " " + base, base + " " + head + " " + tree]) {
    assert.equal(await checkPush(env, () => [sha,parents,tree].join("\n"), offline), null);
  }
  assert.equal(calls, 0);
  assert.equal(await checkPush(env, read, offline), null);
  assert.equal(calls, 1);
  assert.equal(await checkPush(env, read, async () => ({ok:false})), null);
  assert.equal(await checkPush(env, read, async () => ({ok:true, json: () => null})), null);
});

test("only a verified main push keeps just lint and types in the scope CLI", async () => {
  const { execFileSync } = await import("node:child_process");
  const classify = (id, event = "push") => {
    const output = execFileSync(process.execPath, [".github/scripts/pr-scope.mjs"], { encoding: "utf8",
      env: { GITHUB_EVENT_NAME: event, GITHUB_REF: "refs/heads/main", VERIFIED_RUN: id } });
    return Object.fromEntries(output.trim().split("\n").map(line => line.split("=")));
  };
  const verified = classify("98");
  assert.equal(verified.mode, "verified");
  assert.deepEqual(Object.keys(verified).filter(k => k.startsWith("run_") && verified[k] === "true"), ["run_lint_and_types"]);
  for (const full of [classify(""), classify("not-a-run"), classify("98", "workflow_dispatch")]) {
    assert.equal(full.mode, "full");
    assert.equal(full.run_engine, "true");
    assert.equal(full.run_staged_build, "true");
  }
});

test("the push verifier connects the checked out tree to GitHub's PR, run and job records", async () => {
  const { checkPush } = await import("./verified-push.mjs");
  const env = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main", GITHUB_RUN_ATTEMPT: "1",
    GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, EVENT_BEFORE: base, GH_TOKEN: "fixture" };
  const records = new Map([
    ["commits/" + sha + "/pulls", [pr]],
    ["actions/workflows/ci.yml/runs?event=pull_request&head_sha=" + head, { workflow_runs: [run] }],
    ["actions/runs/98/attempts/1/jobs?per_page=100", { jobs: [job] }],
  ]);
  const request = async url => {
    const key = url.slice(("https://api.github.com/repos/" + repo + "/").length);
    return { ok: records.has(key), json: () => records.get(key) };
  };
  assert.equal(await checkPush(env, () => [sha, base, tree].join("\n"), request), 98);
  assert.equal(await checkPush(env, () => [sha, base, head].join("\n"), request), null);
  assert.equal(await checkPush(env, () => [sha, base + " " + head, tree].join("\n"), request), 98);
  assert.equal(await checkPush(env, () => [sha, base + " " + sha, tree].join("\n"), request), null);
});
