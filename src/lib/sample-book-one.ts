import "server-only";
import { isGrade } from "@/lib/assessment";
import { bookOne } from "@/lib/report-book-one-v1";
import type { ReportView } from "@/lib/report-view";
import { sampleLearnerProfile, sampleReportView } from "@/lib/sample-children";

export function sampleReportWithBook(): ReportView {
  const view = sampleReportView();
  const profile = sampleLearnerProfile();
  const grade = view.model.level.grade;
  if (!profile || !isGrade(grade)) return view;
  return { ...view, bookOne: bookOne({ profile, grade, assessmentId: view.id, completedAt: view.completedAt, minutes: view.minutes, howWeHelp: view.model.howWeHelp }) };
}
