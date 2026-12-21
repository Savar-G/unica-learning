import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript";

const EXPECTED_PACKAGE_NAME = "unica-learning-landing-page";
const ALLOWED_REPO_SKILLS = new Set(["qa", "reference-extract", "verify"]);
const ALLOWED_BROWSER_AUTOMATION = new Set([
  "src/lib/print-engine-chromium.ts",
  "scripts/workbook-sample-browser.ts",
  "scripts/workbook-page-gate-set.mjs",
  "scripts/parent-journey/journey.mjs",
]);
const PERFORMANCE_SPECS = new Set([
  "scripts/perf/design-lock.spec.ts",
  "scripts/perf/placement.spec.ts",
  "scripts/perf/visitor.spec.ts",
]);
const BROWSER_AUTOMATION_PKG = /^(?:@playwright\/|playwright(?:-core)?$|puppeteer(?:-core)?$)/;
const BANNED_SCHEMA_RE = /["']@type["']\s*:\s*["'](?:FAQPage|HowTo|Review|AggregateRating)["']/;
const COMPETITOR_RE = /\b(?:Kumon|Mathnasium|Sylvan|Oxford Learning|Russian School of Math|Spirit of Math|IXL|Prodigy)\b/i;
const MONEY_BACK_RE = /money-back guarantee/i;
const GRADE_ZERO_RE = /\bgrade\s+0\b/i;
const TUTOR_WORD_RE = /\btutor\b/i;
const MIGRATION_14_RE = /^(\d{14})_[a-z][a-z0-9_]*\.sql$/;
const PARENT_CSS_RE = /^(?:src\/ds\/styles\/parent-[^/]+\.css|src\/components\/parent-(?!reviews\.css)[^/]+\.css|src\/components\/scan-page-results\.css)$/;
const HEAVY_WEIGHT_RE = /(?:font-weight\s*:\s*(?:[6-9]00|bold|bolder)\b|(?:^|[;{\s])font\s*:[^;{}]*\b(?:[6-9]00|bold|bolder)\b|var\(\s*--parent-[a-z-]+-weight\s*,\s*(?:[6-9]00|bold|bolder)\s*\))/i;
const ACCENT_OR_SUN_BG_RE = /background(?:-color)?\s*:[^;]*(?:var\(--(?:accent|tang|sun)\)|#ff6a3d|#ffc93c)/i;
const WHITE_TEXT_RE = /(?:^|;)\s*color\s*:\s*(?:#fff(?:fff)?\b|white\b|var\(--bg\))/i;
const RESERVED_SR_CLASS_RE = /(?:^|[\s,>+~{(])\.sr(?![\w-])/;
const ADHOC_EMAIL_REGEX_RE = /\/[^\n/]*@[^\n/]*\\\.[^\n/]*\/[a-z]*/g;
const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "out", "build", "vendor"]);

function toPosix(p) {
  return p.split("\\").join("/");
}

function walkByExt(rootDir, relDir, extRe, out = []) {
  const full = join(rootDir, relDir);
  if (!existsSync(full)) return out;
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    const rel = toPosix(join(relDir, entry.name));
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walkByExt(rootDir, rel, extRe, out);
    } else if (extRe.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

function runtimeImportSpecifiers(source) {
  const specs = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const allNamedTypeOnly = clause && !clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)
        && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((e) => e.isTypeOnly);
      if (!clause?.isTypeOnly && !allNamedTypeOnly && ts.isStringLiteralLike(node.moduleSpecifier)) {
        specs.push(node.moduleSpecifier.text);
      }
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      const isDyn = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isReq = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if ((isDyn || isReq) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        specs.push(node.arguments[0].text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specs;
}

function resolveLocalModule(rootDir, fromRel, target) {
  let base;
  if (target.startsWith("@/")) base = posix.normalize(`src/${target.slice(2)}`);
  else if (target.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(fromRel), target));
  else return null;
  const clean = base.replace(/\.[cm]?[jt]sx?$/, "");
  const candidates = [
    base,
    `${clean}.ts`, `${clean}.tsx`, `${clean}.mts`, `${clean}.js`, `${clean}.mjs`,
    `${clean}/index.ts`, `${clean}/index.tsx`, `${clean}/index.js`,
  ];
  for (const rel of candidates) {
    const full = join(rootDir, rel);
    if (existsSync(full) && statSync(full).isFile()) return rel;
  }
  return null;
}

function checkWorkerSentryImports(rootDir) {
  const roots = [
    ...walkByExt(rootDir, "worker/maya-voice/src", /\.(ts|tsx|mts)$/).filter((f) => !/\.test\./.test(f)),
    ...["scripts/workbook-worker.ts", "scripts/retention-worker.ts"].filter((f) => existsSync(join(rootDir, f))),
  ].sort();

  const visited = new Set();
  const queue = roots.map((r) => [r, [r]]);
  const violations = [];

  while (queue.length > 0) {
    const [file, chain] = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);
    const raw = readFileSync(join(rootDir, file), "utf8");
    const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true, kind);
    for (const target of runtimeImportSpecifiers(sf)) {
      if (target === "@sentry/nextjs" || target.startsWith("@sentry/nextjs/")) {
        violations.push({
          rule: "no-worker-sentry-nextjs",
          file,
          message: `${file} imports "${target}" via worker graph (${chain.join(" -> ")}). Use @sentry/node or runtime-agnostic helpers in modules reachable by workers.`,
        });
      } else {
        const next = resolveLocalModule(rootDir, file, target);
        if (next && !visited.has(next)) queue.push([next, [...chain, next]]);
      }
    }
  }
  return violations;
}

const WORKER_CACHE_ONLY_ENTRIES = new Set([".vite", ".vite-temp", ".cache"]);

function checkNoWorkerNodeModules(rootDir) {
  const workerDir = join(rootDir, "worker");
  if (!existsSync(workerDir)) return [];
  const violations = [];
  for (const entry of readdirSync(workerDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const nm = join(workerDir, entry.name, "node_modules");
    if (!existsSync(nm)) continue;
    const installed = readdirSync(nm).filter((name) => !WORKER_CACHE_ONLY_ENTRIES.has(name));
    if (installed.length > 0) {
      violations.push({
        rule: "no-worker-node-modules",
        file: `worker/${entry.name}/node_modules`,
        message: `worker/${entry.name}/node_modules contains installed packages (${installed.slice(0, 3).join(", ")}). Never run npm install inside worker/*; install at repo root.`,
      });
    }
  }
  return violations;
}

function checkNoSiteLfs(rootDir) {
  const attrPath = join(rootDir, ".gitattributes");
  if (!existsSync(attrPath)) return [];
  const violations = [];
  for (const rawLine of readFileSync(attrPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (!/\bfilter=lfs\b/.test(line)) continue;
    const pattern = line.split(/\s+/)[0];
    if (!pattern.startsWith(".design/")) {
      violations.push({
        rule: "no-site-lfs",
        file: ".gitattributes",
        message: `.gitattributes tracks "${pattern}" in Git LFS. Only .design/ media may use LFS because Vercel builds with LFS off.`,
      });
    }
  }
  return violations;
}

function checkPackageName(rootDir) {
  const pkgPath = join(rootDir, "package.json");
  if (!existsSync(pkgPath)) return [];
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (pkg.name !== EXPECTED_PACKAGE_NAME) {
    return [{
      rule: "package-name-contract",
      file: "package.json",
      message: `package.json "name" is "${pkg.name}" (must remain "${EXPECTED_PACKAGE_NAME}" for .design-sync).`,
    }];
  }
  return [];
}

function checkNoDuplicateRoutes(pageRoutes) {
  const byRoute = new Map();
  for (const { file, route } of pageRoutes) {
    const list = byRoute.get(route) ?? [];
    list.push(file);
    byRoute.set(route, list);
  }
  const violations = [];
  for (const [route, files] of byRoute.entries()) {
    if (files.length > 1) {
      violations.push({
        rule: "no-duplicate-routes",
        file: files.join(", "),
        message: `Duplicate Next.js route "${route}" defined by: ${files.join(", ")}.`,
      });
    }
  }
  return violations;
}

function checkBrowserAutomationImports(rootDir) {
  const files = [
    ...walkByExt(rootDir, "src", /\.(ts|tsx|mts|js|mjs)$/),
    ...walkByExt(rootDir, "scripts", /\.(ts|tsx|mts|js|mjs)$/),
    ...walkByExt(rootDir, "worker/maya-voice/src", /\.(ts|tsx|mts|js|mjs)$/),
  ].sort();
  const violations = [];
  for (const file of files) {
    if (ALLOWED_BROWSER_AUTOMATION.has(file)) continue;
    const raw = readFileSync(join(rootDir, file), "utf8");
    if (!/playwright|puppeteer/.test(raw)) continue;
    const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true, kind);
    for (const target of runtimeImportSpecifiers(sf)) {
      if (target === "@playwright/test" && PERFORMANCE_SPECS.has(file)) continue;
      if (BROWSER_AUTOMATION_PKG.test(target)) {
        violations.push({
          rule: "no-browser-automation-import",
          file,
          message: `${file} imports "${target}". Use aside for browser checks. Only the print engine, workbook sample tools, parent-journey pilot and designated performance specs have browser automation exceptions.`,
        });
      }
    }
  }
  return violations;
}

function hasDeskTutorCopy(file, raw) {
  const sf = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found = null;
  const visit = (node) => {
    if (found) return;
    if (ts.isJsxText(node) && TUTOR_WORD_RE.test(node.text)) {
      found = node.text.trim().slice(0, 60);
    } else if (ts.isStringLiteralLike(node) && TUTOR_WORD_RE.test(node.text)) {
      const txt = node.text;
      const isRouteOrImport = txt.startsWith("/") || txt.startsWith("@/") || txt.startsWith("./") || txt.startsWith("../");
      const isNonCopyParent = ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) || ts.isLiteralTypeNode(node.parent);
      if (!isRouteOrImport && !isNonCopyParent) found = txt.slice(0, 60);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function checkSchemaAndCopy(rootDir, stripComments) {
  const srcFiles = walkByExt(rootDir, "src", /\.(ts|tsx|mts|js|mjs)$/).filter((f) => !/\.test\.[cm]?[jt]sx?$/.test(f)).sort();
  const violations = [];
  for (const file of srcFiles) {
    const raw = readFileSync(join(rootDir, file), "utf8");
    const isCustomerUi = /^src\/(?:app\/\(site\)|components|ds)\//.test(file);
    const isDeskUi = /^src\/app\/\(product\)\/tutor\//.test(file) || /^src\/components\/desk[^/]*\.tsx$/.test(file);
    const mayMatch = BANNED_SCHEMA_RE.test(raw) || (isCustomerUi && (COMPETITOR_RE.test(raw) || MONEY_BACK_RE.test(raw) || GRADE_ZERO_RE.test(raw)));
    const stripped = mayMatch ? stripComments(raw, file) : raw;

    if (BANNED_SCHEMA_RE.test(stripped)) {
      violations.push({
        rule: "no-banned-schema-markup",
        file,
        message: `${file} contains banned JSON-LD @type (FAQPage, HowTo, Review, or AggregateRating; D-319).`,
      });
    }
    if (isCustomerUi) {
      const allowsCompetitors = /^src\/app\/\(site\)\/(?:blog|resources)\//.test(file);
      if (!allowsCompetitors && COMPETITOR_RE.test(stripped)) {
        const hit = stripped.match(COMPETITOR_RE)?.[0];
        violations.push({
          rule: "no-competitor-brand-leak",
          file,
          message: `${file} names competitor "${hit}" outside /resources and /blog (D-064/D-074/D-152).`,
        });
      }
      if (MONEY_BACK_RE.test(stripped)) {
        violations.push({
          rule: "no-banned-copy-phrases",
          file,
          message: `${file} uses banned phrase "money-back guarantee" (replaced by "First month free", D-144).`,
        });
      }
      if (GRADE_ZERO_RE.test(stripped)) {
        violations.push({
          rule: "no-banned-copy-phrases",
          file,
          message: `${file} writes "grade 0" in customer UI; write "Kindergarten" instead.`,
        });
      }
    }
    if (isDeskUi && TUTOR_WORD_RE.test(raw)) {
      const hit = hasDeskTutorCopy(file, raw);
      if (hit) {
        violations.push({
          rule: "no-banned-copy-phrases",
          file,
          message: `${file} shows the word "tutor" in child desk UI (${JSON.stringify(hit)}). Use "AI Teaching Assistant" or "Maya".`,
        });
      }
    }
  }
  return violations;
}

export function scanPolicy(rootDir) {
  const accentContrastCounts = {};
  const cssFiles = walkByExt(rootDir, "src", /\.css$/).sort();
  const parentHeavyWeights = [];
  const reservedSrClasses = [];
  for (const file of cssFiles) {
    const clean = readFileSync(join(rootDir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    if (file !== "src/ds/styles/base.css" && RESERVED_SR_CLASS_RE.test(clean)) {
      reservedSrClasses.push(file);
    }
    if (PARENT_CSS_RE.test(file) && HEAVY_WEIGHT_RE.test(clean)) {
      parentHeavyWeights.push({ file, match: clean.match(HEAVY_WEIGHT_RE)?.[0] ?? "font-weight > 500" });
    }
    let badContrast = 0;
    for (const block of clean.matchAll(/[^{}]+\{([^{}]+)\}/g)) {
      if (ACCENT_OR_SUN_BG_RE.test(block[1]) && WHITE_TEXT_RE.test(block[1])) badContrast++;
    }
    if (badContrast > 0) accentContrastCounts[file] = badContrast;
  }

  const migDir = join(rootDir, "supabase/migrations");
  const migrationFiles = existsSync(migDir)
    ? readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()
    : [];
  const legacyMigrations = migrationFiles.filter((f) => !MIGRATION_14_RE.test(f));

  const adhocEmailRegexCounts = {};
  const srcCodeFiles = walkByExt(rootDir, "src", /\.(ts|tsx|mts|js|mjs)$/)
    .filter((f) => !/\.test\.[cm]?[jt]sx?$/.test(f) && f !== "src/lib/input-validation.ts")
    .sort();
  for (const file of srcCodeFiles) {
    const raw = readFileSync(join(rootDir, file), "utf8");
    const matches = raw.match(ADHOC_EMAIL_REGEX_RE);
    if (matches && matches.length > 0) adhocEmailRegexCounts[file] = matches.length;
  }

  return { accentContrastCounts, parentHeavyWeights, reservedSrClasses, migrationFiles, legacyMigrations, adhocEmailRegexCounts };
}

function checkNoThirdPartySkills(rootDir) {
  const violations = [];
  const approved = new Set();
  const lockPath = join(rootDir, "skills-lock.json");
  if (existsSync(lockPath)) {
    const lock = readFileSync(lockPath, "utf8").replaceAll("\r\n", "\n");
    if (createHash("sha256").update(lock).digest("hex") === "7404ab9e65cd0c8c4ad416fcf26394f0cf90a781aaf606e76a0f717f7e2380b6") {
      const content = createHash("sha256");
      for (const name of Object.keys(JSON.parse(lock).skills)) {
        const dir = join(rootDir, ".agents/skills", name);
        if (existsSync(dir) && lstatSync(dir).isDirectory()) {
          for (const path of readdirSync(dir, { recursive: true }).map(toPosix).sort()) {
            const file = join(dir, path);
            const stat = lstatSync(file);
            if (stat.isDirectory()) continue;
            content.update(`.agents/skills/${name}/${path}\0`);
            if (stat.isFile()) content.update(readFileSync(file, "utf8").replaceAll("\r\n", "\n"));
            content.update("\0");
          }
        }
        const config = join(dir, "agents/openai.yaml");
        if (existsSync(join(dir, "SKILL.md")) && existsSync(config) &&
            /^policy:\r?\n  allow_implicit_invocation: false$/m.test(readFileSync(config, "utf8"))) {
          approved.add(name);
        } else {
          violations.push({
            rule: "no-third-party-skills",
            file: `.agents/skills/${name}`,
            message: `Restore ${name} with explicit invocation only.`,
          });
        }
      }
      if (content.digest("hex") !== "2b560acb7b6ed81b29a3ff1028892f2bbb5144abee592164eea9cc6ca1ab1d74") {
        violations.push({
          rule: "no-third-party-skills",
          file: ".agents/skills",
          message: "The installed third-party skill files differ from the reviewed Codex version.",
        });
      }
    } else {
      violations.push({
        rule: "no-third-party-skills",
        file: "skills-lock.json",
        message: "Only the pinned Matt Pocock and Tstack skill packs are approved.",
      });
    }
  }
  for (const dir of [".agents/skills", ".claude/skills"]) {
    const full = join(rootDir, dir);
    if (!existsSync(full)) continue;
    for (const entry of readdirSync(full, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      if (dir === ".agents/skills" && approved.has(entry.name)) continue;
      if (!ALLOWED_REPO_SKILLS.has(entry.name)) {
        violations.push({
          rule: "no-third-party-skills",
          file: `${dir}/${entry.name}`,
          message: `${dir}/${entry.name} is not an approved repo skill.`,
        });
      }
    }
  }
  return violations;
}

export function checkPolicy(rootDir, baseline, { pageRoutes, stripComments }) {
  const scan = scanPolicy(rootDir);
  const violations = [
    ...checkNoDuplicateRoutes(pageRoutes),
    ...checkWorkerSentryImports(rootDir),
    ...checkNoWorkerNodeModules(rootDir),
    ...checkNoSiteLfs(rootDir),
    ...checkPackageName(rootDir),
    ...checkBrowserAutomationImports(rootDir),
    ...checkSchemaAndCopy(rootDir, stripComments),
    ...checkNoThirdPartySkills(rootDir),
  ];
  const tightenable = [];

  for (const file of scan.reservedSrClasses) {
    violations.push({
      rule: "no-reserved-sr-class",
      file,
      message: `${file} defines selector ".sr", which is reserved for screen-reader-only text in src/ds/styles/base.css.`,
    });
  }

  for (const { file, match } of scan.parentHeavyWeights) {
    violations.push({
      rule: "parent-font-weight-cap",
      file,
      message: `${file} sets "${match}". Parent dashboard typography is capped at font-weight <= 500 (300/400/500 only).`,
    });
  }

  const contrastBaseline = baseline.accentContrastCounts ?? {};
  for (const [file, count] of Object.entries(scan.accentContrastCounts)) {
    const limit = contrastBaseline[file] ?? 0;
    if (count > limit) {
      violations.push({
        rule: "no-new-accent-contrast-bug",
        file,
        message: `${file} has ${count} white-on-accent/sun CSS block(s) (limit ${limit}). Use --tang-ink (#b43d12) for white text on orange, or --ink on --sun.`,
      });
    } else if (file in contrastBaseline && count < contrastBaseline[file]) {
      tightenable.push(`accentContrastCounts:${file} (${contrastBaseline[file]} -> ${count})`);
    }
  }
  for (const file of Object.keys(contrastBaseline)) {
    if (!(file in scan.accentContrastCounts)) tightenable.push(`accentContrastCounts:${file} (${contrastBaseline[file]} -> 0)`);
  }

  const allowedLegacy = new Set(baseline.legacyMigrations ?? []);
  const seen14 = new Map();
  for (const file of scan.migrationFiles) {
    const match = MIGRATION_14_RE.exec(file);
    if (!match) {
      if (!allowedLegacy.has(file)) {
        violations.push({
          rule: "migration-filename-format",
          file: `supabase/migrations/${file}`,
          message: `supabase/migrations/${file} must use 14-digit UTC timestamp + snake_case: <yyyymmddHHMMSS>_<name>.sql.`,
        });
      }
      continue;
    }
    const tsPrefix = match[1];
    const prev = seen14.get(tsPrefix);
    if (prev) {
      violations.push({
        rule: "migration-filename-format",
        file: `supabase/migrations/${file}`,
        message: `supabase/migrations/${file} reuses 14-digit timestamp ${tsPrefix} already used by ${prev}.`,
      });
    } else {
      seen14.set(tsPrefix, file);
    }
  }
  const currentLegacy = new Set(scan.legacyMigrations);
  for (const file of allowedLegacy) {
    if (!currentLegacy.has(file)) tightenable.push(`legacyMigrations:${file} (removed)`);
  }

  const emailBaseline = baseline.adhocEmailRegexCounts ?? {};
  for (const [file, count] of Object.entries(scan.adhocEmailRegexCounts)) {
    const limit = emailBaseline[file] ?? 0;
    if (count > limit) {
      violations.push({
        rule: "no-adhoc-email-regex",
        file,
        message: `${file} defines ${count} ad-hoc email regex literal(s) (limit ${limit}). Use isValidEmail from "@/lib/input-validation" instead.`,
      });
    } else if (file in emailBaseline && count < emailBaseline[file]) {
      tightenable.push(`adhocEmailRegexCounts:${file} (${emailBaseline[file]} -> ${count})`);
    }
  }
  for (const file of Object.keys(emailBaseline)) {
    if (!(file in scan.adhocEmailRegexCounts)) tightenable.push(`adhocEmailRegexCounts:${file} (${emailBaseline[file]} -> 0)`);
  }

  return { violations, tightenable, scan };
}
