import {
  bankFor,
  checkProfileAi,
  createFacts,
  createSession,
  fillTemplate,
  finish,
  learnerProfile,
  lockStage1,
  nextQuestion,
  profileAiFacts,
  reportFindings,
  reportModel,
  submitAnswer,
  submitFact,
  type LearnerProfile,
  type ProfileAnswer,
  type Question,
} from "@/lib/assessment";
import type { ReportView } from "@/lib/report-view";

export type SampleChildId = "a" | "b";

export interface SampleChild {
  id: SampleChildId;
  name: string;
  she: "she" | "he";
  level: string;
  learnsWith: string;
  nextBook: string;
}

export const SAMPLE_GRADE = 3;

export const SAMPLE_CHILDREN: Record<SampleChildId, SampleChild> = {
  a: {
    id: "a",
    name: "Leah",
    she: "she",
    level: "Struggles with borrowing, so taking away big numbers is hard for her.",
    learnsWith: "Stories and real-life problems.",
    nextBook: "Borrowing, one step at a time: worked examples, practice, then story problems.",
  },
  b: {
    id: "b",
    name: "Kai",
    she: "he",
    level: "Has mastered all Grade\u00a03 math and is ready for Grade\u00a04.",
    learnsWith: "Pictures and diagrams.",
    nextBook: "Grade\u00a04 multiplication and sharing, with dot arrays and equal groups.",
  },
};


export interface PageItem {
  templateId: string;
  level: number;
  prompt: string;
  answer: string;
  values: Record<string, number>;
  picture?: { kind: "array"; rows: number; each: number } | { kind: "groups"; groups: number; each: number };
  op?: "+" | "−";
  worked?: { a: number; b: number; op: "+"; carry: number; answer: number };
}

const fill = (templateId: string, seed: number): Question => {
  const t = bankFor(SAMPLE_GRADE).find((x) => x.id === templateId);
  if (!t) throw new Error(`No template ${templateId} in the grade ${SAMPLE_GRADE} bank`);
  return fillTemplate(t, seed);
};

const item = (q: Question, extra: Partial<PageItem> = {}): PageItem => ({
  templateId: q.templateId,
  level: q.level,
  prompt: q.prompt,
  answer: q.answer,
  values: q.values,
  ...extra,
});

export function leahPage(): PageItem[] {
  const ex = fill("2-story-add-2-digit", 1);
  const { a, b } = ex.values;
  return [
    item(ex, { worked: { a, b, op: "+", carry: Math.floor(((a % 10) + (b % 10)) / 10), answer: a + b } }),
    item(fill("2-story-add-2-digit", 4)),
    item(fill("2-story-subtract-2-digit", 4)),
    item(fill("g35-3-story-add", 4)),
  ];
}

export function leahPage2(): PageItem[] {
  return [
    item(fill("2-story-subtract-2-digit", 2), { op: "−" }),
    item(fill("2-story-subtract-2-digit", 5), { op: "−" }),
    item(fill("2-story-subtract-2-digit", 6), { op: "−" }),
    item(fill("3-story-subtract", 2), { op: "−" }),
  ];
}

export function leahPage3(): PageItem[] {
  return [1, 3, 5, 6].map((seed) => item(fill("g35-3-story-add", seed), { op: "+" }));
}

export function leahPage4(): PageItem[] {
  const groups = fill("3-equal-groups", 5);
  return [
    item(fill("2-story-add-2-digit", 5), { op: "+" }),
    item(fill("2-story-subtract-2-digit", 1), { op: "−" }),
    item(fill("3-story-subtract", 3), { op: "−" }),
    item(groups, { picture: { kind: "groups", groups: groups.values.groups, each: groups.values.each } }),
  ];
}

export function kaiPage(): PageItem[] {
  const arr = fill("g35-3-array", 1);
  const grp = fill("3-equal-groups", 5);
  const big = fill("g35-4-story-multiply", 4);
  return [
    item(arr, { picture: { kind: "array", rows: arr.values.rows, each: arr.values.each } }),
    item(grp, { picture: { kind: "groups", groups: grp.values.groups, each: grp.values.each } }),
    item(big, { picture: { kind: "array", rows: big.values.b, each: big.values.a } }),
  ];
}

