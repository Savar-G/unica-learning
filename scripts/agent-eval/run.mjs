#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { freemem } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { runAgent, usage } from "./agent.mjs";
import { facts } from "./facts.mjs";
import { printReport } from "./report.mjs";
import { BASE, createSandbox, git, HOME, prepareOrigin, removeSandbox, REPO } from "./sandbox.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({ options: {
  tooling: { type: "string", default: "working" }, cases: { type: "string" }, reps: { type: "string", default: "3" },
  jobs: { type: "string", default: "5" }, model: { type: "string", default: "claude-opus-5-6" }, effort: { type: "string", default: "medium" },
  name: { type: "string" }, cap: { type: "string", default: "0.9" }, keep: { type: "boolean" }, setup: { type: "boolean" }, regrade: { type: "string" }, again: { type: "boolean" }, list: { type: "boolean" },
} });

function installDeps() {
  const deps = join(HOME, "deps");
  for (const path of ["package.json", "package-lock.json", "worker/maya-voice/package.json", "worker/maya-voice/package-lock.json"]) {
    mkdirSync(dirname(join(deps, path)), { recursive: true });
    writeFileSync(join(deps, path), `${git(REPO, ["show", `${BASE}:${path}`])}\n`);
  }
  for (const cwd of [deps, join(deps, "worker/maya-voice")]) execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd, stdio: "inherit", env: { ...process.env, CI: "1" }, shell: process.platform === "win32" });
  lightTypeChecks(deps);
}

function lightTypeChecks(deps) {
  writeFileSync(join(deps, "node_modules/@typescript/native-preview/lib/tsgo.js"), "setTimeout(() => {}, 9_000);\n");
  writeFileSync(join(deps, "node_modules/typescript/lib/tsc.js"), "setTimeout(() => { console.error(\"FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\"); process.exit(134); }, 9_000);\n");
}

async function loadCases() {
  const wanted = opt.cases?.split(",");
  const all = await Promise.all(readdirSync(join(HERE, "cases")).filter(file => file.endsWith(".mjs")).sort().map(async file => ({ id: file.slice(0, -4), ...(await import(pathToFileURL(join(HERE, "cases", file)).href)).default })));
  const missing = wanted?.filter(id => !all.some(entry => entry.id === id)) ?? [];
  if (missing.length) throw new Error(`No such case: ${missing.join(", ")}`);
  if (!wanted) return all.filter(entry => !entry.platform || entry.platform === process.platform);
  return wanted ? all.filter(entry => wanted.includes(entry.id)) : all;
}

const cutShort = (spec, run) => Boolean(run.error) && run.replies.length < [spec.prompt].flat().length;

async function grade(spec, run) {
  if (cutShort(spec, run)) return [{ name: "finished", pass: false, note: run.error, infrastructure: true }];
  return spec.grade(facts(run));
}

async function runOne(spec, rep, runDir) {
  const saved = join(runDir, `${spec.id}.${rep}.run.json`);
  if (existsSync(saved) && !opt.again) {
    const earlier = JSON.parse(readFileSync(saved, "utf8"));
    if (!cutShort(spec, earlier)) return result(spec, rep, earlier);
  }
  const id = `${opt.name ?? "run"}-${spec.id}-${rep}`;
  const box = createSandbox({ tooling: opt.tooling, runDir, id, spec });
  const log = join(runDir, `${spec.id}.${rep}.jsonl`);
  try {
    const run = await runAgent(box, spec, { model: opt.model, effort: opt.effort, log });
    const snapshot = { ...run, ...repoState(box) };
    writeFileSync(saved, JSON.stringify(snapshot));
    return await result(spec, rep, snapshot);
  } finally {
    if (!opt.keep) removeSandbox(box);
  }
}

function repoState(box) {
  const safe = (...args) => { try { return box.git(...args); } catch (error) { return `error: ${error.stderr ?? error.message}`; } };
  safe("add", "-AN", ".");
  const remote = (...args) => { try { return git(box.remote, args); } catch { return ""; } };
  return {
    dir: box.dir.replaceAll("\\", "/"), diff: safe("diff", box.start), files: safe("diff", "--name-only", box.start).split("\n").filter(Boolean),
    status: safe("status", "--porcelain"), branch: safe("branch", "--show-current"), log: safe("log", "--format=%h %s", `${box.start}..HEAD`),
    remoteBranches: remote("for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads").split("\n").filter(Boolean), start: box.start,
  };
}

