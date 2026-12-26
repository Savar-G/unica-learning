import "server-only";
import type { Level } from "@/lib/assessment";
import { formatInZone, zoneForProvince } from "@/lib/family-time";
import type { ReportView } from "@/lib/report-view";
import type { Curriculum } from "@/lib/workbook-curriculum";

export const DAYS_A_WEEK = 5;
export const BOOK_DAYS = 10;
const BOOK_MS = (BOOK_DAYS / DAYS_A_WEEK) * 7 * 24 * 60 * 60_000;
export const START_LEAD_DAYS = 35;
const TOP_GRADE = 9;

export const SKILL_AREAS = [
  { key: "num", name: "Numbers" },
  { key: "add", name: "Adding and subtracting" },
  { key: "mul", name: "Multiplying and dividing" },
  { key: "part", name: "Fractions and decimals" },
] as const;
type AreaKey = (typeof SKILL_AREAS)[number]["key"];

export const GRADE_SKILLS: Partial<Record<Level, Record<AreaKey, string | null>>> = {
  0: { num: "Counts to 10", add: "Adds and takes away to 10, with objects", mul: null, part: null },
  1: { num: "Numbers to 20", add: "Adds and subtracts 1-digit numbers", mul: null, part: null },
  2: { num: "Numbers to 100", add: "Adds and subtracts 2-digit numbers", mul: null, part: null },
  3: { num: "Numbers to 1,000", add: "Adds and subtracts 3-digit numbers", mul: "Multiplies and divides up to 5 × 5", part: "Simple fractions, like ¼ of a group" },
  4: { num: "Numbers to 10,000", add: "Adds and subtracts 4-digit numbers", mul: "Times tables up to 10 × 10", part: "Decimals to hundredths, like $2.75" },
  5: { num: "Numbers to 1,000,000", add: "Adds and subtracts decimals", mul: "Multiplies and divides 3-digit numbers", part: "Equivalent fractions, like ⅔ = 4⁄6" },
  6: { num: "Factors and multiples", add: "Mixed operations in order, like 3 + 4 × 2", mul: "Multiplies and divides decimals", part: "Mixed numbers, ratios and percents" },
  7: { num: "Negative numbers", add: "Adds and subtracts negative numbers", mul: "Multiplies and divides negative numbers", part: "Fractions, decimals and percents together" },
  8: { num: "Squares and square roots", add: "Adds and subtracts fractions", mul: "Multiplies and divides fractions", part: "Percents and proportions" },
  9: { num: "Exponents", add: "Adds and subtracts polynomials", mul: "Multiplies polynomials", part: "Rational numbers" },
};

export interface ProgressPreview {
  name: string;
  today: Level;
  goal: Level;
  todayLabel: string;
  goalLabel: string;
  goalMonth: string | null;
  sentence: { lead: string; goal: string; by: string | null };
  rows: { area: string; today: string | null; goal: string }[];
  books: Level[];
  stages: { grade: Level; label: string; books: number; months: string | null }[];
  steps: { title: string; text: string }[];
  basis: string;
}

const gradeWord = (g: Level) => (g === 0 ? "Kindergarten" : `Grade ${g}`);
const gradeLower = (g: Level) => (g === 0 ? "kindergarten" : `grade ${g}`);
const span = (r: { min: number; max: number }) => (r.min === r.max ? String(r.min) : `${r.min} to ${r.max}`);

export function goalGrade(working: Level, grade: Level): Level {
  const goal = working < grade ? grade : working === grade ? grade + 2 : working + 2;
  return Math.min(TOP_GRADE, goal) as Level;
}

export function skillRows(today: Level, goal: Level): ProgressPreview["rows"] {
  return SKILL_AREAS.flatMap((a) => {
    const goalSkill = GRADE_SKILLS[goal]?.[a.key];
    return goalSkill ? [{ area: a.name, today: GRADE_SKILLS[today]?.[a.key] ?? null, goal: goalSkill }] : [];
  });
}

type CurriculumSource = () => Curriculum | null;

