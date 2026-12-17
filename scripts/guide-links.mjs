import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Check the entry points agents follow even when a documentation-only PR skips npm ci.
export function checkGuides(root) {
  const manifest = join(root, "package.json");
  const scripts = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).scripts ?? {} : {};
  const files = ["README.md", "AGENTS.md", ".github/workflows/ci.yml"];
  for (const dir of [".agents/skills", ".claude/skills"]) {
    const skills = join(root, dir);
    if (!existsSync(skills)) continue;
    for (const name of readdirSync(skills)) files.push(dir + "/" + name + "/SKILL.md");
  }
  const seen = new Set();
  const violations = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const canonical = realpathSync(path);
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    const text = readFileSync(path, "utf8");
    if (file.endsWith(".md")) {
      // Include nested commands such as npm run sandbox -- npm run test:unit.
      const commands = text.matchAll(/(?:^[ \t]*|`|-- |&& )npm run ([\w:.-]+)/gm);
      for (const name of new Set(Array.from(commands, match => match[1]))) {
        if (!Object.hasOwn(scripts, name)) {
          violations.push({ rule: "missing-script", file, message: file + " references missing npm run " + name });
        }
      }
    }
    const targets = new Set();
    for (const [, target] of text.matchAll(/\]\(([^\s)#?]+)(?:[?#][^)]*)?\)/g)) {
      if (!/^(?:[a-z]+:|\/)/i.test(target)) targets.add(target);
    }
    for (const [, target] of text.matchAll(/`([.\w/-]+\.md)`/g)) targets.add(target);
    if (file.endsWith(".yml")) {
      for (const [target] of text.matchAll(/\bdocs\/[.\w/-]+\.md\b/g)) targets.add(target);
    }
    for (const target of targets) {
      if (!existsSync(join(dirname(path), target)) && !existsSync(join(root, target))) {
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
