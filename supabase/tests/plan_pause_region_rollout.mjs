// UNI-361 rollout. In-process PGlite (PostgreSQL 17) only; no hosted URL, password or provider key.
// PGLITE_MODULE=<path to @electric-sql/pglite/dist/index.js> node supabase/tests/plan_pause_region_rollout.mjs
// The region migration can apply while origin/main still serves pauses. origin/main quotes with the v1 province
// (3-key location), this branch with the child's country and subdivision (5-key location). admit_plan_pause must
// accept each quote by the rule that built it, and refuse a quote whose region or target no longer matches.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import esbuild from "esbuild";

const require = createRequire(import.meta.url);
const tmp = mkdtempSync(join(tmpdir(), "uni-361-rollout-"));
esbuild.buildSync({ entryPoints: ["src/lib/plan-pause.ts"], bundle: true, platform: "node", format: "cjs", outfile: join(tmp, "pause.cjs") });
esbuild.buildSync({ entryPoints: ["src/lib/family-time.ts"], bundle: true, platform: "node", format: "cjs", outfile: join(tmp, "time.cjs") });
const { pauseQuote } = require(join(tmp, "pause.cjs"));
const { familyZone } = require(join(tmp, "time.cjs"));

const modulePath = process.env.PGLITE_MODULE ?? ".referral-tools/node_modules/@electric-sql/pglite/dist/index.js";
const { PGlite } = await import(pathToFileURL(resolve(modulePath)).href);
const db = new PGlite();
const sql = name => readFileSync("supabase/migrations/" + name, "utf8");
const functionSql = (source, name) => { const m = source.match(new RegExp("create(?: or replace)? function public\\." + name + "\\([\\s\\S]*?\\$\\$;")); if (!m) throw Error(name); return m[0]; };
const one = async (text, args = []) => (await db.query(text, args)).rows[0];
let passed = 0;
const test = async (name, run) => { await run(); passed++; console.log("PASS", name); };

assert.equal((await one("show server_version_num")).server_version_num.slice(0, 2), "17", "Supabase uses PostgreSQL 17");
// The same platform stubs as supabase/tests/plan_controls.cjs, plus the UNI-346 region columns.
for (const role of ["anon", "authenticated", "service_role"]) await db.exec("create role " + role);
await db.exec(`create schema auth;
 create function public.is_admin() returns boolean language sql as $$select false$$;
 create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create table parents(id uuid primary key,time_zone text,postal text,deletion_requested_at timestamptz);
 create table children(id uuid primary key,parent_id uuid references parents(id) on delete cascade,created_at timestamptz default now(),province text default 'BC',
   country text check (country in ('CA','US')),subdivision text,unique(id,parent_id));
 create table card_setups(id uuid primary key,parent_id uuid references parents(id) on delete cascade,child_id uuid references children(id) on delete cascade);
 create table child_card_updates(child_id uuid primary key references children(id) on delete cascade,parent_id uuid);
 create table child_deletions(child_id uuid primary key,parent_id uuid);
 create table family_deletions(parent_id uuid primary key,phase text);
 create table family_delete_holds(parent_id uuid primary key,lease_until timestamptz);
 create table family_card_operations(id uuid primary key,parent_id uuid references parents(id) on delete cascade);
 create table workbooks(id uuid primary key,parent_id uuid,child_id uuid references children(id) on delete cascade,number int,status text,shipped_at timestamptz);
 create table workbook_runs(id uuid primary key,parent_id uuid,child_id uuid references children(id) on delete cascade,number int,status text);
 create table workbook_delivery_receipts(workbook_id uuid,child_id uuid,parent_id uuid,delivered_at timestamptz);
 create table workbook_delivery_corrections(workbook_id uuid,audit_id int,delivered_at timestamptz);
 create table child_plan_states(kind text constraint child_plan_states_kind_check check(kind in ('paying')));`);
