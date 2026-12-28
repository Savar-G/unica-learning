# Unica Learning

A personalized math learning program with mailed workbooks for children in Grades 3 to 12.

The site supports families from the initial assessment through their learning plan. Visit [unicalearning.com](https://unicalearning.com) to learn more.

## What the product does

- Gives children an online math assessment and provides a report for their parents.
- Creates personalized workbooks and supports the delivery of printed books.
- Lets children work with Maya, an AI tutor, by chat or voice.
- Lets families submit workbook pages for marking and track learning progress.
- Gives the team tools to manage assessments, workbooks and support.

```mermaid
flowchart LR
    A[Online assessment] --> B[Parent report]
    B --> C[Learning plan]
    C --> D[Printed workbooks]
    C --> E[Maya tutor]
    D --> F[Page marking and progress]
```

## Use the program

Visit [unicalearning.com](https://unicalearning.com) to get started. A child takes the assessment online, and a parent account keeps the report. The child can start before the parent has an account when the public placement test is on. Availability of a learning plan depends on the family's curriculum.

## Contributing

This is a public repository. Never commit secrets, customer data or children's work. Report problems and propose changes through the repository's GitHub issues and pull requests. Read [AGENTS.md](AGENTS.md) for project rules. If your agent does not load it automatically, point it there.

### Local setup

Use Node.js 22.23.2, the version used in CI, and npm. Some product flows require credentials for external services.

```bash
git clone https://github.com/Savar-G/unica-learning.git
cd unica-learning
npm run worktree:deps
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Fill in the values needed for the flows you test. Supabase settings default to the production project unless overridden. Configure a separate test project before testing account or data flows. Do not commit credentials.

### Isolated checks

For tests or scripts that could contact a provider, stage the files you want to test and run the command in Docker.

```bash
npm run sandbox -- npm run test:unit -- src/lib/assessment-v2/
npm run sandbox -- npm run test:report-checkout
npm run check:build
```

Both commands use the Git index. Unstaged edits, untracked files, local environment files and Git history are unavailable. Docker prepares Node, lockfile dependencies and pinned Typst with network access. The command then runs as an unprivileged user in a disposable container with no host mounts and only loopback networking. Start fixtures inside that container. A missing Docker service stops the check.

Register each new `supabase/tests/` entry in [database-tests.json](scripts/database-tests.json) with the `checkout` or `first-book` fixture. Tests sharing a fixture run in registration order. The two fixtures run in parallel. The report checkout command runs each SQL file or calls the default export of a `.cjs` or `.mjs` module with `{ db, migration }` in a disposable cluster. Modules on the `checkout` fixture also receive `race`. Use `isolated` only for modules that use their own connection to create and drop uniquely named databases and keep all test data there. They run alongside the other fixtures. Keep shared setup in `scripts/`. Use synthetic data and roll back SQL fixtures.

The sandbox includes PostgreSQL 17 for disposable database fixtures. The build check compares two clean runs using the deployment's separate typecheck policy and an 8 GiB Node heap limit. It uses the repository's Latin fonts through a local Google Fonts fixture. It compares routes, renderer assets, the voice bundle and a rendered workbook PDF. Run `npm run typecheck` separately. The sandbox applies only to commands launched through it.

### Configuration

See `.env.example` for common settings and [the Supabase defaults](src/lib/supabase-public.ts) for local setup. Features that use external services need the applicable credentials.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Override the default Supabase project for browser and account access. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Configure server access to Supabase. The secret key is server-only. |
| `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_ALLOW_INDEX` | Set the public URL and control search indexing. Keep indexing off for local work. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Enable Stripe card setup, plans and webhook verification. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Configure outgoing email. |
| `MAYA_OPENROUTER_API_KEY`, `SCAN_MARKING_OPENROUTER_API_KEY`, `PARENT_EXPLANATION_API_KEY`, `WORKBOOK_OPENROUTER_API_KEY`, `ASSESSMENT_OPENROUTER_API_KEY`, `PROFILE_OPENROUTER_API_KEY` | Dedicated OpenRouter keys per AI product ([key assignments](src/lib/ai-product-keys.ts)). Shared `OPENROUTER_API_KEY` is disabled. |
| `NEXT_PUBLIC_POSTHOG_KEY` | Enable optional analytics after visitor consent. |

### Checks

Use `npm run check:plan` to see the local checks and GitHub scope. Before pushing, run the following command from the repository root.

```bash
npm run verify
```

This runs `npm run check:fast`, `npm run test:changed` and `npm run check:coverage` in sequence and stops at the first failure. Coverage skips files outside its mapping.

These checks, the push hook and the app and voice test scripts share one queue across linked Git worktrees. Each run defaults to two workers. Direct Vitest calls and separate clones do not share this limit. GitHub keeps its own parallelism.

The change check finds the app test files that import the changed code, directly or through other files. It runs all of them when there are 12 or fewer. Otherwise it first takes up to 12 recent failures, edited tests and tests beside edited code, in that order. It then adds the tests that share the most words with the change for their recorded time, until a 30-second budget is used. Known file readers, relevant tooling tests and the affected voice suite run separately. For a specific case, use `npm test -- path/to/example.test.ts`. GitHub runs the full app suite. To run it here anyway, use `npm test -- --all`.

The next push reuses a successful `check:fast` for up to one hour. The hook checks that the pushed commit has the same files that were checked, and that the base, Node runtime and dependency installation still match. Run `npm run check:fast` to force a fresh check.

For edits to the placement engine, marking, stored placement, test rows, coordinate parsing or workbook starts, GitHub also runs `npm run check:coverage` on pull requests. The focused suites in `scripts/changed-coverage.mjs` must execute statements and functions starting on added or edited lines. Add a test that checks the result, or include its existing suite in the mapping. Executing a line alone cannot establish that the result is correct.

GitHub runs the full suite for code pull requests. Documentation and design changes retain their targeted checks. Wait for `test` to pass on the latest commit before merging. A main push can reuse a full passing PR run and isolated build from the last 24 hours when the base commit, PR head and merged files match. Main still checks lint, types, migration rules and CI tooling. Missing evidence or a rerun of the whole workflow triggers fresh tests. Stage the intended inputs before running sandbox or isolated build checks.

For a production-mode local run, use `npm run build` followed by `npm run start`.

## Project documentation

- [Project rules for coding agents](AGENTS.md)
- [Maya tutor](src/lib/maya/index.ts) and [voice](worker/maya-voice/src/main.ts): [how live calls work, how to go back to the old ones, and how to practise one](docs/maya-live.md), and [how to check them on phones and tablets](docs/maya-device-check.md)
- [Parent dashboard](src/lib/parent-dashboard-server.ts)
- [Maya sound check: microphone, connection or playback](docs/maya-audio-check.md)
- [Maya safety alerts: manual backup and rehearsal](docs/maya-safety-alerts.md)
- [Report checkout launch steps](docs/report-checkout-cutover.md)
- [What to do when Maya voice calls keep going wrong](docs/maya-incidents.md)
- [Design decisions](.design/decisions.md)
- [Release or roll back Maya's voice worker without breaking a lesson](docs/maya-release-rehearsal.md)

## License and assets

This repository is public but has no project license, so no permission to reuse the code is given. Switzer and Zodiak (`src/og`) are under the ITF Free Font License in [src/og/FFL-Fontshare.txt](src/og/FFL-Fontshare.txt), which does not allow redistribution. Do not copy them from here. Get them from [Fontshare](https://www.fontshare.com). Photo credits are in [.design/assets/stock/CREDITS.md](.design/assets/stock/CREDITS.md).
