#!/usr/bin/env bash
# Inside the network-isolated sandbox, provide the empty PostgreSQL service that CI supplies.
set -euo pipefail
: "${PG_BIN:?Run with npm run sandbox -- bash scripts/test-family-zones.sh}"
dir=$(mktemp -d)
export PGUSER=postgres PGDATABASE=postgres PGPORT=55447
cleanup() {
  if [[ -f "$dir/data/postmaster.pid" ]]; then
    "$PG_BIN/pg_ctl" -D "$dir/data" -m immediate -w stop
  fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
node scripts/generate-family-zones.mjs --check
"$PG_BIN/initdb" -D "$dir/data" -A trust --no-locale -U "$PGUSER"
"$PG_BIN/pg_ctl" -D "$dir/data" -l "$dir/postgres.log" -o "-F -k $dir -p $PGPORT -h 127.0.0.1" -w start
npm run test:family-zones
