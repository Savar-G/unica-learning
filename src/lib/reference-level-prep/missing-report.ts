import type { TopicMethodRecord } from "@/lib/reference-method/types";
import { deepEqualJson, NOT_STATED } from "@/lib/reference-record";
import { referenceRefOf } from "./ladder";
import { describeStep, highlightsOf } from "./step-words";
import {
  SHEETS_PER_TOPIC, SIDES, type FilledStep, type Ladder, type LadderLine, type MissingPage, type MissingReport, type MissingStep, type Side, type TopicMap,
  type PriorReviewSkip, type TopicMapEntry, type WorkedExampleDecisions,
} from "./types";
import { approvedFor } from "./worked-examples";

const short = (ref: string): string => ref.split(":").at(-1) ?? ref;

function stepAction(step: Omit<MissingStep, "neededToFill">, entry: TopicMapEntry, hasDecisions: boolean): string {
  const pages = step.pages.map(short).join(", ");
  if (step.kind === "step_not_known") {
    return `Check the record of ${pages}: code cannot tell the step of its questions. Correct the record, then build the reports again.`;
  }
  const look = step.hints.length > 0 ? ` Look first at ${step.hints.map((h) => `${short(h.page)} ${h.at} (${h.kind})`).join("; ")}: a hint is not a method.` : "";
  const confirmation = hasDecisions ? "Cedric can confirm skipping this step." : "if both founders confirm, skip this step as prior-level review instead.";
  const skip = step.priorLevelReview ? ` Topic ${entry.code} reviews an earlier level: ${confirmation}` : "";
  return `Photograph a page of topic ${entry.code} with a worked example of ${step.words}, or write and approve a Unica worked example for it (questions on ${pages}).${look}${skip}`;
}

function skipDate(step: Pick<MissingStep, "topic" | "step" | "kind">, reviewTopics: readonly number[], skip?: PriorReviewSkip): string | undefined {
  if (step.kind !== "no_method" || !reviewTopics.includes(step.topic)) return;
  if (skip?.steps.some((candidate) => candidate.topic === step.topic && candidate.step === step.step)) return skip.confirmedOn;
}

function pageAction(state: MissingPage["state"], ref: string, sheet: number, side: Side, opener: boolean, line?: LadderLine): string {
  if (state === "not_verified") return `Check the record of ${short(ref)}: it is machine_read, or its printed title is not the title of the topic, so its facts are not used.`;
  if (opener) {
    return line
      ? `Photograph ${short(ref)}, the first page of the topic, or approve the sheet 1a opener in the ladder (kind ${line.kind}).`
      : `Photograph ${short(ref)}, the first page of the topic, or approve a Unica opener on sheet 1a of the ladder.`;
  }
  if (side === "a") {
    if (!line) return `Photograph ${short(ref)} if the book is available; no verified photo exists at this reference sheet yet.`;
    const cites = line.cites.length > 0 ? ` (cites ${line.cites.map(short).join(", ")})` : "";
    return `Photograph ${short(ref)} if the book is available. Sheet ${sheet}a in the ladder is ${line.kind}${cites}.`;
  }
  const kind = line ? `Sheet ${sheet}b in the ladder is ${line.kind}` : "Until then the ladder keeps it own";
  return `Photograph ${short(ref)} to see the back side. ${kind}: no example, less support, and review of this topic at the top of the page.`;
}

function missingPagesOf(map: TopicMap, entry: TopicMapEntry, side: Side, ladderIndex: ReadonlyMap<string, LadderLine>): MissingPage[] {
  const out: MissingPage[] = [];
  for (let sheet = 1; sheet <= SHEETS_PER_TOPIC; sheet += 1) {
    const ref = referenceRefOf(map, entry, sheet, side);
    if (entry.photographed.includes(ref)) continue;
    const state = entry.notVerified.includes(ref) ? "not_verified" : "no_photo";
    const line = ladderIndex.get(`${entry.topic}:${sheet}${side}`);
    out.push({ topic: entry.topic, code: entry.code, ref, state, neededToFill: pageAction(state, ref, sheet, side, sheet === 1 && side === "a", line) });
  }
  return out;
}

