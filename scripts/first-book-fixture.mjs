import assert from "node:assert/strict";

// Minimal surrounding tables for the family decision. Install the real allocation,
// retirement lock, family predicate and private publisher functions in dependency order.
// The older history is not a bootstrap script (supabase/migrations/README.md).
export async function installFirstBook(db, migration) {
  await db.query(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create table public.parents (id uuid primary key references auth.users, name text, email text, postal text);
    create table public.children (id uuid primary key, parent_id uuid references parents, first_name text,
      grade int, province text, unique(id, parent_id));
    create table public.test_accounts (parent_id uuid primary key references parents, marked_by uuid);
    create table public.workbook_v2_families (parent_id uuid primary key references parents, added_by uuid);
    create table public.bank_levels (id text primary key, display_name text, position int, config jsonb);
    create table public.bank_snapshots (id uuid primary key, level_id text references bank_levels, version int,
      name text, content_hash text, manifest_hash text, min_engine_version text, item_count int, frozen_by text, scope text);
  `);
  async function section(file, pattern) {
    const sql = migration(file).match(pattern)?.[0];
    assert(sql, "Missing first-book fixture dependency in " + file);
    await db.query(sql);
  }
  await section("20261127023500_workbook_v2_publish.sql", /create table public\.workbook_v2_allocations \([\s\S]*?\n\);/);
  await section("20261202140240_workbook_v2_retire_unpublished_allocation.sql",
    /create schema workbook_ops;[\s\S]*?revoke all on function workbook_ops\.lock_v2_allocation\(uuid\)[^;]*;/);
  await section("20261208183257_workbook_v2_families.sql",
    /create or replace function public\.is_v2_family\(p uuid\)[\s\S]*?\$\$;/);
  // Omit the final edit to publish_v2_workbook, which this isolated probe never calls.
  await section("20261211163000_workbook_v2_first_book_publish_authority.sql",
    /create table workbook_ops\.first_book_freeze_authority[\s\S]*?revoke all on function workbook_ops\.current_first_book_authority[^;]*;/);
  for (const file of [
    "20261211165000_workbook_v2_private_bind_revoke.sql",
    "20261211170000_workbook_v2_private_publisher_connection.sql",
    "20261212100000_workbook_v2_first_book_exact_family.sql",
  ]) await db.query(migration(file));

  // Load the existing print lock as well as the additive scan lists, so the probe can write lists for a locked book.
  for (const table of ["workbooks", "workbook_pages"]) {
    await section("20261029_add_workbooks.sql", new RegExp(`create table public\\.${table} \\([\\s\\S]*?\\n\\);`));
  }
  await db.query("alter table public.workbooks add column printed_revision text, add column generator text");
  await db.query("grant select on public.workbooks to service_role");
  await section("20261105_workbook_print_contract_lock.sql", /create or replace function public\.lock_printed_workbook\(\)[\s\S]*?\$\$;/);
  await db.query(`create trigger lock_printed_workbook before insert or update on public.workbook_pages
    for each row execute function public.lock_printed_workbook()`);
  await db.query(migration("20261213072607_scan_page_look_alikes.sql"));
}
