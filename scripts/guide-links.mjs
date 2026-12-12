import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Check the entry points agents follow even when a documentation-only PR skips npm ci.
export function checkGuides(root) {
  const files = ["README.md", "AGENTS.md", ".github/workflows/ci.yml"];
  const skills = join(root, ".agents/skills");
  if (existsSync(skills)) {
    for (const name of readdirSync(skills)) files.push(".agents/skills/" + name + "/SKILL.md");
  }
  const violations = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    const targets = new Set();
    for (const [, target] of text.matchAll(/\]\(([^\s)#?]+)(?:[?#][^)]*)?\)/g)) {
      if (!/^(?:[a-z]+:|\/)/i.test(target)) targets.add(target);
    }
    for (const [, target] of text.matchAll(/`([.\w/-]+\.md)`/g)) targets.add(target);
    if (file.endsWith(".yml")) {
      for (const [target] of text.matchAll(/\bdocs\/[.\w/-]+\.md\b/g)) targets.add(target);
    }
    for (const target of targets) {
      if (!existsSync(join(root, target))) {
        violations.push({ rule: "missing-guide", file, message: file + " points to missing " + target });
      }
    }
  }
  return violations;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  for (const { message } of checkGuides(process.cwd())) {
    console.error(message);
    process.exitCode = 1;
  }
}
