import { BANKS, templateSkills } from "@/lib/assessment";
import { MAX_TIME_MS, type LearningEvents, type NewLearningEvent } from "@/lib/learning-events";

export interface AssessmentAnswer {
  id: string;
  questionId: string;
  templateId: string;
  response: string;
  correct: boolean;
  misconception: string | null;
  timeMs: number;
  answeredAt: string | null;
  createdAt: string;
}

export interface AssessmentOwner {
  assessmentId: string;
  parentId: string;
  childId: string;
}

export interface BackfillResult {
  appended: number;
  alreadyStored: number;
  skipped: { answerId: string; reason: string }[];
}

const TEMPLATES = new Map(Object.values(BANKS).flat().map((t) => [t.id, t]));

export function assessmentAnswerEvent(test: AssessmentOwner, answer: AssessmentAnswer): NewLearningEvent | { skip: string } {
  const template = TEMPLATES.get(answer.templateId);
  if (!template) return { skip: `template ${answer.templateId} is not in the bank` };
  const result = answer.correct ? "right" : answer.response.trim() === "" ? "blank" : "wrong";
  return {
    key: `assessment-answer:${answer.id}`,
    parentId: test.parentId,
    childId: test.childId,
    source: "assessment",
    question: { source: "assessment", assessmentId: test.assessmentId, questionId: answer.questionId },
    skill: { standard: template.standard, skills: templateSkills(template.id).map((s) => s.id) },
    result,
    stuckStep: null,
    mistake: result === "wrong" ? answer.misconception : null,
    hints: 0,
    timeMs: Number.isInteger(answer.timeMs) && answer.timeMs >= 0 && answer.timeMs <= MAX_TIME_MS ? answer.timeMs : null,
    occurredAt: answer.answeredAt ?? answer.createdAt,
    evidence: { kind: "answer", id: answer.id },
  };
}

export async function backfillAssessmentEvents(events: LearningEvents, test: AssessmentOwner, answers: readonly AssessmentAnswer[]): Promise<BackfillResult> {
  const done: BackfillResult = { appended: 0, alreadyStored: 0, skipped: [] };
  for (const answer of answers) {
    const event = assessmentAnswerEvent(test, answer);
    if ("skip" in event) {
      done.skipped.push({ answerId: answer.id, reason: event.skip });
      continue;
    }
    const appended = await events.append(event);
    if (appended.ok) done[appended.created ? "appended" : "alreadyStored"] += 1;
    else done.skipped.push({ answerId: answer.id, reason: appended.error === "key_conflict" ? "a different event is stored under its key" : appended.reason });
  }
  return done;
}
