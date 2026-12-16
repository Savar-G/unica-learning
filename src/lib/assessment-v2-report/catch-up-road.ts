import { PAGES_PER_TOPIC } from "@/lib/reference-level-prep/types";
import { DEFAULT_DAYS, WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { levelNumber, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import type { PathRow, ReportPath } from "./path";
import type { ReportStart } from "./workbook-plan";

const summaries: Readonly<Record<string, string>> = {
  "3": "Times tables, multiplying by one digit, and dividing with remainders",
  "4": "Multiplying and dividing by two-digit numbers, and simplifying fractions",
  "5": "Adding, subtracting, multiplying and dividing fractions",
  "6": "Order of operations with fractions and decimals",
  "7": "Signed numbers, powers, and algebra",
  "8": "Solving equations and simplifying polynomials",
  "9": "Square roots, quadratic equations, and graphs",
  "10": "Factoring, irrational numbers, and quadratic equations",
  "11": "Functions, graphs, and inequalities",
};

const remainingSummaries: Readonly<Record<string, string>> = {
  "3-12": "Dividing, remainders and long division",
  "4-9": "Dividing by two-digit numbers, and simplifying fractions",
};

interface GradeStretch extends PathRow {
  firstTopic: number;
  totalTopics: number;
  summary: string;
  firstBook: number;
  lastBook: number;
}

export function catchUpRoad(path: ReportPath, schoolGrade: number, workbookStart: ReportStart | null) {
  const rows = path.towardGoal;
  const first = rows[0];
  const startGrade = first && levelNumber(first.levelName);
  if (!startGrade || rows.length !== schoolGrade - startGrade || path.goal?.levelName !== String(schoolGrade)) return null;

  const grades: GradeStretch[] = [];
  let books = 0;
  for (const [index, row] of rows.entries()) {
    const pace = WORKBOOK_1_PACES.find(({ names }) => names.includes(row.levelName))?.config;
    const start = topicCodeParts(row.topics[0]?.code);
    if (!pace || !start || row.levelName !== String(startGrade + index) || (index > 0 && start.topic !== 1)
      || !row.topics.every(({ code }, offset) => code === `${row.levelName}-${start.topic + offset}`)) return null;

    // A retained start can be present in a saved plan with only some of its topics.
    const totalTopics = start.topic + row.topics.length - 1;
    if (index === 0 && workbookStart?.code === row.topics[0].code && workbookStart.total !== null
      && totalTopics !== workbookStart.total) return null;

    // Consecutive grades can share a workbook. Count each grade at its own
    // Book 1 pace and round only the displayed workbook numbers.
    const firstBook = Math.floor(books + 1e-9) + 1;
    books += row.topics.length * PAGES_PER_TOPIC / (pace.pagesPerDay * (pace.days ?? DEFAULT_DAYS));
    grades.push({
      ...row,
      firstTopic: start.topic,
      totalTopics,
      summary: (start.topic === 1 ? summaries[row.levelName] : remainingSummaries[row.topics[0].code])
        ?? row.topics[0].title,
      firstBook,
      lastBook: Math.ceil(books - 1e-9),
    });
  }

  const pace = WORKBOOK_1_PACES.find(({ names }) => names.includes(first.levelName))?.config;
  if (!pace) return null;
  const pages = pace.pagesPerDay * (pace.days ?? DEFAULT_DAYS);
  const workbookTopics = first.topics.slice(0, Math.ceil(pages / PAGES_PER_TOPIC));
  return {
    grades,
    lastBook: Math.ceil(books - 1e-9),
    workbook: {
      pagesPerDay: pace.pagesPerDay,
      minutesPerDay: pace.pagesPerDay * pace.minutesPerPage,
      topics: workbookTopics.map((topic, index) => ({ ...topic, begins: (index + 1) * PAGES_PER_TOPIC > pages })),
    },
  };
}
