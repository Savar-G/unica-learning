import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import ts from "typescript";
import { classifyComment, formatViolationMessage } from "./comment-lint-plugin.mjs";

const JS_EXTS = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".jsx"]);
const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "out", "vendor"]);
const ROOT_CONFIG_FILES = ["eslint.config.mjs", "next.config.ts", "vitest.config.mts"];
const SHELL_DIRECTIVE_RE = /^\s*shellcheck\b/i;
const PYTHON_DIRECTIVE_RE = /^\s*(?:type:\s*ignore\b|noqa\b|pylint:|ruff:|fmt:|pragma:|-\*-\s*coding:|coding[:=])/i;
const HEREDOC_RE = /<<(-)?\s*(?:'([^']+)'|"([^"]+)"|\\?([A-Za-z_][A-Za-z0-9_]*))/;

function toPosix(p) {
  return p.split("\\").join("/");
}

function walkMatching(rootDir, relDir, predicate, out = []) {
  const fullDir = join(rootDir, relDir);
  if (!existsSync(fullDir)) return out;
  for (const entry of readdirSync(fullDir, { withFileTypes: true })) {
    const relPath = toPosix(join(relDir, entry.name));
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || relPath === "src/vendor") continue;
      walkMatching(rootDir, relPath, predicate, out);
    } else if (predicate(relPath, entry.name)) {
      out.push(relPath);
    }
  }
  return out;
}

