import { randomUUID } from "node:crypto";
import type { LearningEvent, LearningEventStore } from "@/lib/learning-events";

export interface MemoryFamilies {
  children: { id: string; parentId: string }[];
  tests?: { id: string; childId: string }[];
  deleting?: string[];
}

export function memoryLearningEventStore(families: MemoryFamilies): LearningEventStore {
  const rows: LearningEvent[] = [];
  return {
    async insert(event) {
      if (families.deleting?.includes(event.parentId)) return { refused: "family_unavailable" };
      if (!families.children.some((c) => c.id === event.childId && c.parentId === event.parentId)) return { refused: "the child is not under that parent" };
      const q = event.question;
      if (q.source === "assessment" && !families.tests?.some((t) => t.id === q.assessmentId && t.childId === event.childId)) return { refused: "the test is not the child's" };
      const stored = rows.find((r) => r.key === event.key);
      if (stored) return { created: false, event: structuredClone(stored) };
      const row = { ...structuredClone(event), id: randomUUID() };
      rows.push(row);
      return { created: true, event: structuredClone(row) };
    },
    async range(childId, { from, to }) {
      const [start, end] = [Date.parse(from), Date.parse(to)];
      return rows
        .filter((r) => r.childId === childId && Date.parse(r.occurredAt) >= start && Date.parse(r.occurredAt) < end)
        .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.id.localeCompare(b.id))
        .map((r) => structuredClone(r));
    },
  };
}
