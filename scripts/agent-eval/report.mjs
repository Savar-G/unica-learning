import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { HOME } from "./sandbox.mjs";

const percent = value => `${Math.round(value * 100)}%`;
const mean = values => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

export function summarize(dir) {
  const run = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
  const usable = run.results.filter(result => !result.infrastructure);
  const cases = Object.fromEntries([...new Set(usable.map(result => result.case))].sort().map(id => {
    const rows = usable.filter(result => result.case === id);
    const failed = {};
    for (const check of rows.flatMap(row => row.checks)) if (!check.pass) failed[check.name] = (failed[check.name] ?? 0) + 1;
    return [id, { n: rows.length, passed: rows.filter(row => row.pass).length, score: mean(rows.map(row => row.score)), calls: median(rows.map(row => row.calls)), seconds: median(rows.map(row => row.seconds)), failed }];
  }));
  const list = Object.values(cases);
  return { ...run, cases, skipped: run.results.length - usable.length, passRate: mean(list.map(entry => entry.passed / entry.n)), score: mean(list.map(entry => entry.score)) };
}

export function printReport(dirs) {
  const runs = dirs.map(summarize);
  const ids = [...new Set(runs.flatMap(run => Object.keys(run.cases)))].sort();
  console.log(`\n${"case".padEnd(28)}${runs.map(run => run.name.slice(0, 22).padEnd(24)).join("")}${runs.length === 1 ? "failed checks" : ""}`);
  for (const id of ids) {
    const cells = runs.map(run => { const entry = run.cases[id]; return (entry ? `${entry.passed}/${entry.n}  ${entry.calls} calls ${entry.seconds}s` : "-").padEnd(24); });
    const failed = runs.length === 1 ? Object.entries(runs[0].cases[id].failed).map(([name, count]) => `${name} x${count}`).join(", ") : "";
    console.log(`${id.padEnd(28)}${cells.join("")}${failed}`);
  }
  console.log(`${"Pass rate (mean of cases)".padEnd(28)}${runs.map(run => percent(run.passRate).padEnd(24)).join("")}`);
  console.log(`${"Checks passed".padEnd(28)}${runs.map(run => percent(run.score).padEnd(24)).join("")}`);
  for (const run of runs) if (run.skipped) console.log(`${run.name}: ${run.skipped} runs left out because the sandbox or Claude Code failed, not the agent.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) printReport(process.argv.slice(2).map(name => join(HOME, "results", name)));
