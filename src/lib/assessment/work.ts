import { bandFor } from "./constants";
import { nextQuestion } from "./session";
import type { Question, QuestionSession } from "./types";

export interface BoardWork {
  drawn: boolean;
  text: string;
}

export type WorkProblem = "typing_off";

export const hasWork = (work: BoardWork): boolean => work.drawn || work.text.trim().length > 0;

export function workProblem(session: QuestionSession, work: BoardWork, question: Question | null = nextQuestion(session)): WorkProblem | null {
  if (!question) throw new Error("The test is already complete");
  if (!bandFor(session.profile.grade).whiteboardTyping && work.text.trim().length > 0) return "typing_off";
  return null;
}
