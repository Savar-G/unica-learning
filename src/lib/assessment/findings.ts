import { MISCONCEPTIONS, type MisconceptionId } from "./misconceptions";
import type { LearnerProfile, PlanPart, ProfileAi, ProfileStruggle, Tally } from "./profile";
import { BC_SKILL_MAP } from "./skill-map";
import type { Certainty } from "./certainty";
import type { Level, StrandStatus } from "./types";

export interface FindingTopic {
  code: string;
  text: string;
  grade: Level;
}

export interface FindingStandard extends FindingTopic, Tally {
  certainty: Certainty;
}

export interface StrengthFinding extends FindingStandard {
  aboveGrade: boolean;
}

export type LikelyCause = { source: "ai"; text: string } | { source: "misconception"; text: string };

export interface StruggleFinding extends FindingStandard {
  status: Exclude<StrandStatus, "secure">;
  answer: { prompt: string; response: string; rightAnswer: string };
  cause: LikelyCause | null;
}

export const PREVIEW_TOPICS_MAX = 3;

export interface WorkbookPreview {
  focus: FindingTopic[];
  challenge: FindingTopic[];
}

export interface ReportFindings {
  strengths: StrengthFinding[];
  struggles: StruggleFinding[];
  preview: WorkbookPreview | null;
}

const STANDARDS = new Map(BC_SKILL_MAP.standards.map((s) => [s.code, s]));
const SURE: Record<Certainty, number> = { clear: 0, "early-sign": 1 };
const known = (id: string | null) => (id ? MISCONCEPTIONS[id as MisconceptionId] : undefined);

function struggleFinding(s: ProfileStruggle, ai: ProfileAi | undefined): StruggleFinding {
  const shown = s.wrong.find((w) => known(w.misconception)) ?? s.wrong[0];
  const mistake = known(shown.misconception);
  const written = ai?.likelyCauses?.value[s.code];
  return {
    code: s.code,
    text: s.text,
    grade: s.grade,
    correct: s.correct,
    total: s.total,
    certainty: s.certainty,
    status: s.status as StruggleFinding["status"],
    answer: { prompt: shown.prompt, response: shown.response, rightAnswer: shown.rightAnswer },
    cause: written ? { source: "ai", text: written } : mistake ? { source: "misconception", text: mistake.description } : null,
  };
}

const topics = (part: PlanPart): FindingTopic[] =>
  part.percent > 0 ? part.standards.flatMap((code) => {
    const s = STANDARDS.get(code);
    return s ? [{ code, text: s.text, grade: s.grade }] : [];
  }) : [];

function previewOf(ai: ProfileAi | undefined): WorkbookPreview | null {
  const plan = ai?.workbookPlan?.value;
  if (!plan) return null;
  const practise = topics(plan.practise);
  const focus = (practise.length ? practise : topics(plan.review)).slice(0, PREVIEW_TOPICS_MAX);
  const challenge = topics(plan.stretch).filter((t) => !focus.some((f) => f.code === t.code)).slice(0, PREVIEW_TOPICS_MAX);
  return focus.length || challenge.length ? { focus, challenge } : null;
}

export function reportFindings(profile: LearnerProfile): ReportFindings {
  return {
    strengths: [...profile.strengths]
      .sort((a, b) => SURE[a.certainty] - SURE[b.certainty] || b.grade - a.grade)
      .map(({ code, text, grade, aboveGrade, correct, total, certainty }) => ({ code, text, grade, aboveGrade, correct, total, certainty })),
    struggles: profile.struggles
      .filter((s) => s.wrong.length > 0)
      .sort((a, b) => SURE[a.certainty] - SURE[b.certainty])
      .map((s) => struggleFinding(s, profile.ai)),
    preview: previewOf(profile.ai),
  };
}
