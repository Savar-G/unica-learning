import type { SkillMap } from "./skill-map/kit";
import { BC_GRADES_K_2 } from "./skill-map/grades-k-2";
import { BC_GRADES_3_5 } from "./skill-map/grades-3-5";
import { BC_GRADES_6_8 } from "./skill-map/grades-6-8";
import { BC_GRADE_9 } from "./skill-map/grade-9";

export const BC_SKILL_MAP: SkillMap = {
  status: "draft",
  drafted: "AI first draft (2026-10-16), from the BC elaborations in .design/research/assessment-audit-2026-10-15/; grade 9 (2026-10-27) from the BC Mathematics 9 elaborations on curriculum.gov.bc.ca",
  standards: [...BC_GRADES_K_2, ...BC_GRADES_3_5, ...BC_GRADES_6_8, ...BC_GRADE_9],
};
