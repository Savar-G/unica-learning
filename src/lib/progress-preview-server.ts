import "server-only";
import type { Database } from "@/lib/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import { progressPreview, type ProgressPreview } from "@/lib/progress-preview";
import { loadReportView } from "@/lib/report-loading";
import { parentReportReader } from "@/lib/report-loading-server";
import { levelSentence, reportPath } from "@/lib/report-view";
import { adminClient } from "@/lib/supabase-auth";

export type HomeProgress =
  | { preview: ProgressPreview; href: string; placement?: string; retake?: never }
  | { placement: string; href: string; preview?: never; retake?: true };

const LOAD_MS = 2000;

export async function homeProgress(db: SupabaseClient<Database>, parentId: string, reports: readonly { id: string; child_id: string }[], shipped: ReadonlySet<string> = new Set()): Promise<Map<string, HomeProgress>> {
  const newest = new Map(reports.map((r) => [r.child_id, r.id]));
  const reader = { ...parentReportReader(db, { admin: adminClient(), parentId }), sign: async () => ({}) };
  const found = await Promise.all([...newest].map(async ([childId, id]) => {
    try {
      const loaded = await Promise.race([loadReportView(reader, id), new Promise<null>((resolve) => setTimeout(() => resolve(null), LOAD_MS))]);
      if (!loaded) return null;
      const { view } = loaded;
      const href = reportPath(id);
      const placement = view.model.level.adaptiveVersion === 2 ? levelSentence(view) : undefined;
      if (placement && view.model.level.working === null) return [childId, { placement, href, retake: true }] as const;
      const preview = shipped.has(childId) ? null : progressPreview(view, undefined, Date.now());
      if (preview) return [childId, { preview, href: `${href}#rpt-progress`, placement }] as const;
      return placement ? [childId, { placement, href }] as const : null;
    } catch (e) {
      console.error("[progress] home preview failed", id, e instanceof Error ? e.message : String(e));
      return null;
    }
  }));
  return new Map<string, HomeProgress>(found.filter((f) => f !== null));
}
