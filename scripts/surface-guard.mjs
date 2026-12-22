import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { baseRevision } from "./rpc-compat.mjs";

const TOKEN_FILES = new Set(["src/ds/styles/warm.css", "src/ds/styles/base.css"]);
const STAFF_COMPONENTS = /^src\/components\/(?:admin-[^/]+|delete-family|plan-cancel-recovery|plan-start-stuck|start-plan)\.tsx$/;
const LEGAL_PAGE = /^src\/app\/\(site\)\/(?:privacy|terms)\//;
const COPY_ATTRIBUTES = new Set(["alt", "aria-label", "aria-description", "description", "label", "lead", "placeholder", "title"]);
const ICON_PACKAGE = /^(?:lucide|@heroicons\/|heroicons|react-icons|@fortawesome\/|@phosphor-icons\/|phosphor-react|@tabler\/icons|@radix-ui\/react-icons|@mui\/icons-material)/;

const COPY_RULES = [
  {
    re: /\b(?:Stripe|Supabase|OpenRouter|Vercel|Resend|LiveKit|PostHog|AssemblyAI|ElevenLabs|Inworld|Cartesia|Anthropic|OpenAI|Sentry)\b/,
    allowed: LEGAL_PAGE,
    fix: 'Name providers only on /privacy and /terms. Write "our payment provider" or "an AI service".',
  },
  { re: /\bD-\d{3}\b|\bUNI-\d+\b/, fix: "Remove the internal ticket or decision number." },
  { re: /\b(?:pilot|beta)\b/i, fix: "Present Unica as a real product (D-012)." },
  { re: /\bvoice calls?\b/i, allowed: LEGAL_PAGE, fix: "Family voice is not released. See docs/facts.md." },
  {
    re: /\b(?:Savar|Cedric)\b/,
    allowed: /^src\/(?:app\/\(site\)\/our-story\/|components\/story\.tsx$)/,
    fix: "Founder names belong on /our-story and in founder-signed emails (D-060).",
  },
];

function walk(root, rel, match, out = []) {
  if (!existsSync(join(root, rel))) return out;
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) walk(root, path, match, out);
    else if (match.test(path)) out.push(path);
  }
  return out;
}

const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const PICKS_VALUE = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

function jsxSlot(node) {
  let at = node;
  while (
    ts.isParenthesizedExpression(at.parent)
    || (ts.isConditionalExpression(at.parent) && at.parent.condition !== at)
    || (ts.isBinaryExpression(at.parent) && PICKS_VALUE.has(at.parent.operatorToken.kind))
  ) at = at.parent;
  const slot = ts.isJsxExpression(at.parent) ? at.parent.parent : at.parent;
  if (ts.isJsxAttribute(slot)) return COPY_ATTRIBUTES.has(slot.name.getText()) ? "copy" : "attribute";
  return ts.isJsxElement(slot) || ts.isJsxFragment(slot) ? "copy" : null;
}

export function visibleCopy(file, text) {
  const out = [];
  const visit = (node) => {
    let value;
    if (ts.isJsxText(node) || node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail) {
      value = node.text;
    } else if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent) && !ts.isLiteralTypeNode(node.parent)) {
      const slot = jsxSlot(node);
      if (slot === "copy" || (!ts.isJsxAttribute(node.parent) && /\s/.test(node.text.trim()))) value = node.text;
    }
    if (value?.trim()) out.push(value.trim().replace(/\s+/g, " "));
    ts.forEachChild(node, visit);
  };
  visit(parse(file, text));
  return out;
}

export function checkCustomerCopy(root) {
  const violations = [];
  const files = [
    ...walk(root, "src/app/(site)", /\.tsx$/),
    ...walk(root, "src/app/(product)", /\.tsx$/).filter((file) => !file.startsWith("src/app/(product)/admin/")),
    ...walk(root, "src/components", /\.tsx$/).filter((file) => !STAFF_COMPONENTS.test(file) && !file.includes("/__fixtures__/")),
  ].filter((file) => !/\.test\.tsx$/.test(file));
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    const rules = COPY_RULES.filter((rule) => rule.re.test(text) && !rule.allowed?.test(file));
    if (!rules.length) continue;
    const copy = visibleCopy(file, text);
    for (const { re, fix } of rules) {
      const hit = copy.find((value) => re.test(value));
      if (hit) violations.push({ rule: "no-internal-names-in-copy", file, message: `${file} shows "${hit.match(re)[0]}" to customers. ${fix}` });
    }
  }
  return violations;
}

export function warmTokens(css) {
  const tokens = new Map();
  for (const [, name, hex] of css.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{3,8})\b/gi)) {
    if (!/^--g\d$/.test(name)) tokens.set(hex.toLowerCase(), name);
  }
  return tokens;
}

function withoutVars(declaration) {
  const next = declaration.replace(/\bvar\((?:[^()]|\([^()]*\))*\)/g, "");
  return next === declaration ? next : withoutVars(next);
}

export function rawTokenHexes(css, tokens) {
  const hits = [];
  for (const declaration of css.replace(/\/\*[\s\S]*?\*\//g, "").split(/[;{}]/)) {
    if (/^\s*--[\w-]+\s*:/.test(declaration)) continue;
    for (const [hex] of withoutVars(declaration).matchAll(/#[0-9a-f]{3,8}\b/gi)) {
      const token = tokens.get(hex.toLowerCase());
      if (token) hits.push(`${hex} is var(${token})`);
    }
  }
  return hits;
}

const checksOwnShape = (type) => type.kind === ts.SyntaxKind.UnknownKeyword
  || type.kind === ts.SyntaxKind.NullKeyword
  || (ts.isLiteralTypeNode(type) && type.literal.kind === ts.SyntaxKind.NullKeyword)
  || (ts.isUnionTypeNode(type) && type.types.every(checksOwnShape))
  || (ts.isTypeLiteralNode(type) && type.members.every((member) => ts.isPropertySignature(member) && member.type && checksOwnShape(member.type)));

const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
]);

