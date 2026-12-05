import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { messageOf, stopped, symlinkIn, type CommandResult } from "@/lib/reference-method/files";
import { deepEqualJson } from "@/lib/reference-record";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { checkPrivate } from "./check-private";
import { CHECKOUT_LEVELS_DIR, checkOutputApart, checkPrivatePaths, checkReportPaths, jsonText, readJsonFile, readTextFile, writeReportFiles } from "./files";
import { checkLadder } from "./ladder";
import type { ScannedLine } from "./leak";
import { makeLevelKey, readLevel, type LevelInputs } from "./level";
import { ladderMarkdown, missingReportMarkdown, shapeMapMarkdown, topicMapMarkdown } from "./markdown";
import { buildMissingReport, checkMissingReport } from "./missing-report";
import { compareToReviewed } from "./reviewed";
import { buildShapeMap, checkShapeMap } from "./shape-map";
import { buildTopicMap, checkTopicMap } from "./topic-map";
import { TOPICS_PER_LEVEL, type Ladder, type MissingReport, type ShapeMap, type TopicMap, type WorkedExampleDecisions } from "./types";
import { checkWorkedExamples } from "./worked-examples";

export const USAGE = `Usage: npm run reference:prep -- <build-reports|validate|check-private> [options]

The page records (--records), the method records (--methods) and --reviewed must be private: outside every git checkout,
with no symlink on the way. The reports folder (--out) and the ladder file (--ladders) may be private too, or in a
folder ${CHECKOUT_LEVELS_DIR}/level-<unica level> of this checkout (no symlink on the way), so that git tracks them.

build-reports  Build the topic map, the list of missing pages and methods, and the map of question forms against the
               B2 shapes, from the page records and the method records. Writes JSON and Markdown into --out. When the
               ladder file is there and valid, also writes its Markdown. When --out holds worked-examples.json, each
               step that an approved Unica worked example of it fills moves from the steps with no method to the
               filled steps. Steps with a confirmed prior-review skip move to the skipped list.
  --records <folder>        final page records with status.json and the contents record
  --methods <folder>        the method records of every topic (reference:method draft)
  --out <folder>            folder of the reports (private, or ${CHECKOUT_LEVELS_DIR}/level-<unica level>)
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
               in this checkout, every file in it (working tree, git index and HEAD) is read in full and must hold no raw
               text or printed math of the page and method records, which must cover the level of the topic map. The
               rest of the checkout must hold none of the titles, page refs, ladder text and raw text.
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
  examples: "worked-examples.json",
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

function buildReports(level: LevelInputs, reviewTopics: number[], ladder?: Ladder, decisions?: WorkedExampleDecisions): { ok: true; reports: Reports } | { ok: false; problems: string[] } {
  const built = buildTopicMap(level.key, level.methods);
  if (!built.ok) return built;
  const missing = buildMissingReport(built.map, level.methods, reviewTopics, ladder, decisions);
  const shapes = buildShapeMap(level.key, level.pages);
  const problems = [...checkMissingReport(missing, built.map, level.methods, reviewTopics, decisions), ...checkShapeMap(shapes)];
  return problems.length > 0 ? { ok: false, problems } : { ok: true, reports: { map: built.map, missing, shapes } };
}

async function openLevel(values: Values, deps: PrepCommandDeps) {
  const { records = "", methods = "", out = "" } = values;
  const ladders = values.ladders ?? join(out, FILES.ladders);
  const inputs = [["--records", records], ["--methods", methods]] as const;
  const problems = [
    ...checkPrivatePaths(deps.repoRoot, [...inputs, ["--reviewed", values.reviewed]]),
    ...checkReportPaths(deps.repoRoot, [["--out", out], ["--ladders", ladders]], values["unica-level"]),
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

// The level's worked-example approvals and prior-review skips, when --out holds the file.
async function readDecisions(out: string, level: LevelInputs, reviewTopics: readonly number[]): Promise<{ ok: true; decisions?: WorkedExampleDecisions } | { ok: false; problems: string[] }> {
  const path = join(out, FILES.examples);
  if (!existsSync(path) && !symlinkIn(path)) return { ok: true };
  const read = await readJsonFile(path, FILES.examples);
  if (!read.ok) return read;
  const checked = checkWorkedExamples(read.value, level, reviewTopics);
  return checked.ok ? { ok: true, decisions: checked.decisions } : { ok: false, problems: checked.problems.map((p) => `${FILES.examples}: ${p}`) };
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

  const decisions = await readDecisions(opened.out, opened.level, reviewTopics);
  if (!decisions.ok) return stopped(...decisions.problems, "Nothing was written. Correct the worked examples first");

  const built = buildReports(opened.level, reviewTopics, validLadder, decisions.decisions);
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
  const written = writeReportFiles(opened.out, files, deps.repoRoot, forbidden, values["unica-level"]);
  const { counts } = missing;
  return {
    ok: true,
    lines: [
      ...written.map((path) => `Wrote ${path}`),
      `${map.topics.length} topics; ${counts.noMethod} steps with no method${counts.filled === undefined ? "" : ` (${counts.filled} more filled by Unica worked examples)`}${counts.skipped === undefined ? "" : `; ${counts.skipped} steps skipped by Cedric`}, ${counts.openers} missing openers, ${counts.aSides} fronts and ${counts.bSides} backs with no verified photo; ${shapes.mappedItems} of ${shapes.totalItems} items print with a B2 shape`,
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

  const decisions = await readDecisions(opened.out, opened.level, reviewTopics);
  if (!decisions.ok) return stopped(...problems, ...decisions.problems);
  const built = buildReports(opened.level, reviewTopics, ladder.ok ? ladder.ladder : undefined, decisions.decisions);
  if (!built.ok) return stopped(...problems, ...built.problems);
  const { map, missing, shapes } = built.reports;
  const same = (name: string, value: Record<string, unknown>, want: unknown, rules: string[]): void => {
    problems.push(...rules.map((p) => `${name}: ${p}`));
    if (!deepEqualJson(value, want)) problems.push(`${name} is not what code builds from the records of now. Run build-reports`);
  };
  if (storedMap.ok) same(FILES.topicMap, storedMap.value, map, checkTopicMap(storedMap.value as unknown as TopicMap));
  if (storedMissing.ok) same(FILES.missing, storedMissing.value, missing, checkMissingReport(storedMissing.value as unknown as MissingReport, map, opened.level.methods, reviewTopics, decisions.decisions));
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

function checkPrivateCommand(values: Values, deps: PrepCommandDeps): Promise<CommandResult> {
  const { out = "", source = "" } = values;
  return checkPrivate(
    {
      out,
      source,
      records: values.records,
      methods: values.methods,
      ladders: values.ladders ?? join(out, FILES.ladders),
      laddersGiven: values.ladders !== undefined,
      base: values.base ?? "origin/main",
      topicMapFile: FILES.topicMap,
    },
    deps,
  );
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
