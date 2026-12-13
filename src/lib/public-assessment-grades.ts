import { PUBLIC_GRADES } from "@/lib/assessment/grades";
import { gradeIsLive, placementLiveGrades } from "@/lib/assessment-v2-attempt/live-levels";

/** Public copy and structured data describe school-grade admission for this deployment. */
export function publicAssessmentGrades(env: Readonly<Record<string, string | undefined>> = process.env) {
  const range = placementLiveGrades(env);
  const grades = range ? PUBLIC_GRADES.filter((grade) => gradeIsLive(grade, range)) : [];
  const first = grades[0];
  const last = grades.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("Public assessment copy requires at least one open school grade.");
  }
  return {
    label: first === last ? `Grade ${first}` : `Grades ${first} to ${last}`,
    minAge: first + 5,
    maxAge: last + 6,
  };
}

export const PUBLIC_ASSESSMENT_GRADES = publicAssessmentGrades();
