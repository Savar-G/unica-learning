import { createSession, finish, lockStage1, nextQuestion, submitAnswer, type ChildProfile, type Question, type Session, type StoredTest, type Template } from "@/lib/assessment";

export type Script = (q: Question, index: number) => boolean;

export type Timing = (q: Question, index: number) => number;

export function takeTest(profile: ChildProfile, seed: number, isRight: Script, bank?: readonly Template[], timeFor: Timing = () => 20_000) {
  let session = createSession(profile, seed, { bank });
  const asked: Question[] = [];
  for (let q = nextQuestion(session); q; q = nextQuestion(session)) {
    const response = isRight(q, asked.length) ? q.answer : "no idea";
    asked.push(q);
    session = checked(submitAnswer(session, { questionId: q.id, response, timeMs: timeFor(q, asked.length - 1) }));
  }
  return { asked, placement: finish(session) };
}

export const checked = (session: Session): Session =>
  !session.route && session.answers.length === session.stage1.length ? lockStage1(session) : session;

export const beforeThirdStage = (test: StoredTest): StoredTest => ({ ...test, stage3: undefined });

export const allRight: Script = () => true;
export const allWrong: Script = () => false;
export const knowsUpTo = (level: number): Script => (q) => q.level <= level;
export const firstRight = (n: number): Script => (_, i) => i < n;
