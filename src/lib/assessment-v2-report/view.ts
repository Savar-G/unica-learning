// The parent's report of a v2 placement test (UNI-323): plain words from a PlacementResult, with no engine terms. It
// never takes the team-only flags (speed and tab-away facts), so they can never reach a parent. The v1 report
// (src/lib/report-view.ts) is separate and unchanged; the report page shows this one only for a v2 attempt id.
import type { GapTopic, LevelEvidenceState, PlacementResult, PlacementStatus, TopicRef } from "@/lib/assessment-v2";
import { formatInZone, PACIFIC_ZONE, type FamilyZone } from "@/lib/family-time";
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";

/** The question limit of the default placement rules (DEFAULT_PLACEMENT_RULES.safetyNetQuestions). */
export const DEFAULT_QUESTION_LIMIT = 40;

export interface V2ReportInput {
  attemptId: string;
  childName: string;
  /** School grade, 3 to 12. */
  grade: number;
  regionLabel: string;
  /** ISO time the test finished. */
  completedAt: string;
  timeZone?: FamilyZone;
  answeredCount: number;
  /** Whole minutes, at least 1. */
  minutes: number;
  reportOnly: boolean;
  result: PlacementResult;
  /** The pinned levels, in ladder order. */
  levels: readonly { levelId: string; levelName: string }[];
  /** Topic code to its title, from the pinned snapshots. */
  topicTitles: Readonly<Record<string, string>>;
  /** The test's question limit; the default rules' 40 when absent. */
  questionLimit?: number;
}

/** Where the starting level sits against the school grade; null for a Clear. */
export type V2Verdict = "behind" | "on" | "ahead";

export interface V2Gap { title: string; levelLabel: string; reason: string }

export type V2Badge = "Mastered" | "Strong" | "Needs practice" | "Started (early sign)" | "Skipped" | "Spot-checked" | "Not tested";

export interface V2LevelFact { label: string; state: LevelEvidenceState; badge: V2Badge; text: string }

export interface V2ReportView {
  attemptId: string;
  childName: string;
  grade: number;
  dateLabel: string;
  regionLabel: string;
  status: PlacementStatus;
  verdict: V2Verdict;
  headline: string;
  subline: string;
  /** "Level 4" or "Calc 1"; null for a Clear. */
  workingLevelLabel: string | null;
  startTopicLabel: string | null;
  earlySignNote: string | null;
  /** The text of the "Where to start" row. */
  whereText: string;
  gaps: V2Gap[];
  gapsNote: string;
  levelFacts: V2LevelFact[];
  factsLine: string;
  reportOnlyNote: string | null;
}

/** Each level state in a parent's words. */
export const LEVEL_STATE_WORDS: Readonly<Record<LevelEvidenceState, { badge: V2Badge; text: string }>> = {
  mastered: { badge: "Mastered", text: "Passed the checks for this level's key topics." },
  checked: { badge: "Strong", text: "Passed the quick check for this level." },
  "not-passed": { badge: "Needs practice", text: "Some topics in this level need practice." },
  "not-finished": { badge: "Started (early sign)", text: "Reached the question limit before finishing this level." },
  "not-asked": { badge: "Skipped", text: "Covered by stronger work at higher levels." },
  "not-assessed": { badge: "Spot-checked", text: "Checked one earlier skill linked to the starting topic." },
  "not-reached": { badge: "Not tested", text: "Above the levels this test needed to check." },
};

/** States shown once for a run of neighbouring levels, so a long ladder stays short. */
const GROUPED: ReadonlySet<LevelEvidenceState> = new Set(["not-asked", "not-reached"]);

/** The label of a level id: "Level 4" or "Calc 1"; the id itself when the pinned ladder does not name it. */
function levelOf(input: V2ReportInput, levelId: string): string {
  const name = input.levels.find((level) => level.levelId === levelId)?.levelName;
  return name ? levelLabel(name) : levelId;
}

/** A topic's title, or "Level 4, topic 7" when its snapshot gave none. */
function topicTitle(input: V2ReportInput, topic: TopicRef): string {
  const title = input.topicTitles[topic.topicId]?.trim();
  if (title) return title;
  const parts = topicCodeParts(topic.topicId);
  return parts ? `${levelLabel(parts.levelName)}, topic ${parts.topic}` : `${levelOf(input, topic.levelId)}, one topic`;
}