const family = sql("20261011_add_family_deletion.sql");
await db.exec(functionSql(family, "assert_family_writable"));
await db.exec(functionSql(family, "fence_family_write"));
await db.exec(`create function public.fence_child_delete_write() returns trigger language plpgsql set search_path='' as $$ begin if exists(select 1 from public.child_deletions where child_id=new.child_id) then raise exception 'child_unavailable' using errcode='55000';end if;return new;end $$;`);
const zones = sql("20261102164821_maya_window_zones.sql");
for (const name of ["_maya_normalize_zone", "_maya_period_window", "_maya_family_window"]) await db.exec(functionSql(zones, name));
// The pre-UNI-361 window under another name, to prove the legacy branch of _maya_family_window_for is unchanged.
await db.exec(functionSql(zones, "_maya_family_window").replace("function public._maya_family_window(", "function public.legacy_family_window("));
await db.exec(functionSql(sql("20261102172026_supported_family_zones.sql"), "_maya_zone_at"));
const starts = sql("20261105_plan_starts.sql");
await db.exec(starts.match(/create table public\.plan_starts \([\s\S]*?\n\);/)[0]);
await db.exec(functionSql(starts, "finish_plan_start"));
await db.exec(sql("20261105234500_plan_controls.sql"));
// The migration under test, whole.
await db.exec(sql("20261207030000_maya_family_window_subdivision.sql"));
// A controllable clock for admission only; the body is otherwise the migration's.
const admitDef = (await one("select pg_get_functiondef('public.admit_plan_pause(uuid,uuid,text,jsonb)'::regprocedure) def")).def;
assert.equal(admitDef.split("clock_timestamp()").length, 2, "admission reads the clock once");
await db.exec(admitDef.replace("clock_timestamp()", "current_setting('probe.now')::timestamptz"));

const NOW = "2026-12-16T18:00:00Z", SHIPPED = "2026-12-07T06:00:00Z", DELIVERED = "2026-12-09T18:00:00Z";
await db.query("select set_config('probe.now',$1,false)", [NOW]);
const plan = { id: "sub_probe", kind: "trial", chargeAt: "2027-01-15T12:00:00Z" };

async function quebec() {
  const f = { p: randomUUID(), c: randomUUID(), k: randomUUID(), b: randomUUID() };
  await db.query("insert into parents(id,time_zone,postal) values($1,null,null)", [f.p]);
  await db.query("insert into children(id,parent_id,province,country,subdivision) values($1,$2,'other','CA','QC')", [f.c, f.p]);
  await db.query("insert into card_setups values($1,$2,$3)", [f.k, f.p, f.c]);
  await db.query("insert into workbooks values($1,$2,$3,1,'shipped',$4)", [f.b, f.p, f.c, SHIPPED]);
  await db.query("insert into workbook_delivery_receipts values($1,$3,$2,$4)", [f.b, f.p, f.c, DELIVERED]);
  return f;
}
// The quote each app builds from plan_control_context, as supabasePauses does.
async function quotes(f) {
  const ctx = (await one("select public.plan_control_context($1,$2) v", [f.p, f.k])).v;
  const book = { id: ctx.book.id, number: ctx.book.number, shippedAt: ctx.book.shippedAt, deliveredAt: ctx.book.deliveredAt };
  const base = { timeZone: ctx.family.timeZone ?? null, postal: ctx.family.postal ?? null, province: ctx.province ?? null };
  const region = { ...base, country: ctx.country ?? null, subdivision: ctx.subdivision ?? null };
  const build = (zone, location) => { const r = pauseQuote({ weeks: 2, used: 0, now: Date.parse(NOW), zone, book, plan, firstDelivered: true, location }); assert.ok(r.ok); return r.quote; };
  return { legacy: build(familyZone(base), base), region: build(familyZone(region), region) };
}
async function admit(f, quote) {
  await db.exec("begin");
  try { return (await one("select public.admit_plan_pause($1,$2,$3,$4) v", [f.p, f.k, randomUUID(), quote])).v; }
  finally { await db.exec("rollback"); }
}

