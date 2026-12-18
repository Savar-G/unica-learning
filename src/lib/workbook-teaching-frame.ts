import { curriculumFor, curriculumVersion, type Curriculum } from "@/lib/workbook-curriculum";
import type { TeachingFrame } from "@/lib/workbook-print-contract";
import type { WorkbookPlan } from "@/lib/workbook-plan";

export function skillUnits(curriculum: Pick<Curriculum, "levels" | "levelSkills">): Record<string, string> {
  const units: Record<string, string> = {};
  for (const level of curriculum.levels) for (const skill of curriculum.levelSkills(level.id) ?? []) units[skill.id] = skill.unit;
  return units;
}

export function teachingFrame(f: { curriculum: string; versions: { curriculum: string }; plan: WorkbookPlan; units?: Record<string, string> }): TeachingFrame {
  const curriculum = curriculumFor(f.curriculum);
  const units = f.units ?? (curriculum && curriculumVersion(f.curriculum) === f.versions.curriculum ? skillUnits(curriculum) : {});
  return { curriculum: f.curriculum, curriculumVersion: f.versions.curriculum, plan: f.plan, units };
}