function verdictOf(input: V2ReportInput, start: TopicRef | null): V2Verdict {
  const name = start ? input.levels.find((level) => level.levelId === start.levelId)?.levelName : null;
  const place = name ? ladderPosition(name) : null;
  if (start === null || place === null) return "ahead";
  return place < input.grade ? "behind" : place > input.grade ? "ahead" : "on";
}

function comparison(name: string, level: string, grade: number, verdict: V2Verdict): string {
  if (verdict === "on") return `${level} matches ${name}'s school grade (Grade ${grade}).`;
  if (verdict === "behind") return `${level} is below ${name}'s school grade (Grade ${grade}). Starting here lets ${name} build up earlier skills first.`;
  return `${level} is above ${name}'s school grade (Grade ${grade}).`;
}

function gapOf(input: V2ReportInput, gap: GapTopic): V2Gap {
  const reason = gap.source === "hole" ? "A skill earlier in this level to review first." : `An earlier skill that helps with ${topicTitle(input, gap.explains)}.`;
  return { title: topicTitle(input, gap), levelLabel: levelOf(input, gap.levelId), reason };
}

function levelFacts(input: V2ReportInput): V2LevelFact[] {
  const facts: (V2LevelFact & { first: string; last: string })[] = [];
  for (const { levelId, state } of input.result.levelEvidence) {
    const label = levelOf(input, levelId);
    const prev = facts[facts.length - 1];
    if (prev && prev.state === state && GROUPED.has(state)) {
      prev.last = label;
      prev.label = `${prev.first} to ${label}`;
      continue;
    }
    facts.push({ label, state, ...LEVEL_STATE_WORDS[state], first: label, last: label });
  }
  return facts.map(({ label, state, badge, text }) => ({ label, state, badge, text }));
}

export function v2ReportView(input: V2ReportInput): V2ReportView {
  const { childName: name, result } = input;
  const start = result.status === "clear" ? null : result.start;
  const verdict = verdictOf(input, start);
  const level = start ? levelOf(input, start.levelId) : null;
  const topic = start ? topicTitle(input, start) : null;
  const top = input.levels.length > 0 ? levelLabel(input.levels[input.levels.length - 1].levelName) : null;
  const limit = input.questionLimit ?? DEFAULT_QUESTION_LIMIT;
  const gaps = start ? result.gapTopics.map((gap) => gapOf(input, gap)) : [];
  const placed = level !== null && topic !== null;
  const headline = placed ? `${name} is ready to start at ${level} — ${topic}.` : `${name} cleared the top of this math test.`;
  const subline = placed
    ? comparison(name, level, input.grade, verdict)
    : `${name} cleared ${top ? `${top}, the highest level this test checks` : "the highest level this test checks"}.`;
  return {
    attemptId: input.attemptId,
    childName: name,
    grade: input.grade,
    dateLabel: formatInZone(input.completedAt, input.timeZone ?? PACIFIC_ZONE, { dateStyle: "long" }),
    regionLabel: input.regionLabel,
    status: placed ? result.status : "clear",
    verdict,
    headline,
    subline,
    workingLevelLabel: level,
    startTopicLabel: topic,
    earlySignNote: placed && result.status === "early-sign"
      ? `The test reached its ${limit}-question limit before it checked every topic. This starting point is a safe early sign, and it will become clearer as ${name} works through the first pages.`
      : null,
    whereText: placed
      ? result.status === "early-sign"
        ? `${name} starts at ${level} with ${topic}. It is a safe place to begin before every topic was checked.`
        : `${name} starts at ${level} with ${topic}. It is the first topic the test found that still needs practice.`
      : `${name} is past the top of this test, so there is no starting topic to show here.`,
    gaps,
    gapsNote: gaps.length > 0
      ? `${gaps.length === 1 ? "One earlier skill" : "Two earlier skills"} to strengthen alongside the starting point.`
      : placed ? "No earlier gaps stood out below this starting point." : "No gaps stood out at any level this test checked.",
    levelFacts: levelFacts(input),
    factsLine: `${input.answeredCount} question${input.answeredCount === 1 ? "" : "s"} answered · about ${input.minutes} min`,
    reportOnlyNote: input.reportOnly ? `This check-in is for your records and does not change ${name}'s current workbook plan.` : null,
  };
}
