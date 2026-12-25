<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Unica Learning

- Never merge to `main` unless the user asks. A change to what users see or do needs their explicit approval first.
- Production safety: never mutate real families, never enable production feature switches without approval, never type payment card data, never leave prod admin pages open polling. A local app talks to the production Supabase project unless `.env.local` overrides it.
- `supabase/migrations` cannot rebuild the database: never run `supabase db reset` or `supabase db push`. Apply a migration only when the user asks, with Supabase MCP `apply_migration`, before the app that needs it deploys. Check `list_migrations` before and after.
- Install with `npm run worktree:deps`. Run `npm run verify` before pushing. GitHub runs the full suite and build. Check app types with `npm run typecheck`: `npx tsc` runs out of memory.
- Run at most 3-4 worktree subagents at once.
- IDs: Vercel `unica-learning-landing-page` (`--scope unica-learning`); Supabase `cdjobwsyzndtltzfpyqa` (Keychain `supabase-pagewise`); Linear team `UNI`; PostHog `650128` (not `250953`).
