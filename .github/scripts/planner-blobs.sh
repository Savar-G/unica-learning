#!/usr/bin/env bash
set -euo pipefail
# Bundle both pinned planners from their original blobs without a network round trip per imported file.
# Keep in sync with src/lib/workbook-book1-recovery.test.ts. A new pin still works through Git's lazy fetch.
missing=$(
  for pin in de9404ee545517387a241d79f19f1d70ab1e3201 397e63b55a1a49a238b0200c3c04ca363495bad3; do
    git ls-tree -r --format='%(objectname)' "$pin" -- src data || exit 1
  done | sort -u | git --no-lazy-fetch cat-file --batch-check='%(objectname)' |
    awk '$2 == "missing" { print $1 }'
)
# With empty stdin, fetch would fall back to fetching every configured ref.
if [[ -n "$missing" ]]; then
  git fetch --no-write-fetch-head --no-tags --no-recurse-submodules --stdin origin <<< "$missing"
fi
