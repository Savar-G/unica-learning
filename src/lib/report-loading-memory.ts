import type { ReportModel } from "@/lib/assessment";
import type { AssessmentRecord, ReportReader, StoredAnswer } from "@/lib/report-loading";

export interface MemoryReport {
  id: string;
  assessmentId: string;
  parentId: string;
  childId: string;
  model: ReportModel;
  questions: number;
  minutes: number;
}
export type MemoryAssessment = AssessmentRecord;
export interface MemoryAnswer extends Omit<StoredAnswer, "readAloud" | "away">, Partial<Pick<StoredAnswer, "readAloud" | "away">> {
  assessmentId: string;
}
export interface MemoryChild {
  id: string;
  parentId: string;
  firstName: string;
}
export interface MemoryProfileRow {
  assessmentId: string;
  parentId: string;
  childId: string;
  schemaVersion: number;
  profile: unknown;
}
export interface MemoryReportTables {
  reports?: MemoryReport[];
  assessments?: MemoryAssessment[];
  answers?: MemoryAnswer[];
  children?: MemoryChild[];
  drawings?: string[];
  profiles?: MemoryProfileRow[];
}

export function countRead(reads: Record<string, number>, table: string) {
  reads[table] = (reads[table] ?? 0) + 1;
}

export function memoryReportReaders(tables: MemoryReportTables) {
  const reports = (tables.reports ??= []);
  const assessments = (tables.assessments ??= []);
  const answers = (tables.answers ??= []);
  const children = (tables.children ??= []);
  const drawings = (tables.drawings ??= []);
  const profiles = (tables.profiles ??= []);
  const signed: { reader: string; paths: string[] }[] = [];
  const reads: Record<string, number> = { reports: 0, assessments: 0, answers: 0 };

  const reader = (who: string, sees: (parentId: string) => boolean, { tests = true, signs = true } = {}): ReportReader => ({
    async report(id) {
      reads.reports++;
      const row = reports.find((r) => r.id === id && sees(r.parentId));
      if (!row) return null;
      const assessment = assessments.find((a) => a.id === row.assessmentId && sees(a.parentId));
      const child = children.find((c) => c.id === row.childId && sees(c.parentId));
      return {
        id: row.id,
        assessmentId: row.assessmentId,
        childId: row.childId,
        model: row.model,
        questions: row.questions,
        minutes: row.minutes,
        assessment: assessment ? { completedAt: assessment.completedAt ?? "", province: assessment.province } : null,
        child: child ? { firstName: child.firstName } : null,
      };
    },
    async assessment(id) {
      reads.assessments++;
      const row = tests ? assessments.find((a) => a.id === id && sees(a.parentId)) : undefined;
      return row ? structuredClone(row) : null;
    },
    async answers(assessmentId) {
      reads.answers++;
      if (!tests) return [];
      return answers
        .filter((a) => a.assessmentId === assessmentId)
        .sort((a, b) => a.position - b.position)
        .map((a): StoredAnswer => ({
          position: a.position,
          questionId: a.questionId,
          response: a.response,
          correct: a.correct,
          misconception: a.misconception,
          timeMs: a.timeMs,
          workRequired: a.workRequired,
          workPath: a.workPath,
          workText: a.workText,
          readAloud: a.readAloud ?? null,
          away: a.away ? { ...a.away } : null,
        }));
    },
    async profile(assessmentId) {
      countRead(reads, "learner_profiles");
      const row = profiles.find((r) => r.assessmentId === assessmentId && sees(r.parentId));
      return row ? structuredClone(row.profile) : null;
    },
    async sign(paths) {
      if (!signs) return {};
      signed.push({ reader: who, paths: [...paths] });
      const urls = paths.filter((p) => drawings.includes(p) && sees(p.split("/")[0]));
      return Object.fromEntries(urls.map((p) => [p, `memory://${who}/${p}`]));
    },
  });

  return {
    parent: (parentId: string) => reader(parentId, (owner) => owner === parentId, { tests: false }),
    admin: () => reader("admin", () => true),
    key: () => reader("key", () => true, { signs: false }),
    signed,
    reads,
  };
}
