#!/usr/bin/env node
// The parent-journey pilot (UNI-412): one Grade 4 parent journey in Chromium against a production build of this
// checkout, backed by a disposable synthetic database, Auth stand-in and mail sink on loopback.
//
//   node scripts/parent-journey/run.mjs build     next build with the fixture's public settings (offline fonts)
//   node scripts/parent-journey/run.mjs journey   fixture + seed + next start + browser journey, then stop everything
//   node scripts/parent-journey/run.mjs serve     fixture + seed + next start, until Ctrl-C (for looking around)
//
// Every phase prints "timing <phase> <ms>". On CI the timings also go to the job summary. Failure evidence (screens,
// diffs, the answer ledger and logs) goes to PARENT_JOURNEY_OUT (default .parent-journey/), which CI uploads on failure.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FIXTURE } from "./config.mjs";
import { startFixture } from "./fixture.mjs";
import { LIVE_RANGE } from "./plan.mjs";

const root = resolve(import.meta.dirname, "../..");
const out = resolve(root, process.env.PARENT_JOURNEY_OUT ?? ".parent-journey");
const mode = process.argv[2];
if (!["build", "journey", "serve"].includes(mode)) {
  console.error("usage: node scripts/parent-journey/run.mjs build|journey|serve");
  process.exit(2);
}

