import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { lookupStoredQuestion, type AssessmentQuestionReader } from "@/lib/question-package-assessment";
import { isUuid } from "@/lib/uuid";

export async function readAssessmentTest(db: SupabaseClient<Database>, assessmentId: string) {
  if (!isUuid(assessmentId)) return null;
  const { data, error } = await db.from("assessments").select("test, route, stage3_route").eq("id", assessmentId).maybeSingle();
  if (error) throw new Error(`assessment question load: ${error.message}`);
  return data && { test: data.test, route: data.route, stage3Route: data.stage3_route };
}

export function assessmentQuestionReader(db: SupabaseClient<Database>): AssessmentQuestionReader {
  return {
    async question(ref) {
      return lookupStoredQuestion(ref, await readAssessmentTest(db, ref.assessmentId));
    },
  };
}
