import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toJson, type Database } from "@/lib/database";
import { isUuid } from "@/lib/assessment-store";
import type { LearnerProfileStore } from "@/lib/learner-profile";
import { LEARNING_COLUMNS, fromRow } from "@/lib/learning-style";

export function learnerProfileStore(admin: SupabaseClient<Database>): LearnerProfileStore {
  return {
    async learning(childId) {
      if (!isUuid(childId)) return null;
      const { data, error } = await admin.from("children").select(LEARNING_COLUMNS).eq("id", childId).maybeSingle();
      if (error) throw new Error(`profile learning load: ${error.message}`);
      const answers = data ? fromRow(data) : null;
      return answers && { styles: answers.styles, interests: answers.interests, feeling: answers.feeling, goal: answers.goal, weeklyTime: answers.weeklyTime };
    },
    async latestFinished(childId) {
      if (!isUuid(childId)) return null;
      const { data, error } = await admin.from("assessments").select("id").eq("child_id", childId).eq("status", "completed")
        .order("completed_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(`profile latest test load: ${error.message}`);
      return data?.id ?? null;
    },
    async stored(assessmentId) {
      const { data, error } = await admin.from("learner_profiles").select("profile").eq("assessment_id", assessmentId).maybeSingle();
      if (error) throw new Error(`stored profile load: ${error.message}`);
      return data?.profile ?? null;
    },
    async save({ assessmentId, parentId, childId, profile }) {
      const buildId = randomUUID();
      const row = {
        assessment_id: assessmentId, parent_id: parentId, child_id: childId, schema_version: profile.schemaVersion, profile: toJson({ ...profile, buildId }),
        built_at: new Date().toISOString(),
      };
      const { error } = await admin.from("learner_profiles").upsert(row, { onConflict: "assessment_id" });
      if (error) throw new Error(`profile save: ${error.message}`);
      return buildId;
    },
    async saveAi({ assessmentId, profile }, buildId) {
      const { data, error } = await admin.from("learner_profiles")
        .update({ schema_version: profile.schemaVersion, profile: toJson({ ...profile, buildId }) })
        .eq("assessment_id", assessmentId).eq("profile->>buildId", buildId)
        .select("assessment_id");
      if (error) throw new Error(`profile AI save: ${error.message}`);
      return data.length > 0;
    },
  };
}
