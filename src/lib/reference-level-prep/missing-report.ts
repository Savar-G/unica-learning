import type { TopicMethodRecord } from "@/lib/reference-method/types";
import { deepEqualJson, NOT_STATED } from "@/lib/reference-record";
import { referenceRefOf } from "./ladder";
import { describeStep, highlightsOf } from "./step-words";
import { SHEETS_PER_TOPIC, SIDES, type Ladder, type LadderLine, type MissingPage, type MissingReport, type MissingStep, type Side, type TopicMap, type TopicMapEntry } from "./types";

const short = (ref: string): string => ref.split(":").at(-1) ?? ref;

function stepAction(step: Omit<MissingStep, "neededToFill">, entry: TopicMapEntry): string {
  const pages = step.pages.map(short).join(", ");
  if (step.kind === "step_not_known") {
    return `Check the record of ${pages}: code cannot tell the step of its questions. Correct the record, then build the reports again.`;
  }
  const look = step.hints.length > 0 ? ` Look first at ${step.hints.map((h) => `${short(h.page)} ${h.at} (${h.kind})`).join("; ")}: a hint is not a method.` : "";
  const skip = step.priorLevelReview ? ` Topic ${entry.code} reviews an earlier level: if both founders confirm, skip this step as prior-level review instead.` : "";
  return `Photograph a page of topic ${entry.code} with a worked example of ${step.words}, or write and approve a Unica worked example for it (questions on ${pages}).${look}${skip}`;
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
// reviewTopics: the topics that review an earlier level, which the founders may skip.
// ladder: optional validated ladder so missing-page actions cite the actual ladder line kind.
export function buildMissingReport(map: TopicMap, methods: readonly TopicMethodRecord[], reviewTopics: readonly number[], ladder?: Ladder): MissingReport {
  const ladderIndex = new Map<string, LadderLine>();
  for (const line of ladder?.lines ?? []) ladderIndex.set(`${line.topic}:${line.sheet}${line.side}`, line);
  const steps: MissingStep[] = [];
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
      steps.push({ ...step, neededToFill: stepAction(step, entry) });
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
    openers,
    aSides,
    bSides,
    counts: {
      noMethod: steps.filter((s) => s.kind === "no_method").length,
      stepNotKnown: steps.filter((s) => s.kind === "step_not_known").length,
      openers: openers.length,
      aSides: aSides.length,
      bSides: bSides.length,
    },
  };
}

// The rules of every report, also of one that a person edited: each list complete against the topic map and the
// method records, expected review policy matched when provided, and each entry with an action.
export function checkMissingReport(
  report: MissingReport,
  map: TopicMap,
  methods: readonly TopicMethodRecord[],
  expectedReviewTopics?: readonly number[],
): string[] {
  const problems: string[] = [];
  if (expectedReviewTopics !== undefined && !deepEqualJson(report.reviewTopics, expectedReviewTopics)) {
    problems.push(`reviewTopics is [${report.reviewTopics.join(", ")}], expected [${expectedReviewTopics.join(", ")}]`);
  }
  const gaps = methods.flatMap((m) => m.evidence.gaps.map((g) => `${m.topic}|${g.kind}|${g.step}`));
  const listed = report.steps.map((s) => `${s.topic}|${s.kind}|${s.step}`);
  for (const gap of gaps) if (!listed.includes(gap)) problems.push(`the step ${gap.split("|").slice(1).join(" ")} of topic ${gap.split("|")[0]} is not listed`);
  for (const step of listed) if (!gaps.includes(step)) problems.push(`the listed step ${step} is not a gap of the method records`);
  for (const side of SIDES) {
    const list = side === "a" ? report.aSides : report.bSides;
    const want = map.topics.reduce((sum, t) => sum + (side === "a" ? t.unphotographedA : t.unphotographedB), 0);
    if (list.length !== want) problems.push(`${list.length} ${side} sides are listed, and the topic map has ${want} with no verified photo`);
  }
  const openers = map.topics.filter((t) => !t.photographed.includes(referenceRefOf(map, t, 1, "a")));
  if (report.openers.length !== openers.length) problems.push(`${report.openers.length} missing openers are listed, and ${openers.length} topics have none`);
  for (const t of openers) if (!report.openers.some((o) => o.topic === t.topic)) problems.push(`the opener of topic ${t.code} is not listed`);
  const entries = [...report.steps, ...report.openers, ...report.aSides, ...report.bSides];
  for (const e of entries) if (typeof e.neededToFill !== "string" || e.neededToFill.trim() === "") problems.push(`${"ref" in e ? e.ref : e.step}: neededToFill is empty`);
  return problems;
}
