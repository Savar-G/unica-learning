import "server-only";
import type { Province, ReportModel } from "@/lib/assessment";
import { isGrade } from "@/lib/assessment/grades";
import { isUuid } from "@/lib/assessment-store";
import type { Database } from "@/lib/database";
import type { FamilyZone } from "@/lib/family-time";
import type { SupabaseClient } from "@supabase/supabase-js";
import { progressPreview, type ProgressPreview } from "@/lib/progress-preview";
import { loadReportView, type ReportReader } from "@/lib/report-loading";
import { parentReportReader } from "@/lib/report-loading-server";
import { levelSentence, reportPath } from "@/lib/report-view";
import { adminClient } from "@/lib/supabase-auth";

export type HomeProgress =
  | { preview: ProgressPreview; href: string; placement?: string; retake?: never }
  | { placement: string; href: string; preview?: never; retake?: true };

const LOAD_MS = 2000;

type HomeReport = Pick<ReportModel["level"], "grade" | "working"> & {
  id: string;
  child_id: string;
  adaptive_version?: 2 | null;
  mastered?: boolean | null;
  assessment: { completed_at: string | null } | null;
};

interface HomeFamily {
  shipped: ReadonlySet<string>;
  children: readonly { id: string; first_name: string; province: Province }[];
  timeZone: FamilyZone;
}

export async function homeProgress(
  db: SupabaseClient<Database>,
  parentId: string,
  reports: readonly HomeReport[],
  { shipped, children, timeZone }: HomeFamily,
): Promise<Map<string, HomeProgress>> {
  const newest = new Map(reports.map((r) => [r.child_id, r]));
  const byId = new Map(children.map((c) => [c.id, c]));
  let reader: ReportReader | undefined;
  const found = await Promise.all([...newest].map(async ([childId, report]) => {
    const { id } = report;
    try {
      const href = reportPath(id);
      if (shipped.has(childId)) {
        const child = byId.get(childId);
        const { assessment, grade, working, mastered, adaptive_version: adaptiveVersion } = report;
        if (!isUuid(id) || !child || !assessment?.completed_at || adaptiveVersion !== 2) return null;
        if (!isGrade(grade) || (working !== null && !isGrade(working))) return null;
        const placement = levelSentence({
          childName: child.first_name, province: child.province, timeZone, completedAt: assessment.completed_at,
          model: { level: { grade, working, mastered: mastered ?? undefined, adaptiveVersion } },
        });
        if (working === null) return [childId, { placement, href, retake: true }] as const;
        return [childId, { placement, href }] as const;
      }
      reader ??= { ...parentReportReader(db, { admin: adminClient(), parentId }), sign: async () => ({}) };
      const loaded = await Promise.race([loadReportView(reader, id), new Promise<null>((resolve) => setTimeout(() => resolve(null), LOAD_MS))]);
      if (!loaded) return null;
      const { view } = loaded;
      const placement = view.model.level.adaptiveVersion === 2 ? levelSentence(view) : undefined;
      if (placement && view.model.level.working === null) return [childId, { placement, href, retake: true }] as const;
      const preview = progressPreview(view, undefined, Date.now());
      if (preview) return [childId, { preview, href: `${href}#rpt-progress`, placement }] as const;
      return placement ? [childId, { placement, href }] as const : null;
    } catch (e) {
      console.error("[progress] home preview failed", id, e instanceof Error ? e.message : String(e));
      return null;
    }
  }));
  return new Map<string, HomeProgress>(found.filter((f) => f !== null));
}
