import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { ESLint } from "eslint";
import { classifyComment } from "./comment-lint-plugin.mjs";
import { checkComments, scanCssComments, scanJsComments, scanPythonComments, scanShellComments, scanTypstComments } from "./comment-guard.mjs";

const REPO_ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

function makeTempDir(files) {
  const root = mkdtempSync(join(tmpdir(), "comment-lint-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return root;
}

test("classifyComment allows directives, licenses, shebangs, and valid External comments", () => {
  const allowed = [
    { kind: "Shebang", value: "/usr/bin/env node", category: "shebang" },
    { kind: "Line", value: "/ <reference types=\"node\" />", category: "directive" },
    { kind: "Line", value: " @ts-expect-error narrowing verified at runtime", category: "directive" },
    { kind: "Line", value: " @ts-ignore third-party type mismatch", category: "directive" },
    { kind: "Line", value: " eslint-disable-next-line @next/next/no-img-element", category: "directive" },
    { kind: "Block", value: " eslint-disable @typescript-eslint/no-require-imports ", category: "directive" },
    { kind: "Line", value: " oxlint-disable-next-line nextjs/no-html-link-for-pages", category: "directive" },
    { kind: "Block", value: " v8 ignore next ", category: "directive" },
    { kind: "Block", value: " c8 ignore start ", category: "directive" },
    { kind: "Block", value: " istanbul ignore next ", category: "directive" },
    { kind: "Line", value: " prettier-ignore", category: "directive" },
    { kind: "Block", value: " @vitest-environment node ", category: "directive" },
    { kind: "Block", value: "* @vitest-environment happy-dom ", category: "directive" },
    { kind: "Block", value: " @__PURE__ ", category: "directive" },
    { kind: "Block", value: " webpackChunkName: \"chart\" ", category: "directive" },
    { kind: "Line", value: " SPDX-License-Identifier: MIT", category: "license" },
    { kind: "Line", value: " Copyright (c) 2026 Example Corp", category: "license" },
    { kind: "Line", value: " Copyright © 2026 Example Corp", category: "license" },
    { kind: "Line", value: " Copyright 2026 Example Corp", category: "license" },
    { kind: "Line", value: " Geist v1.9.2 (SIL Open Font License 1.1)", category: "license" },
    { kind: "Line", value: " External (Safari): focus() drops selection unless called inside user gesture.", category: "external" },
    { kind: "Block", value: " External (PostgREST): silently caps responses at max-rows unless ranged. ", category: "external" },
  ];

  for (const item of allowed) {
    const res = classifyComment({ kind: item.kind, value: item.value });
    assert.deepEqual(res, { allowed: true, category: item.category }, JSON.stringify(item));
  }
});

test("classifyComment rejects prose, JSDoc, malformed External tags, and hack/TODO markers", () => {
  const disallowed = [
    { kind: "Line", value: " Compute the total across pages", reason: "unnecessary" },
    { kind: "Line", value: " === Section 1 ===", reason: "unnecessary" },
    { kind: "Line", value: "/ not a typescript reference directive", reason: "unnecessary" },
    { kind: "Line", value: " eslint complains if we remove this variable", reason: "unnecessary" },
    { kind: "Block", value: "* Adds two numbers together. ", reason: "jsdoc" },
    { kind: "Block", value: "* External (Safari): JSDoc blocks are not allowed even with External tag. ", reason: "jsdoc" },
    { kind: "Line", value: " External: missing external source in parentheses", reason: "malformed-external" },
    { kind: "Line", value: " External (): empty source in parentheses", reason: "malformed-external" },
    { kind: "Line", value: " External (x): short source", reason: "malformed-external" },
    { kind: "Line", value: " External (Safari): short", reason: "malformed-external" },
    { kind: "Line", value: " External (Safari): TODO remove this once Safari fixes focus", reason: "forbidden-marker" },
    { kind: "Line", value: " External (Chrome): HACK around layout jitter", reason: "forbidden-marker" },
    { kind: "Line", value: " External (Node): FIXME check upstream issue", reason: "forbidden-marker" },
  ];

  for (const item of disallowed) {
    const res = classifyComment({ kind: item.kind, value: item.value });
    assert.deepEqual(res, { allowed: false, reason: item.reason }, JSON.stringify(item));
  }
});

test("scanCssComments, scanTypstComments, scanShellComments, and scanPythonComments respect language syntax", () => {
  const css = [
    "/* External (Safari 17): backdrop-filter needs -webkit- prefix. */",
    "/* SPDX-License-Identifier: MIT */",
    '.icon::before { content: "/* literal string */"; }',
    "/* Explain our spacing scale */",
  ].join("\n");
  assert.deepEqual(scanCssComments(css), [{ line: 4, reason: "unnecessary" }]);

  const typst = [
    "// External (Typst): zero-width strut keeps line height consistent.",
    '#let url = "https://example.com//not-a-comment"',
    "/* outer /* nested */ prose */",
    "// plain typst comment",
  ].join("\n");
  assert.deepEqual(scanTypstComments(typst), [
    { line: 3, reason: "unnecessary" },
    { line: 4, reason: "unnecessary" },
  ]);

  const shell = [
    "#!/usr/bin/env bash",
    "# shellcheck disable=SC2086",
    "# External (bash): parse dotenv via Node instead of source.",
    'arr=(a b); echo "${#arr[@]}" "#not a comment" \'#also not\'',
    "cat <<'EOF'",
    "# template comment inside heredoc is content, not shell comment",
    "EOF",
    "# plain shell comment",
  ].join("\n");
  assert.deepEqual(scanShellComments(shell), [{ line: 8, reason: "unnecessary" }]);

  const py = [
    "#!/usr/bin/env python3",
    "# /// script",
    '# requires-python = ">=3.12"',
    "# ///",
    "# External (PostgreSQL): DELETE acquires tuple lock before BEFORE triggers.",
    'msg = "# inside string"',
    'doc = """',
    "# inside multiline string",
    '"""',
    "x = 1  # type: ignore[assignment]",
    "# plain python comment",
  ].join("\n");
  assert.deepEqual(scanPythonComments(py), [{ line: 11, reason: "unnecessary" }]);

  const js = [
    'const url = "https://example.com";',
    "/** JSDoc */",
    "// External (V8): Array.prototype.sort is guaranteed stable since ES2019.",
    "// plain js comment",
  ].join("\n");
  assert.deepEqual(scanJsComments(js, "scripts/sample.mjs"), [
    { line: 2, reason: "jsdoc" },
    { line: 4, reason: "unnecessary" },
  ]);
});

test("checkComments catches disallowed comments in CSS, Typst, shell, Python, and script files", () => {
  const root = makeTempDir({
    "src/components/a.css": "/* plain css comment */\n.a { color: red; }\n",
    "src/lib/workbook-v2/render/page.typ": "// plain typst note\n#let x = 1\n",
    "scripts/tool.mjs": "// plain script note\nexport const x = 1;\n",
    "scripts/run.sh": "#!/usr/bin/env bash\n# plain shell note\necho ok\n",
    "scripts/plot.py": "# plain py note\nx = 1\n",
    "src/vendor/lib.css": "/* vendored comment ignored */\n",
  });
  try {
    const violations = checkComments(root);
    assert.deepEqual(
      violations.map((v) => v.file).sort(),
      [
        "scripts/plot.py",
        "scripts/run.sh",
        "scripts/tool.mjs",
        "src/components/a.css",
        "src/lib/workbook-v2/render/page.typ",
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ESLint config enforces unica-comments/no-unnecessary-comments and exempts generated DB files", async () => {
  const eslint = new ESLint({ cwd: REPO_ROOT });

  const bad = await eslint.lintText(
    "// Useless prose comment\nexport const value = 1;\n",
    { filePath: join(REPO_ROOT, "src/lib/example-check.ts") },
  );
  const badRules = bad[0].messages.map((m) => m.ruleId);
  assert.ok(badRules.includes("unica-comments/no-unnecessary-comments"), JSON.stringify(bad[0].messages));

  const good = await eslint.lintText(
    "// External (Safari): focus requires a synchronous user gesture.\n// SPDX-License-Identifier: MIT\nexport const value = 1;\n",
    { filePath: join(REPO_ROOT, "src/lib/example-check.ts") },
  );
  const goodCommentErrors = good[0].messages.filter((m) => m.ruleId === "unica-comments/no-unnecessary-comments");
  assert.deepEqual(goodCommentErrors, []);

  const generated = await eslint.lintText(
    "// Auto-generated file header\nexport type Generated = string;\n",
    { filePath: join(REPO_ROOT, "src/lib/database.types.ts") },
  );
  const generatedCommentErrors = generated[0].messages.filter((m) => m.ruleId === "unica-comments/no-unnecessary-comments");
  assert.deepEqual(generatedCommentErrors, []);
});

test("Oxlint config enforces unica-comments/no-unnecessary-comments via jsPlugins", () => {
  const dir = makeTempDir({
    "bad.ts": "// Useless prose comment\nexport const a = 1;\n",
    "good.ts": "// External (Node.js): fs.rename fails across mount points with EXDEV.\nexport const a = 1;\n",
  });
  const bin = join(REPO_ROOT, "node_modules", ".bin", process.platform === "win32" ? "oxlint.cmd" : "oxlint");
  const runOxlint = (file) => {
    const cmd = process.platform === "win32" ? (process.env.ComSpec || "cmd.exe") : bin;
    const args = process.platform === "win32"
      ? ["/d", "/c", bin, "-c", join(REPO_ROOT, ".oxlintrc.json"), file]
      : ["-c", join(REPO_ROOT, ".oxlintrc.json"), file];
    return execFileSync(cmd, args, { cwd: REPO_ROOT, encoding: "utf8", stdio: "pipe" });
  };
  try {
    runOxlint(join(dir, "good.ts"));
    assert.throws(
      () => runOxlint(join(dir, "bad.ts")),
      (err) => {
        const out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
        return out.includes("unica-comments(no-unnecessary-comments)");
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
