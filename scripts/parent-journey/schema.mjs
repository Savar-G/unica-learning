// Applies every checked-in migration, exactly once, to a disposable PostgreSQL 17 database.
// Supabase applied a few same-day migrations in an order that file names alone do not give. The lists below keep that
// order. A new migration needs no entry here unless it depends on a later file of the same day.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Files that every later migration assumes. Supabase applied these first.
const EARLY = ["20261006_add_signup_grade.sql", "20261007_add_signup_curriculum.sql", "20261008_add_signup_ref.sql",
  "20261008_add_signup_heard.sql", "20261010_add_parents_children.sql", "20261010_add_assessments.sql",
  "20261011_add_reports.sql", "20261011_add_assessment_facts.sql", "20261011_add_email_log.sql",
  "20261011_add_work_reviews.sql", "20261011_add_report_card_waitlist.sql", "20261011_add_shown_work.sql",
  "20261011_add_admin_area.sql", "20261011_add_sign_in_links.sql"];
// Each key runs right after the files listed for it, which would otherwise sort later.
const AFTER = {
  "20261016_add_break_length.sql": ["20261016_add_test_context.sql"],
  "20261016_fence_booking_operations.sql": ["20261016_fix_customer_retention.sql"],
  "20261029_add_child_profiles.sql": ["20261029_add_learning_events.sql"],
  "20261030_workbook_folder_check_and_event_link.sql": ["20261030_workbooks_parent_shipped_only.sql"],
  "20261101_workbook_run_frames.sql": ["20261101_workbook_run_solves.sql"],
  "20261102_workbook_comment_checks.sql": ["20261102_workbook_edit.sql", "20261102_workbook_comments.sql"],
  "20261102_workbook_edit_legacy_frame.sql": ["20261102_workbook_edit_recovery.sql"],
  // The lock migration adds payment_method_id. Reconciliation reads it.
  "20261105_card_row_reconcile.sql": ["20261105_child_card_updates.sql", "20261105_card_update_lock.sql"],
  "20261105_child_profile_skill_changes_from_tests.sql": ["20261105_child_profile_with_skill_changes.sql"],
  "20261105_maya_call_sweep_cursor_until.sql": ["20261105_maya_call_sweep_cursors.sql"],
  "20261105_plan_start_holds_deletion.sql": ["20261105_plan_starts.sql"],
  "20261105_scan_marking.sql": ["20261105_scan_stack.sql"],
  "20261105_scan_sent_check.sql": ["20261105_scan_sheet_check.sql"],
  "20261105_maya_call_ink_owner.sql": ["20261105_maya_calls_child_ink.sql", "20261105_maya_call_ink_save.sql"],
  "20261105_family_delete_code_begin_db_clock.sql": ["20261105_family_delete_code_db_clock.sql"],
};
// pg_cron and pg_net are not installed. These lines become comments; bootstrap.sql supplies inert cron functions.
const EXTENSION_LINE = /^create extension if not exists (pg_cron|pg_net)( with schema extensions)?;$/gim;
export const CRON_FILES = ["20261011_add_reminder_cron.sql", "20261108014727_scan_marking_cron.sql",
  "20261109172201_scan_progress_cron.sql", "20261109173906_next_book_prepare_cron.sql"];

/** Date-only names sort before timestamped names of the same day, as Supabase listed them. */
const sortKey = name => name.slice(0, 8) + (name[8] === "_" ? "0" : "1") + name;

export function migrationOrder(names) {
  const sorted = [...names].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
  const moved = new Set([...EARLY, ...Object.values(AFTER).flat()]);
  for (const name of moved) if (!names.includes(name)) throw Error(`Ordered migration ${name} is missing`);
  const order = [...EARLY];
  for (const name of sorted) {
    if (moved.has(name)) continue;
    order.push(...(AFTER[name] ?? []), name);
  }
  if (order.length !== names.length || new Set(order).size !== names.length) throw Error("Migration order lost or repeated a file");
  return order;
}

export function migrationDriver(root, bootstrap, scratch) {
  const dir = join(root, "supabase/migrations");
  const order = migrationOrder(readdirSync(dir).filter(name => name.endsWith(".sql")));
  let inert = 0;
  const lines = [`\\i ${bootstrap}`, `\\i ${join(root, "supabase/schema.sql")}`];
  for (const name of order) {
    let file = join(dir, name);
    const source = readFileSync(file, "utf8");
    if (CRON_FILES.includes(name)) {
      file = join(scratch, name);
      writeFileSync(file, source.replace(EXTENSION_LINE, line => { inert++; return `-- inert in fixture: ${line}`; }));
    }
    // Supabase runs each migration in a transaction. SET LOCAL needs one.
    const wrap = /^set local /im.test(source) && !/^begin;/im.test(source);
    lines.push(`\\echo BEGIN ${name}`, ...(wrap ? ["BEGIN;"] : []), `\\i ${file}`, ...(wrap ? ["COMMIT;"] : []), `\\echo APPLIED ${name}`);
  }
  if (inert !== 8) throw Error(`Expected 8 pg_cron/pg_net extension lines, found ${inert}`);
  return { order, sql: lines.join("\n") + "\n" };
}

/** Runs the driver with psql. connection is psql's -h/-p/-U arguments. */
export function applySchema({ root, bootstrap, scratch, psql, connection }) {
  const { order, sql } = migrationDriver(root, bootstrap, scratch);
  const driver = join(scratch, "schema-driver.sql");
  writeFileSync(driver, sql);
  let log;
  try {
    log = execFileSync(psql, ["-X", "-q", ...connection, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", driver],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: 120_000 });
  } catch (error) {
    const lastBegin = String(error.stdout ?? "").match(/BEGIN (\S+)\n(?![\s\S]*BEGIN )/)?.[1];
    throw Error(`Schema failed in ${lastBegin ?? "bootstrap"}: ${String(error.stderr ?? error.message).trim().split("\n").slice(-4).join(" | ")}`);
  }
  const applied = [...log.matchAll(/^APPLIED (\S+)$/gm)].map(match => match[1]);
  if (applied.join("\n") !== order.join("\n")) throw Error("Applied migrations differ from the planned order");
  return applied.length;
}
