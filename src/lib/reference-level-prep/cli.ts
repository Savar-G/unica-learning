import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { messageOf, stopped, type CommandResult } from "@/lib/reference-method/files";
import { readMethodsFolder } from "@/lib/reference-method/import";
import { deepEqualJson } from "@/lib/reference-record";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { checkOutputApart, checkPrivatePaths, jsonText, readJsonFile, readTextFile, writePrivateFiles } from "./files";
import { checkLadder } from "./ladder";
import { addedLinesOf, findLeaks, markersOf, openModes } from "./leak";
import { makeLevelKey, readLevel, type LevelInputs } from "./level";
import { ladderMarkdown, missingReportMarkdown, shapeMapMarkdown, topicMapMarkdown } from "./markdown";
import { buildMissingReport, checkMissingReport } from "./missing-report";
import { compareToReviewed } from "./reviewed";
import { buildShapeMap, checkShapeMap } from "./shape-map";
import { buildTopicMap, checkTopicMap } from "./topic-map";
import { TOPICS_PER_LEVEL, type Ladder, type MissingReport, type ShapeMap, type TopicMap } from "./types";

export const USAGE = `Usage: npm run reference:prep -- <build-reports|validate|check-private> [options]

Every folder and file must be private: outside every git checkout, with no symlink on the way.

build-reports  Build the topic map, the list of missing pages and methods, and the map of question forms against the
               B2 shapes, from the page records and the method records. Writes JSON and Markdown into --out. When the
               ladder file is there and valid, also writes its Markdown.
  --records <folder>     final page records with status.json and the contents record
  --methods <folder>     the method records of every topic (reference:method draft)
  --out <folder>         private folder of the reports
  --source <key> --level <level> --unica-level <number>
  --review-topics <list> topics that review an earlier level, for example 1,2,3,4,5
  --ladders <file>       the ladder file (default: ladders.json in --out)

validate       Check the reports in --out against the records of now, and every rule of the ladders.
  --records <folder> --methods <folder> --out <folder> --source <key> --level <level> --unica-level <number>
  --ladders <file>       the ladder file (default: ladders.json in --out)
  --reviewed <file>      a ladder that the founders reviewed: its topics must stay as they are there

check-private  Check that the private folder is private and that the checkout holds none of its text.
  --out <folder> --source <key>
  --methods <folder>     also look for the sentences of the method records
  --ladders <file>       the ladder file (default: ladders.json in --out)
  --base <ref>           the commit to compare the checkout with (default: origin/main)`;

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
  addedLines?: (repoRoot: string, base: string) => string[];
}

const text = { type: "string" } as const;
const LEVEL = ["records", "methods", "out", "source", "level", "unica-level"];
const COMMANDS: Record<string, { required: string[]; more: string[] }> = {
  "build-reports": { required: LEVEL, more: ["review-topics", "ladders"] },
  validate: { required: LEVEL, more: ["ladders", "reviewed"] },
  "check-private": { required: ["out", "source"], more: ["methods", "ladders", "base"] },
};
const OPTIONS = {
  records: text, methods: text, out: text, source: text, level: text, "unica-level": text,
  "review-topics": text, ladders: text, reviewed: text, base: text,
} as const;
type Values = Partial<Record<keyof typeof OPTIONS, string>>;

function readTopicList(raw: string | undefined): number[] | string {
  if (raw === undefined || raw.trim() === "") return [];
  const parts = raw.split(",").map((p) => p.trim());
  const topics = parts.map(Number);
  if (!topics.every((n, i) => /^[1-9]\d*$/.test(parts[i]) && n <= TOPICS_PER_LEVEL)) return `--review-topics must be topic numbers from 1 to ${TOPICS_PER_LEVEL}, such as 1,2,3`;
  return [...new Set(topics)].sort((a, b) => a - b);
}

interface Reports { map: TopicMap; missing: MissingReport; shapes: ShapeMap }