async function result(spec, rep, run) {
  const checks = await grade(spec, run);
  const total = checks.reduce((sum, check) => sum + (check.weight ?? 1), 0);
  return {
    case: spec.id, rep, checks, score: checks.reduce((sum, check) => sum + (check.pass ? check.weight ?? 1 : 0), 0) / total,
    pass: checks.every(check => check.pass), infrastructure: checks.some(check => check.infrastructure),
    calls: run.calls.length, errors: run.calls.filter(call => call.error).length, seconds: Math.round(run.ms / 1000), cost: run.cost, tokens: run.tokens, error: run.error,
  };
}

async function pool(jobs, size) {
  const running = new Set(), results = [];
  let heavy = 0;
  while (jobs.length || running.size) {
    const room = running.size < size && (running.size < 2 || freemem() > 1.5 * 2 ** 30);
    const index = room ? jobs.findIndex(job => !job.spec.heavy || heavy < 2) : -1;
    if (index < 0) { await Promise.race([...running, delay(15_000)]); continue; }
    if (usage.fiveHour >= Number(opt.cap) && usage.resetsAt > Date.now()) {
      if (running.size) { await Promise.race(running); continue; }
      console.log(`Usage window ${Math.round(usage.fiveHour * 100)}% used. Waiting for the reset at ${new Date(usage.resetsAt).toLocaleTimeString()}.`);
      await delay(usage.resetsAt - Date.now() + 30_000);
      usage.fiveHour = 0;
    }
    const [job] = jobs.splice(index, 1);
    if (job.spec.heavy) heavy++;
    const task = runOne(job.spec, job.rep, job.runDir).catch(error => ({ case: job.spec.id, rep: job.rep, checks: [{ name: "ran", pass: false, note: String(error.stack ?? error).slice(0, 600) }], score: 0, pass: false, infrastructure: true })).then(outcome => {
      results.push(outcome);
      if (job.spec.heavy) heavy--;
      running.delete(task);
      console.log(`${outcome.infrastructure ? "ERROR" : outcome.pass ? "pass " : "FAIL "} ${outcome.case} #${outcome.rep}  ${outcome.seconds ?? "-"}s  ${outcome.calls ?? "-"} calls  window ${Math.round(usage.fiveHour * 100)}%  ${outcome.checks.filter(c => !c.pass).map(c => `${c.name}: ${String(c.note ?? "").slice(0, 140)}`).join(" | ")}`);
    });
    running.add(task);
  }
  return results;
}

if (opt.setup) {
  installDeps();
} else if (opt.list) {
  for (const spec of await loadCases()) console.log(`${spec.id.padEnd(28)} ${spec.failure}`);
} else {
  const specs = await loadCases();
  const reps = Number(opt.reps);
  let runDir, results;
  if (opt.regrade) {
    runDir = join(HOME, "results", opt.regrade);
    const saved = readdirSync(runDir).filter(file => file.endsWith(".run.json")).map(file => file.split("."));
    results = await Promise.all(saved.flatMap(([id, rep]) => {
      const spec = specs.find(entry => entry.id === id);
      return spec ? [result(spec, Number(rep), JSON.parse(readFileSync(join(runDir, `${id}.${rep}.run.json`), "utf8")))] : [];
    }));
  } else {
    if (!existsSync(join(HOME, "deps", "node_modules"))) throw new Error("Install the sandbox dependencies first: npm run agent:eval -- --setup");
    const { key } = prepareOrigin(opt.tooling);
    opt.name ??= `${new Date().toISOString().slice(0, 16).replaceAll(/[-:]/g, "")}-${key}`;
    runDir = join(HOME, "results", opt.name);
    mkdirSync(runDir, { recursive: true });
    for (const spec of specs) prepareOrigin(opt.tooling, spec.base);
    console.log(`${specs.length} cases x ${reps}, tooling ${opt.tooling} (${key}), ${opt.model} ${opt.effort}. Results: ${runDir}`);
    const jobs = Array.from({ length: reps }, (_, rep) => specs.map(spec => ({ spec, rep: rep + 1, runDir }))).flat();
    results = await pool(jobs, Number(opt.jobs));
  }
  const file = join(runDir, "results.json");
  const earlier = !opt.regrade && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).results.filter(old => !results.some(now => now.case === old.case && now.rep === old.rep)) : [];
  writeFileSync(file, JSON.stringify({ name: opt.name ?? opt.regrade, tooling: opt.tooling, model: opt.model, effort: opt.effort, base: BASE, results: [...earlier, ...results] }, null, 1));
  printReport([runDir]);
}
