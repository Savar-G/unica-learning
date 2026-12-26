#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CODE = /^(?:src|scripts|worker\/maya-voice\/src)\/.*\.[cm]?[jt]sx?$/;
const UI = /^src\/(?:app|components|ds)\/.*\.(?:css|tsx)$/;
const INLINE_SCRIPT = /<<|\b(?:node|python3?|perl|sed|jq)\b/;

export function lostBackslashes(command, platform = process.platform) {
  if (platform !== "win32" || !command.includes("\\\\") || !INLINE_SCRIPT.test(command)) return null;
  return "On Windows the Bash tool turns every \\\\ into \\, even inside a quoted heredoc, so this script would run with broken text. Write it to a scratch file with the Write tool and run that file.";
}

const RAW_TYPE_CHECK = /(?:^|[;&|(]\s*|\bnpx\s+(?:-\S+\s+)*|[\\/]\.bin[\\/])(?:tsgo|tsc)(?:\.cmd|\.exe)?(?=\s|$)(?!\s+--?v)/m;

export function rawTypeCheck(command) {
  if (!RAW_TYPE_CHECK.test(command)) return null;
  return "Run npm run typecheck instead. A bare tsc runs out of memory, and a bare tsgo takes 7 GB beside any other check on this computer and stalls them all. npm run typecheck waits its turn and creates the route types first.";
}

async function uiProblems(root, files) {
  const mine = new Set(files.filter(file => UI.test(file)));
  if (!mine.size) return [];
  const { checkUi } = await import("./ui-guard.mjs");
  try { return checkUi(root).filter(({ file }) => mine.has(file)).map(({ message }) => message); } catch { return []; }
}

export async function editProblems(file, root = ROOT) {
  const path = relative(root, resolve(root, file)).replaceAll("\\", "/");
  if (!CODE.test(path) || !existsSync(join(root, path))) return [];
  const text = readFileSync(join(root, path), "utf8");
  const problems = [];
  if (!/^scripts\/|\.test\.|^src\/lib\/database\.(?:types|checks)\.ts$/.test(path)) {
    const { maxLines = {}, maxLinesDefault = 600 } = JSON.parse(readFileSync(join(root, "scripts/repo-guard-baseline.json"), "utf8"));
    const limit = maxLines[path] ?? maxLinesDefault, lines = text.split("\n").length;
    if (lines > limit) problems.push(`${path} has ${lines} lines and the limit is ${limit}. Move the new code to its own file.`);
  }
  if (text.includes("//") || text.includes("/*")) {
    const { scanJsComments } = await import("./comment-guard.mjs");
    const found = scanJsComments(text, path).map(({ line }) => line);
    if (found.length) problems.push(`${path} has comments on line ${found.slice(0, 8).join(", ")}. This repo's lint rejects comments: delete them and let names, constants and tests carry the reason.`);
  }
  return problems;
}

export async function unfinished(root = ROOT) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
  const paths = ["--", "src", "scripts", "worker/maya-voice/src"];
  const files = [...git("diff", "--name-only", "-z", "HEAD", ...paths), ...git("ls-files", "--others", "--exclude-standard", "-z", ...paths)];
  return [...(await Promise.all(files.map(file => editProblems(file, root)))).flat(), ...await uiProblems(root, files)];
}

async function main() {
  const { hook_event_name: event, stop_hook_active: reminded, tool_name: tool, tool_input: input = {} } = JSON.parse(readFileSync(0, "utf8"));
  if (event === "PreToolUse") {
    const command = input.command ?? "";
    const reason = rawTypeCheck(command) ?? (tool === "Bash" ? lostBackslashes(command) : null);
    if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: reason } }));
  } else if (event === "Stop") {
    const problems = reminded ? [] : await unfinished();
    if (problems.length) console.log(JSON.stringify({ decision: "block", reason: `npm run verify will fail on uncommitted files: ${problems.join(" ")} Fix what you changed. Leave files that are not yours.` }));
  } else if (input.file_path) {
    const problems = [...await editProblems(input.file_path), ...await uiProblems(ROOT, [relative(ROOT, resolve(ROOT, input.file_path)).replaceAll("\\", "/")])];
    if (problems.length) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: `npm run verify will fail: ${problems.join(" ")}` } }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