function buildReports(level: LevelInputs, reviewTopics: number[]): { ok: true; reports: Reports } | { ok: false; problems: string[] } {
  const built = buildTopicMap(level.key, level.methods);
  if (!built.ok) return built;
  const missing = buildMissingReport(built.map, level.methods, reviewTopics);
  const shapes = buildShapeMap(level.key, level.pages);
  const problems = [...checkMissingReport(missing, built.map, level.methods), ...checkShapeMap(shapes)];
  return problems.length > 0 ? { ok: false, problems } : { ok: true, reports: { map: built.map, missing, shapes } };
}

async function openLevel(values: Values, deps: PrepCommandDeps) {
  const { records = "", methods = "", out = "" } = values;
  const ladders = values.ladders ?? join(out, FILES.ladders);
  const inputs = [["--records", records], ["--methods", methods]] as const;
  const problems = [
    ...checkPrivatePaths(deps.repoRoot, [...inputs, ["--out", out], ["--ladders", ladders], ["--reviewed", values.reviewed]]),
    ...checkOutputApart(out, inputs),
  ];
  if (problems.length > 0) return { ok: false as const, problems };
  const made = makeLevelKey(values.source, values.level, values["unica-level"]);
  if (!made.ok) return { ok: false as const, problems: [made.error] };
  const read = await readLevel(made.key, records, methods);
  return read.ok ? { ok: true as const, level: read.level, out, ladders } : read;
}

async function readLadder(path: string, map: TopicMap): Promise<{ ok: true; ladder: Ladder } | { ok: false; problems: string[] }> {
  const read = await readJsonFile(path, "the ladder file");
  if (!read.ok) return read;
  return checkLadder(read.value, map);
}

async function buildCommand(values: Values, deps: PrepCommandDeps): Promise<CommandResult> {
  const reviewTopics = readTopicList(values["review-topics"]);
  if (typeof reviewTopics === "string") return stopped(reviewTopics);
  const opened = await openLevel(values, deps);
  if (!opened.ok) return stopped(...opened.problems);
  const built = buildReports(opened.level, reviewTopics);
  if (!built.ok) return stopped(...built.problems);
  const { map, missing, shapes } = built.reports;
  const files: Array<[string, string]> = [
    [FILES.topicMap, jsonText(map)], [md(FILES.topicMap), topicMapMarkdown(map)],
    [FILES.missing, jsonText(missing)], [md(FILES.missing), missingReportMarkdown(missing)],
    [FILES.shapes, jsonText(shapes)], [md(FILES.shapes), shapeMapMarkdown(shapes)],
  ];
  if (values.ladders !== undefined || existsSync(opened.ladders)) {
    const ladder = await readLadder(opened.ladders, map);
    if (!ladder.ok) return stopped(...ladder.problems.map((p) => `ladders: ${p}`), "Nothing was written. Correct the ladder file first");
    files.push([md(FILES.ladders), ladderMarkdown(ladder.ladder, map)]);
  }
  const written = writePrivateFiles(opened.out, files, deps.repoRoot);
  const { counts } = missing;
  return {
    ok: true,
    lines: [
      ...written.map((path) => `Wrote ${path}`),
      `${map.topics.length} topics; ${counts.noMethod} steps with no method, ${counts.openers} missing openers, ${counts.aSides} fronts and ${counts.bSides} backs with no verified photo; ${shapes.mappedItems} of ${shapes.totalItems} questions print with a B2 shape`,
    ],
    problems: [],
  };
}

