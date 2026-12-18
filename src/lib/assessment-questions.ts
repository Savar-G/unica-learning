import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { lookupStoredQuestion, type AssessmentQuestionReader } from "@/lib/question-package-assessment";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assessmentQuestionReader(db: SupabaseClient<Database>): AssessmentQuestionReader {
  return {
    async question(ref) {
      if (!UUID.test(ref.assessmentId)) return { status: "not-found" };
      const { data, error } = await db.from("assessments").select("test, route, stage3_route").eq("id", ref.assessmentId).maybeSingle();
      if (error) throw new Error(`assessment question load: ${error.message}`);
      return lookupStoredQuestion(ref, data && { test: data.test, route: data.route, stage3Route: data.stage3_route });
    },
  };
}