export function trustedReplies(file, text) {
  if (!text.includes(".json()")) return [];
  const hits = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "json" && node.arguments.length === 0) {
      let at = node;
      while (
        ts.isParenthesizedExpression(at.parent) || ts.isAwaitExpression(at.parent) || ts.isConditionalExpression(at.parent)
        || (ts.isPropertyAccessExpression(at.parent) && at.parent.name.text === "catch")
        || (ts.isCallExpression(at.parent) && at.parent.expression === at)
      ) at = at.parent;
      const { parent } = at;
      const type = ts.isAsExpression(parent) || ts.isVariableDeclaration(parent) ? parent.type : undefined;
      const compared = ts.isPropertyAccessExpression(parent) && ts.isBinaryExpression(parent.parent) && EQUALITY.has(parent.parent.operatorToken.kind);
      const handedOn = (ts.isCallExpression(parent) && parent.arguments.includes(at)) || ts.isReturnStatement(parent) || ts.isArrowFunction(parent);
      if (type ? !checksOwnShape(type) : !compared && !handedOn) {
        hits.push(at.getText().replace(/\s+/g, " ").slice(0, 80));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file, text));
  return hits;
}

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 32 << 20, stdio: ["ignore", "pipe", "ignore"] });

const HTTP_METHOD = /^(?:GET|POST|PUT|PATCH|DELETE)$/;

function isRequestParameter(node) {
  if (/^(?:Next)?Request\b/.test(node.type?.getText() ?? "")) return true;
  if (node.parent.parameters[0] !== node) return false;
  for (let at = node.parent; at; at = at.parent) {
    if ((ts.isFunctionDeclaration(at) || ts.isVariableDeclaration(at)) && HTTP_METHOD.test(at.name?.getText() ?? "")) return true;
  }
  return false;
}

export function acceptsUnknownKeys(text) {
  if (text.includes("findUnknownKeysDeep(")) return false;
  if (/\bJSON\.parse\(/.test(text)) return true;
  const requests = new Set(["request"]);
  const readers = new Set();
  const visit = (node) => {
    if (ts.isParameter(node) && ts.isIdentifier(node.name) && isRequestParameter(node)) requests.add(node.name.text);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "json") {
      readers.add(node.expression.expression.getText().replace(/\.clone\(\)$/, ""));
    }
    ts.forEachChild(node, visit);
  };
  visit(parse("route.ts", text));
  return [...readers].some((name) => requests.has(name));
}

function changedFiles(root, base) {
  const tracked = git(root, "diff", "--no-renames", "--diff-filter=AM", "--name-only", "-z", base, "--", "src");
  const added = git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", "src");
  return [...new Set((tracked + added).split("\0").filter(Boolean))].filter((file) => existsSync(join(root, file)));
}

function before(root, base, file) {
  try { return git(root, "show", `${base}:${file}`); } catch { return ""; }
}

export function checkChangedSurfaces(root, base = baseRevision(root)) {
  if (!base) return [];
  const warm = join(root, "src/ds/styles/warm.css");
  const tokens = existsSync(warm) ? warmTokens(readFileSync(warm, "utf8")) : new Map();
  const violations = [];
  for (const file of changedFiles(root, base)) {
    const isRoute = /^src\/app\/api\/.*\/route\.ts$/.test(file);
    if (isRoute && !before(root, base, file) && acceptsUnknownKeys(readFileSync(join(root, file), "utf8"))) {
      violations.push({ rule: "new-route-rejects-unknown-keys", file, message: `${file} reads a JSON body and ignores keys it does not know. Reject them with findUnknownKeysDeep from @/lib/input-validation.` });
    }
    const isCss = file.endsWith(".css") && !TOKEN_FILES.has(file);
    const isClient = /^src\/(?:components|hooks)\/.*\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file);
    if (!isCss && !isClient) continue;
    const find = (text) => (isCss ? rawTokenHexes(text, tokens) : trustedReplies(file, text));
    const now = find(readFileSync(join(root, file), "utf8"));
    if (!now.length) continue;
    const old = find(before(root, base, file));
    if (now.length <= old.length) continue;
    const fresh = now.find((hit) => !old.includes(hit)) ?? now.at(-1);
    violations.push(isCss
      ? { rule: "no-new-raw-token-hex", file, message: `${file} hard-codes a Warm token: ${fresh}.` }
      : { rule: "no-new-unchecked-reply", file, message: `${file} trusts a reply without checking its shape: ${fresh}. Type it as unknown and pass it through a reader that rejects a bad 200.` });
  }
  return violations;
}

export function checkIconPackages(root) {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) return [];
  const { dependencies = {}, devDependencies = {} } = JSON.parse(readFileSync(manifest, "utf8"));
  return Object.keys({ ...dependencies, ...devDependencies }).filter((name) => ICON_PACKAGE.test(name)).map((name) => ({
    rule: "no-icon-library",
    file: "package.json",
    message: `package.json adds ${name}. Draw Parent App icons in src/components/parent-icons.tsx.`,
  }));
}
