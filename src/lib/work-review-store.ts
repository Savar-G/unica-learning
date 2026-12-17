import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ReviewStore } from "@/lib/work-review";
import { WORK_BUCKET } from "@/lib/work-store";

const COLUMNS = "question_id, error_type, kind, comment, score, confidence, model";

export function reviewStore(admin: SupabaseClient<Database>, assessment: { id: string; parent_id: string }): ReviewStore {
  return {
    async stored() {
      const { data, error } = await admin.from("work_reviews").select(COLUMNS).eq("assessment_id", assessment.id);
      if (error) throw new Error(`reviews load: ${error.message}`);
      return (data ?? []).map((r) => ({
        questionId: r.question_id,
        errorType: r.error_type,
        kind: r.kind,
        comment: r.comment,
        score: Number(r.score),
        confidence: r.confidence,
        model: r.model,
      }));
    },
    async save(reviews) {
      const rows = reviews.map((r) => ({
        assessment_id: assessment.id,
        parent_id: assessment.parent_id,
        question_id: r.questionId,
        error_type: r.errorType,
        kind: r.kind,
        comment: r.comment,
        score: r.score,
        confidence: r.confidence,
        model: r.model,
      }));
      const { error } = await admin.from("work_reviews").upsert(rows, { onConflict: "assessment_id,question_id", ignoreDuplicates: true });
      if (error) throw new Error(`reviews insert: ${error.message}`);
    },
    async image(path) {
      const { data, error } = await admin.storage.from(WORK_BUCKET).download(path);
      if (error || !data) {
        console.error("[ai] drawing download failed", path, error?.message);
        return null;
      }
      return new Uint8Array(await data.arrayBuffer());
    },
  };
}
