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

# Pull the last ordinary publisher body from its source migration. The fixture
# exercises its completed branch, which runs before the payload insert code.
awk '
  /^create or replace function public[.]publish_v2_workbook[(]p_payload jsonb[)]$/ { found = 1 }
  found { print }
  found && /^end [$][$];$/ { exit }
' "$test_dir/../migrations/20261203190000_calc_level_names.sql" > "$work/publisher.sql"
test -s "$work/publisher.sql"
"$pg_bin/initdb" -D "$data" -A trust --no-locale -E UTF8 -U fixture_owner >/dev/null
"$pg_bin/pg_ctl" -D "$data" -l "$work/postgres.log" -w -t 10 \
  -o "-F -k $work -p 5432 -c listen_addresses=''" start >/dev/null
"$pg_bin/psql" -X -h "$work" -p 5432 -U fixture_owner -d postgres \
  -v ON_ERROR_STOP=1 -v publisher_source="$work/publisher.sql" \
  -v legacy_fixture="$test_dir/../../src/lib/workbook-v2-publish/fixtures/legacy-issued.json" \
  -f "$test_dir/workbook_v2_completed_retry.sql"
