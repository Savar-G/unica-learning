import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { baseRevision } from "./rpc-compat.mjs";

const DOT = /(?<=^|\s)(?:[·•]|&middot;|&bull;)(?=\s|$)/g;
const BAR = /(?<=\s)\|(?=\s)/g;
const PULSE = /(?:@keyframes\s|\banimation(?:-name)?\s*:)[^;{}]*(?<![a-z])(?:pulse|ping|glow)(?![a-z])/gi;
const ZERO_PADDED = /^0[1-9]$/;
const VAGUE_BUTTON = /^(?:submit|ok|okay|proceed|confirm|click here)$/i;
const STATE = /:hover|\[aria-(?:selected|current|pressed)|\[data-(?:active|selected|state)|\.(?:is-)?(?:on|active|selected|current)(?![\w-])/;
const TAB_STATE = /^(?:active|selected|current)?(?:tab|filter|filters)$/i;

export const UI_RULES = {
  "ui-separator": "Do not join facts with a dot or bar. Give each its own element and use layout.",
  "ui-zero-number": "Write 1, 2, 3. Do not pad numbers with a zero.",
  "ui-eyebrow": "Do not put a small label above a heading. Let the heading say it.",
  "ui-vague-button": 'Name the exact action on the button, such as "Save address".',
  "ui-tab-state": "Keep the open tab or filter in the URL, so a refresh or a shared link keeps it.",
  "ui-uppercase": "Do not set text in capitals. Use sentence case.",
  "ui-left-accent": "Do not mark a card with a coloured left edge.",
  "ui-weight-shift": "Do not change font weight on hover or selection. The text moves. Change colour or background.",
  "ui-pulse": "Do not add glows or pulsing dots.",
};

const lineAt = (text, index) => text.slice(0, index).split("\n").length;

function cssHits(css) {
  const hits = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  const add = (rule, index) => hits.push({ rule, line: lineAt(clean, index) });
  for (const match of clean.matchAll(PULSE)) add("ui-pulse", match.index);
  for (const match of clean.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const [, selector, body] = match;
    const at = match.index + selector.length - selector.trimStart().length;
    if (/text-transform\s*:\s*uppercase/i.test(body)) add("ui-uppercase", at);
    const edge = /border-(?:left|inline-start)\s*:\s*(?:[2-9]|\d{2,})px\s+solid\s+(?!transparent|currentcolor)/i.test(body)
      && !/border-(?:top|bottom|right|block-start|block-end|inline-end)\s*:/i.test(body);
    if (edge || /box-shadow\s*:[^;]*\binset\s+[2-9]px\s+0(?:px)?\s+0(?:px)?\s+(?!rgba?\(0)/i.test(body)) add("ui-left-accent", at);
    if (STATE.test(selector) && /font-weight\s*:\s*(?:\d|bold)/i.test(body)) add("ui-weight-shift", at);
  }
  return hits;
}

const inJsx = (node) => {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isJsxAttribute(at)) return false;
    if (ts.isJsxElement(at) || ts.isJsxFragment(at)) return true;
  }
  return false;
};

const tagName = (node) => (ts.isJsxElement(node) ? node.openingElement : node).tagName.getText();

function tsxHits(file, text) {
  const hits = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const add = (rule, node) => hits.push({ rule, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
  const visit = (node) => {
    if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const marks = [...node.text.matchAll(DOT), ...(inJsx(node) ? node.text.matchAll(BAR) : [])];
      for (const _ of marks) add("ui-separator", node);
      if (ZERO_PADDED.test(node.text.trim())) add("ui-zero-number", node);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "padStart"
      && /\+\s*1\b|\b(?:n|i|index|step|number)\b/.test(node.expression.expression.getText())) add("ui-zero-number", node);
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText();
      if (name === "eyebrow" || (name === "className" && /\beyebrow\b/.test(node.initializer?.getText() ?? ""))) add("ui-eyebrow", node);
    }
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && tagName(node) === "Eyebrow") add("ui-eyebrow", node);
    if (ts.isJsxElement(node) && /button$/i.test(tagName(node))) {
      const label = node.children.map((child) => (ts.isJsxText(child) ? child.text : child.getText())).join("").trim();
      if (VAGUE_BUTTON.test(label)) add("ui-vague-button", node);
    }
    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && /^(?:React\.)?useState\b/.test(node.initializer?.getText() ?? "")
      && TAB_STATE.test(node.name.elements[0]?.getText() ?? "")) add("ui-tab-state", node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

const isUiFile = (file) => /^src\/(?:app|components|ds)\/.*\.(?:css|tsx)$/.test(file)
  && !/\.test\.tsx$|\/__fixtures__\//.test(file);

export function uiHits(file, text) {
  if (!isUiFile(file)) return [];
  const lines = text.split("\n");
  return (file.endsWith(".css") ? cssHits(text) : tsxHits(file, text))
    .map((hit) => ({ ...hit, file, source: lines[hit.line - 1].trim() }));
}

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 32 << 20, stdio: ["ignore", "pipe", "ignore"] });

function hitsBefore(root, base, file) {
  try { return uiHits(file, git(root, "show", `${base}:${file}`)); } catch { return []; }
}

export function checkUi(root, base = baseRevision(root)) {
  if (!base) return [];
  const tracked = git(root, "diff", "--no-renames", "--name-only", "-z", base, "--", "src");
  const added = git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", "src");
  const files = [...new Set((tracked + added).split("\0"))].filter(isUiFile);
  const now = files.filter((file) => existsSync(join(root, file))).flatMap((file) => uiHits(file, readFileSync(join(root, file), "utf8")));
  if (!now.length) return [];
  const old = files.flatMap((file) => hitsBefore(root, base, file));
  return Object.entries(UI_RULES).flatMap(([rule, fix]) => {
    const kept = old.filter((hit) => hit.rule === rule).map((hit) => hit.source);
    const hits = now.filter((hit) => hit.rule === rule);
    const extra = hits.length - kept.length;
    if (extra <= 0) return [];
    const fresh = hits.filter((hit) => {
      const at = kept.indexOf(hit.source);
      if (at >= 0) kept.splice(at, 1);
      return at < 0;
    });
    const places = new Map(fresh.map(({ file, line }) => [`${file}:${line}`, file]));
    return [...places].slice(0, 5).map(([place, file]) => ({ rule, file, message: `${place} ${fix}` }));
  });
}
