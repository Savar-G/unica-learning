// Starts the disposable backend: PostgreSQL 17 with every migration, PostgREST, and the Auth/mail gateway.
// Locally it makes its own socket-only cluster with PG_BIN. On CI it uses the job's PostgreSQL 17 service
// (PARENT_JOURNEY_PGHOST=127.0.0.1). All processes listen on loopback and stop with the returned stop().
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE, pgConfig } from "./config.mjs";
import { applySchema } from "./schema.mjs";

const here = import.meta.dirname;

async function waitFor(url, child, label, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw Error(`${label} exited with ${child.exitCode}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch { /* not listening yet */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw Error(`${label} did not start within ${ms} ms`);
}

function background(command, args, log, env = {}) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
  child.stdout.on("data", chunk => log.push(String(chunk)));
  child.stderr.on("data", chunk => log.push(String(chunk)));
  return child;
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 3000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

export async function startFixture(run, { root, logs }) {
  const stops = [];
  const stop = async () => { for (const fn of stops.reverse()) await fn().catch(() => {}); };
  try {
    const external = Boolean(process.env.PARENT_JOURNEY_PGHOST);
    const pgBin = process.env.PG_BIN ?? (external ? "" : execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim());
    const psql = pgBin ? join(pgBin, "psql") : "psql";
    let connection;
    if (external) {
      connection = ["-h", pgConfig().host, "-p", "5432", "-U", "postgres"];
    } else {
      const data = join(run, "pg");
      execFileSync(join(pgBin, "initdb"), ["-D", data, "-U", "postgres", "-A", "trust", "--no-locale", "-E", "UTF8"], { stdio: "ignore" });
      execFileSync(join(pgBin, "pg_ctl"), ["-D", data, "-l", join(run, "postgres.log"), "-w", "-t", "15", "-o",
        `-k ${run} -p 5432 -c listen_addresses='' -c fsync=off -c full_page_writes=off -c synchronous_commit=off`, "start"], { stdio: "ignore" });
      stops.push(async () => execFileSync(join(pgBin, "pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "ignore" }));
      process.env.PARENT_JOURNEY_PGHOST = run;
      connection = ["-h", run, "-p", "5432", "-U", "postgres"];
    }
    const started = Date.now();
    const applied = applySchema({ root, bootstrap: join(here, "bootstrap.sql"), scratch: run, psql, connection });
    logs.timing("schema", Date.now() - started, `${applied} migrations`);

    const pgHost = process.env.PARENT_JOURNEY_PGHOST;
    const uri = pgHost.startsWith("/")
      ? `postgresql://fixture_gateway@/postgres?host=${encodeURIComponent(pgHost)}&port=5432`
      : `postgresql://fixture_gateway@${pgHost}:5432/postgres`;
    writeFileSync(join(run, "postgrest.conf"), [
      `db-uri = "${uri}"`, `db-schemas = "public"`, `db-anon-role = "anon"`, `jwt-secret = "${FIXTURE.jwtSecret}"`,
      `server-host = "127.0.0.1"`, `server-port = ${FIXTURE.ports.postgrest}`, `db-pool = 8`, "",
    ].join("\n"));
    const postgrest = background(process.env.POSTGREST_BIN ?? "postgrest", [join(run, "postgrest.conf")], logs.postgrest);
    stops.push(() => stopChild(postgrest));
    const gateway = background(process.execPath, [join(here, "gateway.mjs"), run], logs.gateway);
    stops.push(() => stopChild(gateway));
    await waitFor(`http://127.0.0.1:${FIXTURE.ports.postgrest}/`, postgrest, "PostgREST");
    await waitFor(`${FIXTURE.gatewayOrigin}/fixture/health`, gateway, "fixture gateway");
    return { stop, psql, connection };
  } catch (error) {
    await stop();
    throw error;
  }
}