// Every step with no method, every missing opener and every missing front and back side, each with what is needed.
// reviewTopics: the topics that review an earlier level, which Cedric may skip.
// ladder: optional validated ladder so missing-page actions cite the actual ladder line kind.
// Approved examples and confirmed skips move their steps out of the outstanding list.
export function buildMissingReport(
  map: TopicMap,
  methods: readonly TopicMethodRecord[],
  reviewTopics: readonly number[],
  ladder?: Ladder,
  decisions?: WorkedExampleDecisions,
): MissingReport {
  const ladderIndex = new Map<string, LadderLine>();
  for (const line of ladder?.lines ?? []) ladderIndex.set(`${line.topic}:${line.sheet}${line.side}`, line);
  const steps: MissingStep[] = [];
  const filled: FilledStep[] = [];
  const skipped: NonNullable<MissingReport["skipped"]> = [];
  const skip = decisions?.priorReviewSkip;
  const aSides: MissingPage[] = [];
  const bSides: MissingPage[] = [];
  for (const entry of map.topics) {
    const record = methods.find((m) => m.topic === entry.topic);
    for (const gap of record?.evidence.gaps ?? []) {
      const features = record?.evidence.steps.find((s) => s.id === gap.step)?.features ?? NOT_STATED;
      const known = features === NOT_STATED ? null : features;
      const step = {
        topic: entry.topic,
        code: entry.code,
        step: gap.step,
        kind: gap.kind,
        words: known ? describeStep(known) : `questions whose step code cannot tell (${gap.step})`,
        pages: gap.pages,
        hints: gap.hints,
        highlights: known ? highlightsOf(known) : ["step_not_known"],
        priorLevelReview: reviewTopics.includes(entry.topic),
      };
      const own = gap.kind === "no_method" ? approvedFor(decisions?.examples ?? [], entry.topic, gap.step) : undefined;
      const missing = { ...step, neededToFill: stepAction(step, entry, decisions !== undefined) };
      const confirmedOn = skipDate(step, reviewTopics, skip);
      if (own) filled.push({ topic: entry.topic, code: entry.code, step: gap.step, words: step.words, pages: gap.pages, example: own.id, approvedOn: own.approvedOn });
      else if (confirmedOn) skipped.push({ ...missing, confirmedOn });
      else steps.push(missing);
    }
    aSides.push(...missingPagesOf(map, entry, "a", ladderIndex));
    bSides.push(...missingPagesOf(map, entry, "b", ladderIndex));
  }
  const openers = aSides.filter((p) => p.ref === referenceRefOf(map, map.topics[p.topic - 1], 1, "a"));
  return {
    kind: "level_missing_report",
    source: map.source,
    level: map.level,
    unicaLevel: map.unicaLevel,
    reviewTopics: [...reviewTopics],
    steps,
    ...(decisions ? { filled } : {}),
    ...(skip ? { skipped } : {}),
    openers,
    aSides,
    bSides,
    counts: {
      noMethod: steps.filter((s) => s.kind === "no_method").length,
      stepNotKnown: steps.filter((s) => s.kind === "step_not_known").length,
      ...(decisions ? { filled: filled.length } : {}),
      ...(skip ? { skipped: skipped.length } : {}),
      openers: openers.length,
      aSides: aSides.length,
      bSides: bSides.length,
    },
  };
}

