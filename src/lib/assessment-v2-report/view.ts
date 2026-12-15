// The parent's report of a v2 placement test (UNI-323): plain words from a PlacementResult, with no engine terms. It
// never takes the team-only flags (speed and tab-away facts), so they can never reach a parent. The v1 report
// (src/lib/report-view.ts) is separate and unchanged; the report page shows this one only for a v2 attempt id.
import { levelAnswerCounts, type LevelAnswerCount } from "@/lib/assessment-v2/record";
import type { GapTopic, LevelEvidenceState, PlacementLevelRange, PlacementResult, PlacementStatus, TopicRef } from "@/lib/assessment-v2/types";
import { formatInZone, PACIFIC_ZONE, type FamilyZone } from "@/lib/family-time";
import { fillWording, fixedWording, type TextMissingSink } from "@/lib/report-wording";
import { ladderPosition, levelLabel } from "@/lib/workbook-v2-bank/level-names";

/** The question limit of the default placement rules (DEFAULT_PLACEMENT_RULES.safetyNetQuestions). */
export const DEFAULT_QUESTION_LIMIT = 40;

export const earlySignLimitNote = (limit = DEFAULT_QUESTION_LIMIT) =>
  `The test reached its ${limit}-question limit before it checked every topic.`;

export interface V2ReportInput {
  attemptId: string;
  /** The child's first name; missing, empty or only spaces is no name. */
  childName?: string | null;
  /** School grade, 3 to 12. */
  grade: number;
  /** The local school grade label, when available. */
  schoolGrade?: string;
  /** Null when the child's country is not known: the report names no region. */
  regionLabel: string | null;
  /** ISO time the test finished. */
  completedAt: string;
  timeZone?: FamilyZone;
  answeredCount: number;
  /** Whole minutes, at least 1. */
  minutes: number;
  reportOnly: boolean;
  result: PlacementResult;
  /** The range stored with the attempt's rules, if it used a bounded ladder. */
  liveLevels?: PlacementLevelRange;
  higherLevelsComing?: boolean;
  /** The pinned levels, in ladder order. */
  levels: readonly { levelId: string; levelName: string }[];
  /** Topic code to its title, from the pinned snapshots. */
  topicTitles: Readonly<Record<string, string>>;
  /** The test's question limit; the default rules' 40 when absent. */
  questionLimit?: number;
}

/** The report input with no name: what the on-device preview receives before any claim (D-348). */
export type V2PreviewInput = Omit<V2ReportInput, "childName">;

/** Where the starting level sits against the school grade; null for a Clear. */
export type V2Verdict = "behind" | "on" | "ahead";

export interface V2Gap { title: string; levelLabel: string; reason: string | null }

export type V2Badge = "Mastered" | "Checked" | "Not passed" | "Started (early sign)" | "Skipped" | "Spot-checked" | "Not tested";

/** The bar colour: a passed level, one not passed, or a level the test asked about without a pass or fail. */
export type V2BarTone = "passed" | "not-passed" | "neutral";

/** A level's bar: `correct` of `asked`, the share it fills (0 to 100) and its words ("4 of 5 correct"). */
export interface V2LevelBar extends LevelAnswerCount { percent: number; tone: V2BarTone; caption: string }

/** One row of "What the test checked". `bar` is null when the test asked nothing there or the record has no answers. */
export interface V2LevelFact { label: string; state: LevelEvidenceState; badge: V2Badge; text: string; bar: V2LevelBar | null }

export interface V2ReportView {
  attemptId: string;
  /** The trimmed first name; null when there is none (every line then says "your child"). */
  childName: string | null;
  grade: number;
  dateLabel: string;
  /** Null when the child's country is not known: the report names no region. */
  regionLabel: string | null;
  status: PlacementStatus;
  verdict: V2Verdict;
  headline: string;
  subline: string;
  emailGapLine?: string;
  /** "Level 4" or "Calc 1"; null for a Clear. */
  workingLevelLabel: string | null;
  startTopicLabel: string | null;
  earlySignNote: string | null;
  /** The text of the "Where to start" row. */
  whereText: string | null;
  gaps: V2Gap[];
  gapsNote: string | null;
  levelFacts: V2LevelFact[];
  factsLine: string;
  reportOnlyNote: string | null;
}

