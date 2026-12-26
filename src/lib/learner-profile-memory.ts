import { randomUUID } from "node:crypto";
import type { ProfileLearning } from "@/lib/assessment";
import type { LearnerProfileStore } from "@/lib/learner-profile";
import { countRead, type MemoryProfileRow, type MemoryReportTables } from "@/lib/report-loading-memory";

export type { MemoryProfileRow };

const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

export function memoryLearnerProfileStore(
  tables: MemoryReportTables,
  { reads = {}, learning = {} }: { reads?: Record<string, number>; learning?: Record<string, ProfileLearning> } = {},
) {
  const rows = (tables.profiles ??= []);
  const store: LearnerProfileStore = {
    async learning(childId) {
      countRead(reads, "children");
      return learning[childId] ? structuredClone(learning[childId]) : null;
    },
    async latestFinished(childId) {
      countRead(reads, "assessments");
      const finished = (tables.assessments ?? []).filter((a) => a.childId === childId && a.status === "completed" && a.completedAt);
      return finished.sort((a, b) => b.completedAt!.localeCompare(a.completedAt!))[0]?.id ?? null;
    },
    async stored(assessmentId) {
      return json(rows.find((r) => r.assessmentId === assessmentId)?.profile ?? null);
    },
    async save({ assessmentId, parentId, childId, profile }) {
      if (!(tables.assessments ?? []).some((a) => a.id === assessmentId)) throw new Error("learner_profiles: no such test");
      const buildId = randomUUID();
      const row: MemoryProfileRow = { assessmentId, parentId, childId, schemaVersion: profile.schemaVersion, profile: json({ ...profile, buildId }) };
      const at = rows.findIndex((r) => r.assessmentId === assessmentId);
      if (at === -1) rows.push(row);
      else rows[at] = row;
      return buildId;
    },
    async saveAi({ assessmentId, profile }, buildId) {
      const at = rows.findIndex((r) => r.assessmentId === assessmentId && (r.profile as { buildId?: unknown }).buildId === buildId);
      if (at === -1) return false;
      rows[at] = { ...rows[at], schemaVersion: profile.schemaVersion, profile: json({ ...profile, buildId }) };
      return true;
    },
  };
  return { store, learning, rows: () => rows };
}
