import type { ParentContact } from "@/lib/report-email";
import type { ReportJobStore, StoredReport } from "@/lib/report-job-store";
import { countRead, type MemoryReport, type MemoryReportTables } from "@/lib/report-loading-memory";
import type { StoredReview } from "@/lib/work-review";

export interface MemoryParent extends ParentContact {
  id: string;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const stored = ({ id, model, questions, minutes }: MemoryReport): StoredReport => ({ id, model, questions, minutes });

export function memoryReportJobStore(
  tables: MemoryReportTables,
  {
    reads = {},
    parents = [],
    unsubscribed = [],
  }: { reads?: Record<string, number>; parents?: MemoryParent[]; unsubscribed?: string[] } = {},
) {
  const reviews: { assessmentId: string; parentId: string; review: StoredReview }[] = [];
  const downloads: string[] = [];
  const count = (table: string) => countRead(reads, table);

  const store: ReportJobStore = {
    async report(assessmentId) {
      count("reports");
      const row = (tables.reports ?? []).find((r) => r.assessmentId === assessmentId);
      return row ? stored(row) : null;
    },
    async insertReport(r) {
      const reports = (tables.reports ??= []);
      if (reports.some((x) => x.assessmentId === r.assessmentId)) return null;
      const row: MemoryReport = { id: `report-${reports.length + 1}`, ...r, model: structuredClone(r.model) };
      reports.push(row);
      return stored(row);
    },
    reviews: (assessment) => ({
      async stored() {
        count("work_reviews");
        return reviews.filter((r) => r.assessmentId === assessment.id).map((r) => ({ ...r.review }));
      },
      async save(list) {
        for (const review of list) {
          if (reviews.some((r) => r.assessmentId === assessment.id && r.review.questionId === review.questionId)) continue;
          reviews.push({ assessmentId: assessment.id, parentId: assessment.parentId, review: { ...review } });
        }
      },
      async image(path) {
        downloads.push(path);
        return (tables.drawings ?? []).includes(path) ? PNG : null;
      },
    }),
    async parent(parentId) {
      count("parents");
      const row = parents.find((p) => p.id === parentId);
      return row ? { name: row.name, email: row.email, phone: row.phone ?? null } : null;
    },
    async unsubscribed(parentId) {
      count("email_log");
      return unsubscribed.includes(parentId);
    },
  };
  return { store, reviews: () => reviews.map((r) => r.review), downloads, reads };
}
