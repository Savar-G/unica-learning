import type { Flag, LevelResult } from "@/lib/assessment";
import type { ReportComparisonInput } from "@/lib/assessment/comparison";
import { isGrade } from "@/lib/assessment/grades";
import { isPlainObject } from "@/lib/input-validation";
import { isUuid } from "@/lib/uuid";

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isLevel(value: unknown): value is LevelResult {
  return isPlainObject(value) && isGrade(value.level) && count(value.correct) && count(value.total) && value.correct <= value.total;
}

function isFlag(value: unknown): value is Flag {
  if (!isPlainObject(value)) return false;
  switch (value.kind) {
    case "helped": return value.answer === "yes" || value.answer === "a-little";
    case "too-fast": return count(value.right) && Array.isArray(value.questionIds) && value.questionIds.every((q) => typeof q === "string");
    case "pause-then-perfect": return typeof value.questionId === "string" && count(value.pauseMs) && count(value.rightBefore);
    default: return false;
  }
}

function isId(value: unknown): value is string {
  return isUuid(value) && value === value.toLowerCase();
}

function readRow(value: unknown, cutoffMs: number) {
  if (!isPlainObject(value)) return null;
  const { id, childId, status, completedMs, email, grade, workingLevel, levels, flags } = value;
  if (!isId(id) || !isId(childId) || status !== "completed" || !count(completedMs) || completedMs > cutoffMs || typeof email !== "string"
    || !isGrade(grade) || !(workingLevel === null || isGrade(workingLevel))
    || !Array.isArray(levels) || !levels.every(isLevel) || !Array.isArray(flags) || !flags.every(isFlag)) return null;
  return { id, childId, status, completedAt: new Date(completedMs).toISOString(), email, placement: { grade, workingLevel, levels, flags } };
}

export function comparisonRows(data: unknown, assessmentId: string, cutoffMs: number): ReportComparisonInput["tests"] | null {
  if (!isPlainObject(data) || data.cutoffMs !== cutoffMs || !isId(data.subjectChildId) || !isId(data.latestId)
    || !Array.isArray(data.tests) || data.count !== data.tests.length || data.tests.length > 10_000) return null;

  const tests = [];
  const children = new Set<string>();
  for (const row of data.tests) {
    const test = readRow(row, cutoffMs);
    if (!test || test.id <= (tests.at(-1)?.id ?? "")) return null;
    if (test.id !== assessmentId) {
      if (children.has(test.childId)) return null;
      children.add(test.childId);
    }
    tests.push(test);
  }
  const subject = tests.find((t) => t.id === assessmentId);
  const latest = tests.find((t) => t.id === data.latestId);
  if (!subject || !latest || subject.childId !== data.subjectChildId || latest.childId !== subject.childId
    || latest.completedAt < subject.completedAt || (latest.completedAt === subject.completedAt && latest.id < subject.id)) return null;
  if (tests.some((t) => t !== latest && (t.placement.grade !== subject.placement.grade || (t !== subject && t.childId === subject.childId)))) return null;
  return tests;
}
