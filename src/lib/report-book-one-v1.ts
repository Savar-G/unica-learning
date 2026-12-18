import { bookOneFromPlan, type BookOne, type BookOneInput } from "./report-book-one";
import { curriculumFor, type Curriculum } from "./workbook-curriculum";
import { planNextWorkbook } from "./workbook-placement";
import { previewWorkbook } from "./workbook-why";

export function bookOne(input: BookOneInput, curriculum: Curriculum | null = curriculumFor("bc")): BookOne | null {
  if (!curriculum) return null;
  let preview: ReturnType<typeof previewWorkbook>;
  try {
    preview = previewWorkbook({
      curriculum, grade: input.grade, workbooks: [], report: { minutes: input.minutes, howWeHelp: input.howWeHelp }, device: null, previous: null,
      facts: { grade: input.grade, learning: null, assessment: { assessmentId: input.assessmentId, completedAt: input.completedAt, buildId: null, profile: input.profile }, events: [] },
    }, planNextWorkbook);
  } catch {
    return null;
  }
  if (!preview.ok) return null;
  return bookOneFromPlan(preview.plan, curriculum, input.profile);
}
