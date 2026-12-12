# Skill mechanics

The skill-specific branch of [`writing-for-agents`](SKILL.md): what changes when the document is a skill (frontmatter, the invocation choice, and router skills). Everything else about writing it is the universal reference in `SKILL.md`.

## Invocation

This Codex pack sets `allow_implicit_invocation: false` in each skill's agents/openai.yaml. Keep a concise description so users can choose a skill. Invoke it explicitly with its dollar-prefixed name, for example `$pr`. Descriptions do not enable automatic invocation.

For shared instructions, point the calling skill directly to the repo file, for example `.agents/skills/grilling/SKILL.md`. A router should explain when to invoke each skill. Naming a skill alone does not run it.
