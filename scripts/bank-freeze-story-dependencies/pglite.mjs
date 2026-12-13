// UNI-404: 20261213130000_bank_freeze_story_dependencies on in-process PGlite (PostgreSQL 17). No hosted URL, password or
// key. It applies the bank migrations in order up to 20261207200000_bank_test_only_freeze, then the migration under test
// twice, and checks that it is additive: bank_freeze_level is exactly what it was, and bank_freeze_level_v2 has its
// security, search_path and grants. Then it runs, on the migrated database, the rolled-back probes of the code deployed
// before UNI-404 (bank_freeze_hosted.sql, bank_freeze_integrity_hosted.sql and bank_test_only_freeze_hosted.sql, which
// freeze through bank_freeze_level with every live item) and the probe of UNI-404
// (scripts/bank-freeze-story-dependencies/hosted.sql: both functions, both writes), and checks that no synthetic row is
// left. It is not a registered database test (scripts/database-tests.json): it needs the whole bank migration chain.
// PGLITE_MODULE=<path to @electric-sql/pglite/dist/index.js> node scripts/bank-freeze-story-dependencies/pglite.mjs
// UNI404_MIGRATION=<path> runs another version of the migration under test (to show what an earlier one broke).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.PGLITE_MODULE ?? ".referral-tools/node_modules/@electric-sql/pglite/dist/index.js";
const { PGlite } = await import(pathToFileURL(resolve(modulePath)).href);
const db = new PGlite();
const sql = (name) => readFileSync(`supabase/migrations/${name}`, "utf8");
const one = async (text, args = []) => (await db.query(text, args)).rows[0];

assert.equal((await one("show server_version_num")).server_version_num.slice(0, 2), "17", "Supabase uses PostgreSQL 17");
for (const role of ["anon", "authenticated", "service_role"]) await db.exec(`create role ${role}`);
// As on Supabase, the service role bypasses row level security (the integrity probe reads snapshot items as it).
await db.exec("alter role service_role bypassrls");

const CHAIN = [
  "20261127191913_bank_working_copy.sql",
  "20261127192640_bank_write_level_refusal.sql",
  "20261127195924_bank_working_copy_hardening.sql",
  "20261127202034_bank_child_version_trigger.sql",
  "20261127203021_bank_write_level_restore_flag.sql",
  "20261127205833_bank_freeze_snapshots.sql",
  "20261127224116_bank_freeze_review_repair.sql",
  "20261127231335_bank_freeze_integrity.sql",
  "20261127235009_bank_freeze_require_story_region.sql",
  "20261203120000_bank_freeze_ladder.sql",
  "20261203121000_bank_freeze_test_rows.sql",
  "20261203190000_calc_level_names.sql",
  "20261203211500_bank_freeze_hardening.sql",
  "20261203230000_bank_freeze_hardening_v2.sql",
  "20261203235000_bank_freeze_hardening_v3.sql",
  "20261204001500_bank_freeze_hardening_v4.sql",
  "20261204170500_bank_write_level_frozen_links_guard.sql",
  "20261205230126_bank_sheet_review.sql",
  "20261207200000_bank_test_only_freeze.sql",
];
// 20261203190000_calc_level_names goes on to the v2 books (workbooks, publish_v2_workbook), which the bank does not use.
// 20261205230126_bank_sheet_review ends with the bucket of its renders in Supabase Storage, which PGlite does not have.
const bankPart = (name) => (name.startsWith("20261203190000_") ? sql(name).split("alter table public.workbooks")[0]
  : name.startsWith("20261205230126_") ? sql(name).split("insert into storage.buckets")[0] : sql(name));
for (const name of CHAIN) {
  try {
    await db.exec(bankPart(name));
  } catch (error) {
    throw new Error(`${name}: ${error.message}`);
  }
}

const defOf = async (signature) => (await one(`select pg_get_functiondef('${signature}'::regprocedure) def`)).def;
const aclOf = async (signature) => (await one(`select proacl::text acl from pg_proc where oid = '${signature}'::regprocedure`)).acl;
const v1Before = { def: await defOf("public.bank_freeze_level(jsonb)"), acl: await aclOf("public.bank_freeze_level(jsonb)") };

// The migration under test, twice: it replays cleanly.
const migration = process.env.UNI404_MIGRATION ? readFileSync(process.env.UNI404_MIGRATION, "utf8") : sql("20261213130000_bank_freeze_story_dependencies.sql");
await db.exec(migration);
await db.exec(migration);

const results = {};
const check = (name, ok, detail = "") => {
  results[name] = ok ? "pass" : `fail:${detail}`;
};
check("migration_keeps_bank_freeze_level", (await defOf("public.bank_freeze_level(jsonb)")) === v1Before.def, "bank_freeze_level was redefined");
check("migration_keeps_bank_freeze_level_grants", (await aclOf("public.bank_freeze_level(jsonb)")) === v1Before.acl, "its grants changed");
const v2 = await one("select p.prosecdef, p.proconfig::text config, p.proacl::text acl from pg_proc p where p.proname = 'bank_freeze_level_v2' and p.pronamespace = 'public'::regnamespace");
check("v2_security_definer", v2?.prosecdef === true, JSON.stringify(v2));
check("v2_search_path", v2?.config === '{"search_path=\\"\\""}', v2?.config);
check("v2_grants_as_v1", v2?.acl === v1Before.acl, `${v2?.acl} vs ${v1Before.acl}`);

const UNI404_PROBE = "scripts/bank-freeze-story-dependencies/hosted.sql";

/** Runs a rolled-back probe and gives its steps: it always ends by raising `<marker> {"steps": ...}`. */
async function probe(file, marker) {
  let message = "";
  try {
    await db.exec(readFileSync(file.includes("/") ? file : `supabase/tests/${file}`, "utf8"));
  } catch (error) {
    message = error.message;
  }
  const at = message.indexOf(`${marker} `);
  if (at < 0) return { [`${file}`]: `fail:no result: ${message.slice(0, 500)}` };
  const { steps } = JSON.parse(message.slice(at + marker.length + 1));
  return Object.fromEntries(Object.entries(steps).map(([step, outcome]) => [`${file} ${step}`, outcome]));
}

// The code deployed before UNI-404, on the migrated database, and then UNI-404 itself.
Object.assign(results, await probe("bank_freeze_hosted.sql", "UNI242_PROBE"));
Object.assign(results, await probe("bank_freeze_integrity_hosted.sql", "UNI242_INTEGRITY_PROBE"));
Object.assign(results, await probe("bank_test_only_freeze_hosted.sql", "UNI330_PROBE"));
Object.assign(results, await probe(UNI404_PROBE, "UNI404_PROBE"));

for (const [step, outcome] of Object.entries(results)) console.log(outcome === "pass" ? "PASS" : "FAIL", step, outcome === "pass" ? "" : outcome);
const left = await one(`select (select count(*) from public.bank_levels where id like 'synth-test-probe%')::int
  + (select count(*) from public.bank_snapshots where level_id like 'synth-test-probe%')::int
  + (select count(*) from public.bank_reviews where level_id like 'synth-test-probe%')::int as n`);
assert.equal(left.n, 0, "the probes leave no row");
const failed = Object.entries(results).filter(([, outcome]) => outcome !== "pass");
assert.equal(results[`${UNI404_PROBE} 10_v1_freeze`], "pass", "the probe of UNI-404 ran to its end");
assert.deepEqual(failed, [], "every step passes");
console.log(`bank_freeze_story_dependencies: ${Object.keys(results).length} checks pass on PostgreSQL 17; no row left`);
