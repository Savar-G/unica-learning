import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { workbookPlanRefusal } from "@/lib/workbook-plan-refusal";
import { draftProblem, GENERATED_DRAFT_VERSION, READABLE_DRAFT_VERSIONS, type WorkbookDraftStore } from "@/lib/workbook-generator";

export function workbookDraftStore(admin: SupabaseClient<Database>): WorkbookDraftStore {
  return {
    async save(draft) {
      const problem = draftProblem(draft);
      if (problem) return { status: "refused", reason: problem };
      const child = await admin.from("children").select("parent_id").eq("id", draft.childId).maybeSingle();
      if (child.error) throw new Error(`workbook draft child load: ${child.error.message}`);
      if (!child.data) return { status: "refused", reason: "the child is not known" };
      const { error } = await admin.from("workbook_drafts").insert({
        id: draft.id, parent_id: child.data.parent_id, child_id: draft.childId, number: draft.number, levels: draft.levels,
        model: draft.model, profile_build: draft.profileBuild, schema_version: GENERATED_DRAFT_VERSION, draft,
        pages: draft.counts.pages, questions: draft.counts.questions, failed: draft.counts.failed,
        not_checked: draft.counts.notChecked, failed_pages: draft.counts.failedPages,
      });
      if (!error) return { status: "saved", draftId: draft.id };
      if (error.code === "23505") return { status: "refused", reason: "the draft id is already used" };
      if (error.code === "23503") return { status: "refused", reason: "the child is not known" };
      if (error.code === "55000") return { status: "refused", reason: workbookPlanRefusal(error.message, "state") };
      throw new Error(`workbook draft save: ${error.message}`);
    },
    async draft(id) {
      const { data, error } = await admin.from("workbook_drafts").select("schema_version, draft").eq("id", id).maybeSingle();
      if (error) throw new Error(`workbook draft load: ${error.message}`);
      if (!data) return null;
      if (!READABLE_DRAFT_VERSIONS.includes(data.schema_version)) throw new Error(`workbook draft load: shape version ${data.schema_version} is not one of ${READABLE_DRAFT_VERSIONS.join(", ")}`);
      return data.draft;
    },
  };
}
