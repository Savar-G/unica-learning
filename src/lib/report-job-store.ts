import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ReportModel } from "@/lib/assessment";
import type { ParentContact } from "@/lib/report-email";
import { parentUnsubscribed } from "@/lib/reminder-store";
import type { ReviewStore } from "@/lib/work-review";
import { reviewStore } from "@/lib/work-review-store";

export interface StoredReport {
  id: string;
  model: ReportModel;
  questions: number;
  minutes: number;
}

export interface NewReport {
  assessmentId: string;
  parentId: string;
  childId: string;
  model: ReportModel;
  questions: number;
  minutes: number;
}

export interface ReportJobStore {
  report(assessmentId: string): Promise<StoredReport | null>;
  insertReport(report: NewReport): Promise<StoredReport | null>;
  reviews(assessment: { id: string; parentId: string }): ReviewStore;
  parent(parentId: string): Promise<ParentContact | null>;
  unsubscribed(parentId: string): Promise<boolean>;
}

const REPORT_COLUMNS = "id, model, questions, minutes";

export function reportJobStore(admin: SupabaseClient<Database>): ReportJobStore {
  return {
    async report(assessmentId) {
      const { data, error } = await admin.from("reports").select(REPORT_COLUMNS).eq("assessment_id", assessmentId).maybeSingle();
      if (error) throw new Error(`report load: ${error.message}`);
      return data;
    },
    async insertReport(r) {
      const row = { assessment_id: r.assessmentId, parent_id: r.parentId, child_id: r.childId, model: r.model, questions: r.questions, minutes: r.minutes };
      const { data, error } = await admin.from("reports").upsert(row, { onConflict: "assessment_id", ignoreDuplicates: true }).select(REPORT_COLUMNS);
      if (error) throw new Error(`report insert: ${error.message}`);
      return data?.[0] ?? null;
    },
    reviews: (assessment) => reviewStore(admin, { id: assessment.id, parent_id: assessment.parentId }),
    async parent(parentId) {
      const { data, error } = await admin.from("parents").select("name, email, phone").eq("id", parentId).maybeSingle();
      if (error) throw new Error(`parent load: ${error.message}`);
      return data;
    },
    unsubscribed: (parentId) => parentUnsubscribed(admin, parentId),
  };
}
