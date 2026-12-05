// Pure report data. The engine's working level is independent of the sheet where Workbook 1 starts.
import { DEFAULT_DAYS } from "@/lib/workbook-v2/assemble/level-config";
import { ladderPosition } from "@/lib/workbook-v2-bank/level-names";
import { DEFAULT_NEXT_BOOK_POLICY } from "@/lib/workbook-v2-publish/next-book-policy";
import type { ReportStart, ReportTopic } from "./workbook-plan";

const LEVEL_NAMES = [...Array.from({ length: 12 }, (_, i) => String(i + 1)), "Calc 1", "Calc 2"];
const SHEETS_PER_TOPIC = 10;
const BOOKS_PER_MONTH = 2;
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

function sheetsPerBook(levelName: string): number | null {
  const pace = DEFAULT_NEXT_BOOK_POLICY.levelConfig(levelName);
  return pace ? (pace.pagesPerDay * (pace.days ?? DEFAULT_DAYS)) / 2 : null;
}

function levelRows(levelName: string, topicsByLevel: ReadonlyMap<string, readonly ReportTopic[]>, start?: ReportStart) {
  const rows: PathRow[] = [];
  for (const name of LEVEL_NAMES.slice(LEVEL_NAMES.indexOf(levelName))) {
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

  const workingName = LEVEL_NAMES[working];
  const begins = LEVEL_NAMES.indexOf(start.levelName);
  const firstLevel = begins >= 0 && begins < working ? start.levelName : workingName;
  const { rows, stopsAt } = levelRows(firstLevel, topicsByLevel, start);
  const topics = rows.find((row) => row.levelName === workingName)?.topics ?? [];
  const capacity = sheetsPerBook(start.levelName);
  const months = capacity && topics.length ? Math.max(1, Math.ceil(topics.length * SHEETS_PER_TOPIC / (capacity * BOOKS_PER_MONTH))) : null;
  const count = Math.min(3, topics.length);
  const steps = Array.from({ length: count }, (_, i) => {
    const group = topics.slice(Math.floor(i * topics.length / count), Math.floor((i + 1) * topics.length / count));
    return { name: group[0].title, topics: group };
  });
  const goalPosition = goalName ? ladderPosition(goalName) : null;
  const isAfter = (row: PathRow) => goalPosition !== null && (ladderPosition(row.levelName) ?? 0) >= goalPosition;
  const stretch = levelRows(start.levelName, topicsByLevel, start).rows.reduce((sum, row) => sum + row.topics.length, 0);
  return {
    workingGrade, goal, months: months !== null && months <= 6 ? months : null, steps, stopsAt,
    towardGoal: rows.filter((row) => !isAfter(row)),
    afterGoal: rows.filter(isAfter),
    stretchTopics: capacity && stretch > 0 ? Math.min(stretch, Math.floor(STRETCH_BOOKS * capacity / SHEETS_PER_TOPIC)) : null,
  };
}
