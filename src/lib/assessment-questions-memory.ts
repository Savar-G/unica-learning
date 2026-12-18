import type { Route, Stage3Route, StoredTest } from "@/lib/assessment";
import { lookupStoredQuestion, type AssessmentQuestionReader } from "@/lib/question-package-assessment";

export interface MemoryAssessmentRow {
  id: string;
  route: Route | null;
  stage3Route?: Stage3Route | null;
  test: StoredTest;
}

export function memoryAssessmentQuestions(rows: readonly MemoryAssessmentRow[]): AssessmentQuestionReader {
  return {
    async question(ref) {
      const row = rows.find((r) => r.id === ref.assessmentId);
      return lookupStoredQuestion(ref, row ? structuredClone({ test: row.test, route: row.route, stage3Route: row.stage3Route }) : null);
    },
  };
}