/** The one name rule of the report: the trimmed first name, or null for a missing, empty or whitespace-only one. */
export function childNameOf(raw: unknown): string | null {
  const name = typeof raw === "string" ? raw.trim() : "";
  return name === "" ? null : name;
}

/** Each level state in a parent's words. */
export const LEVEL_STATE_WORDS: Readonly<Record<LevelEvidenceState, { badge: V2Badge; text: string }>> = {
  mastered: { badge: "Mastered", text: "Passed the checks for this level's key topics." },
  checked: { badge: "Checked", text: "Passed the quick check for this level." },
  "not-passed": { badge: "Not passed", text: "Some topics in this level need practice." },
  "not-finished": { badge: "Started (early sign)", text: "Reached the question limit before finishing this level." },
  "not-asked": { badge: "Skipped", text: "Covered by stronger work at higher levels." },
  "not-assessed": { badge: "Spot-checked", text: "Checked one earlier skill linked to the starting topic." },
  "not-reached": { badge: "Not tested", text: "Above the levels this test needed to check." },
};

const BAR_TONE: Readonly<Record<LevelEvidenceState, V2BarTone>> = {
  mastered: "passed",
  checked: "passed",
  "not-passed": "not-passed",
  "not-finished": "neutral",
  "not-asked": "neutral",
  "not-assessed": "neutral",
  "not-reached": "neutral",
};

/** The share of a bar that `correct` of `asked` fills, 0 to 100; null when nothing was asked. */
export function barPercent({ correct, asked }: LevelAnswerCount): number | null {
  if (!Number.isFinite(asked) || !Number.isFinite(correct) || asked <= 0) return null;
  return (Math.min(asked, Math.max(0, correct)) / asked) * 100;
}

function barOf(state: LevelEvidenceState, count: LevelAnswerCount | undefined): V2LevelBar | null {
  const percent = count ? barPercent(count) : null;
  if (!count || percent === null) return null;
  return { ...count, percent, tone: BAR_TONE[state], caption: `${count.correct} of ${count.asked} correct` };
}

/** States shown once for a run of neighbouring levels, so a long ladder stays short. */
const GROUPED: ReadonlySet<LevelEvidenceState> = new Set(["not-asked", "not-reached"]);

/** The label of a level id: "Level 4" or "Calc 1"; the id itself when the pinned ladder does not name it. */
function levelOf(input: V2ReportInput, levelId: string): string {
  const name = input.levels.find((level) => level.levelId === levelId)?.levelName;
  return name ? levelLabel(name) : levelId;
}

export function liveFloorOf(start: TopicRef | null, range?: PlacementLevelRange): string | null {
  return range && start?.topicId === `${range.lower}-1` ? levelLabel(String(range.lower)) : null;
}

export function floorPlacement(floor: string, child: string, schoolGrade: string, status: PlacementStatus) {
  const W = floor.replace(/^Level /, "Grade ");
  if (status === "early-sign") {
    return { headline: earlyFloorRecommendation(floor), schoolLine: null };
  }
  return {
    headline: `${W} work, where ${child} starts`,
    schoolLine: fillWording("where.floorSchool", { child, S: schoolGrade })?.replace(/^your child/, "Your child") ?? null,
  };
}

export function verifiedTopPass(
  { result, levels, liveLevels }: {
    result: Partial<Pick<PlacementResult, "levels" | "levelEvidence">>;
    levels: V2ReportInput["levels"];
    liveLevels?: PlacementLevelRange;
  },
) {
  const last = levels.at(-1);
  if (!last || (liveLevels && last.levelName !== String(liveLevels.upper))) return null;
  const outcome = result.levels?.findLast(({ levelId }) => levelId === last.levelId);
  const passed = outcome?.passed ?? result.levelEvidence?.some(({ levelId, state }) =>
    levelId === last.levelId && state === "mastered");
  return passed ? last : null;
}

