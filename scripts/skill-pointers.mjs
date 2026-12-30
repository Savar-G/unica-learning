#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SPOKEN = {
  "astra-neon-loop": "Review a change with GPT Astra and Gemini Neon in rounds. Use when the user says \"astra neon loop\".",
  "babysit-pr": "Watch a pull request through reviews and checks. Use when the user asks to watch, monitor or babysit a PR.",
  "catch-up": "Use when the user says \"catch up\" or \"catch me up\".",
  council: "Use when the user says \"council\".",
  "full-send": "Take the current work to a merged pull request. Use when the user says \"full send\".",
  "full-stop": "Use when the user says \"full stop\", even as a closing \"Full stop.\"",
  "reference-extract": "Read the worksheet photos of one level from the team's Figma board into reference records. Use when the user asks to extract a level.",
  takeover: "Use when the user asks to take over a PR, a branch or an agent thread.",
};

export function pointerFor(name) {
  const trigger = SPOKEN[name] ? `description: ${JSON.stringify(SPOKEN[name])}` : `description: The /${name} skill.\ndisable-model-invocation: true`;
  return `---\nname: ${name}\n${trigger}\n---\n\nRead \`.agents/skills/${name}/SKILL.md\` now and follow it. The files it names are in that folder.\n`;
}

export function checkSkillPointers(rootDir) {
  const names = dir => existsSync(join(rootDir, dir)) ? readdirSync(join(rootDir, dir)).filter(name => !name.startsWith(".")) : [];
  const skills = new Set(names(".agents/skills"));
  const pointers = names(".claude/skills");
  if (!skills.size && !pointers.length) return [];
  const read = name => {
    try { return readFileSync(join(rootDir, ".claude/skills", name, "SKILL.md"), "utf8").replaceAll("\r\n", "\n"); } catch { return null; }
  };
  const wrong = [...new Set([...skills, ...pointers])].filter(name => !skills.has(name) || read(name) !== pointerFor(name));
  return wrong.map(name => ({
    rule: "skill-pointers",
    file: `.claude/skills/${name}`,
    message: `.claude/skills/${name} does not match .agents/skills. Claude Code reads only .claude/skills. Run node scripts/skill-pointers.mjs.`,
  }));
}

export function writeSkillPointers(rootDir) {
  rmSync(join(rootDir, ".claude/skills"), { recursive: true, force: true });
  for (const name of readdirSync(join(rootDir, ".agents/skills")).filter(entry => !entry.startsWith("."))) {
    mkdirSync(join(rootDir, ".claude/skills", name), { recursive: true });
    writeFileSync(join(rootDir, ".claude/skills", name, "SKILL.md"), pointerFor(name));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  writeSkillPointers(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
}