// The rules of every report, also of one that a person edited: each list complete against the topic map and the
// method records, expected review policy matched when provided, each entry with an action, and step resolutions
// backed by the level's approved examples or confirmed skips.
export function checkMissingReport(
  report: MissingReport,
  map: TopicMap,
  methods: readonly TopicMethodRecord[],
  expectedReviewTopics?: readonly number[],
  decisions?: WorkedExampleDecisions,
): string[] {
  const problems: string[] = [];
  if (expectedReviewTopics !== undefined && !deepEqualJson(report.reviewTopics, expectedReviewTopics)) {
    problems.push(`reviewTopics is [${report.reviewTopics.join(", ")}], expected [${expectedReviewTopics.join(", ")}]`);
  }
  const gaps = methods.flatMap((m) => m.evidence.gaps.map((g) => `${m.topic}|${g.kind}|${g.step}`));
  const filled = (report.filled ?? []).map((s) => `${s.topic}|no_method|${s.step}`);
  const skipped = report.skipped ?? [];
  const listed = [...report.steps, ...skipped].map((s) => `${s.topic}|${s.kind}|${s.step}`).concat(filled);
  if (new Set(listed).size !== listed.length) problems.push("the report lists a method gap more than once");
  for (const gap of gaps) if (!listed.includes(gap)) problems.push(`the step ${gap.split("|").slice(1).join(" ")} of topic ${gap.split("|")[0]} is not listed`);
  for (const step of listed) if (!gaps.includes(step)) problems.push(`the listed step ${step} is not a gap of the method records`);
  const examples = decisions?.examples ?? [];
  const skip = decisions?.priorReviewSkip;
  const reviewTopics = expectedReviewTopics ?? report.reviewTopics;
  if (decisions && report.filled === undefined) problems.push("the level has worked examples, and the report has no list of filled steps");
  if (skip && report.skipped === undefined) problems.push("the level has a confirmed review skip, and the report has no list of skipped steps");
  if (!skip && report.skipped !== undefined) problems.push("the report lists skipped steps without a prior-review confirmation");
  for (const s of report.filled ?? []) {
    if (approvedFor(examples, s.topic, s.step)?.id !== s.example) problems.push(`the filled step ${s.step} of topic ${s.code} names no approved worked example of it`);
  }
  for (const s of [...report.steps, ...skipped]) if (s.kind === "no_method" && approvedFor(examples, s.topic, s.step)) problems.push(`the step ${s.step} of topic ${s.code} has an approved worked example and is still listed`);
  for (const s of skipped) {
    const confirmedOn = skipDate(s, reviewTopics, skip);
    if (!s.priorLevelReview || !confirmedOn || confirmedOn !== s.confirmedOn) problems.push(`the skipped step ${s.step} of topic ${s.code} has no matching prior-review confirmation`);
  }
  for (const s of report.steps) {
    if (skipDate(s, reviewTopics, skip)) problems.push(`the step ${s.step} of topic ${s.code} has a confirmed skip and is still open`);
  }
  if (report.skipped !== undefined && report.counts.skipped !== skipped.length) problems.push("the skipped count does not match the list of skipped steps");
  for (const side of SIDES) {
    const list = side === "a" ? report.aSides : report.bSides;
    const want = map.topics.reduce((sum, t) => sum + (side === "a" ? t.unphotographedA : t.unphotographedB), 0);
    if (list.length !== want) problems.push(`${list.length} ${side} sides are listed, and the topic map has ${want} with no verified photo`);
  }
  const openers = map.topics.filter((t) => !t.photographed.includes(referenceRefOf(map, t, 1, "a")));
  if (report.openers.length !== openers.length) problems.push(`${report.openers.length} missing openers are listed, and ${openers.length} topics have none`);
  for (const t of openers) if (!report.openers.some((o) => o.topic === t.topic)) problems.push(`the opener of topic ${t.code} is not listed`);
  const entries = [...report.steps, ...skipped, ...report.openers, ...report.aSides, ...report.bSides];
  for (const e of entries) if (typeof e.neededToFill !== "string" || e.neededToFill.trim() === "") problems.push(`${"ref" in e ? e.ref : e.step}: neededToFill is empty`);
  return problems;
}
