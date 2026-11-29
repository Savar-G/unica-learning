import { existsSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { loadLevelRecords, stopped, type CommandResult } from "@/lib/reference-method/files";
import { readMethodsFolder } from "@/lib/reference-method/import";
import { isPlainObject } from "@/lib/reference-record/validate-parts";
import { findMath, type MathIndex } from "./expressions";
import { checkoutLevelOf, checkPrivatePaths, checkReportPaths, isInCheckout, readJsonFile } from "./files";
import { findLeaks, isPathUnder, markersOf, openModes, scanCheckout, scanFolder, scanTrackedBlobs, sha12, type LeakHit, type LeakMarker, type ScannedLine } from "./leak";
import { addMethodRecord, addPageRecord, checkCoverage, emptyRawTexts, type RawTexts } from "./private-texts";
import type { Ladder, TopicMap } from "./types";

export interface CheckPrivateOptions {
  out: string;
  source: string;
  records?: string;
  methods?: string;
  ladders: string;
  laddersGiven: boolean;
  base: string;
  topicMapFile: string;
}

export interface CheckPrivateDeps {
  repoRoot: string;
  addedLines?: (repoRoot: string, base: string) => ScannedLine[];
}

interface Texts {
  // Topic titles and page refs: private unless the reports are tracked.
  always: string[];
  // The ladder text: private unless the ladder file is tracked.
  ladder: string[];
  raw: RawTexts;
}

type TopicMapLike = Pick<TopicMap, "source" | "level" | "unicaLevel" | "topics">;

async function readTopicMap(path: string, name: string): Promise<{ ok: true; map: TopicMapLike } | { ok: false; problems: string[] }> {
  const read = await readJsonFile(path, name);
  if (!read.ok) return { ok: false, problems: [...read.problems, "Run build-reports first"] };
  const value = read.value;
  if (!isPlainObject(value) || !Array.isArray(value.topics)) return { ok: false, problems: [`${name}: must be a valid topic map object with a topics list`] };
  return { ok: true, map: value as unknown as TopicMapLike };
}

async function readTexts(opts: CheckPrivateOptions, map: TopicMapLike, problems: string[]): Promise<Texts> {
  const texts: Texts = { always: [], ladder: [], raw: emptyRawTexts() };
  for (const t of map.topics) texts.always.push(t.title, ...t.photographed, ...t.notVerified, t.method.ref);
  if (opts.laddersGiven || existsSync(opts.ladders)) {
    const ladder = await readJsonFile(opts.ladders, "the ladder file");
    if (!ladder.ok) problems.push(...ladder.problems);
    else if (!isPlainObject(ladder.value) || !Array.isArray(ladder.value.lines)) {
      problems.push("the ladder file: must be a valid ladder object with a lines list");
    } else {
      for (const l of ladder.value.lines as Ladder["lines"]) {
        if (isPlainObject(l)) texts.ladder.push(String(l.step ?? ""), String(l.reason ?? ""), ...(Array.isArray(l.cites) ? l.cites.map(String) : []));
      }
    }
  }
  if (opts.methods !== undefined) {
    const read = await readMethodsFolder(opts.methods);
    problems.push(...read.problems);
    for (const record of read.records) addMethodRecord(texts.raw, record);
  }
  if (opts.records !== undefined) {
    const loaded = await loadLevelRecords(opts.records);
    if (!loaded.ok) problems.push(...loaded.problems);
    else {
      for (const rec of loaded.level.records) {
        if (rec.kind !== "page") continue;
        texts.always.push(rec.source_ref);
        addPageRecord(texts.raw, rec as unknown as Record<string, unknown>);
      }
    }
  }
  return texts;
}

// A JSON report escapes quotes, backslashes and control characters: each marker is also looked for in that form.
function withJsonForms(markers: readonly LeakMarker[]): LeakMarker[] {
  const escaped = markers.flatMap((m) => {
    const json = JSON.stringify(m.text).slice(1, -1);
    return json === m.text ? [] : [{ ...m, text: json }];
  });
  return [...markers, ...escaped];
}

const mathHit = (key: string, lineIndex: number, isPath: boolean, confidence: LeakHit["confidence"]): LeakHit => ({
  confidence,
  category: "printed_math",
  fingerprint: sha12(key),
  markerLength: key.length,
  lineIndex,
  isPath,
});

// Printed math in the rest of the checkout: confirmed when the same file also names a page or method that prints it,
// heuristic otherwise (generator code and its tests use small facts of their own).
function restMath(lines: readonly ScannedLine[], math: MathIndex, refs: readonly string[]): LeakHit[] {
  const cited = new Map<string, Set<string>>();
  for (const l of lines) {
    if (l.path === null) continue;
    const lower = l.text.toLowerCase();
    for (const ref of refs) {
      if (!lower.includes(ref.toLowerCase())) continue;
      const set = cited.get(l.path) ?? new Set<string>();
      set.add(ref);
      cited.set(l.path, set);
    }
  }
  return lines.flatMap((l, i) =>
    findMath(l.text, math).map((h) => {
      const inContext = l.path !== null && [...h.refs].some((ref) => cited.get(l.path as string)?.has(ref));
      return mathHit(h.key, i, l.text.startsWith("[path] "), inContext ? "confirmed" : "heuristic");
    }),
  );
}

// Never print raw private marker text, raw source lines, or a file name that itself holds private text.
const leakLine = (h: LeakHit, where: string): string => `confirmed leak (${h.category}, sha256:${h.fingerprint}, len=${h.markerLength}) ${where}`;

function reportLeaks(lines: readonly ScannedLine[], markers: readonly LeakMarker[], math: MathIndex, outRel: string): { hits: LeakHit[]; problems: string[] } {
  const texts = lines.map((l) => l.text);
  const hits = [
    ...findLeaks(texts, markers).filter((h) => h.confidence === "confirmed"),
    ...lines.flatMap((l, i) => findMath(l.text, math).map((h) => mathHit(h.key, i, l.text.startsWith("[path] "), "confirmed"))),
  ];
  const leakyNames = new Set(hits.filter((h) => h.isPath).map((h) => lines[h.lineIndex].path));
  const problems = hits.map((h) => {
    const at = lines[h.lineIndex];
    const path = at.path ?? outRel;
    const name = leakyNames.has(at.path) ? `file sha256:${sha12(path)}` : path;
    return leakLine(h, `in ${name}${at.line ? ` line ${at.line}` : ""}${at.where ? ` (${at.where})` : ""}`);
  });
  return { hits, problems };
}

export async function checkPrivate(opts: CheckPrivateOptions, deps: CheckPrivateDeps): Promise<CommandResult> {
  const { out, source, ladders } = opts;
  const problems = [
    ...checkPrivatePaths(deps.repoRoot, [["--records", opts.records], ["--methods", opts.methods]]),
    ...checkReportPaths(deps.repoRoot, [["--out", out], ["--ladders", ladders]]),
  ];
  if (problems.length > 0) return stopped(...problems);
  const tracked = isInCheckout(out, deps.repoRoot);
  const ladderTracked = isInCheckout(ladders, deps.repoRoot);
  if (tracked && (opts.records === undefined || opts.methods === undefined)) {
    return stopped(`--out ${out} is in this checkout: give --records and --methods, so that the check compares the tracked reports with the raw page and method text`);
  }
  for (const dir of [tracked ? undefined : out, opts.records, opts.methods]) {
    if (dir !== undefined && existsSync(dir)) problems.push(...openModes(dir));
  }
  const read = await readTopicMap(join(out, opts.topicMapFile), opts.topicMapFile);
  if (!read.ok) return stopped(...read.problems);
  const { map } = read;
  if (tracked) {
    if (checkoutLevelOf(out) !== String(map.unicaLevel)) return stopped(`--out ${out} holds the reports of Unica level ${String(map.unicaLevel)}: its folder must be level-${String(map.unicaLevel)}`);
    problems.push(...checkReportPaths(deps.repoRoot, [["--out", out], ["--ladders", ladders]], String(map.unicaLevel)));
  }
  const texts = await readTexts(opts, map, problems);
  if (problems.length > 0) return stopped(...problems);
  const coverage = checkCoverage(map, source, texts.raw, { records: opts.records !== undefined, methods: opts.methods !== undefined });
  if (coverage.length > 0) return stopped(...coverage);

  const { raw } = texts;
  const privateDirs = [opts.records, opts.methods, tracked ? undefined : out, ladderTracked ? undefined : ladders].filter((d): d is string => d !== undefined);
  // The checkout outside a tracked --out holds none of the private text, and none of the titles, refs and ladder text.
  const markers = withJsonForms(markersOf(privateDirs, source, texts.always, [...texts.ladder, ...raw.texts], raw.phrases));
  // A tracked --out holds the titles, refs and ladder text by design, but never raw text of the page and method records.
  const rawMarkers = withJsonForms(
    markersOf(privateDirs, source, [], [...raw.texts, ...(ladderTracked ? [] : texts.ladder)], raw.phrases)
      .filter((m) => m.category === "private_dir" || m.category === "private_text" || m.category === "private_phrase"),
  );

  let lines: ScannedLine[];
  if (deps.addedLines) {
    lines = deps.addedLines(deps.repoRoot, opts.base);
  } else {
    const scanned = scanCheckout(deps.repoRoot, opts.base);
    problems.push(...scanned.problems);
    lines = scanned.lines;
  }
  const root = realpathSync.native(deps.repoRoot);
  const outRel = tracked ? relative(root, realpathSync.native(out)).split(sep).join("/") : null;
  const rest = outRel === null ? lines : lines.filter((l) => !isPathUnder(l.path, outRel));
  const hits = [...findLeaks(rest.map((l) => l.text), markers), ...restMath(rest, raw.math, [...raw.pageRefs, ...raw.methodRefs])];
  const confirmed = hits.filter((h) => h.confidence === "confirmed");
  const heuristic = hits.filter((h) => h.confidence === "heuristic");
  for (const h of confirmed) problems.push(leakLine(h, `at scanned ${h.isPath ? "path" : "line"} #${h.lineIndex + 1}`));
  const summary = [`${markers.length} private markers, ${rest.length} scanned paths/lines, ${confirmed.length} confirmed leaks, ${heuristic.length} heuristic matches`];

  if (outRel !== null) {
    const working = scanFolder(root, outRel);
    const blobs = deps.addedLines ? { lines: [], problems: [] } : scanTrackedBlobs(root, outRel);
    problems.push(...working.problems, ...blobs.problems);
    const all = [...working.lines, ...blobs.lines];
    const found = reportLeaks(all, rawMarkers, raw.math, outRel);
    problems.push(...found.problems);
    const files = working.lines.filter((l) => l.line === 0).length;
    const blobCount = blobs.lines.filter((l) => l.line === 0).length;
    summary.push(
      `${outRel}: ${rawMarkers.length} raw page and method markers and ${raw.math.expressions.size + raw.math.sequences.length} printed expressions, ${files} files and ${blobCount} index/HEAD blobs (${all.length} lines) read in full, ${found.hits.length} confirmed leaks`,
    );
  }
  return { ok: problems.length === 0, lines: summary, problems };
}
