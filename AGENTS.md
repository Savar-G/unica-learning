<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Unica Learning

- Work in a worktree on `site/<topic>` from `origin/main`; never merge to `main` unless the user asks.
- UI and copy changes: follow `DESIGN.md` and `docs/facts.md`.
- Run `$verify` for non-trivial changes, bug fixes and UI edits. For new user-facing features, redesigns or changes to user flows or behaviour, have `$verify` run `$qa` on desktop and mobile and get explicit human approval of the walkthrough before merging.
- Local worktrees: cap concurrent local worktree subagents at 3-4, and never run parallel `npm ci` across worktrees (reuse a lockfile-matching `node_modules` via `node scripts/worktree-deps.mjs`).
- For synthetic tests and agent scripts with external side effects, stage inputs and use `npm run sandbox -- <command>` (Docker, loopback only). See README.md for limits.
- Before pushing, run `npm run check:fast` and `npm run test:changed`. Keep local tests at two workers or fewer. Leave the full suite and production build to GitHub unless requested. Wait for both `test` and `Greptile Review` on the latest commit before merging.
- Code reviews: cap pre-PR reviews at 2 rounds (1 full review + 1 blocker-only verify); merge on zero P0/P1 blockers (`MERGE_SAFE` / `MIGRATION_SAFE`) rather than chasing numeric scores.
- PR review bots: use Greptile only. It reviews new PRs automatically; to re-review a new head, comment `@greptileai review`. Never post `@coderabbitai` comments or wait on CodeRabbit, and don't count CodeRabbit output as a review gate (`.coderabbit.yaml` turns off its automatic reviews).
- SQL migrations & boundaries: follow `supabase/migrations/LOCK_ORDER.md`, use `@/lib/input-validation` (`isValidEmail`, `findUnknownKeysDeep`), and validate HTTP 200 shapes in browser clients.
- Production safety: never mutate real families, never enable production feature switches without approval, never type payment card data, never leave prod admin pages open polling.
- IDs: Vercel `unica-learning-landing-page` (`--scope unica-learning`); Supabase `cdjobwsyzndtltzfpyqa` (Keychain `supabase-pagewise`); Linear team `UNI`; PostHog `650128` (not `250953`).
