import assert from "node:assert/strict";
import { pointerFor } from "./skill-pointers.mjs";
import { execFileSync } from "node:child_process";
import { parseEnv } from "node:util";
import { readFileSync, cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { buildRatchetedBaseline, checkRepo, pageFileToRoute, scanRepo } from "./repo-guard.mjs";
import { DESIGN_FILE, TABLE_END, TABLE_START, TOKENS_FILE, typeTable, withTypeTable } from "./workbook-type-guard.mjs";

function makeTempRepo(files) {
  const root = mkdtempSync(join(tmpdir(), "repo-guard-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

const CLEAN_FILES = {
  "AGENTS.md": "# Guide\nShort guide.\n",
  "docs/feature-map.md": "| Feature | Route |\n|---|---|\n| Home | `/` |\n| Account | `/account` |\n",
  "src/app/(site)/page.tsx": "export default function Home() { return <main>Unica Learning</main>; }\n",
  "src/app/(product)/account/(dashboard)/page.tsx": "export default function Account() { return <main>Parent home</main>; }\n",
  "src/lib/math.ts": "export const add = (a: number, b: number) => a + b;\n",
};

test("pageFileToRoute strips route groups and /page.tsx cleanly", () => {
  assert.equal(pageFileToRoute("src/app/(site)/page.tsx"), "/");
  assert.equal(pageFileToRoute("src/app/(site)/blog/[slug]/page.tsx"), "/blog/[slug]");
  assert.equal(pageFileToRoute("src/app/(product)/account/(dashboard)/page.tsx"), "/account");
  assert.equal(pageFileToRoute("src/app/(product)/account/(dashboard)/workbooks/[child]/book/[workbook]/page.tsx"), "/account/workbooks/[child]/book/[workbook]");
});

test("checkRepo passes on a clean repo with matching feature map", () => {
  const root = makeTempRepo(CLEAN_FILES);
  try {
    const baseline = buildRatchetedBaseline(scanRepo(root), null);
    const res = checkRepo(root, baseline);
    assert.equal(res.ok, true, JSON.stringify(res.violations));
    assert.equal(res.violations.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("checkRepo catches every injected guardrail violation with actionable messages", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "AGENTS.md": "line\n".repeat(160),
    "src/lib/huge.ts": "export const x = 1;\n".repeat(605),
    "src/lib/escape.ts": "export const q = (db: any) => db.from('x').select('*').returns<string[]>();\n",
    "src/lib/override.ts": "export const r = (db: any) => db.from('x').select('*').overrideTypes<Array<{ id: string }>>();\n",
    "src/components/bad-copy.tsx": "export const C = () => <div>Welcome to Pagewise</div>;\n",
    "src/components/effectful.tsx": "import { useEffect } from 'react';\nexport function E() { useEffect(() => {}, []); return null; }\n",
    "src/lib/suppressed.ts": "// eslint-disable-next-line no-unused-vars\nexport const v = 1;\n",
    "src/lib/suppressed.test.ts": "// oxlint-disable-next-line no-unused-vars\nexport const t = 1;\n",
    "src/lib/feature-999.test.ts": "export {};\n",
    "src/lib/math-fix.test.ts": "export {};\n",
    "src/lib/math-fixes.test.ts": "export {};\n",
    "src/app/(site)/unmapped/page.tsx": "export default function U() { return null; }\n",
  });
  try {
    const emptyBaseline = { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [] };
    const res = checkRepo(root, emptyBaseline);
    assert.equal(res.ok, false);
    const rules = new Set(res.violations.map((v) => v.rule));
    assert.deepEqual(
      [...rules].sort(),
      [
        "agents-md-budget",
        "banned-db-escapes",
        "feature-map-coverage",
        "max-lines",
        "no-new-suppressions",
        "no-new-use-effect",
        "no-pagewise-brand",
        "no-test-sprawl",
      ],
    );
    const dbFiles = res.violations.filter((v) => v.rule === "banned-db-escapes").map((v) => v.file).sort();
    assert.deepEqual(dbFiles, ["src/lib/escape.ts", "src/lib/override.ts"]);
    const supFiles = res.violations.filter((v) => v.rule === "no-new-suppressions").map((v) => v.file).sort();
    assert.deepEqual(supFiles, ["src/lib/suppressed.test.ts", "src/lib/suppressed.ts"]);
    const sprawlFiles = res.violations.filter((v) => v.rule === "no-test-sprawl").map((v) => v.file).sort();
    assert.deepEqual(sprawlFiles, ["src/lib/feature-999.test.ts", "src/lib/math-fix.test.ts", "src/lib/math-fixes.test.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ratchet freezes legacy files and only lowers ceilings, never raises them", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/components/legacy.tsx": "import { useEffect } from 'react';\nexport function L() { useEffect(() => {}, []); useEffect(() => {}, []); return null; }\n",
  });
  try {
    const initial = buildRatchetedBaseline(scanRepo(root), null);
    assert.equal(initial.useEffectCounts["src/components/legacy.tsx"], 2);
    const grown = { ...scanRepo(root), lineCounts: { "src/lib/new.ts": 900 } };
    assert.deepEqual(buildRatchetedBaseline(grown, initial).maxLines, {});
    assert.equal(checkRepo(root, initial).ok, true);

    writeFileSync(
      join(root, "src/components/legacy.tsx"),
      "import { useEffect } from 'react';\nexport function L() { useEffect(() => {}, []); useEffect(() => {}, []); useEffect(() => {}, []); return null; }\n",
    );
    assert.equal(checkRepo(root, initial).ok, false);

    writeFileSync(
      join(root, "src/components/legacy.tsx"),
      "import { useEffect } from 'react';\nexport function L() { useEffect(() => {}, []); return null; }\n",
    );
    const shrunk = checkRepo(root, initial);
    assert.equal(shrunk.ok, true);
    assert.equal(shrunk.tightenable.length, 1);

    const next = buildRatchetedBaseline(shrunk.scan, initial);
    assert.equal(next.useEffectCounts["src/components/legacy.tsx"], 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ignores useEffect mentions inside comments and ignores generated DB files", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/components/clean.tsx": "// Avoid useEffect() here; derive state directly.\nexport const Clean = () => null;\n",
    "src/lib/database.types.ts": "export type Big = string;\n".repeat(700),
  });
  try {
    const emptyBaseline = { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [] };
    const res = checkRepo(root, emptyBaseline);
    assert.equal(res.ok, true, JSON.stringify(res.violations));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("preserves string and regex literals when stripping comments", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/components/upload.tsx": [
      "import { useEffect } from 'react';",
      'const mime = "image/*";',
      "export function Upload() { useEffect(() => {}, []); return <input accept={mime} />; }",
      "/* Upload UI */",
    ].join("\n"),
    "src/components/regex-comment.tsx": [
      'export const quote = /"/;',
      "// useEffect(() => {}, []);",
    ].join("\n"),
    "src/lib/mime-escape.ts": [
      'const mime = "image/*";',
      "export const bad = (db: any) => db.from('x').select('*').overrideTypes<string[]>();",
      "/* done */",
    ].join("\n"),
  });
  try {
    const emptyBaseline = { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [] };
    const res = checkRepo(root, emptyBaseline);
    assert.equal(res.ok, false);
    assert.deepEqual(
      res.violations.map((v) => `${v.rule}:${v.file}`).sort(),
      ["banned-db-escapes:src/lib/mime-escape.ts", "no-new-use-effect:src/components/upload.tsx"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const ENGINE = "src/lib/workbook-v2";

test("printed-book readers and fixtures cannot import v1 writer modules", () => {
  const files = {
    "src/lib/parent-schedule.ts": "import type { GeneratedWorkbook } from './workbook-generator';",
    "src/lib/workbook-solve-check.ts": "export { buildQuestion } from '@/lib/workbook-generator-items';",
    "src/lib/maya-practice/generated.ts": "type T = import('../workbook-plan.ts').WorkbookPlan;",
    "src/lib/scan-crops-chromium.test.ts": "const fixture = await import('./workbook-sample-book');",
    "src/lib/admin-store.ts": "import { readPaged } from '@/lib/workbook-run-record';",
    "src/lib/report-book-one-v1.ts": "import { planWorkbook } from '@/lib/workbook-plan';",
    "src/lib/workbook-generator.test.ts": "import { generateWorkbook } from './workbook-generator';",
  };
  assert.deepEqual(engineViolations(files).filter(v => v.startsWith("printed-book-imports ")).sort(), [
    "printed-book-imports src/lib/maya-practice/generated.ts",
    "printed-book-imports src/lib/parent-schedule.ts",
    "printed-book-imports src/lib/scan-crops-chromium.test.ts",
    "printed-book-imports src/lib/workbook-solve-check.ts",
  ]);
});
const ENGINE_CLEAN = {
  ...CLEAN_FILES,
  [`${ENGINE}/contract.ts`]: "export interface Rect { x: number }\nexport const EDGE = 36;\n",
  [`${ENGINE}/hash.ts`]: "import { createHash } from 'node:crypto';\nexport const h = (t: string) => createHash('sha256').update(t).digest('hex');\n",
  [`${ENGINE}/checks/image.ts`]: "import { inflateSync } from 'node:zlib';\nimport jsQR from 'jsqr';\nexport const i = (b: Uint8Array) => [inflateSync(b), jsQR];\nexport const k = { constructor: 1, ['a-key']: 2 }['a-key'];\n",
  [`${ENGINE}/layout/pages.ts`]: "import QRCode from 'qrcode';\nimport { EDGE, type Rect } from '../contract';\nimport raw from '../fixtures/a.json';\nexport const p = (r: Rect, level: { name: string } | null) => (level === null ? raw : [QRCode, r.x + EDGE, Math.max(1, 2), `Level ${level.name}`, { date: 1, errorCorrectionLevel: 'M' }]);\n",
  [`${ENGINE}/renderer.ts`]: "export interface Renderer { render(): Promise<void> }\n",
  [`${ENGINE}/render/typst.ts`]: "import { execFile } from 'node:child_process';\nimport { readFile } from 'node:fs/promises';\nimport type { Renderer } from '../renderer';\nexport const r: Renderer = { render: async () => { execFile('typst'); await readFile('a'); } };\n",
  [`${ENGINE}/render/page.typ`]: "// External (Typst): draws a level page model.\n#let model = json(\"pages.json\")\n",
  [`${ENGINE}/testing/sample.ts`]: "import { existsSync } from 'node:fs';\nexport const ci = existsSync('a') && process.env.CI;\n",
  [`${ENGINE}/layout/pages.test.ts`]: "import { expect, it } from 'vitest';\nimport fc from 'fast-check';\nimport { p } from './pages';\nimport { ci } from '../testing/sample';\nit('x', () => expect([p, fc, ci, new Date()]).toBeTruthy());\n",
};

function engineViolations(files) {
  const root = makeTempRepo({ ...ENGINE_CLEAN, ...files });
  try {
    return checkRepo(root, { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [] }).violations.map(({ rule, file }) => `${rule} ${file}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the workbook engine may use its own modules and its allowed packages", () => {
  assert.deepEqual(engineViolations({}), []);
});

test("the workbook engine imports nothing from the app", () => {
  const layout = `${ENGINE}/layout/bad.ts`;
  const imports = [
    [layout, "import { a } from '@/lib/math';"],
    [layout, "import type { A } from '@/lib/math';"],
    [layout, "import { add } from '../../math';"],
    [layout, "export { add } from '../../math';"],
    [layout, "export * from '../../../app/page';"],
    [layout, "import { cookies } from 'next/headers';"],
    [layout, "import next from 'next';"],
    [layout, "import React from 'react';"],
    [layout, "import { createClient } from '@supabase/supabase-js';"],
    [layout, "import 'server-only';"],
    [layout, "import sharp from 'sharp';"],
    [layout, "const m = await import('@/lib/math');"],
    [layout, "const m = await import(name);"],
    [layout, "const m = require('../../math');"],
    [layout, "let a: import('@/lib/math').A;"],
    [layout, "import { ci } from '../testing/sample';"],
    [layout, "import { it } from './pages.test';"],
    [layout, "import { r } from '../render/typst';"],
    [layout, "import type { R } from '../render/typst';"],
    [layout, "import { readFile } from 'node:fs/promises';"],
    [layout, "import fs from 'fs';"],
    [layout, "import { execFile } from 'node:child_process';"],
    [layout, "import { randomUUID } from 'node:crypto';"],
    [layout, "import crypto from 'node:crypto';"],
    [layout, "import * as crypto from 'node:crypto';"],
    [layout, "import { deflateSync } from 'node:zlib';"],
    [layout, "import { inflateSync, createGunzip } from 'node:zlib';"],
    [layout, "import zlib from 'node:zlib';"],
    [layout, "import * as zlib from 'node:zlib';"],
    [layout, "export { randomUUID } from 'node:crypto';"],
    [layout, "export * from 'node:zlib';"],
    [layout, "const { randomUUID } = await import('node:crypto');"],
    [`${ENGINE}/render/bad.ts`, "import { a } from '@/lib/math';"],
    [`${ENGINE}/render/bad.ts`, "import https from 'node:https';"],
    [`${ENGINE}/render/bad.ts`, "import { randomUUID } from 'node:crypto';"],
    [`${ENGINE}/layout/bad.test.ts`, "import { a } from '@/lib/math';"],
    [`${ENGINE}/layout/bad.test.ts`, "import { add } from '../../math';"],
    [`${ENGINE}/testing/bad.ts`, "import { createClient } from '@supabase/supabase-js';"],
  ];
  for (const [file, line] of imports) assert.deepEqual(engineViolations({ [file]: `${line}\nexport {};\n` }), [`engine-imports ${file}`], line);
});

test("the pure part of the workbook engine has no clock, random source, network, files or settings", () => {
  const layout = `${ENGINE}/layout/bad.ts`;
  const render = `${ENGINE}/render/bad.ts`;
  const lines = [
    [layout, "export const a = new Date();"],
    [layout, "export const a = Date.now();"],
    [layout, "export const a = Math.random();"],
    [layout, "export const a = Math['random']();"],
    [layout, "export const { random } = Math;"],
    [layout, "export const a = crypto.randomUUID();"],
    [layout, "export const a = fetch('https://example.com');"],
    [layout, "export const a = globalThis.fetch;"],
    [layout, "export const a = performance.now();"],
    [layout, "export const a = process.env.X;"],
    [layout, "export const a = (n: number) => n.toLocaleString();"],
    [layout, "export const a = (s: string[]) => s.sort((x, y) => x.localeCompare(y));"],
    [layout, "export const a = new Intl.NumberFormat();"],
    [layout, "export const a = setTimeout(() => {}, 1);"],
    [layout, "export const a = eval('1');"],
    [layout, "export const a = 'a'['toLocaleUpperCase']();"],
    [layout, "export const a = 'a'[`toLocaleUpperCase`]();"],
    [layout, "export const a = 'a'?.['localeCompare']('b');"],
    [layout, "export const a = (n: number) => n['toLocaleString']();"],
    [layout, "const name = 'toLocaleString';\nexport const a = (n: number) => n[name]();"],
    [layout, "export const { toLocaleUpperCase } = 'a';"],
    [layout, "export const { toLocaleUpperCase: up } = 'a';"],
    [layout, "export const { 'toLocaleUpperCase': up } = 'a';"],
    [layout, "export const a = Reflect.get('a', 'localeCompare');"],
    [layout, "export const a = 'a'.constructor.constructor('return 1')();"],
    [layout, "export const a = (() => {})['constructor']('return 1')();"],
    [layout, "const m = Math;\nexport const a = m.random();"],
    [layout, "export const a = Math?.['random']();"],
    [render, "export const a = 'a'['toLocaleUpperCase']();"],
    [render, "export const a = new Date();"],
    [render, "export const a = Math.random();"],
    [render, "export const a = fetch('https://example.com');"],
    [render, "export const a = process.env.X;"],
  ];
  for (const [file, line] of lines) assert.deepEqual(engineViolations({ [file]: `${line}\n` }), [`engine-purity ${file}`], line);
});

test("the workbook engine has no level branch", () => {
  const file = `${ENGINE}/layout/bad.ts`;
  const lines = [
    "export const a = (level: string) => level === '3';",
    "export const a = (s: { level: { name: string } }) => s.level.name !== `3`;",
    "export const a = (level: { number: number }) => (level.number >= 7 ? 48 : 56);",
    "export const a = (level: { name: string }) => Number(level.name) < 7;",
    "const LAST = '6';\nexport const a = (levelName: string) => levelName === LAST;",
    "export const a = (grade: number) => grade > 3;",
    "export const a = (level: string) => { switch (level) { case '3': return 1; default: return 2; } };",
    "const HEIGHT: Record<string, number> = { 3: 56 };\nexport const a = (levelName: string) => HEIGHT[levelName];",
    "export const a = (m: Map<string, number>, level: { id: string }) => m.get(level.id);",
    "export const a = (level: { name: string }) => ['3', '4'].includes(level.name);",
    "export const a = (level: { name: string }) => level.name.startsWith('Calc');",
    "export const a = (level: { name: string }) => /^[3-6]$/.test(level.name);",
    "export const a = (id: string) => id === 'level-3';",
    "export function a(level: { name: string }) { const name = level.name; return name === '3' ? 'first' : 'second'; }",
    "export const a = (level: { name: string }) => { const name = level.name; const label = name; return label === '3'; };",
    "export const a = (level: { name: string }) => { const { name } = level; return name === '3'; };",
    "export const a = (level: { name: string }) => { const { name: label } = level; return label === '3'; };",
    "export const a = ({ level: { name } }: { level: { name: string } }) => name === '3';",
    "export const a = ({ level: n }: { level: string }) => n === '3';",
    "export const a = (levels: string[]) => { const [first] = levels; return first === '3'; };",
    "export const a = (level: { name: string }) => { const n = Number(level.name); return n < 7; };",
    "export const a = (level: { name: string }) => { const n = level.name.trim(); return n === '3'; };",
    "export const a = (level: { name: string }) => { const n = (level.name as string)!; return n === '3'; };",
    "export const a = (level: { name: string }) => { const n = +level.name; return n < 7; };",
    "export const a = (level: { name: string }) => { const n = `${level.name}`; return n === '3'; };",
    "export const a = (level: { name: string }) => { const n = level?.name ?? ''; return n === '3'; };",
    "export const a = (level: { name: string }) => { let n; n = level.name; return n === '3'; };",
    "export const a = (level: { name: string }) => { const n = level.name; switch (n) { case '3': return 1; default: return 2; } };",
    "export const a = (level: { name: string }) => { const n = level['name']; return n.startsWith('Calc'); };",
    "const HEIGHT: Record<string, number> = { 3: 56 };\nexport const a = (level: { name: string }) => { const n = level.name; return HEIGHT[n]; };",
  ];
  for (const line of lines) assert.deepEqual(engineViolations({ [file]: `${line}\n` }), [`engine-level-branch ${file}`], line);
  const fine = [
    "export const a = (level: { name: string } | null) => { const name = level?.name; return name === undefined ? null : name; };",
    "export const a = (level: { name: string }) => { const name = level.name; return `Level ${name}`; };",
    "export const a = (level: { name: string }, s: string) => { const f = () => { const name = level.name; return name; }; const name = s; return name === '3' ? f() : ''; };",
    "export const b = (level: { rows: string[] }) => { const count = make(level); return count === 3; };\nconst make = (x: { rows: string[] }) => x.rows.length;",
  ];
  for (const line of fine) assert.deepEqual(engineViolations({ [file]: `${line}\n` }), [], line);
  assert.deepEqual(engineViolations({ [`${ENGINE}/render/bad.typ`]: "#if sheet.level == 3 { }\n" }), [`engine-level-branch ${ENGINE}/render/bad.typ`]);
});

test("a drawing file of the workbook engine depends on nothing but the pages and the report input", () => {
  const file = `${ENGINE}/render/bad.typ`;
  const bad = [
    "#datetime.today()",
    "#let now = std.datetime",
    "#let d = datetime\n#d.today()",
    "#sys.inputs.at(\"name\")",
    "#let given = sys.inputs",
    "#let all = sys\n#all.version",
    "#sys.version.at(0)",
    '#let other = json("other.json")',
    '#let other = json("pages.json", encoding: "utf8")',
    "#let other = json(path)",
    "#let get = json",
    '#read("page.typ")',
    '#let model = csv("pages.csv")',
    '#let model = yaml("pages.yaml")',
    '#let model = toml("pages.toml")',
    '#let model = xml("pages.xml")',
    '#let model = cbor("pages.cbor")',
    '#image("photo.png")',
    '#let p = plugin("a.wasm")',
    '#bibliography("a.bib")',
    '#import "other.typ": a',
    '#include "other.typ"',
    '#import "@preview/suiji:0.3.0": random',
    '#eval("datetime.today()")',
    "#let seed = random()",
    '#raw(read("x"))',
    "/* External (Typst): a note here */ #datetime.today()",
    'http: #link("x") \n// External (Typst): a note here\n#datetime.today()',
    '#let a = "//" + str(datetime.today())',
    '#let a = 1 /* External (Typst): a note here */ + datetime.today().day()',
    '#json("pages.json").at(sys.inputs.name)',
  ];
  for (const line of bad) assert.deepEqual(engineViolations({ [file]: `${line}\n` }), [`engine-purity ${file}`], line);
  const fine = [
    '#let model = json("pages.json")',
    '#assert(str(sys.version) == model.typst)',
    '#let reports = "report" in sys.inputs',
    "// External (Typst): datetime.today() and read and sys are words of a note",
    "#let already = ready + spread",
    "#let reading = thread.read-only",
  ];
  for (const line of fine) assert.deepEqual(engineViolations({ [file]: `${line}\n` }), [], line);
});

test("app code names no file of the workbook engine that is not code", () => {
  const app = "src/lib/uses-engine.ts";
  for (const line of [
    'import page from "@/lib/workbook-v2/render/page.typ?raw";',
    'import data from "./workbook-v2/fixtures/book.json";',
    'const font = readFileSync("src/lib/workbook-v2/render/fonts/Geist-Regular.ttf");',
    "const font = `${root}/src/lib/workbook-v2/render/fonts/OFL.txt`;",
    'import { a } from "@/lib/workbook-v2/hash"; const b = "@/lib/workbook-v2/fixtures/book.test.json";',
  ]) assert.deepEqual(engineViolations({ [app]: `${line}\n` }), [`engine-asset-use ${app}`], line);
  for (const line of [
    'import type { PageModel } from "@/lib/workbook-v2/contract";',
    'import { sha256 } from "./workbook-v2/hash.ts";',
    'import { sha256 } from "./workbook-v2/hash.js";',
    'import { book } from "@/lib/workbook-v2/build/build-book.generated.ts";',
    'import { book } from "@/lib/workbook-v2/build/build-book";',
    'import data from "./workbook-v2-tools/book.json";',
    "// docs/workbook-v2-engine.md",
  ]) assert.deepEqual(engineViolations({ [app]: `${line}\n` }), [], line);
});

test("policy-guard catches duplicate routes, transitive worker @sentry/nextjs, worker node_modules, site LFS, and package name", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "package.json": JSON.stringify({ name: "wrong-package-name" }),
    ".gitattributes": ".design/**/*.png filter=lfs\npublic/**/*.png filter=lfs\n",
    "src/app/(site)/dup/page.tsx": "export default function A() { return null; }\n",
    "src/app/(product)/dup/page.tsx": "export default function B() { return null; }\n",
    "worker/maya-voice/node_modules/pkg/index.js": "export {};\n",
    "worker/maya-voice/src/entry.ts": "import { helper } from '@/lib/worker-hop';\nexport const x = helper;\n",
    "src/lib/worker-hop.ts": "import { leaf } from './worker-leaf';\nexport const helper = leaf;\n",
    "src/lib/worker-leaf.ts": "import * as Sentry from '@sentry/nextjs';\nexport const leaf = Sentry;\n",
  });
  try {
    const res = checkRepo(root, { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [], accentContrastCounts: {}, legacyMigrations: [] });
    const rules = new Set(res.violations.map((v) => v.rule));
    for (const expected of [
      "no-duplicate-routes",
      "no-worker-sentry-nextjs",
      "no-worker-node-modules",
      "no-site-lfs",
      "package-name-contract",
    ]) {
      assert.ok(rules.has(expected), `expected rule ${expected} in ${JSON.stringify([...rules])}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("policy-guard allows type-only @sentry/nextjs imports and Vitest .vite cache inside worker", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "package.json": JSON.stringify({ name: "unica-learning-landing-page" }),
    "worker/maya-voice/node_modules/.vite/deps/cache.json": "{}\n",
    "worker/maya-voice/node_modules/.vite-temp/vitest.config.mjs": "export default {};\n",
    "worker/maya-voice/src/entry.ts": "import { opt } from '@/lib/opts';\nexport const x = opt;\n",
    "src/lib/opts.ts": "import type { BrowserOptions } from '@sentry/nextjs';\nexport const opt: Partial<BrowserOptions> = {};\n",
  });
  try {
    const res = checkRepo(root, { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [], accentContrastCounts: {}, legacyMigrations: [] });
    assert.equal(res.ok, true, JSON.stringify(res.violations));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("policy-guard catches banned schema, competitor leaks, banned copy, desk tutor word, and browser automation imports", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/lib/bad-schema.ts": 'export const ld = { "@type": "FAQPage" };\n',
    "src/app/(site)/pricing/page.tsx": 'export default function P() { return <p>Better than Kumon with a money-back guarantee for Grade 0</p>; }\n',
    "src/app/(site)/blog/post/page.tsx": 'export default function Blog() { return <p>Kumon comparison</p>; }\n',
    "src/components/desk-header.tsx": 'import Link from "next/link";\nexport const H = () => <Link href="/tutor/forgot-pin">Ask your tutor</Link>;\n',
    "src/components/desk-clean.tsx": 'import Link from "next/link";\nexport const C = () => <Link href="/tutor/forgot-pin">Forgot PIN</Link>;\n',
    "scripts/bad-e2e.ts": 'import { chromium } from "playwright";\nexport const b = chromium;\n',
    "scripts/perf/design-lock.spec.ts": 'import { test } from "@playwright/test";\nexport const t = test;\n',
    "scripts/perf/visitor.spec.ts": 'import { chromium } from "playwright";\nexport const b = chromium;\n',
    "scripts/perf/other.spec.ts": 'import { test } from "@playwright/test";\nexport const t = test;\n',
    "src/lib/print-engine-chromium.ts": 'import puppeteer from "puppeteer-core";\nexport const p = puppeteer;\n',
    "scripts/parent-journey/journey.mjs": 'import puppeteer from "puppeteer-core";\nexport const j = puppeteer;\n',
    "scripts/parent-journey/other.mjs": 'import puppeteer from "puppeteer-core";\nexport const o = puppeteer;\n',
  });
  try {
    const res = checkRepo(root, { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [], accentContrastCounts: {}, legacyMigrations: [] });
    const pairs = res.violations.map((v) => `${v.rule}:${v.file}`).sort();
    assert.ok(pairs.includes("no-banned-schema-markup:src/lib/bad-schema.ts"));
    assert.ok(pairs.includes("no-competitor-brand-leak:src/app/(site)/pricing/page.tsx"));
    assert.ok(!pairs.includes("no-competitor-brand-leak:src/app/(site)/blog/post/page.tsx"));
    assert.ok(pairs.includes("no-banned-copy-phrases:src/app/(site)/pricing/page.tsx"));
    assert.ok(pairs.includes("no-banned-copy-phrases:src/components/desk-header.tsx"));
    assert.ok(!pairs.includes("no-banned-copy-phrases:src/components/desk-clean.tsx"));
    assert.ok(pairs.includes("no-browser-automation-import:scripts/bad-e2e.ts"));
    assert.ok(!pairs.includes("no-browser-automation-import:scripts/perf/design-lock.spec.ts"));
    assert.ok(pairs.includes("no-browser-automation-import:scripts/perf/visitor.spec.ts"));
    assert.ok(pairs.includes("no-browser-automation-import:scripts/perf/other.spec.ts"));
    assert.ok(!pairs.includes("no-browser-automation-import:src/lib/print-engine-chromium.ts"));
    assert.ok(!pairs.includes("no-browser-automation-import:scripts/parent-journey/journey.mjs"));
    assert.ok(pairs.includes("no-browser-automation-import:scripts/parent-journey/other.mjs"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("policy-guard catches heavy parent weights (explicit, shorthand, and var fallback), white-on-accent contrast, and bad/duplicate migrations", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/components/parent-card.css": ".pd-card { font-weight: 700; }\n",
    "src/components/parent-shorthand.css": ".pd-tag { font: 600 12px/1.4 var(--sans); }\n",
    "src/components/parent-fallback.css": ".pd-name { font: var(--parent-item-weight, 600) 20px/1.2 var(--sans); }\n",
    "src/components/parent-ok.css": ".pd-ok { font: 500 14px/1.4 var(--sans); }\n",
    "src/components/parent-reviews.css": ".rev-title { font-weight: 600; }\n",
    "src/components/bad-btn.css": ".cta { background: var(--accent); color: #fff; }\n",
    "src/components/good-btn.css": ".cta { background: var(--tang-ink); color: #fff; }\n",
    "supabase/migrations/20261010_legacy.sql": "select 1;\n",
    "supabase/migrations/20261206_bad_short.sql": "select 1;\n",
    "supabase/migrations/20261206120000_first.sql": "select 1;\n",
    "supabase/migrations/20261206120000_second.sql": "select 1;\n",
  });
  try {
    const baseline = {
      maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [],
      accentContrastCounts: {},
      legacyMigrations: ["20261010_legacy.sql"],
    };
    const res = checkRepo(root, baseline);
    const pairs = res.violations.map((v) => `${v.rule}:${v.file}`).sort();
    assert.deepEqual(pairs, [
      "migration-filename-format:supabase/migrations/20261206120000_second.sql",
      "migration-filename-format:supabase/migrations/20261206_bad_short.sql",
      "no-new-accent-contrast-bug:src/components/bad-btn.css",
      "parent-font-weight-cap:src/components/parent-card.css",
      "parent-font-weight-cap:src/components/parent-fallback.css",
      "parent-font-weight-cap:src/components/parent-shorthand.css",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wizard preserves spaces, backslashes and apostrophes for Node dotenv readers", () => {
  const root = makeTempRepo({});
  try {
    const template = readFileSync(new URL("../.agents/skills/wizard/template.sh", import.meta.url), "utf8");
    const helpers = template.match(/^(?:_existing|ask_secret|write_env)\(\) \{[^]*?^\}/gm).join("\n");
    const file = join(root, ".env");
    for (const secret of ["foo'bar", "  a\\b\\  "]) {
      execFileSync("bash", ["-eu", "-c", `${helpers}\nGREEN= RESET= BOLD= DIM=\nask_secret KEY test\nwrite_env KEY "$KEY"`], {
        env: { ...process.env, ENV_FILE: file },
        input: secret + "\n",
      });
      assert.equal(parseEnv(readFileSync(file, "utf8")).KEY, secret);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the pinned Matt Pocock and Tstack packs require explicit invocation for every skill", () => {
  const root = makeTempRepo(CLEAN_FILES);
  try {
    for (const path of ["skills-lock.json", ".agents/skills", ".claude/skills"]) {
      cpSync(new URL("../" + path, import.meta.url), join(root, path), { recursive: true });
    }
    const violations = () => checkRepo(root, {}).violations.filter(v => v.rule === "no-third-party-skills" || v.rule === "skill-pointers");
    assert.deepEqual(violations(), []);
    const pointer = join(root, ".claude/skills/full-send/SKILL.md");
    rmSync(pointer);
    assert.deepEqual(violations().map(v => v.file), [".claude/skills/full-send"]);
    writeFileSync(pointer, pointerFor("full-send"));
    assert.deepEqual(violations(), []);
    const config = join(root, ".agents/skills/full-send/agents/openai.yaml");
    const original = readFileSync(config, "utf8");
    writeFileSync(config, original.replace("allow_implicit_invocation: false", "allow_implicit_invocation: true"));
    assert.ok(violations().some(v => v.file === ".agents/skills/full-send"));
    writeFileSync(config, original);
    const build = join(root, ".agents/skills/tdd/build");
    mkdirSync(build);
    writeFileSync(join(build, "extra.sh"), "exit 0");
    assert.ok(violations().length > 0);
    rmSync(build, { recursive: true });
    writeFileSync(join(root, ".agents/skills/tdd/SKILL.md"), "# Replacement\n");
    assert.ok(violations().length > 0);
    cpSync(new URL("../.agents/skills/tdd/SKILL.md", import.meta.url), join(root, ".agents/skills/tdd/SKILL.md"));
    writeFileSync(join(root, ".agents/skills/tdd/agents/openai.yaml"), "policy:\n  allow_implicit_invocation: true\n");
    assert.ok(violations().some(v => v.file === ".agents/skills/tdd"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("policy-guard forbids third-party skill packs while allowing approved repo skills", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "skills-lock.json": "{}\n",
    ".agents/skills/reference-extract/SKILL.md": "# ok\n",
    ".agents/skills/write-swift/SKILL.md": "# bad\n",
    ".claude/skills/reference-extract/SKILL.md": pointerFor("reference-extract"),
    ".claude/skills/tdd/SKILL.md": "# bad\n",
    ".claude/skills/write-swift/SKILL.md": pointerFor("write-swift"),
  });
  try {
    const res = checkRepo(root, { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [], accentContrastCounts: {}, legacyMigrations: [] });
    assert.deepEqual(res.violations.map((v) => `${v.rule}:${v.file}`).sort(), [
      "no-third-party-skills:.agents/skills/write-swift",
      "no-third-party-skills:skills-lock.json",
      "skill-pointers:.claude/skills/tdd",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("checkRepo passes without docs/feature-map.md while still catching Pagewise in src/lib", () => {
  const { "docs/feature-map.md": _, ...noMap } = CLEAN_FILES;
  const root = makeTempRepo({
    ...noMap,
    "src/lib/leak.ts": 'export const BRAND = "Pagewise";\n',
    "src/lib/comment-only.ts": '// Project "pagewise"\nexport const OK = true;\n',
  });
  try {
    const res = checkRepo(root, { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [], accentContrastCounts: {}, legacyMigrations: [] });
    assert.deepEqual(res.violations.map((v) => `${v.rule}:${v.file}`), ["no-pagewise-brand:src/lib/leak.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("migration-guard catches unbounded ALTER TABLE, parents FOR UPDATE, lock inversions, missing search_path, and undocumented live RPC replaces", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/lib/caller.ts": 'export const call = (db: any) => db.rpc("live_rpc", {});\n',
    "supabase/migrations/20261206235500_old_legacy.sql": "alter table public.parents add column legacy text;\n",
    "supabase/migrations/20261207010000_bad_alter_and_locks.sql": [
      "alter table public.assessment_v2_attempts add column x boolean;",
      "create or replace function public.live_rpc(p_parent_id uuid) returns void language plpgsql security definer as $$",
      "begin",
      "  perform 1 from public.children where parent_id = p_parent_id for no key update;",
      "  perform 1 from public.parents where id = p_parent_id for update;",
      "end;",
      "$$;",
    ].join("\n"),
    "supabase/migrations/20261207010100_bad_advisory_order.sql": [
      "create or replace function public.bad_order(p_parent_id uuid) returns void language plpgsql security definer set search_path = '' as $$",
      "begin",
      "  perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_parent_id::text, 0));",
      "  perform 1 from public.parents where id = p_parent_id for share;",
      "end;",
      "$$;",
    ].join("\n"),
    "supabase/migrations/20261207010200_good_migration.sql": [
      "begin;",
      "set local statement_timeout = 15000;",
      "set local lock_timeout = '5s';",
      "alter table public.assessment_v2_attempts add column if not exists ok boolean;",
      "commit;",
      "-- compat: live_rpc keeps all existing status codes accepted by origin/main",
      "create or replace function public.live_rpc(p_parent_id uuid, p_attempt_id uuid, p_child_id uuid) returns void language plpgsql security definer set search_path = '' as $$",
      "begin",
      "  perform 1 from public.parents where id = p_parent_id for share;",
      "  perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_parent_id::text, 0));",
      "  perform 1 from public.assessment_v2_attempts where id = p_attempt_id for update;",
      "  perform 1 from public.children where id = p_child_id for no key update;",
      "end;",
      "$$;",
    ].join("\n"),
  });
  try {
    const res = checkRepo(root, {
      maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [],
      accentContrastCounts: {}, legacyMigrations: [], migrationSqlEnforceAfter: "20261206235500",
    });
    const pairs = res.violations.map((v) => `${v.rule}:${v.file}`).sort();
    assert.deepEqual(pairs, [
      "migration-alter-lock-timeout:supabase/migrations/20261207010000_bad_alter_and_locks.sql",
      "migration-lock-order:supabase/migrations/20261207010000_bad_alter_and_locks.sql",
      "migration-lock-order:supabase/migrations/20261207010100_bad_advisory_order.sql",
      "migration-no-parents-for-update:supabase/migrations/20261207010000_bad_alter_and_locks.sql",
      "migration-rpc-compat-note:supabase/migrations/20261207010000_bad_alter_and_locks.sql",
      "migration-security-definer-search-path:supabase/migrations/20261207010000_bad_alter_and_locks.sql",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("policy-guard forbids new ad-hoc email regexes outside src/lib/input-validation.ts", () => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/lib/input-validation.ts": "export const RE = /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/;\n",
    "src/components/bad-email.tsx": "export const BAD = /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/;\n",
  });
  try {
    const res = checkRepo(root, { maxLines: {}, useEffectCounts: {}, suppressionCounts: {}, sprawlTests: [], accentContrastCounts: {}, legacyMigrations: [] });
    assert.deepEqual(res.violations.map((v) => `${v.rule}:${v.file}`), ["no-adhoc-email-regex:src/components/bad-email.tsx"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const TOKENS = {
  lineBoxEms: 1.3,
  fonts: { "Geist-Medium": { family: "Geist", weight: 500 } },
  inks: { "#0C0C0E": 12 },
  roles: { instruction: { name: "Instruction", font: "Geist-Medium", size: 12, lineHeight: 18, tracking: 0, ink: "#0C0C0E" } },
  elements: { instruction: "instruction" },
};
const DESIGN = `# Workbook design\n\n## 2. Type\n\n${TABLE_START}\n${typeTable(TOKENS)}\n${TABLE_END}\n\nWhere each role is used.\n`;

test("the type table in the workbook design file is the one that the token file writes", () => {
  const files = { [TOKENS_FILE]: JSON.stringify(TOKENS), [DESIGN_FILE]: DESIGN };
  assert.deepEqual(engineViolations(files), []);
  assert.match(typeTable(TOKENS), /^\| Instruction \| Geist \| Medium 500 \| 12 \(16\) \| 18 \(150%\) \| 0 \| `#0C0C0E` \|$/m);
  assert.match(typeTable(TOKENS), /^\| `#0C0C0E` \| 12 \|$/m);
  const stale = { ...TOKENS, roles: { instruction: { ...TOKENS.roles.instruction, size: 13 } } };
  assert.deepEqual(engineViolations({ ...files, [TOKENS_FILE]: JSON.stringify(stale) }), [`type-table-current ${DESIGN_FILE}`]);
  assert.deepEqual(engineViolations({ ...files, [DESIGN_FILE]: DESIGN.replace(TABLE_END, "") }), [`type-table-current ${DESIGN_FILE}`]);
  const written = withTypeTable(DESIGN, stale);
  assert.match(written, /\| 13 \(17\.33\) \|/);
  assert.ok(written.endsWith("\n\nWhere each role is used.\n"));
  assert.deepEqual(engineViolations({ [TOKENS_FILE]: JSON.stringify(stale), [DESIGN_FILE]: written }), []);
});

test("the render and layout code of the workbook engine names no font, weight or text size of its own", () => {
  for (const [file, line] of [
    [`${ENGINE}/render/page.typ`, '#text(font: "Geist", ink.text)'],
    [`${ENGINE}/render/page.typ`, '#text(font: ("Courier", "Symbol"), ink.text)'],
    [`${ENGINE}/render/page.typ`, "#set text(weight: 600)"],
    [`${ENGINE}/render/page.typ`, '#set text(weight: "bold")'],
    [`${ENGINE}/render/page.typ`, "#set text(size: 12pt)"],
    [`${ENGINE}/layout/pages.ts`, "export const HEADING = { size: 15 };"],
    [`${ENGINE}/layout/pages.ts`, "export const LABEL = { textSize: 12 };"],
    [`${ENGINE}/layout/pages.ts`, 'export const family = "Geist Mono";'],
    [`${ENGINE}/render/typst.ts`, "export const font = { fontWeight: 700 };"],
  ]) assert.deepEqual(engineViolations({ [file]: `${line}\n` }), [`workbook-type-literals ${file}`], line);
  for (const [file, line] of [
    [`${ENGINE}/render/page.typ`, "// External (Typst): each text is Geist of the size of its role.\n#let style = style-of(ink.role)"],
    [`${ENGINE}/render/page.typ`, "#text(font: style.family, size: points(style.size), weight: style.weight, ink.text)"],
    [`${ENGINE}/render/pins.ts`, 'export const fonts = { "Geist-Regular.ttf": "2c46", "GeistMono-Bold.ttf": "8e4d" };'],
    [`${ENGINE}/layout/pages.ts`, "export const page = { size: { w: 612, h: 792 } }; // Geist"],
    [`${ENGINE}/layout/pages.test.ts`, 'export const font = "Geist";'],
  ]) assert.deepEqual(engineViolations({ [file]: `${line}\n` }), [], line);
});

test("a raised baseline cannot hide a regression even if the source fits the new limits", async t => {
  const { execFileSync } = await import("node:child_process");
  const root = makeTempRepo({ ...CLEAN_FILES, "scripts/repo-guard-baseline.json": JSON.stringify({
    maxLinesDefault: 600, maxLines: { "src/legacy.ts": 700 }, suppressionCounts: { "src/legacy.ts": 1 },
    legacyMigrations: ["old.sql"], migrationSqlHistoricThrough: "20260101000000",
  }) });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe", env: {
    PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1",
  } });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const check = candidate => checkRepo(root, candidate).violations.filter(v => v.rule === "baseline-increase");
  assert.deepEqual(check({ maxLines: { "src/legacy.ts": 650 }, legacyMigrations: [] }), []);
  for (const candidate of [
    { maxLinesDefault: 601 }, { maxLines: { "src/legacy.ts": 701 } }, { maxLines: { "src/new.ts": 800 } },
    { suppressionCounts: { "src/legacy.ts": 2 } }, { useEffectCounts: { "src/new.tsx": 1 } },
    { legacyMigrations: ["new.sql"] }, { migrationSqlHistoricThrough: "20261201000000" },
    { migrationSqlEnforceAfter: "20261201000000" }, { suppressionCounts: { x: "invalid" } },
  ]) assert.equal(check(candidate).length, 1, JSON.stringify(candidate));
  git("rm", "-q", "scripts/repo-guard-baseline.json");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "missing baseline");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const unreadable = checkRepo(root, {}).violations.filter(v => v.rule === "baseline-unreadable");
  assert.equal(unreadable.length, 1);
  assert.equal(unreadable[0].file, "scripts/repo-guard-baseline.json");
});

test("guide references resolve across onboarding, skills and CI", t => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "README.md": "[setup](docs/guide.md#setup) [external](https://example.com/a.md)",
    "docs/guide.md": "# Setup",
    ".agents/skills/reference-extract/SKILL.md": "See `docs/guide.md` and `<work>/report.md`",
    ".github/workflows/ci.yml": "# See docs/guide.md",
    "AGENTS.md": "Follow `docs/guide.md`.",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const check = () => checkRepo(root, {}).violations.filter(v => v.rule === "missing-guide");
  assert.deepEqual(check(), []);
  rmSync(join(root, "docs/guide.md"));
  assert.equal(check().length, 4);
});

test("skill-local guides resolve from the owning skill and both skill directories are checked", t => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    ".agents/skills/reference-extract/SKILL.md": "[example](references/example.md)",
    ".agents/skills/reference-extract/references/example.md": "# Example",
    ".claude/skills/reference-extract/SKILL.md": "See `references/other.md`",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = checkRepo(root, {}).violations.filter(v => v.rule === "missing-guide").map(v => v.file);
  assert.deepEqual(files, [".claude/skills/reference-extract/SKILL.md"]);
});

test("policy-guard forbids redefining .sr outside src/ds/styles/base.css and engine-guard keeps contract leaves node-free", t => {
  const root = makeTempRepo({
    ...CLEAN_FILES,
    "src/ds/styles/base.css": ".sr { position: absolute; }\n",
    "src/components/bad-sr.css": ".sr { display: block; }\n",
    "src/components/ok-sr-prefix.css": ".sr-review { display: grid; }\n",
    "src/lib/workbook-v2/fields.ts": "export const isRecord = (v: unknown) => typeof v === 'object';\n",
    "src/lib/workbook-v2/line-graph.ts": "import { createHash } from 'node:crypto';\nexport const h = createHash;\n",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const res = checkRepo(root, {});
  const sr = res.violations.filter(v => v.rule === "no-reserved-sr-class").map(v => v.file);
  assert.deepEqual(sr, ["src/components/bad-sr.css"]);
  const eng = res.violations.filter(v => v.rule === "engine-imports").map(v => v.file);
  assert.deepEqual(eng, ["src/lib/workbook-v2/line-graph.ts"]);
});