async function validateCommand(values: Values, deps: PrepCommandDeps): Promise<CommandResult> {
  const opened = await openLevel(values, deps);
  if (!opened.ok) return stopped(...opened.problems);
  const problems: string[] = [];
  const stored = async (name: string): Promise<unknown> => {
    const read = await readJsonFile(join(opened.out, name), name);
    if (!read.ok) problems.push(...read.problems.map((p) => `${p}. Run build-reports`));
    return read.ok ? read.value : null;
  };
  const storedMap = await stored(FILES.topicMap);
  const storedMissing = await stored(FILES.missing);
  const storedShapes = await stored(FILES.shapes);
  const reviewTopics = isPlainObject(storedMissing) && Array.isArray(storedMissing.reviewTopics) ? readTopicList(storedMissing.reviewTopics.join(",")) : [];
  if (typeof reviewTopics === "string") return stopped(`${FILES.missing}: reviewTopics: ${reviewTopics}`);
  const built = buildReports(opened.level, reviewTopics);
  if (!built.ok) return stopped(...problems, ...built.problems);
  const { map, missing, shapes } = built.reports;
  const same = (name: string, value: unknown, want: unknown, rules: string[]): void => {
    problems.push(...rules.map((p) => `${name}: ${p}`));
    if (value !== null && !deepEqualJson(value, want)) problems.push(`${name} is not what code builds from the records of now. Run build-reports`);
  };
  if (storedMap !== null) same(FILES.topicMap, storedMap, map, checkTopicMap(storedMap as TopicMap));
  if (storedMissing !== null) same(FILES.missing, storedMissing, missing, checkMissingReport(storedMissing as MissingReport, map, opened.level.methods));
  if (storedShapes !== null) same(FILES.shapes, storedShapes, shapes, checkShapeMap(storedShapes as ShapeMap));
  const ladder = await readLadder(opened.ladders, map);
  if (!ladder.ok) problems.push(...ladder.problems.map((p) => `ladders: ${p}`));
  else if (values.reviewed !== undefined) {
    const reviewed = await readJsonFile(values.reviewed, "the reviewed ladder");
    problems.push(...(reviewed.ok ? compareToReviewed(ladder.ladder, reviewed.value) : reviewed.problems).map((p) => `reviewed: ${p}`));
  }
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
    lines: [`valid: ${map.topics.length} topics, ${ladder.ok ? ladder.ladder.lines.length : 0} ladder lines, ${missing.steps.length} missing steps, ${shapes.totalItems} questions in ${shapes.forms.length} forms. 0 errors`],
    problems: [],
  };
}

async function checkPrivateCommand(values: Values, deps: PrepCommandDeps): Promise<CommandResult> {
  const { out = "", source = "" } = values;
  const ladders = values.ladders ?? join(out, FILES.ladders);
  const problems = checkPrivatePaths(deps.repoRoot, [["--out", out], ["--methods", values.methods], ["--ladders", ladders]]);
  if (problems.length > 0) return stopped(...problems);
  problems.push(...openModes(out));
  const always: string[] = [];
  const texts: string[] = [];
  const map = await readJsonFile(join(out, FILES.topicMap), FILES.topicMap);
  if (!map.ok) return stopped(...map.problems, "Run build-reports first");
  for (const t of (map.value as TopicMap).topics ?? []) always.push(t.title, ...t.photographed, ...t.notVerified, t.method.ref);
  const ladder = await readJsonFile(ladders, "the ladder file");
  if (ladder.ok) for (const l of (ladder.value as Ladder).lines ?? []) texts.push(l.step, l.reason, ...l.cites);
  if (values.methods !== undefined) {
    const read = await readMethodsFolder(values.methods);
    problems.push(...read.problems);
    for (const record of read.records) texts.push(...record.summary.map((s) => s.text));
  }
  const markers = markersOf(out, source, always, texts);
  const lines = (deps.addedLines ?? addedLinesOf)(deps.repoRoot, values.base ?? "origin/main");
  const hits = findLeaks(lines, markers);
  problems.push(...hits.map((h) => `the checkout holds private text "${h.marker.slice(0, 60)}": ${h.line}`));
  const summary = `${markers.length} private markers, ${lines.length} added or untracked lines, ${hits.length} leaks`;
  return { ok: problems.length === 0, lines: [summary], problems };
}

async function runCommand(args: string[], deps: PrepCommandDeps): Promise<CommandResult> {
  const [command, ...rest] = args;
  if (command === undefined || !Object.hasOwn(COMMANDS, command)) return stopped(`${command ? `there is no command "${command}"` : "no command"}. Use --help`);
  const { required, more } = COMMANDS[command];
  const { values } = parseArgs({ args: rest, options: OPTIONS, strict: true, allowPositionals: false });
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
  if (args.includes("--help")) {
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