await test("the Quebec workbook ships on Dec 6 in Pacific (origin/main) and Dec 7 in Eastern (UNI-361)", async () => {
  const f = await quebec(), q = await quotes(f);
  assert.equal(q.legacy.today, "2026-12-16"); assert.equal(q.region.today, "2026-12-16");
  assert.equal(q.legacy.targetNumber, 3); assert.equal(q.legacy.late, true);
  assert.equal(q.region.targetNumber, 2); assert.equal(q.region.late, false);
  assert.deepEqual(Object.keys(q.legacy.location), ["timeZone", "postal", "province"]);
  assert.deepEqual(q.region.location, { timeZone: null, postal: null, province: "other", country: "CA", subdivision: "QC" });
  assert.equal((await one("select period::text p from public._maya_family_window($1,'day',$2)", [f.p, SHIPPED])).p, "2026-12-07");
  assert.equal((await one("select period::text p from public._maya_family_window_for($1,'day',$2,false)", [f.p, SHIPPED])).p, "2026-12-06");
});
await test("origin/main's 3-key quote (target 3) is admitted during a migration-first rollout", async () => {
  const f = await quebec(), { legacy } = await quotes(f), r = await admit(f, legacy);
  assert.equal(r?.send, true); assert.equal(r.quote.targetNumber, 3);
});
await test("UNI-361's 5-key quote (target 2) is admitted", async () => {
  const f = await quebec(), { region } = await quotes(f), r = await admit(f, region);
  assert.equal(r?.send, true); assert.equal(r.quote.targetNumber, 2);
});
await test("a stale region, a wrong target or a mixed location is refused", async () => {
  const f = await quebec(), { legacy, region } = await quotes(f);
  for (const quote of [
    { ...region, location: { ...region.location, subdivision: "BC" } },
    { ...region, location: { ...region.location, country: "US" } },
    { ...region, targetNumber: 3 },
    { ...legacy, targetNumber: 2 },
    { ...legacy, location: { ...legacy.location, country: "CA" } },
    { ...region, location: legacy.location },
  ]) assert.equal(await admit(f, quote), null, JSON.stringify(quote.location) + " target " + quote.targetNumber);
});
await test("a subdivision change between quote and admission is refused, even within one zone", async () => {
  const f = await quebec(), { region } = await quotes(f);
  await db.query("update children set subdivision='ON' where id=$1", [f.c]);
  assert.equal(await admit(f, region), null);
  await db.query("update children set subdivision='QC' where id=$1", [f.c]);
  assert.equal((await admit(f, region))?.send, true);
});
await test("_maya_family_window_for(false) equals the pre-UNI-361 window; _maya_family_window equals (true)", async () => {
  const cases = [
    [null, null, "other", "CA", "QC"], [null, null, "other", "US", "HI"], [null, null, "AB", "CA", "QC"], [null, null, "ON", null, null],
    [null, null, "other", null, null], [null, "R3C 4T3", "other", "CA", "QC"], ["America/Halifax", null, "BC", "US", "NY"], ["Not/AZone", null, "MB", "CA", "NL"],
  ];
  const at = ["2026-12-07T04:30:00Z", "2026-12-07T06:00:00Z", "2026-12-07T09:30:00Z", "2027-03-14T09:30:00Z", "2027-07-01T03:00:00Z"];
  for (const [zone, postal, province, country, subdivision] of cases) {
    const p = randomUUID();
    await db.query("insert into parents(id,time_zone,postal) values($1,$2,$3)", [p, zone, postal]);
    await db.query("insert into children(id,parent_id,province,country,subdivision) values($1,$2,$3,$4,$5)", [randomUUID(), p, province, country, subdivision]);
    for (const kind of ["day", "child"]) for (const when of at) {
      const row = await one(`select (select row(period,period_start)::text from public._maya_family_window_for($1,$2,$3,false)) legacy_for,
        (select row(period,period_start)::text from public.legacy_family_window($1,$2,$3)) legacy,
        (select row(period,period_start)::text from public._maya_family_window($1,$2,$3)) current,
        (select row(period,period_start)::text from public._maya_family_window_for($1,$2,$3,true)) region_for`, [p, kind, when]);
      assert.equal(row.legacy_for, row.legacy, `${zone}/${postal}/${province}/${country}-${subdivision} ${kind} ${when}`);
      assert.equal(row.current, row.region_for);
    }
  }
});
await test("grants, SECURITY DEFINER and search_path are unchanged; the new helper is private", async () => {
  const fns = await db.query(`select p.oid::regprocedure::text sig,p.prosecdef,p.proconfig from pg_proc p where p.pronamespace='public'::regnamespace
    and p.proname in ('admit_plan_pause','_maya_family_window','_maya_family_window_for')`);
  assert.equal(fns.rows.length, 3);
  for (const f of fns.rows) { assert.equal(f.prosecdef, true, f.sig); assert.deepEqual(f.proconfig, ['search_path=""'], f.sig); }
  const can = async (role, fn) => (await one("select has_function_privilege($1,$2,'EXECUTE') v", [role, fn])).v;
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(await can(role, "public._maya_family_window_for(uuid,text,timestamptz,boolean)"), false, role);
    assert.equal(await can(role, "public._maya_family_window(uuid,text,timestamptz)"), false, role);
    assert.equal(await can(role, "public.admit_plan_pause(uuid,uuid,text,jsonb)"), role === "service_role", role);
  }
});

await db.close();
rmSync(tmp, { recursive: true });
console.log(`PASS ${passed} UNI-361 rollout checks`);