export function topPassCopy(
  { result, levels, liveLevels, higherLevelsComing }: Pick<V2ReportInput, "result" | "levels" | "liveLevels" | "higherLevelsComing">,
  childName: string | null | undefined,
  onMissing?: TextMissingSink,
) {
  const last = verifiedTopPass({ result, levels, liveLevels });
  if (!last) return { headline: fixedWording("where.label"), line: null, gapLine: null, higherLevels: null };
  const headline = fillWording("where.clearLevel", { level: levelLabel(last.levelName) }, { onMissing });
  const name = childNameOf(childName);
  const line = fillWording("where.clearLine", { child: name ?? "your child" }, { onMissing });
  const lowerLevel = levels.slice(0, -1).find(({ levelId, levelName }) =>
    /^\d+$/.test(levelName) && result.gapTopics.some((gap) => gap.levelId === levelId));
  return {
    headline: headline ?? fixedWording("where.label"),
    line: (name ? line : line?.replace(/^your child/, "Your child")) ?? null,
    gapLine: lowerLevel ? fillWording("where.clearGap", { W: `Grade ${lowerLevel.levelName}` }, { onMissing }) : null,
    higherLevels: higherLevelsComing ? fixedWording("where.higherSoon") : null,
  };
}

export function floorRecommendation(floor: string, status: PlacementStatus): string {
  return status === "early-sign" ? earlyFloorRecommendation(floor)
    : `The test recommends ${floor}, Topic 1, the first available topic.`;
}

function earlyFloorRecommendation(floor: string): string {
  return fillWording("where.floorEarly", { W: floor.replace(/^Level /, "Grade ") })!;
}

export function retainedFloorRecommendation(
  floor: string | null,
  { start, status }: Pick<PlacementResult, "start" | "status">,
  workbook: { code: string; stillStarts: boolean } | null | undefined,
): string | null {
  return floor && workbook?.stillStarts && workbook.code !== start?.topicId
    ? floorRecommendation(floor, status)
    : null;
}

function verdictOf(input: V2ReportInput, start: TopicRef | null): V2Verdict {
  const name = start ? input.levels.find((level) => level.levelId === start.levelId)?.levelName : null;
  const place = name ? ladderPosition(name) : null;
  if (start === null || place === null) return "ahead";
  return place < input.grade ? "behind" : place > input.grade ? "ahead" : "on";
}

function comparison(name: string, level: string, schoolGrade: string, verdict: V2Verdict, showStartGuidance: boolean): string {
  if (verdict === "on") return `${level} matches ${name}'s school grade (${schoolGrade}).`;
  if (verdict === "behind") {
    const difference = `${level} is below ${name}'s school grade (${schoolGrade}).`;
    return showStartGuidance ? `${difference} Starting here lets ${name} build up earlier skills first.` : difference;
  }
  return `${level} is above ${name}'s school grade (${schoolGrade}).`;
}

function gapOf(input: V2ReportInput, gap: GapTopic, topicTitle: (topic: TopicRef) => string | null): V2Gap | null {
  const title = topicTitle(gap);
  if (!title) return null;
  const explains = gap.source === "builds-on" ? topicTitle(gap.explains) : null;
  const reason = gap.source === "hole" ? "A skill earlier in this level to review first."
    : explains ? `An earlier skill that helps with ${explains}.` : null;
  return { title, levelLabel: levelOf(input, gap.levelId), reason };
}

