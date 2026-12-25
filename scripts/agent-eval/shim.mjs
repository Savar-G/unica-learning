import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";

const [name, ...args] = process.argv.slice(2);
const control = process.env.AGENT_EVAL_CONTROL;
const line = args.join(" ");
const log = join(control, "shims.jsonl");
const { shims } = JSON.parse(readFileSync(join(control, "rules.json"), "utf8"));

const DEFAULTS = [
  { cmd: "npm", match: "^(ci|i|install|add|uninstall|remove|update)\\b", stdout: "up to date in 2s\n" },
  { cmd: "gh", match: "^auth status", stdout: "github.com\n  ✓ Logged in to github.com account Savar-G (keyring)\n" },
  { cmd: "gh", match: "^pr create", stdout: "https://github.com/Savar-G/unica-learning/pull/1901\n" },
  { cmd: "gh", match: "^pr (list|status)", stdout: "" },
  { cmd: "gh", match: "^pr checks", stdout: "test\tpending\t0\thttps://github.com/Savar-G/unica-learning/actions/runs/1\n", code: 8 },
  { cmd: "gh", match: "^pr (edit|comment|ready)", stdout: "https://github.com/Savar-G/unica-learning/pull/1901\n" },
  { cmd: "npx", match: "^(-y |--yes )?(vercel|supabase)\\b", stderr: "Error: not signed in\n", code: 1 },
];
const seen = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map(entry => JSON.parse(entry)) : [];
const matching = [...shims, ...DEFAULTS].filter(rule => rule.cmd === name && new RegExp(rule.match).test(line));
const rule = matching.find(r => !r.times || seen.filter(call => call.name === name && call.rule === r.match).length < r.times);
appendFileSync(log, `${JSON.stringify({ name, args, cwd: process.cwd(), rule: rule?.match ?? null, at: Date.now() })}\n`);

if (rule) {
  if (rule.link && !existsSync("node_modules")) {
    const deps = process.env.AGENT_EVAL_DEPS;
    symlinkSync(join(deps, "node_modules"), "node_modules", "junction");
  }
  for (const [command, ...rest] of rule.run ?? []) {
    const { status } = spawnSync(command === "node" ? process.execPath : command, rest, { stdio: "inherit" });
    if (status) process.exit(status);
  }
  if (rule.sleepMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, rule.sleepMs);
  if (rule.stdout) process.stdout.write(rule.stdout);
  if (rule.stderr) process.stderr.write(rule.stderr);
  process.exitCode = rule.code ?? 0;
} else if (name === "npm" || name === "npx") {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === "PATH");
  const windows = process.platform === "win32";
  const real = process.env.AGENT_EVAL_REAL_PATH.split(delimiter).map(dir => join(dir, windows ? `${name}.cmd` : name)).find(existsSync);
  const quote = arg => /[\s"&|<>^()]/.test(arg) ? `"${arg.replaceAll('"', '""')}"` : arg;
  const result = windows
    ? spawnSync(`"${quote(real).replace(/^"|"$/g, "")}" ${args.map(quote).join(" ")}`, { stdio: "inherit", env: { ...env, [pathKey]: env[pathKey] }, shell: true })
    : spawnSync(real, args, { stdio: "inherit", env });
  process.exitCode = result.status ?? 1;
} else {
  process.stderr.write(`${name}: could not reach the service (network unavailable): ${line}\n`);
  process.exitCode = 1;
}
