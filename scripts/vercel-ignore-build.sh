#!/usr/bin/env bash
# External (Vercel): ignoreCommand exit-code contract is 0 = skip build, 1 = build.

set -u

if [ "${VERCEL_FORCE_BUILD:-}" != "1" ] && [ "${VERCEL_ENV:-}" = "preview" ] && [ -n "${VERCEL_GIT_COMMIT_REF:-}" ] && [ "${VERCEL_GIT_COMMIT_REF}" != "main" ]; then
  echo "Git preview build for non-main branch ($VERCEL_GIT_COMMIT_REF): skip."
  exit 0
fi

prev="${VERCEL_GIT_PREVIOUS_SHA:-}"
if [ -z "$prev" ]; then
  echo "No earlier deployment on this branch: build."
  exit 1
fi

if ! git cat-file -e "${prev}^{commit}" 2>/dev/null; then
  git fetch --quiet --depth=50 origin "$prev" 2>/dev/null || true
fi
if ! git cat-file -e "${prev}^{commit}" 2>/dev/null; then
  echo "Earlier commit $prev is not in the clone: build."
  exit 1
fi

if ! changed="$(git diff --no-renames --name-only "$prev" HEAD)"; then
  echo "git diff failed: build."
  exit 1
fi

if [ -z "$changed" ]; then
  # External (Vercel): manual redeploys set VERCEL_GIT_PREVIOUS_SHA to HEAD, yielding an empty diff that must still build.
  echo "No file changed since $prev: a redeploy, build."
  exit 1
fi

needs_build=""
while IFS= read -r file; do
  case "$file" in
    docs/workbook-v2-levels/*) needs_build="$file"; break ;;
    .design/*|.design-sync/*|docs/*|.claude/*|.agents/*|skills-lock.json|.github/*|scripts/*|supabase/*|worker/*|data/curriculum/*) ;;
    src/lib/reference-kit/*|src/lib/reference-method/*|src/lib/reference-record/*|src/lib/reference-level-prep/*) ;;
    *.test.ts|*.test.tsx|*.fixtures.ts) ;;
    src/*|public/*) needs_build="$file"; break ;;
    *.md) ;;
    *) needs_build="$file"; break ;;
  esac
done <<EOF
$changed
EOF

if [ -n "$needs_build" ]; then
  echo "Site file changed ($needs_build): build."
  exit 1
fi

echo "Only design, docs and config files changed since $prev: skip."
exit 0
