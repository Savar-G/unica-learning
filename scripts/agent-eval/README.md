# Agent eval

Replays the mistakes coding agents kept making in this repository, with the real Claude Code, and scores them.
Each run gets its own clone with its own fake GitHub, so nothing reaches the real one, Vercel or Supabase.
Runs use your Claude subscription. A batch pauses at 90% of the five-hour window and goes on after the reset.

## Run it

```
npm run agent:eval -- --setup                                  install the shared packages, once
npm run agent:eval -- --list                                   every case and the mistake it replays
npm run agent:eval -- --cases full-send --reps 3               the files in this checkout
npm run agent:eval -- --tooling origin/main --name before      the files of any commit
npm run agent:eval -- --name after                             then edit, and run again
node scripts/agent-eval/report.mjs before after                compare two runs
```

A run that already has a result is only graded again, so a stopped batch continues with the same command.
`--again` repeats it. `--regrade <name>` grades saved runs with changed checks and starts no agent.
`--keep` leaves the clone on disk. Results, clones and packages live in `~/.unica-sandboxes`, or in `AGENT_EVAL_HOME`.

## What to edit

| To change | Edit |
|---|---|
| Project instructions | the root `AGENTS.md` |
| Skills | `.agents/skills`, then `node scripts/skill-pointers.mjs` for Claude Code's copies |
| Hooks and settings | `.claude/settings.json`, `scripts/claude-hook.mjs` |
| Commands agents run | `scripts/*` and `package.json` |
| T3 Code's own instructions | `system.md` here |
| Tools T3 Code and Supabase offer | `mock-tools.json` here |

Type checks are faked in the clones, because one takes 6 GB of memory. They pass, except `tsc`, which runs out of memory as it really does.

The app code stays at one commit (`BASE` in `sandbox.mjs`), so a score only moves when the tooling does.

## Add a case

A file in `cases/` is one mistake. `prompt` is what the owner said, or a list of messages. `setup` prepares the clone.
`shims` answers `gh`, `npm` and the other commands; `mcp` answers T3 Code's tools. `grade` returns the checks.
Prefer checks on what the agent did. Use `run.judge` only for wording. This repository is public: make up names, numbers and quotes.

Run the case on the old tooling first. A case that never fails there proves nothing about a fix.
