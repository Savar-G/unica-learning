import { BC_SKILL_MAP } from "@/lib/assessment";
import type { Curriculum } from "@/lib/workbook-curriculum";
import { UNIT_TITLES } from "@/lib/workbook-titles";

export const WORKBOOK_INSTRUCTIONS_VERSION = 1;
export const INSTRUCTION_TOPICS_MAX = 8;
export const DIFFICULTIES = ["harder", "usual"] as const;
export type InstructionDifficulty = (typeof DIFFICULTIES)[number];

export interface WorkbookInstructions {
  version: typeof WORKBOOK_INSTRUCTIONS_VERSION;
  startLevel: string | null;
  teachMore: string[];
  teachLess: string[];
  addReview: string[];
  difficulty: InstructionDifficulty | null;
}

export type InstructionSection = "start-level" | "teach-more" | "teach-less" | "add-review" | "difficulty";
export const SECTION_LABELS: Readonly<Record<InstructionSection, string>> = {
  "start-level": "Start level", "teach-more": "Teach more", "teach-less": "Teach less", "add-review": "Add review", difficulty: "Difficulty",
};

export interface InstructionOutcome {
  section: InstructionSection;
  value: string;
  applied: boolean;
  note: string;
}

export interface InstructionsTrace {
  instructions?: WorkbookInstructions;
  outcomes: InstructionOutcome[];
}

const STANDARDS = new Set(BC_SKILL_MAP.standards.map((s) => s.code));
const LEVEL_ID = /^U([1-9]|[12][0-9]|30)$/;

export const EMPTY_INSTRUCTIONS: WorkbookInstructions = { version: WORKBOOK_INSTRUCTIONS_VERSION, startLevel: null, teachMore: [], teachLess: [], addReview: [], difficulty: null };

export function workbookInstructions(value: unknown): WorkbookInstructions | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.version !== undefined && v.version !== WORKBOOK_INSTRUCTIONS_VERSION) return null;
  const start = v.startLevel ?? null;
  if (start !== null && (typeof start !== "string" || !LEVEL_ID.test(start))) return null;
  const difficulty = v.difficulty ?? null;
  if (difficulty !== null && !DIFFICULTIES.includes(difficulty as InstructionDifficulty)) return null;
  const list = (key: string): string[] | null => {
    const raw = v[key] ?? [];
    if (!Array.isArray(raw) || raw.some((c) => typeof c !== "string")) return null;
    const codes = [...new Set(raw as string[])];
    if (codes.some((c) => !STANDARDS.has(c)) || codes.length > INSTRUCTION_TOPICS_MAX) return null;
    return codes;
  };
  const teachMore = list("teachMore"), teachLess = list("teachLess"), addReview = list("addReview");
  if (!teachMore || !teachLess || !addReview) return null;
  return { version: WORKBOOK_INSTRUCTIONS_VERSION, startLevel: start as string | null, teachMore, teachLess, addReview, difficulty: difficulty as InstructionDifficulty | null };
}

export function instructionsEmpty(i: WorkbookInstructions | null | undefined): boolean {
  return !i || (i.startLevel === null && i.difficulty === null && !i.teachMore.length && !i.teachLess.length && !i.addReview.length);
}

export function instructionsProblem(i: WorkbookInstructions, ceiling: number): string | null {
  if (i.startLevel && Number(i.startLevel.slice(1)) > ceiling) return `The start level can be at most U${ceiling}.`;
  const both = i.teachMore.find((c) => i.teachLess.includes(c));
  if (both) return `${topicName(both)} is in both Teach more and Teach less.`;
  return null;
}

export function topicName(code: string): string {
  return UNIT_TITLES[code] ? `${code} ${UNIT_TITLES[code]}` : code;
}

export function instructionLines(i: WorkbookInstructions | null | undefined): { section: string; value: string }[] {
  if (!i) return [];
  const topics = (codes: readonly string[]) => codes.map(topicName).join("; ");
  return [
    ...(i.startLevel ? [{ section: SECTION_LABELS["start-level"], value: i.startLevel }] : []),
    ...(i.teachMore.length ? [{ section: SECTION_LABELS["teach-more"], value: topics(i.teachMore) }] : []),
    ...(i.teachLess.length ? [{ section: SECTION_LABELS["teach-less"], value: topics(i.teachLess) }] : []),
    ...(i.addReview.length ? [{ section: SECTION_LABELS["add-review"], value: topics(i.addReview) }] : []),
    ...(i.difficulty ? [{ section: SECTION_LABELS.difficulty, value: difficultyLabel(i.difficulty) }] : []),
  ];
}

export function difficultyLabel(d: InstructionDifficulty): string {
  return d === "harder" ? "Harder from Day 1" : "No extra stretch";
}

export interface PickerUnit {
  code: string;
  title: string;
  reviewable: boolean;
  taught: boolean;
}
export interface PickerLevel {
  id: string;
  number: number;
  title: string;
  schoolGrade: number;
  units: PickerUnit[];
}

export function instructionPicker(curriculum: Curriculum, ceiling: number): PickerLevel[] {
  return curriculum.levels.filter((l) => l.number <= ceiling).map((l) => {
    const skills = curriculum.levelSkills(l.id) ?? [];
    return {
      id: l.id, number: l.number, title: l.title, schoolGrade: l.schoolGrade,
      units: l.units.map((code) => ({
        code, title: UNIT_TITLES[code] ?? code,
        reviewable: skills.some((s) => s.unit === code && (curriculum.skillSteps(s.id) ?? []).some((step) => !!step.templates?.length)),
        taught: skills.some((s) => s.unit === code && s.delivery !== "warm-up"),
      })),
    };
  });
}

export function gradeName(grade: number): string {
  return grade === 0 ? "Kindergarten" : `Grade ${grade}`;
}