const timings = [];
function timing(phase, ms, note = "") {
  timings.push({ phase, ms, note });
  console.log(`timing ${phase} ${ms}${note ? ` (${note})` : ""}`);
}
function summary() {
  if (!process.env.GITHUB_STEP_SUMMARY || !timings.length) return;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n| ${mode} phase | ms | note |\n| --- | ---: | --- |\n`
    + timings.map(t => `| ${t.phase} | ${t.ms} | ${t.note} |`).join("\n") + "\n");
}

/** The app's settings: synthetic keys, loopback origins, the journey's flags. Nothing from the calling shell leaks in. */
export function appEnv(extra = {}) {
  return {
    PATH: process.env.PATH, HOME: process.env.HOME ?? tmpdir(), NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SITE_URL: FIXTURE.appOrigin,
    NEXT_PUBLIC_SUPABASE_URL: FIXTURE.gatewayOrigin, SUPABASE_URL: FIXTURE.gatewayOrigin,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: FIXTURE.publishableKey, SUPABASE_PUBLISHABLE_KEY: FIXTURE.publishableKey,
    SUPABASE_SECRET_KEY: FIXTURE.secretKey,
    NEXT_PUBLIC_BOOKING_URL: "", SIGNUP_PAUSE_FROM: "",
    ASSESSMENT_V2_ENABLED: "on", ASSESSMENT_V2_LIVE_LEVELS: LIVE_RANGE,
    REPORT_V2_ENABLED: "on", REPORT_V2_PUBLIC: "on", REPORT_V2_WORKBOOK_WAITLIST: "on",
    RESEND_API_KEY: FIXTURE.mailKey, EMAIL_FROM: FIXTURE.sender, SIGNUP_NOTIFY_EMAIL: FIXTURE.founder,
    ...extra,
  };
}

function build() {
  for (const dotenv of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    if (existsSync(join(root, dotenv))) throw Error(`Refusing to build with ${dotenv} present: it would override the fixture settings`);
  }
  const started = Date.now();
  // The repository's offline build: Google font CSS answered from src/ds/fonts, no type check (CI checks types).
  execFileSync(process.execPath, ["scripts/synthetic-build.mjs"], { cwd: root, stdio: "inherit", env: appEnv() });
  writeFileSync(join(root, ".next/parent-journey-build"), execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }));
  timing("build", Date.now() - started);
}

async function seed(run) {
  const started = Date.now();
  // Inside the checkout, so the bundle's package imports resolve from node_modules (as scripts/assessment-bars.mjs does).
  const cache = join(root, "node_modules/.cache/parent-journey");
  mkdirSync(cache, { recursive: true });
  const bundle = join(mkdtempSync(join(cache, "seed-")), "seed.mjs");
  const { build: esbuild } = await import("esbuild");
  await esbuild({ absWorkingDir: root, entryPoints: ["scripts/parent-journey/seed.ts"], outfile: bundle, bundle: true,
    platform: "node", target: "node22", format: "esm", packages: "external", alias: { "@": join(root, "src") }, logLevel: "warning" });
  execFileSync(process.execPath, ["--conditions=react-server", bundle, run], { cwd: root, stdio: "inherit",
    env: { ...process.env, ...appEnv(), PARENT_JOURNEY_PGHOST: process.env.PARENT_JOURNEY_PGHOST } });
  rmSync(join(bundle, ".."), { recursive: true, force: true });
  const { questions } = JSON.parse(readFileSync(join(run, "seed.json"), "utf8"));
  timing("seed", Date.now() - started, `${questions.length} questions`);
}

async function startApp(run, logs) {
  if (!existsSync(join(root, ".next/parent-journey-build"))) throw Error("Run the build phase first");
  const started = Date.now();
  const next = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1",
    "--port", String(FIXTURE.ports.app)], { cwd: root, stdio: ["ignore", "pipe", "pipe"],
    env: appEnv({ NODE_OPTIONS: `--require=${join(import.meta.dirname, "offline-fetch.cjs")}` }) });
  next.stdout.on("data", chunk => logs.push(String(chunk)));
  next.stderr.on("data", chunk => logs.push(String(chunk)));
  const stop = async () => {
    if (next.exitCode !== null) return;
    next.kill("SIGTERM");
    await Promise.race([once(next, "exit"), new Promise(r => setTimeout(r, 5000))]);
    if (next.exitCode === null) next.kill("SIGKILL");
  };
  const deadline = Date.now() + 30_000;
  try {
    for (;;) {
      if (next.exitCode !== null) throw Error(`next start exited with ${next.exitCode}`);
      try {
        if ((await fetch(`${FIXTURE.appOrigin}/start/test`, { redirect: "manual" })).status < 500) break;
      } catch { /* not listening yet */ }
      if (Date.now() > deadline) throw Error("next start did not answer within 30 s");
      await new Promise(r => setTimeout(r, 200));
    }
  } catch (error) {
    // A server that never became ready is stopped here: the caller has no stop function for it yet.
    await stop();
    throw error;
  }
  timing("app-start", Date.now() - started);
  return stop;
}

async function withStack(body) {
  const run = mkdtempSync(join(tmpdir(), "parent-journey-"));
  const logs = { postgrest: [], gateway: [], app: [], timing };
  let fixture = null;
  let stopApp = null;
  try {
    const started = Date.now();
    fixture = await startFixture(run, { root, logs });
    timing("fixture", Date.now() - started, "cluster, schema, PostgREST and gateway");
    await seed(run);
    stopApp = await startApp(run, logs.app);
    await body(run);
  } catch (error) {
    mkdirSync(out, { recursive: true });
    for (const [name, lines] of Object.entries(logs)) {
      if (Array.isArray(lines)) writeFileSync(join(out, `${name}.log`), lines.join("").slice(-200_000));
    }
    throw error;
  } finally {
    await stopApp?.();
    await fixture?.stop();
    rmSync(run, { recursive: true, force: true });
  }
}

try {
  if (mode === "build") build();
  else if (mode === "serve") {
    await withStack(async run => {
      console.log(`Serving ${FIXTURE.appOrigin} with run ${run}. Ctrl-C stops everything.`);
      await new Promise(resolve => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
    });
  } else {
    const { journey } = await import("./journey.mjs");
    await withStack(run => journey({ run, out, timing }));
  }
} catch (error) {
  console.error(`parent journey failed: ${error.stack ?? error.message}`);
  process.exitCode = 1;
} finally {
  summary();
}