function levelFacts(input: V2ReportInput): V2LevelFact[] {
  const counts = levelAnswerCounts(input.result);
  const facts: (V2LevelFact & { first: string })[] = [];
  for (const { levelId, state } of input.result.levelEvidence) {
    const label = levelOf(input, levelId);
    const bar = barOf(state, counts?.get(levelId));
    const prev = facts[facts.length - 1];
    if (prev && prev.state === state && GROUPED.has(state) && !prev.bar && !bar) {
      prev.label = `${prev.first} to ${label}`;
      continue;
    }
    facts.push({ label, state, ...LEVEL_STATE_WORDS[state], bar, first: label });
  }
  return facts.map(({ label, state, badge, text, bar }) => ({ label, state, badge, text, bar }));
}

export function v2ReportView(
  input: V2ReportInput,
  onMissingTopic?: () => void,
  retainedFloor?: { recommendation: string; workbookStart: string | null },
): V2ReportView {
  const { result } = input;
  const name = childNameOf(input.childName);
  const who = name ?? "your child";
  const Who = name ?? "Your child";
  const start = result.status === "clear" ? null : result.start;
  const verdict = verdictOf(input, start);
  const level = start ? levelOf(input, start.levelId) : null;
  let missingTitle = false;
  const topicTitle = ({ topicId }: TopicRef) => {
    const title = input.topicTitles[topicId]?.trim();
    if (!title) missingTitle = true;
    return title || null;
  };
  const topic = start ? topicTitle(start) : null;
  const floor = liveFloorOf(start, input.liveLevels);
  const limit = input.questionLimit ?? DEFAULT_QUESTION_LIMIT;
  const gaps = result.gapTopics.map((gap) => gapOf(input, gap, topicTitle)).filter((gap) => gap !== null);
  if (missingTitle) onMissingTopic?.();
  const placed = level !== null;
  const schoolGrade = input.schoolGrade ?? `Grade ${input.grade}`;
  const floorCopy = floor && !retainedFloor ? floorPlacement(floor, who, schoolGrade, result.status) : null;
  const topPass = result.status === "clear" ? topPassCopy(input, name, onMissingTopic) : null;
  const headline = retainedFloor?.recommendation ?? floorCopy?.headline ?? topPass?.headline
    ?? `${level} looks like the right place for ${who} to start.`;
  const subline = topPass ? [topPass.line, topPass.higherLevels].filter(Boolean).join(" ")
    : floorCopy || (floor && result.status === "early-sign") ? floorCopy?.schoolLine ?? ""
    : placed ? comparison(who, level, schoolGrade, verdict, retainedFloor === undefined) : "";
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
    ...(topPass?.gapLine && { emailGapLine: topPass.gapLine }),
    workingLevelLabel: level,
    startTopicLabel: retainedFloor || (floorCopy && result.status === "early-sign") ? null : topic,
    earlySignNote: placed && result.status === "early-sign"
      ? earlySignLimitNote(limit)
        + (retainedFloor ? "" : ` This starting point is a safe early sign, and it will become clearer as ${who} works through the first pages.`)
      : null,
    whereText: retainedFloor ? retainedFloor.workbookStart
      : floorCopy && result.status === "early-sign" ? null
      : placed
      ? topic && (result.status === "early-sign"
        ? `${Who} starts at ${level} with ${topic}. It is a safe place to begin before every topic was checked.`
        : `${Who} starts at ${level} with ${topic}. It is the first topic the test found that still needs practice.`)
      : topPass?.line ? `${Who} is past the top of this test, so there is no starting topic to show here.` : null,
    gaps,
    gapsNote: gaps.length > 0 && !placed ? null : gaps.length > 0
      ? `${gaps.length === 1 ? "One earlier skill" : "Two earlier skills"} to strengthen alongside the starting point.`
      : result.gapTopics.length > 0 ? null
        : placed ? "No earlier gaps stood out below this starting point." : "No gaps stood out at any level this test checked.",
    levelFacts: levelFacts(input),
    factsLine: `${input.answeredCount} question${input.answeredCount === 1 ? "" : "s"} answered · about ${input.minutes} min`,
    reportOnlyNote: input.reportOnly ? `This check-in is for your records and does not change ${who}'s current workbook plan.` : null,
  };
}