export function kaiPage2(): PageItem[] {
  const share = fill("3-share-equally", 1);
  const groupsOf = fill("g35-3-groups-of", 6);
  const share2 = fill("3-share-equally", 6);
  return [
    item(share, { picture: { kind: "groups", groups: share.values.friends, each: share.values.each } }),
    item(groupsOf, { picture: { kind: "groups", groups: groupsOf.values.groups, each: groupsOf.values.size } }),
    item(share2, { picture: { kind: "groups", groups: share2.values.friends, each: share2.values.each } }),
  ];
}

export function kaiPage3(): PageItem[] {
  const a1 = fill("g35-3-array", 5);
  const a2 = fill("g35-3-array", 3);
  return [
    item(a1, { picture: { kind: "array", rows: a1.values.rows, each: a1.values.each } }),
    item(a2, { picture: { kind: "array", rows: a2.values.rows, each: a2.values.each } }),
    item(fill("3-equal-groups", 3)),
  ];
}

export function kaiPage4(): PageItem[] {
  const m1 = fill("g35-4-story-multiply", 1);
  const m2 = fill("g35-4-story-multiply", 6);
  return [
    item(m1, { picture: { kind: "array", rows: m1.values.b, each: m1.values.a } }),
    item(m2, { picture: { kind: "array", rows: m2.values.b, each: m2.values.a } }),
    item(fill("g35-4-share", 3)),
  ];
}

const REGROUPING = new Set(["O1", "O2", "O3", "regroup-forget"]);
const isRegrouping = (q: Question) =>
  q.wrong.some((w) => REGROUPING.has(w.misconception)) || (q.strand === "O" && /[+−]|in all|left/.test(q.prompt));

function samplePlan(profile: LearnerProfile): LearnerProfile {
  const ready = profileAiFacts(profile).next_challenge_candidates.map((c) => c.code);
  const plan = {
    struggles: [],
    next_challenge: ready.slice(0, 1),
    workbook_plan: {
      review: { percent: 20, standards: profile.strengths.filter((s) => s.grade === profile.test.grade).slice(0, 2).map((s) => s.code) },
      practise: { percent: 60, standards: reportFindings(profile).struggles.slice(0, 2).map((s) => s.code) },
      stretch: { percent: 20, standards: ready.slice(0, 1) },
    },
  };
  const check = checkProfileAi(profile, plan, "sample");
  return check.ok ? { ...profile, ai: check.ai } : profile;
}

export function sampleReportView(): ReportView {
  const profile = { grade: SAMPLE_GRADE, province: "BC" } as const;
  let session = createSession(profile, 7);
  let count = 0;
  let ms = 0;
  for (let q = nextQuestion(session); q; q = nextQuestion(session)) {
    const right = !isRegrouping(q) && (q.level < SAMPLE_GRADE || (q.level === SAMPLE_GRADE && count % 3 === 0));
    const wrong = q.wrong.find((w) => REGROUPING.has(w.misconception)) ?? q.wrong[0];
    const timeMs = 45_000 + (count % 5) * 9_000;
    session = submitAnswer(session, { questionId: q.id, response: right ? q.answer : (wrong?.value ?? "0"), timeMs });
    if (!session.route && session.answers.length === session.stage1.length) session = lockStage1(session);
    count++;
    ms += timeMs;
  }
  let facts = createFacts(profile, 7);
  for (let i = 0; i < 24; i++) {
    const f = facts.facts[i];
    facts = submitFact(facts, { factId: f.id, response: i % 11 === 5 ? String(f.answer + 1) : String(f.answer), atMs: (i + 1) * 2_400 });
  }
  const placement = finish(session, facts, "no");
  const questions = [...session.stage1, ...session.stage2[session.route!]];
  const answers = session.answers.map((a, i): ProfileAnswer => ({
    question: questions[i], response: a.response, correct: a.correct, misconception: a.misconception, timeMs: a.timeMs,
    work: { required: questions[i].showWork === true, drawing: false, typed: false }, readAloud: null, away: null,
  }));
  const learner = learnerProfile({ placement, answers, help: "no", learning: null });
  sampleLearner = learner;
  return {
    id: "sample",
    childName: SAMPLE_CHILDREN.a.name,
    province: "BC",
    completedAt: "2026-10-05T23:30:00Z",
    questions: count,
    minutes: Math.round(ms / 60_000),
    model: reportModel(placement, { workReviews: [] }),
    findings: learner ? reportFindings(samplePlan(learner)) : null,
  };
}

let sampleLearner: LearnerProfile | null | undefined;

export function sampleLearnerProfile(): LearnerProfile | null {
  if (sampleLearner === undefined) sampleReportView();
  return sampleLearner ?? null;
}
