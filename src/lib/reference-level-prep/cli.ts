import { existsSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { loadLevelRecords, messageOf, stopped, type CommandResult } from "@/lib/reference-method/files";
import { readMethodsFolder } from "@/lib/reference-method/import";
import { deepEqualJson } from "@/lib/reference-record";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { CHECKOUT_LEVELS_DIR, checkOutputApart, checkPrivatePaths, checkReportPaths, isInCheckout, jsonText, readJsonFile, readTextFile, writeReportFiles } from "./files";
import { checkLadder } from "./ladder";
import { findLeaks, isPathUnder, markersOf, openModes, scanCheckout, scanFolder, type LeakHit, type ScannedLine } from "./leak";
import { makeLevelKey, readLevel, type LevelInputs } from "./level";
import { ladderMarkdown, missingReportMarkdown, shapeMapMarkdown, topicMapMarkdown } from "./markdown";
import { buildMissingReport, checkMissingReport } from "./missing-report";
import { compareToReviewed } from "./reviewed";
import { buildShapeMap, checkShapeMap } from "./shape-map";
import { buildTopicMap, checkTopicMap } from "./topic-map";
import { TOPICS_PER_LEVEL, type Ladder, type MissingReport, type ShapeMap, type TopicMap } from "./types";

export const USAGE = `Usage: npm run reference:prep -- <build-reports|validate|check-private> [options]

The page records (--records), the method records (--methods) and --reviewed must be private: outside every git checkout,
with no symlink on the way. The reports folder (--out) and the ladder file (--ladders) may be private too, or in a
folder of this checkout inside ${CHECKOUT_LEVELS_DIR}/<level> (no symlink on the way), so that git tracks them.

build-reports  Build the topic map, the list of missing pages and methods, and the map of question forms against the
               B2 shapes, from the page records and the method records. Writes JSON and Markdown into --out. When the
               ladder file is there and valid, also writes its Markdown.
  --records <folder>        final page records with status.json and the contents record
  --methods <folder>        the method records of every topic (reference:method draft)
  --out <folder>            folder of the reports (private, or in ${CHECKOUT_LEVELS_DIR}/<level>)
  --source <key> --level <level> --unica-level <number>
  --review-topics <list>    topics that review an earlier level, for example 1,2,3,4,5
  --ladders <file>          the ladder file (default: ladders.json in --out)

validate       Check the reports in --out against the records of now, and every rule of the ladders.
  --records <folder> --methods <folder> --out <folder> --source <key> --level <level> --unica-level <number>
  --review-topics <list>    expected prior-level review topics (default: none)
  --ladders <file>          the ladder file (default: ladders.json in --out)
  --reviewed <file>         a ladder that the founders reviewed: its topics must stay as they are there
  --reviewed-topics <list>  expected topic numbers that --reviewed must contain, for example 6,11

check-private  Check that the private folders are private and that the checkout holds none of their text. When --out is
               in this checkout, every file in it is read in full and must hold no raw text of the page and method
               records, and the rest of the checkout must hold none of the titles, page refs and ladder text.
  --out <folder> --source <key>
  --records <folder>        also scan printed text from source page records (required when --out is in the checkout)
  --methods <folder>        also look for the sentences of the method records (required when --out is in the checkout)
  --ladders <file>          the ladder file (default: ladders.json in --out)
  --base <ref>              the commit to compare the checkout with (default: origin/main)`;

export const FILES = {
  topicMap: "topic-map.json",
  ladders: "ladders.json",
  missing: "missing-pages.json",
  shapes: "shape-map.json",
} as const;
const md = (json: string): string => json.replace(/\.json$/, ".md");

export interface PrepCommandDeps {
  repoRoot: string;
  out: (line: string) => void;
  err: (line: string) => void;
  addedLines?: (repoRoot: string, base: string) => ScannedLine[];
}

// Parse every string option as multiple so duplicate singleton flags are refused rather than silently overwritten.
const single = { type: "string", multiple: true } as const;
const LEVEL = ["records", "methods", "out", "source", "level", "unica-level"];
const COMMANDS: Record<string, { required: string[]; more: string[] }> = {
  "build-reports": { required: LEVEL, more: ["review-topics", "ladders"] },
  validate: { required: LEVEL, more: ["review-topics", "ladders", "reviewed", "reviewed-topics"] },
  "check-private": { required: ["out", "source"], more: ["records", "methods", "ladders", "base"] },
};
const OPTIONS = {
  records: single, methods: single, out: single, source: single, level: single, "unica-level": single,
  "review-topics": single, ladders: single, reviewed: single, "reviewed-topics": single, base: single,
} as const;
type OptionName = keyof typeof OPTIONS;
type Values = Partial<Record<OptionName, string>>;

function readTopicList(raw: string | undefined, option: string): number[] | string {
  if (raw === undefined || raw.trim() === "") return [];
  const parts = raw.split(",").map((p) => p.trim());
  const topics = parts.map(Number);
  if (!topics.every((n, i) => /^[1-9]\d*$/.test(parts[i]) && n <= TOPICS_PER_LEVEL)) {
    return `${option} must be topic numbers from 1 to ${TOPICS_PER_LEVEL}, such as 1,2,3`;
  }
  return [...new Set(topics)].sort((a, b) => a - b);
}

interface Reports { map: TopicMap; missing: MissingReport; shapes: ShapeMap }

function buildReports(level: LevelInputs, reviewTopics: number[], ladder?: Ladder): { ok: true; reports: Reports } | { ok: false; problems: string[] } {
  const built = buildTopicMap(level.key, level.methods);
  if (!built.ok) return built;
  const missing = buildMissingReport(built.map, level.methods, reviewTopics, ladder);
  const shapes = buildShapeMap(level.key, level.pages);
  const problems = [...checkMissingReport(missing, built.map, level.methods, reviewTopics), ...checkShapeMap(shapes)];
  return problems.length > 0 ? { ok: false, problems } : { ok: true, reports: { map: built.map, missing, shapes } };
}

async function openLevel(values: Values, deps: PrepCommandDeps) {
  const { records = "", methods = "", out = "" } = values;
  const ladders = values.ladders ?? join(out, FILES.ladders);
  const inputs = [["--records", records], ["--methods", methods]] as const;
  const problems = [
    ...checkPrivatePaths(deps.repoRoot, [...inputs, ["--reviewed", values.reviewed]]),
    ...checkReportPaths(deps.repoRoot, [["--out", out], ["--ladders", ladders]]),
    ...checkOutputApart(out, [...inputs, ["--ladders", ladders]]),
  ];
  if (problems.length > 0) return { ok: false as const, problems };
  const made = makeLevelKey(values.source, values.level, values["unica-level"]);
  if (!made.ok) return { ok: false as const, problems: [made.error] };
  const read = await readLevel(made.key, records, methods);
  return read.ok ? { ok: true as const, level: read.level, out, ladders, records, methods } : read;
}

async function readLadder(path: string, map: TopicMap): Promise<{ ok: true; ladder: Ladder } | { ok: false; problems: string[] }> {
  const read = await readJsonFile(path, "the ladder file");
  if (!read.ok) return read;
  return checkLadder(read.value, map);
}

async function buildCommand(values: Values, deps: PrepCommandDeps): Promise<CommandResult> {
  const reviewTopics = readTopicList(values["review-topics"], "--review-topics");
  if (typeof reviewTopics === "string") return stopped(reviewTopics);
  const opened = await openLevel(values, deps);
  if (!opened.ok) return stopped(...opened.problems);

  const builtMap = buildTopicMap(opened.level.key, opened.level.methods);
  if (!builtMap.ok) return stopped(...builtMap.problems);

  let validLadder: Ladder | undefined;
  if (values.ladders !== undefined || existsSync(opened.ladders)) {
    const ladder = await readLadder(opened.ladders, builtMap.map);
    if (!ladder.ok) return stopped(...ladder.problems.map((p) => `ladders: ${p}`), "Nothing was written. Correct the ladder file first");
    validLadder = ladder.ladder;
  }

  const built = buildReports(opened.level, reviewTopics, validLadder);
  if (!built.ok) return stopped(...built.problems);
  const { map, missing, shapes } = built.reports;
  const files: Array<[string, string]> = [
    [FILES.topicMap, jsonText(map)], [md(FILES.topicMap), topicMapMarkdown(map)],
    [FILES.missing, jsonText(missing)], [md(FILES.missing), missingReportMarkdown(missing)],
    [FILES.shapes, jsonText(shapes)], [md(FILES.shapes), shapeMapMarkdown(shapes)],
    ...(validLadder ? [[md(FILES.ladders), ladderMarkdown(validLadder, map)] as [string, string]] : []),
  ];
  const forbidden: Array<readonly [string, string | undefined]> = [
    ["--ladders", opened.ladders],
    ["--records", opened.records],
    ["--methods", opened.methods],
  ];
  const written = writeReportFiles(opened.out, files, deps.repoRoot, forbidden);
  const { counts } = missing;
  return {
    ok: true,
    lines: [
      ...written.map((path) => `Wrote ${path}`),
      `${map.topics.length} topics; ${counts.noMethod} steps with no method, ${counts.openers} missing openers, ${counts.aSides} fronts and ${counts.bSides} backs with no verified photo; ${shapes.mappedItems} of ${shapes.totalItems} items print with a B2 shape`,
    ],
    problems: [],
  };
}

type StoredObject = { ok: true; value: Record<string, unknown> } | { ok: false };

async function readStoredObject(outDir: string, name: string, problems: string[]): Promise<StoredObject> {
  const read = await readJsonFile(join(outDir, name), name);
  if (!read.ok) {
    problems.push(...read.problems.map((p) => `${p}. Run build-reports`));
    return { ok: false };
  }
  if (!isPlainObject(read.value)) {
    problems.push(`${name} must be a JSON object. Run build-reports`);
    return { ok: false };
  }
  return { ok: true, value: read.value };
}

async function validateCommand(values: Values, deps: PrepCommandDeps): Promise<CommandResult> {
  const reviewTopics = readTopicList(values["review-topics"], "--review-topics");
  if (typeof reviewTopics === "string") return stopped(reviewTopics);
  const reviewedTopics = readTopicList(values["reviewed-topics"], "--reviewed-topics");
  if (typeof reviewedTopics === "string") return stopped(reviewedTopics);
  if (reviewedTopics.length > 0 && values.reviewed === undefined) {
    return stopped("--reviewed-topics requires --reviewed");
  }
  const opened = await openLevel(values, deps);
  if (!opened.ok) return stopped(...opened.problems);
  const problems: string[] = [];
  const storedMap = await readStoredObject(opened.out, FILES.topicMap, problems);
  const storedMissing = await readStoredObject(opened.out, FILES.missing, problems);
  const storedShapes = await readStoredObject(opened.out, FILES.shapes, problems);

  const builtMap = buildTopicMap(opened.level.key, opened.level.methods);
  if (!builtMap.ok) return stopped(...problems, ...builtMap.problems);
  const ladder = await readLadder(opened.ladders, builtMap.map);
  if (!ladder.ok) problems.push(...ladder.problems.map((p) => `ladders: ${p}`));
  else if (values.reviewed !== undefined) {
    const reviewed = await readJsonFile(values.reviewed, "the reviewed ladder");
    const expected = reviewedTopics.length > 0 ? reviewedTopics : undefined;
    problems.push(...(reviewed.ok ? compareToReviewed(ladder.ladder, reviewed.value, expected) : reviewed.problems).map((p) => `reviewed: ${p}`));
  }

  const built = buildReports(opened.level, reviewTopics, ladder.ok ? ladder.ladder : undefined);
  if (!built.ok) return stopped(...problems, ...built.problems);
  const { map, missing, shapes } = built.reports;
  const same = (name: string, value: Record<string, unknown>, want: unknown, rules: string[]): void => {
    problems.push(...rules.map((p) => `${name}: ${p}`));
    if (!deepEqualJson(value, want)) problems.push(`${name} is not what code builds from the records of now. Run build-reports`);
  };
  if (storedMap.ok) same(FILES.topicMap, storedMap.value, map, checkTopicMap(storedMap.value as unknown as TopicMap));
  if (storedMissing.ok) same(FILES.missing, storedMissing.value, missing, checkMissingReport(storedMissing.value as unknown as MissingReport, map, opened.level.methods, reviewTopics));
  if (storedShapes.ok) same(FILES.shapes, storedShapes.value, shapes, checkShapeMap(storedShapes.value as unknown as ShapeMap));
  const pages: Array<[string, string]> = [
    [md(FILES.topicMap), topicMapMarkdown(map)], [md(FILES.missing), missingReportMarkdown(missing)], [md(FILES.shapes), shapeMapMarkdown(shapes)],
    ...(ladder.ok ? [[md(FILES.ladders), ladderMarkdown(ladder.ladder, map)] as [string, string]] : []),
  ];
  for (const [name, want] of pages) {
    if ((await readTextFile(join(opened.out, name))) !== want) problems.push(`${name} is not the page of its JSON file. Run build-reports`);
  }
  if (problems.length > 0) return { ok: false, lines: [`${problems.length} errors`], problems };
  return {
    ok: true,
    lines: [`valid: ${map.topics.length} topics, ${ladder.ok ? ladder.ladder.lines.length : 0} ladder lines, ${missing.steps.length} missing steps, ${shapes.totalItems} items in ${shapes.forms.length} forms. 0 errors`],
    problems: [],
  };
}

interface PrivateTexts {
  // Topic titles and page refs: private unless the reports are tracked.
  always: string[];
  // The ladder text: private unless the ladder file is tracked.
  ladder: string[];
  // Raw text of the page records and the method records: always private.
  raw: string[];
}

async function readPrivateTexts(values: Values, out: string, ladders: string, problems: string[]): Promise<PrivateTexts | string[]> {
  const texts: PrivateTexts = { always: [], ladder: [], raw: [] };
  const map = await readJsonFile(join(out, FILES.topicMap), FILES.topicMap);
  if (!map.ok) return [...map.problems, "Run build-reports first"];
  if (!isPlainObject(map.value) || !Array.isArray(map.value.topics)) {
    return [`${FILES.topicMap}: must be a valid topic map object with a topics list`];
  }
  for (const t of map.value.topics as TopicMap["topics"]) {
    texts.always.push(t.title, ...t.photographed, ...t.notVerified, t.method.ref);
  }
  if (values.ladders !== undefined || existsSync(ladders)) {
    const ladder = await readJsonFile(ladders, "the ladder file");
    if (!ladder.ok) problems.push(...ladder.problems);
    else if (!isPlainObject(ladder.value) || !Array.isArray(ladder.value.lines)) {
      problems.push("the ladder file: must be a valid ladder object with a lines list");
    } else {
      for (const l of ladder.value.lines as Ladder["lines"]) {
        if (isPlainObject(l)) texts.ladder.push(String(l.step ?? ""), String(l.reason ?? ""), ...(Array.isArray(l.cites) ? l.cites.map(String) : []));
      }
    }
  }
  if (values.methods !== undefined) {
    const read = await readMethodsFolder(values.methods);
    problems.push(...read.problems);
    for (const record of read.records) texts.raw.push(...record.summary.map((s) => s.text));
  }
  if (values.records !== undefined) {
    const loaded = await loadLevelRecords(values.records);
    if (!loaded.ok) problems.push(...loaded.problems);
    else {
      for (const rec of loaded.level.records) {
        if (rec.kind !== "page") continue;
        texts.always.push(rec.source_ref);
        for (const section of Array.isArray(rec.sections) ? rec.sections : []) {
          if (isPlainObject(section) && typeof section.instruction === "string") texts.raw.push(section.instruction);
          for (const item of Array.isArray(section.items) ? section.items : []) {
            if (!isPlainObject(item)) continue;
            if (typeof item.printed === "string") texts.raw.push(item.printed);
            if (isPlainObject(item.expr) && typeof item.expr.text === "string") texts.raw.push(item.expr.text);
          }
        }
      }
    }
  }
  return texts;
}

// Never print raw private marker text or raw source lines in diagnostics.
const leakLine = (h: LeakHit, where: string): string => `confirmed leak (${h.category}, sha256:${h.fingerprint}, len=${h.markerLength}) ${where}`;

async function checkPrivateCommand(values: Values, deps: PrepCommandDeps): Promise<CommandResult> {
  const { out = "", source = "" } = values;
  const ladders = values.ladders ?? join(out, FILES.ladders);
  const problems = [
    ...checkPrivatePaths(deps.repoRoot, [["--records", values.records], ["--methods", values.methods]]),
    ...checkReportPaths(deps.repoRoot, [["--out", out], ["--ladders", ladders]]),
  ];
  if (problems.length > 0) return stopped(...problems);
  const tracked = isInCheckout(out, deps.repoRoot);
  const ladderTracked = isInCheckout(ladders, deps.repoRoot);
  if (tracked && (values.records === undefined || values.methods === undefined)) {
    return stopped(`--out ${out} is in this checkout: give --records and --methods, so that the check compares the tracked reports with the raw page and method text`);
  }
  for (const dir of [tracked ? undefined : out, values.records, values.methods]) {
    if (dir !== undefined && existsSync(dir)) problems.push(...openModes(dir));
  }
  const texts = await readPrivateTexts(values, out, ladders, problems);
  if (Array.isArray(texts)) return stopped(...texts);
  if (problems.length > 0) return stopped(...problems);

  const privateDirs = [values.records, values.methods, tracked ? undefined : out, ladderTracked ? undefined : ladders].filter((d): d is string => d !== undefined);
  // The checkout outside a tracked --out holds none of the private text, and none of the titles, refs and ladder text.
  const markers = markersOf(privateDirs, source, texts.always, [...texts.ladder, ...texts.raw]);
  // A tracked --out holds the titles, refs and ladder text by design, but never raw text of the page and method records.
  const rawMarkers = markersOf(privateDirs, source, [], [...texts.raw, ...(ladderTracked ? [] : texts.ladder)])
    .filter((m) => m.category === "private_dir" || m.category === "private_text");

  let lines: ScannedLine[];
  if (deps.addedLines) {
    lines = deps.addedLines(deps.repoRoot, values.base ?? "origin/main");
  } else {
    const scanned = scanCheckout(deps.repoRoot, values.base ?? "origin/main");
    problems.push(...scanned.problems);
    lines = scanned.lines;
  }
  const root = realpathSync.native(deps.repoRoot);
  const outRel = tracked ? relative(root, realpathSync.native(out)).split(sep).join("/") : null;
  const rest = outRel === null ? lines : lines.filter((l) => !isPathUnder(l.path, outRel));
  const hits = findLeaks(rest.map((l) => l.text), markers);
  const confirmed = hits.filter((h) => h.confidence === "confirmed");
  const heuristic = hits.filter((h) => h.confidence === "heuristic");
  for (const h of confirmed) problems.push(leakLine(h, `at scanned ${h.isPath ? "path" : "line"} #${h.lineIndex + 1}`));
  const summary = [`${markers.length} private markers, ${rest.length} scanned paths/lines, ${confirmed.length} confirmed leaks, ${heuristic.length} heuristic matches`];

  if (outRel !== null) {
    const report = scanFolder(root, outRel);
    problems.push(...report.problems);
    const reportHits = findLeaks(report.lines.map((l) => l.text), rawMarkers).filter((h) => h.confidence === "confirmed");
    for (const h of reportHits) {
      const at = report.lines[h.lineIndex];
      problems.push(leakLine(h, `in ${at.path ?? outRel}${at.line ? ` line ${at.line}` : ""}`));
    }
    const files = report.lines.filter((l) => l.line === 0).length;
    summary.push(`${outRel}: ${rawMarkers.length} raw page and method markers, ${files} files and ${report.lines.length - files} lines read in full, ${reportHits.length} confirmed leaks`);
  }
  return { ok: problems.length === 0, lines: summary, problems };
}

function parseSingletons(rawValues: Record<string, string[] | undefined>): { ok: true; values: Values } | { ok: false; problem: string } {
  const values: Values = {};
  for (const [name, list] of Object.entries(rawValues)) {
    if (!list || list.length === 0) continue;
    if (list.length > 1) return { ok: false, problem: `option --${name} may only be given once` };
    values[name as OptionName] = list[0];
  }
  return { ok: true, values };
}

async function runCommand(args: string[], deps: PrepCommandDeps): Promise<CommandResult> {
  const [command, ...rest] = args;
  if (command === undefined || !Object.hasOwn(COMMANDS, command)) return stopped(`${command ? `there is no command "${command}"` : "no command"}. Use --help`);
  const { required, more } = COMMANDS[command];
  const { values: rawValues } = parseArgs({ args: rest, options: OPTIONS, strict: true, allowPositionals: false });
  const parsed = parseSingletons(rawValues as Record<string, string[] | undefined>);
  if (!parsed.ok) return stopped(parsed.problem);
  const { values } = parsed;
  const other = Object.keys(values).filter((name) => !required.includes(name) && !more.includes(name));
  if (other.length > 0) return stopped(`${command} has no option ${other.map((n) => `--${n}`).join(", ")}. Use --help`);
  const missing = required.filter((name) => !values[name as keyof Values]);
  if (missing.length > 0) return stopped(`missing ${missing.map((n) => `--${n}`).join(", ")}. Use --help`);
  if (command === "build-reports") return buildCommand(values, deps);
  if (command === "validate") return validateCommand(values, deps);
  return checkPrivateCommand(values, deps);
}

// Runs one subcommand and returns the exit code.
export async function runPrepCommand(args: string[], deps: PrepCommandDeps): Promise<number> {
  if ((args.length === 1 && args[0] === "--help") || (args.length > 1 && Object.hasOwn(COMMANDS, args[0]) && args.includes("--help"))) {
    deps.out(USAGE);
    return 0;
  }
  try {
    const result = await runCommand(args, deps);
    for (const line of result.lines) deps.out(line);
    for (const problem of result.problems) deps.err(`problem: ${problem}`);
    return result.ok ? 0 : 1;
  } catch (err) {
    deps.err(`problem: ${messageOf(err)}`);
    return 1;
  }
}
