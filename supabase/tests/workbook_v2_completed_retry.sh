#!/usr/bin/env bash
# Run with PostgreSQL 17 binaries on PATH, or set PG_BIN to their directory.
# The only database connection is to this disposable cluster's Unix socket.
set -euo pipefail
export LC_ALL=C
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS
test_dir=$(cd "$(dirname "$0")" && pwd -P)
pg_bin=${PG_BIN:-$(pg_config --bindir)}
work=$(mktemp -d /tmp/unica-completed-retry.XXXXXXXX)
data="$work/data"
cleanup() {
  local result=$?
  if [[ -s "$data/postmaster.pid" ]]; then
    "$pg_bin/pg_ctl" -D "$data" -m immediate -w stop >/dev/null || return 1
  fi
  rm -rf -- "$work"
  return "$result"
}
trap cleanup EXIT

# Install the earlier function definitions that the two whole migrations depend on.
# The fixture does not patch the publisher or emulate the membership gate.
function_sql() {
  awk -v start="$2" '
    $0 ~ start { found = 1 }
    found { print }
    found && /^(end )?[$][$];$/ { exit }
    END { if (!found) exit 1 }
  ' "$test_dir/../migrations/$1"
}
{
  function_sql 20261202090000_workbook_v2_issued_history.sql '^create or replace function public[.]workbook_v2_history_version[(]'
  function_sql 20261202140240_workbook_v2_retire_unpublished_allocation.sql '^create function workbook_ops[.]lock_v2_allocation[(]'
  function_sql 20261202090000_workbook_v2_issued_history.sql '^create or replace function public[.]allocate_v2_workbook[(]'
  function_sql 20261127034500_workbook_v2_publish_hardening.sql '^create or replace function public[.]fence_work_upload[(]'
  function_sql 20261203192152_workbook_v2_scan_coverage_test_family.sql '^create or replace function public[.]note_v2_scan_coverage[(]'
  function_sql 20261205230338_workbook_start_once.sql '^create function public[.]assessment_v2_commit_start[(]'
  function_sql 20261102_workbook_ship_lock_order.sql '^create or replace function public[.]mark_workbook[(]'
} > "$work/publisher.sql"
(
  cd "$test_dir/../migrations"
  set -- 20261203190000_calc_level_names.sql 20261208183257_workbook_v2_families.sql
  if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi
)
test -s "$work/publisher.sql"
publisher_query=$(awk -F '"' '
  /"select workbook_ops[.]bind_first_book_for_publisher[(]/ { print $2; matches++ }
  END { if (matches != 1) exit 1 }
' "$test_dir/../../src/lib/workbook-v2-publish/first-book-operations-server.ts")
"$pg_bin/initdb" -D "$data" -A trust --no-locale -E UTF8 -U fixture_owner >/dev/null
"$pg_bin/pg_ctl" -D "$data" -l "$work/postgres.log" -w -t 10 \
  -o "-F -k $work -p 5432 -c listen_addresses=''" start >/dev/null
"$pg_bin/psql" -X -h "$work" -p 5432 -U fixture_owner -d postgres \
  -v ON_ERROR_STOP=1 -v publisher_source="$work/publisher.sql" -v publisher_query="$publisher_query" \
  -v legacy_fixture="$test_dir/../../src/lib/workbook-v2-publish/fixtures/legacy-issued.json" \
  -f "$test_dir/workbook_v2_completed_retry.sql"
