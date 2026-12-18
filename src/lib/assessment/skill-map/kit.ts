import type { Level, Strand } from "../types";

export interface BcSkill {
  id: string;
  text: string;
  requires: readonly string[];
}

export type SkillMapGrade = Level;

export interface BcStandard {
  code: string;
  grade: SkillMapGrade;
  strand: Strand;
  text: string;
  skills: readonly BcSkill[];
}

export interface SkillMap {
  status: "draft" | "reviewed";
  drafted: string;
  standards: readonly BcStandard[];
}

export const skill = (id: string, text: string, ...requires: string[]): BcSkill => ({ id, text, requires });
