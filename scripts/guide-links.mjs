import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT_INSTRUCTIONS = new Set(["AGENTS.md", "CLAUDE.md"]);
const INSTRUCTION_FILE = /(?:^|\/)(?:AGENTS(?:\.override)?\.md|CLAUDE(?:\.local)?\.md|GEMINI\.md|copilot-instructions\.md|[^/]+\.instructions\.md|\.(?:cursor|windsurf|cline)rules|[^/]+\.mdc)$/i;
const RECORDS = /^(?:docs\/workbook-v2-levels\/.*\/(?!README\.md$)[^/]+$|scripts\/template-check\/)/;
const SKIP_DIRS = new Set([".git", ".next", "node_modules", "test-results"]);

function listFiles(root, match, dir = "", out = []) {
  if (!existsSync(join(root, dir))) return out;
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) listFiles(root, match, path, out);
    else if (entry.isFile() && match.test(path)) out.push(path);
  }
  return out;
}

export function checkInstructionFiles(root) {
  return listFiles(root, INSTRUCTION_FILE).filter((file) => !ROOT_INSTRUCTIONS.has(file)).map((file) => ({
    rule: "one-instruction-file",
    file,
    message: `${file} adds a second set of agent instructions. Enforce the rule in scripts/ or a test. If no check can catch it, add one line to the root AGENTS.md.`,
  }));
}

export function checkUnreadDocs(root) {
  const docs = listFiles(root, /^docs\/(?!feature-map\.md$)[^/]+\.md$/, "docs");
  if (!docs.length) return [];
  const readers = ["README.md", "AGENTS.md", ...listFiles(root, /\.(?:[cm]?[jt]s|yml)$/, "scripts"), ...listFiles(root, /\.(?:mjs|yml)$/, ".github"), ...listFiles(root, /\.test\.ts$/, "src")]
    .filter((file) => existsSync(join(root, file)) && !file.endsWith(".test.mjs"))
    .map((file) => readFileSync(join(root, file), "utf8"));
  return docs.filter((doc) => !readers.some((text) => text.includes(doc))).map((file) => ({
    rule: "unread-doc",
    file,
    message: `${file} has no reader. Move what it says into code or a test, or link it from README.md if a person needs it.`,
  }));
}

export function checkGuides(root) {
  const manifest = join(root, "package.json");
  const scripts = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).scripts ?? {} : {};
  const files = ["README.md", "AGENTS.md", "THIRD_PARTY_NOTICES.md", ".design/workbooks/DESIGN.md", ...listFiles(root, /\.yml$/, ".github/workflows")];
  const guides = new Set(files);
  for (const dir of ["docs", "scripts", "src", "supabase", "worker"]) files.push(...listFiles(root, /\.md$/, dir).filter((file) => !RECORDS.test(file)));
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
    for (const [, target] of text.matchAll(/`([.\w/-]+\.md)`/g)) if (guides.has(file) || file.endsWith("/SKILL.md") || target.includes("/")) targets.add(target);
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
  const root = process.cwd();
  for (const { message } of [...checkGuides(root), ...checkInstructionFiles(root), ...checkUnreadDocs(root)]) {
    console.error(message);
    process.exitCode = 1;
  }
}
