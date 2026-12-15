#!/usr/bin/env bash
# Package the index, never the checkout, credentials, ignored env files or host dependency tree.
set -euo pipefail
if [[ $# -eq 0 ]]; then
  echo 'Pass a command, for example npm run sandbox -- npm run test:unit -- src/lib/assessment-v2/' >&2
  exit 2
fi
cd "$(git rev-parse --show-toplevel)"
tree=$(git write-tree)
echo "Synthetic snapshot $tree (staged files only)"
export GIT_LFS_SKIP_SMUDGE=1
target=sandbox
if [[ "$1" == --verify-build ]]; then target=build; fi
image=$(git archive "$tree" package.json package-lock.json scripts/synthetic.Dockerfile src/lib/workbook-v2/render/pins.ts |
  docker build --quiet --target "$target" --file scripts/synthetic.Dockerfile -)
run_snapshot() {
  git archive "$tree" -- . ':(exclude,glob)**/.env*' ':(exclude,glob)**/.npmrc' |
    docker run --rm -i --init --network none --cap-drop ALL --security-opt no-new-privileges \
      --pids-limit 1024 --user node "$image" /usr/bin/env -i HOME=/home/node PATH=/usr/local/bin:/usr/bin:/bin \
      CI=1 NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=8192 PG_BIN=/usr/lib/postgresql/17/bin \
      NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_URL=http://127.0.0.1:54321 \
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=synthetic-only SUPABASE_PUBLISHABLE_KEY=synthetic-only \
      bash -ec 'tar --unlink-first -xf - && exec "$@"' synthetic "$@"
}
if [[ "$1" == --verify-build ]]; then
  receipt=$(mktemp -d)
  trap 'rm -rf "$receipt"' EXIT
  for pass in 1 2; do
    run_snapshot bash scripts/verify-build.sh | tee "$receipt/$pass.log"
    grep '^Build receipt ' "$receipt/$pass.log" > "$receipt/$pass"
  done
  diff -u "$receipt/1" "$receipt/2"
else
  run_snapshot "$@"
fi
