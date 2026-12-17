// Pure report data. Every part of the report uses the level the child starts in (startLevelName).
import { DEFAULT_DAYS } from "@/lib/workbook-v2/assemble/level-config";
import { ladderPosition, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { DEFAULT_NEXT_BOOK_POLICY } from "@/lib/workbook-v2-publish/next-book-policy";
import type { Ladder, PlacementResult } from "@/lib/assessment-v2";
import { reportTopicLabel } from "./topic-labels";
import type { ReportStart, ReportTopic, Workbook1Plan } from "./workbook-plan";

const LEVEL_NAMES = [...Array.from({ length: 12 }, (_, i) => String(i + 1)), "Calc 1", "Calc 2"];
const SHEETS_PER_TOPIC = 10;
const BOOKS_PER_MONTH = 26 / 12;
const STRETCH_BOOKS = 6;

export interface PathRow {
  levelName: string;
  label: string;
  topics: readonly ReportTopic[];
}

export interface ReportPath {
  workingGrade: string | null;
  goal: { levelName: string; label: string } | null;
  months: number | null;
  steps: { name: string; topics: readonly ReportTopic[] }[];
  towardGoal: PathRow[];
  afterGoal: PathRow[];
  /** A missing snapshot breaks the path even if a higher level is live. */
  stopsAt: string | null;
  stretchTopics: number | null;
}

/**
 * The one level a report shows: the level this test starts the child in, never a separate, higher measured level (decision
 * 2026-12-17). A result without a start uses its working level.
 */
export function startLevelName(
  result: Pick<PlacementResult, "start" | "workingLevel">, levels: readonly { levelId: string; levelName: string }[],
): string | null {
  const id = result.start?.levelId ?? result.workingLevel;
  return levels.find(({ levelId }) => levelId === id)?.levelName ?? null;
}

export const reportGradeLabel = (levelName: string): string =>
  levelName === "Calc 1" || levelName === "Calc 2" ? levelName : `Grade ${levelName}`;

export function projectionMonths(topics: number, topicsPerMonth: number): number | null {
  if (topics <= 0 || topicsPerMonth <= 0) return null;
  const months = Math.ceil(topics / topicsPerMonth);
  return months <= 6 ? months : null;
}

function sheetsPerBook(levelName: string): number | null {
  const pace = DEFAULT_NEXT_BOOK_POLICY.levelConfig(levelName);
  return pace ? (pace.pagesPerDay * (pace.days ?? DEFAULT_DAYS)) / 2 : null;
}

/** Time to the start of the goal grade, when all the intervening topics have a known pace. */
export function goalMonthsOf(path: ReportPath, start: ReportStart | null): number | null {
  if (!path.goal || !start || path.months === null) return null;
  const goal = LEVEL_NAMES.indexOf(path.goal.levelName);
  const rows = [...path.towardGoal, ...path.afterGoal];
  if (rows[0]?.topics[0]?.code !== start.code) return null;
  const first = LEVEL_NAMES.indexOf(start.levelName);
  const needed = goal - first;
  if (first < 0 || needed < 1 || rows.length < needed) return null;
  let months = 0;
  for (const [i, row] of rows.slice(0, needed).entries()) {
    const capacity = sheetsPerBook(row.levelName);
    if (row.levelName !== LEVEL_NAMES[first + i] || !capacity || row.topics.length === 0) return null;
    months += row.topics.length * SHEETS_PER_TOPIC / (capacity * BOOKS_PER_MONTH);
  }
  return projectionMonths(months, 1);
}

function levelRows(levelName: string, topicsByLevel: ReadonlyMap<string, readonly ReportTopic[]>, start?: ReportStart) {
  const rows: PathRow[] = [];
  const begin = LEVEL_NAMES.indexOf(levelName);
  if (begin < 0) return { rows, stopsAt: levelName };
  for (const name of LEVEL_NAMES.slice(begin)) {
    const topics = topicsByLevel.get(name);
    if (!topics?.length) return { rows, stopsAt: name };
    const index = name === start?.levelName ? topics.findIndex(({ code }) => code === start.code) : 0;
    if (index < 0) return { rows, stopsAt: name };
    rows.push({ levelName: name, label: reportGradeLabel(name), topics: topics.slice(index) });
  }
  return { rows, stopsAt: null };
}

/** The road can use the measured curriculum even when a workbook cannot be planned. */
export function measuredReportPath(
  result: Pick<PlacementResult, "start" | "workingLevel">,
  ladder: Ladder,
  titles: Readonly<Record<string, string>>,
  schoolGrade: number,
  workbook: { workbook1: ReportStart | null; path: ReportPath; plan: Workbook1Plan | null },
): ReportPath | undefined {
  const level = ladder.find(({ id }) => id === result.start?.levelId);
  const code = result.start?.topicId;
  if (!level || !code || !titles[code]) return undefined;
  const topicsByLevel = new Map<string, readonly ReportTopic[]>(ladder.map(({ name, groups }) => [
    name,
    groups.flatMap(({ topics }) => topics.flatMap(({ id }) => titles[id] ? [{ code: id, title: titles[id] }] : [])),
  ]));
  // A real Workbook 1 start can precede the assessment range. Preserve its known topics and fill catalogue gaps
  // from the curriculum the attempt pinned.
  for (const row of [...workbook.path.towardGoal, ...workbook.path.afterGoal]) topicsByLevel.set(row.levelName, row.topics);
  const workbookStart = workbook.workbook1;
  const startParts = topicCodeParts(workbookStart?.code);
  const known = startParts && topicsByLevel.get(startParts.levelName);
  const savedPrefix = workbookStart && startParts && startParts.levelName === workbookStart.levelName
    && LEVEL_NAMES.includes(startParts.levelName) && !known?.some(({ code }) => code === workbookStart.code);
  if (savedPrefix) {
    const { code, title, levelName } = workbookStart;
    const following = new Map<number, ReportTopic>();
    for (const topic of [...(workbook.plan?.topics ?? []), ...(known ?? [])]) {
      const parts = topicCodeParts(topic.code);
      if (parts?.levelName === levelName && parts.topic > startParts.topic) {
        following.set(parts.topic, { code: topic.code, title: reportTopicLabel(topic.code, topic.title) });
      }
    }
    const topics = [...following].sort(([a], [b]) => a - b).map(([, topic]) => topic);
    topicsByLevel.set(levelName, [{ code, title }, ...topics]);
  }
  const useWorkbookStart = workbookStart && topicsByLevel.get(workbookStart.levelName)?.some(({ code }) => code === workbookStart.code);
  const path = reportPath({
    workingLevelName: startLevelName(result, ladder.map(({ id, name }) => ({ levelId: id, levelName: name }))),
    schoolGrade,
    start: useWorkbookStart ? workbookStart : { code, title: titles[code], levelId: level.id, levelName: level.name, index: null, total: null },
    topicsByLevel,
    showProjection: true,
  });
  // A saved workbook can identify the beginning without covering the rest of that grade.
  return savedPrefix ? { ...path, months: null, stretchTopics: null } : path;
}

export function reportPath(input: {
  workingLevelName: string | null; schoolGrade: number; start: ReportStart | null; showProjection: boolean;
  topicsByLevel: ReadonlyMap<string, readonly ReportTopic[]>;
}): ReportPath {
  const { workingLevelName, schoolGrade, start, showProjection, topicsByLevel } = input;
  const working = workingLevelName === null ? -1 : LEVEL_NAMES.indexOf(workingLevelName);
  const goalName = working < 0 ? undefined : LEVEL_NAMES[Math.max(schoolGrade - 1, working + 1)];
  const goal = goalName ? { levelName: goalName, label: reportGradeLabel(goalName) } : null;
  const workingGrade = working < 0 ? null : reportGradeLabel(LEVEL_NAMES[working]);
  const empty = { workingGrade, goal, months: null, steps: [], towardGoal: [], afterGoal: [], stopsAt: null, stretchTopics: null };
  if (working < 0 || !start || !showProjection) return empty;

  const begins = LEVEL_NAMES.indexOf(start.levelName);
  if (begins < 0) return empty;
  const { rows, stopsAt } = levelRows(start.levelName, topicsByLevel, start);
  // A later saved start anchors the projection. For an earlier start, count the
  // work from that topic through the end of the assessed working level.
  const lastProjectedLevel = LEVEL_NAMES[Math.max(working, begins)];
  const lastProjectedRow = rows.findIndex((row) => row.levelName === lastProjectedLevel);
  const topics = (lastProjectedRow < 0 ? rows : rows.slice(0, lastProjectedRow + 1)).flatMap((row) => row.topics);
  const capacity = sheetsPerBook(start.levelName);
  const months = capacity === null || lastProjectedRow < 0 ? null
    : projectionMonths(topics.length, capacity * BOOKS_PER_MONTH / SHEETS_PER_TOPIC);
  const count = Math.min(3, topics.length);
  const steps = Array.from({ length: count }, (_, i) => {
    const group = topics.slice(Math.floor(i * topics.length / count), Math.floor((i + 1) * topics.length / count));
    return { name: group[0].title, topics: group };
  });
  const goalPosition = goalName ? ladderPosition(goalName) : null;
  const projectedPosition = Math.max(working, begins) + 1;
  const isAfter = (row: PathRow) => goalPosition !== null
    && (ladderPosition(row.levelName) ?? 0) >= Math.max(goalPosition, projectedPosition + 1);
  const stretch = rows.reduce((sum, row) => sum + row.topics.length, 0);
  return {
    workingGrade, goal, months, steps, stopsAt,
    towardGoal: rows.filter((row) => !isAfter(row)),
    afterGoal: rows.filter(isAfter),
    stretchTopics: capacity && stretch > 0 ? Math.min(stretch, Math.floor(STRETCH_BOOKS * capacity / SHEETS_PER_TOPIC)) : null,
  };
}
