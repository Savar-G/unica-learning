import { fillWording } from "@/lib/report-wording";
import type { Finding } from "./findings";

export function strengthRows(rows: Finding[]): Finding[] {
  const counts = new Map<string, number>();
  const singleQuestionGrade = ({ grade, asked, right }: Finding) =>
    asked === 1 && right === 1 && grade?.startsWith("Grade ") ? grade : null;

  for (const row of rows) {
    const grade = singleQuestionGrade(row);
    if (grade) counts.set(grade, (counts.get(grade) ?? 0) + 1);
  }
  const grouped = [...counts].filter(([, count]) => count > 1)
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
  if (!grouped.length) return rows;

  const quickChecks = new Map<string, Finding>();
  for (const [grade, count] of grouped) {
    const title = fillWording("found.quickCheck", { W: grade });
    if (!title) continue;
    quickChecks.set(grade, {
      id: `quick-check-${grade}`, levelId: null, grade: null, title, right: count, asked: count,
      caption: fillWording("found.right", { r: count, a: count }),
      note: fillWording("found.noteProbe", { count }),
      questions: [],
    });
  }
  return [
    ...rows.filter(({ levelId }) => levelId === null),
    ...quickChecks.values(),
    ...rows.filter((row) => {
      const grade = singleQuestionGrade(row);
      return row.levelId !== null && (!grade || !quickChecks.has(grade));
    }),
  ];
}
