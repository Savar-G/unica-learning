// UNI-330: the test-only bank freeze (20261207200000_bank_test_only_freeze) on in-process PGlite (PostgreSQL 17). No
// hosted URL, password or key. It applies the bank migrations in order (working copy, freeze, ladder, test rows, level
// names, the four freeze hardenings, the frozen-links guard and the bank part of the sheet review), then the migration
// under test whole, then 20261213193612_bank_freeze_story_dependencies (UNI-404 adds bank_freeze_level_v2 and leaves
// bank_freeze_level as it is, so this probe's full freeze through bank_freeze_level, every live item in it, still
// passes), then runs
// supabase/tests/bank_test_only_freeze_hosted.sql, the rolled-back probe that the coordinator also runs on the hosted
// database, and checks that every step passed and that no synthetic row is left.
// PGLITE_MODULE=<path to @electric-sql/pglite/dist/index.js> node supabase/tests/bank_test_only_freeze.mjs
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

// The migration under test, whole, twice: it is additive and replays cleanly.
await db.exec(sql("20261207200000_bank_test_only_freeze.sql"));
await db.exec(sql("20261207200000_bank_test_only_freeze.sql"));
// UNI-404 adds bank_freeze_level_v2 and does not touch bank_freeze_level; it too replays.
await db.exec(sql("20261213193612_bank_freeze_story_dependencies.sql"));
await db.exec(sql("20261213193612_bank_freeze_story_dependencies.sql"));
const def = (await one("select pg_get_functiondef('public.bank_freeze_level(jsonb)'::regprocedure) def")).def;
assert.match(def, /SECURITY DEFINER/);
assert.match(def, /SET search_path TO ''/);

const probe = readFileSync("supabase/tests/bank_test_only_freeze_hosted.sql", "utf8");
let message = "";
try {
  await db.exec(probe);
} catch (error) {
  message = error.message;
}
const at = message.indexOf("UNI330_PROBE ");
assert.ok(at >= 0, `the probe ends with its results: ${message}`);
const { steps } = JSON.parse(message.slice(at + "UNI330_PROBE ".length));
for (const [step, outcome] of Object.entries(steps)) console.log(outcome === "pass" ? "PASS" : "FAIL", step, outcome === "pass" ? "" : outcome);
assert.equal(Object.keys(steps).length, 17, "every step ran");
assert.ok(Object.values(steps).every((outcome) => outcome === "pass"), "every step passes");
const left = await one("select (select count(*) from public.bank_levels where id like 'synth-test-probe330%')::int + (select count(*) from public.bank_snapshots where level_id like 'synth-test-probe330%')::int + (select count(*) from public.bank_reviews where level_id like 'synth-test-probe330%')::int as n");
assert.equal(left.n, 0, "the probe leaves no row");
console.log("bank_test_only_freeze: all steps pass on PostgreSQL 17; no row left");
