#!/usr/bin/env node
/**
 * The workbook type table (D-351) has one source: src/lib/workbook-v2/design/tokens.json.
 *
 *   type-table-current:      the type table in .design/workbooks/DESIGN.md is the one that this script writes from the
 *                            token file, between its two marker comments.
 *   workbook-type-literals:  the guard looks for direct font, weight and text size literals in render and layout.
 *                            The Typst source test checks that style expressions use role values.
 *
 * Usage:
 *   node scripts/workbook-type-guard.mjs --write   # write the table into DESIGN.md (npm run design:type-table)
 *   node scripts/workbook-type-guard.mjs           # check both rules
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripCommentsPreservingStrings } from "./repo-guard.mjs";

export const TOKENS_FILE = "src/lib/workbook-v2/design/tokens.json";
export const DESIGN_FILE = ".design/workbooks/DESIGN.md";
export const TABLE_START = "<!-- type-table:start. Written by npm run design:type-table from src/lib/workbook-v2/design/tokens.json. Do not edit by hand. -->";
export const TABLE_END = "<!-- type-table:end -->";

const WEIGHT_NAMES = { 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold" };
/** Figma px of the frames: 1 px is 0.75 pt. */
const PX_PER_PT = 4 / 3;
const round = (n, places) => Number(n.toFixed(places));

/** The type table and the print grey of each ink, as Markdown, from the token file. */
export function typeTable(tokens) {
  const rows = Object.values(tokens.roles).map(({ name, font, size, lineHeight, tracking, digitTracking, ink }) => {
    const { family, weight } = tokens.fonts[font];
    const cells = [name, family, `${WEIGHT_NAMES[weight] ?? "?"} ${weight}`, `${size} (${round(size * PX_PER_PT, 2)})`, `${lineHeight} (${Math.round((100 * lineHeight) / size)}%)`, `${round((digitTracking ?? tracking) * PX_PER_PT, 2)}`, `\`${ink}\``];
    return `| ${cells.join(" | ")} |`;
  });
  const inks = Object.entries(tokens.inks).map(([ink, grey]) => `| \`${ink}\` | ${grey} |`);
  return [
    "| Role | Font | Weight | Size pt (px) | Line height pt | Tracking px | Ink |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "| Ink | Print grey (0 is black, 255 is white) |",
    "|---|---|",
    ...inks,
  ].join("\n");
}

/** The design file with the table between its markers written from the tokens, or null when a marker is missing. */
export function withTypeTable(design, tokens) {
  const start = design.indexOf(TABLE_START);
  const end = design.indexOf(TABLE_END);
  if (start < 0 || end < start) return null;
  return `${design.slice(0, start + TABLE_START.length)}\n${typeTable(tokens)}\n${design.slice(end)}`;
}

const STYLED_CODE = ["src/lib/workbook-v2/render", "src/lib/workbook-v2/layout"];
const CODE = /\.(ts|typ)$/;
const TEST = /\.test\.ts$/;
/** A font family by name (not a pinned file name), a weight, or a text size given as a number. */
const LITERALS = [
  { what: "a font family", pattern: /\b(?:font|fontFamily)\s*:\s*\(?\s*["']/ },
  { what: "a font family", pattern: /\b(?:Geist(?:\s?Mono)?|Helvetica|Arial|Inter|Roboto|Libertinus|New Computer Modern|DejaVu)\b(?![\w-]*\.ttf)/ },
  { what: "a weight", pattern: /\b(?:weight|fontWeight)\s*:\s*(?:\d|["'](?:thin|extralight|light|regular|medium|semibold|bold|extrabold|black)["'])/i },
  { what: "a text size", pattern: /\b(?:size|fontSize|textSize|promptSize|labelSize)\s*:\s*\d/ },
];

function codeFiles(rootDir, dir, out = []) {
  const full = join(rootDir, dir);
  if (!existsSync(full)) return out;
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) codeFiles(rootDir, path, out);
    else if (CODE.test(entry.name) && !TEST.test(entry.name)) out.push(path);
  }
  return out;
}

/** Each line of a drawing file without its notes. */
const typstCode = (text) => text.replace(/\/\/.*$/gm, "");

export function checkWorkbookType(rootDir) {
  const violations = [];
  const tokensPath = join(rootDir, TOKENS_FILE);
  if (existsSync(tokensPath)) {
    const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));
    const designPath = join(rootDir, DESIGN_FILE);
    const design = existsSync(designPath) ? readFileSync(designPath, "utf8") : "";
    const written = withTypeTable(design, tokens);
    if (written === null) violations.push({ rule: "type-table-current", file: DESIGN_FILE, message: `${DESIGN_FILE} has no type table markers. Put "${TABLE_START}" and "${TABLE_END}" in section 2, then run npm run design:type-table.` });
    else if (written !== design) violations.push({ rule: "type-table-current", file: DESIGN_FILE, message: `The type table in ${DESIGN_FILE} is not the one of ${TOKENS_FILE}. Run npm run design:type-table.` });
  }
  for (const file of STYLED_CODE.flatMap((dir) => codeFiles(rootDir, dir)).sort()) {
    const raw = readFileSync(join(rootDir, file), "utf8");
    const code = file.endsWith(".typ") ? typstCode(raw) : stripCommentsPreservingStrings(raw, file);
    const found = LITERALS.find(({ pattern }) => pattern.test(code));
    if (found) violations.push({ rule: "workbook-type-literals", file, message: `${file} names ${found.what} ("${code.match(found.pattern)[0]}"). A workbook text takes its font, weight and size from a role of ${TOKENS_FILE} and nowhere else (D-351).` });
  }
  return violations;
}

function main() {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (process.argv.includes("--write")) {
    const tokens = JSON.parse(readFileSync(join(rootDir, TOKENS_FILE), "utf8"));
    const designPath = join(rootDir, DESIGN_FILE);
    const written = withTypeTable(readFileSync(designPath, "utf8"), tokens);
    if (written === null) {
      process.stderr.write(`[type-table] ${DESIGN_FILE} has no type table markers.\n`);
      process.exitCode = 1;
      return;
    }
    writeFileSync(designPath, written);
    process.stdout.write(`[type-table] wrote the type table into ${DESIGN_FILE}\n`);
    return;
  }
  const violations = checkWorkbookType(rootDir);
  for (const v of violations) process.stderr.write(`[type-table] FAIL (${v.rule}): ${v.message}\n`);
  if (violations.length > 0) process.exitCode = 1;
  else process.stdout.write("[type-table] OK\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