export function createProgressPreview(source: CurriculumSource | null) {
  return (v: ReportView, curriculum?: Curriculum | null, now?: number): ProgressPreview | null =>
    source ? buildProgressPreview(v, curriculum === undefined ? source() : curriculum, now) : null;
}

export const progressPreview = createProgressPreview(null);

function buildProgressPreview(v: ReportView, curriculum: Curriculum | null, now?: number): ProgressPreview | null {
  const book = v.bookOne;
  if (!book || !curriculum || v.model.callToAction !== "card") return null;
  const start = curriculum.levels.find((l) => l.number === book.level);
  if (!start) return null;
  const today = v.model.level.working;
  if (today === null) return null;
  const goal = goalGrade(today, v.model.level.grade);
  const startGrade = start.schoolGrade as Level;
  if (startGrade >= goal) return null;
  const levels = curriculum.levels.filter((l) => l.number >= start.number && l.schoolGrade < goal);
  const books: Level[] = levels.flatMap((l) => Array.from({ length: Math.max(0, l.workbooks) }, () => l.schoolGrade as Level));
  if (!books.length) return null;
  const paced = books.length > 0 && levels.every((l) => Number.isInteger(l.workbooks) && l.workbooks > 0);
  const zone = v.timeZone ?? zoneForProvince(v.province);
  const startAt = Date.parse(v.completedAt) + START_LEAD_DAYS * 24 * 60 * 60_000;
  const month = (n: number) => formatInZone(startAt + n * BOOK_MS, zone, { month: "long", year: "numeric" });
  const short = (n: number) => formatInZone(startAt + n * BOOK_MS, zone, { month: "short" });
  const shortYear = (n: number) => formatInZone(startAt + n * BOOK_MS, zone, { month: "short", year: "numeric" });
  const yearOf = (n: number) => formatInZone(startAt + n * BOOK_MS, zone, { year: "numeric" });
  if (paced && now !== undefined && startAt + books.length * BOOK_MS < now) return null;
  const goalMonth = paced ? month(books.length) : null;
  const name = v.childName;
  const stages: ProgressPreview["stages"] = [];
  for (let g = startGrade; g < goal; g++) {
    const first = books.indexOf(g as Level);
    if (first < 0) continue;
    const count = books.filter((b) => b === g).length;
    const end = first + count;
    stages.push({ grade: g as Level, label: gradeWord(g as Level), books: count, months: paced ? `${yearOf(first) === yearOf(end) ? short(first) : shortYear(first)} to ${shortYear(end)}` : null });
  }
  const pages = span(book.pagesADay);
  const minutes = book.minutes ? `About ${book.minutes} minutes a day` : `About ${span(start.dailyMinutes)} minutes a day`;
  return {
    name,
    today,
    goal,
    todayLabel: `${gradeWord(today)} level`,
    goalLabel: `${gradeWord(goal)} level`,
    goalMonth,
    sentence: goalMonth
      ? { lead: `We can help ${name} reach a `, goal: `${gradeLower(goal)} level`, by: goalMonth }
      : { lead: `We can help ${name} reach a `, goal: `${gradeLower(goal)} level`, by: null },
    rows: skillRows(today, goal),
    books,
    stages,
    steps: [
      { title: "A new workbook every 2 weeks", text: `Printed for ${name} and mailed home. ${books.length} workbooks take ${name} to a ${gradeLower(goal)} level.` },
      { title: `${pages} pages a day, ${DAYS_A_WEEK} days a week`, text: `${minutes}, in pencil. Each day mixes new work, practice, review and a challenge problem.` },
      { title: "We mark the finished pages", text: `You scan the pages with your phone. We mark them, and the next workbook adds what ${name} needs and moves on where ${name} is secure.` },
    ],
    basis: paced
      ? `How we count: ${books.length} workbooks of ${BOOK_DAYS} days each, ${DAYS_A_WEEK} days a week, from workbook 1 in ${month(0)}, through the BC curriculum. Each book adapts to ${name}'s marked pages, so the real date can be earlier or later.`
      : `How we count: ${books.length} workbooks of ${BOOK_DAYS} days each, through the BC curriculum. Each book adapts to ${name}'s marked pages.`,
  };
}
