// Pure report data. The engine's working level is independent of the sheet where Workbook 1 starts.
import { DEFAULT_DAYS } from "@/lib/workbook-v2/assemble/level-config";
import { ladderPosition } from "@/lib/workbook-v2-bank/level-names";
import { DEFAULT_NEXT_BOOK_POLICY } from "@/lib/workbook-v2-publish/next-book-policy";
import type { ReportStart, ReportTopic } from "./workbook-plan";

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
  const topics = rows.slice(0, lastProjectedRow + 1).flatMap((row) => row.topics);
  const capacity = sheetsPerBook(start.levelName);
  const months = capacity === null ? null : projectionMonths(topics.length, capacity * BOOKS_PER_MONTH / SHEETS_PER_TOPIC);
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