function scriptKindFor(relPath) {
  if (relPath.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (relPath.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (relPath.endsWith(".js") || relPath.endsWith(".mjs") || relPath.endsWith(".cjs")) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function scanJsComments(text, relPath) {
  if (!text.includes("//") && !text.includes("/*")) return [];
  const sf = ts.createSourceFile(relPath, text, ts.ScriptTarget.Latest, false, scriptKindFor(relPath));
  const seen = new Set();
  const violations = [];

  const checkRanges = (ranges) => {
    if (!ranges) return;
    for (const r of ranges) {
      const key = `${r.pos}:${r.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const raw = text.slice(r.pos, r.end);
      const kind = r.kind === ts.SyntaxKind.SingleLineCommentTrivia ? "Line" : "Block";
      const value = kind === "Line" ? raw.slice(2) : raw.slice(2, -2);
      const res = classifyComment({ kind, value });
      if (!res.allowed) {
        const { line } = sf.getLineAndCharacterOfPosition(r.pos);
        violations.push({ line: line + 1, reason: res.reason });
      }
    }
  };

  const visit = (node) => {
    checkRanges(ts.getLeadingCommentRanges(text, node.pos));
    checkRanges(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  return violations.sort((a, b) => a.line - b.line);
}

export function scanCssComments(text) {
  if (!text.includes("/*")) return [];
  const violations = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < text.length) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === "\n") line++;
        if (text[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const startLine = line;
      i += 2;
      const bodyStart = i;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") line++;
        i++;
      }
      const value = text.slice(bodyStart, i);
      if (i < text.length) i += 2;
      const res = classifyComment({ kind: "Block", value });
      if (!res.allowed) violations.push({ line: startLine, reason: res.reason });
      continue;
    }
    i++;
  }
  return violations;
}

export function scanTypstComments(text) {
  if (!text.includes("//") && !text.includes("/*")) return [];
  const violations = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === '"') {
      i++;
      while (i < text.length) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === "\n") line++;
        if (text[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      const startLine = line;
      i += 2;
      const bodyStart = i;
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i++;
      const res = classifyComment({ kind: "Line", value: text.slice(bodyStart, i) });
      if (!res.allowed) violations.push({ line: startLine, reason: res.reason });
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const startLine = line;
      i += 2;
      const bodyStart = i;
      let depth = 1;
      while (i < text.length && depth > 0) {
        if (text[i] === "\n") line++;
        if (text[i] === "/" && text[i + 1] === "*") {
          depth++;
          i += 2;
          continue;
        }
        if (text[i] === "*" && text[i + 1] === "/") {
          depth--;
          if (depth === 0) break;
          i += 2;
          continue;
        }
        i++;
      }
      const value = text.slice(bodyStart, i);
      if (i < text.length) i += 2;
      const res = classifyComment({ kind: "Block", value });
      if (!res.allowed) violations.push({ line: startLine, reason: res.reason });
      continue;
    }
    i++;
  }
  return violations;
}

function findShellCommentStart(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "#") {
      const prev = i === 0 ? "" : line[i - 1];
      if (i === 0 || /[\s;|&()]/.test(prev)) return i;
    }
  }
  return -1;
}

export function scanShellComments(text) {
  const lines = text.split(/\r?\n/);
  const violations = [];
  let heredocEnd = null;
  let heredocStripTabs = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (heredocEnd !== null) {
      const candidate = heredocStripTabs ? line.replace(/^\t+/, "") : line;
      if (candidate === heredocEnd) heredocEnd = null;
      continue;
    }
    const commentStart = findShellCommentStart(line);
    const codePart = commentStart === -1 ? line : line.slice(0, commentStart);
    const heredocMatch = HEREDOC_RE.exec(codePart);
    if (heredocMatch) {
      heredocStripTabs = Boolean(heredocMatch[1]);
      heredocEnd = heredocMatch[2] ?? heredocMatch[3] ?? heredocMatch[4];
    }
    if (commentStart === -1) continue;
    if (idx === 0 && commentStart === 0 && line.startsWith("#!")) continue;

    const value = line.slice(commentStart + 1);
    if (SHELL_DIRECTIVE_RE.test(value)) continue;
    const res = classifyComment({ kind: "Line", value });
    if (!res.allowed) violations.push({ line: idx + 1, reason: res.reason });
  }
  return violations;
}

export function scanPythonComments(text) {
  const violations = [];
  let i = 0;
  let line = 1;
  let inPep723 = false;

  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const triple = text[i + 1] === ch && text[i + 2] === ch;
      const delim = triple ? ch.repeat(3) : ch;
      i += delim.length;
      while (i < text.length) {
        if (text[i] === "\\") {
          if (text[i + 1] === "\n") line++;
          i += 2;
          continue;
        }
        if (text[i] === "\n") line++;
        if (text.startsWith(delim, i)) {
          i += delim.length;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "#") {
      const startLine = line;
      const isShebang = startLine === 1 && i === 0 && text[i + 1] === "!";
      i++;
      const bodyStart = i;
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i++;
      if (isShebang) continue;

      const value = text.slice(bodyStart, i);
      const trimmed = value.trim();
      if (!inPep723 && trimmed === "/// script") {
        inPep723 = true;
        continue;
      }
      if (inPep723) {
        if (trimmed === "///") inPep723 = false;
        continue;
      }
      if (PYTHON_DIRECTIVE_RE.test(value)) continue;
      const res = classifyComment({ kind: "Line", value });
      if (!res.allowed) violations.push({ line: startLine, reason: res.reason });
      continue;
    }
    i++;
  }
  return violations;
}

export function checkComments(rootDir) {
  const violations = [];
  const report = (file, list) => {
    for (const v of list) {
      violations.push({
        rule: "no-unnecessary-comments",
        file,
        message: `${file}:${v.line}: ${formatViolationMessage(v.reason)}`,
      });
    }
  };

  for (const rel of walkMatching(rootDir, "src", (_rel, name) => name.endsWith(".css"))) {
    report(rel, scanCssComments(readFileSync(join(rootDir, rel), "utf8")));
  }

  for (const rel of walkMatching(rootDir, "src/lib/workbook-v2/render", (_rel, name) => name.endsWith(".typ"))) {
    report(rel, scanTypstComments(readFileSync(join(rootDir, rel), "utf8")));
  }

  const extraJs = [
    ...ROOT_CONFIG_FILES.filter((f) => existsSync(join(rootDir, f))),
    ...walkMatching(rootDir, "scripts", (_rel, name) => JS_EXTS.has(extname(name))),
    ...walkMatching(rootDir, ".github/scripts", (_rel, name) => JS_EXTS.has(extname(name))),
    ...walkMatching(rootDir, "supabase/tests", (_rel, name) => JS_EXTS.has(extname(name))),
    ...walkMatching(rootDir, "data", (_rel, name) => JS_EXTS.has(extname(name))),
  ];
  for (const rel of extraJs) {
    report(rel, scanJsComments(readFileSync(join(rootDir, rel), "utf8"), rel));
  }

  const shellFiles = [
    ...walkMatching(rootDir, "scripts", (_rel, name) => name.endsWith(".sh")),
    ...walkMatching(rootDir, "supabase/tests", (_rel, name) => name.endsWith(".sh")),
    ...walkMatching(rootDir, ".githooks", () => true),
  ];
  for (const rel of shellFiles) {
    report(rel, scanShellComments(readFileSync(join(rootDir, rel), "utf8")));
  }

  const pyFiles = [
    ...walkMatching(rootDir, "scripts", (_rel, name) => name.endsWith(".py")),
    ...walkMatching(rootDir, "supabase/tests", (_rel, name) => name.endsWith(".py")),
  ];
  for (const rel of pyFiles) {
    report(rel, scanPythonComments(readFileSync(join(rootDir, rel), "utf8")));
  }

  return violations;
}
