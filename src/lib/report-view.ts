import { NEXT_STEP_ANCHOR } from "@/lib/report-anchors";
import { reportPath } from "@/lib/report-path";
import {
  FACT_SPEED_FROM_GRADE,
  FACTS_QUICK_MS,
  FACTS_SECURE_PERCENT,
  REPORT_TEXT_NAME,
  RETAKE_DAYS,
  STRAND_DEVELOPING_PERCENT,
  TOO_FAST_MS,
  STRAND_SECURE_PERCENT,
  LEGACY_TOP_LEVEL,
  UP_ROUTE_TOP,
  WORKING_LEVEL_PERCENT,
  comparedGrade,
  gradeLabel,
  schoolYearPlacement,
  type Certainty,
  type Level,
  type Province,
  type ReportFindings,
  type ReportModel,
  type ReportedStrand,
  type StrandStatus,
} from "@/lib/assessment";
import { familyPlanWords as w, paymentWords, siblingWords, type FamilyPlanOffer } from "@/lib/family-plan-words";
import type { ReportSrc } from "@/lib/next-step";
import { levelName, workbookStartNotes } from "@/lib/report-level-copy";
import type { BookOne } from "@/lib/report-book-one";
import { formatInZone, localMonth, zoneForProvince, type FamilyZone } from "@/lib/family-time";
import { CURRICULA } from "@/lib/signup";
import { PLAN_PRICES, planMoney, type PlanCurrency, type PlanId } from "@/lib/site";
import { UNIT_TITLES } from "@/lib/workbook-unit-titles";

export { howWeHelp, levelName } from "@/lib/report-level-copy";
export { reportPath };

export interface ReportView {
  id: string;
  childName: string;
  planOffer?: FamilyPlanOffer | null;
  province: Province;
  timeZone?: FamilyZone;
  completedAt: string;
  questions: number;
  minutes: number;
  model: ReportModel;
  workImages?: Record<string, string>;
  findings?: ReportFindings | null;
  bookOne?: BookOne | null;
}

type PlacementView = Pick<ReportView, "childName" | "completedAt" | "province" | "timeZone"> & {
  model: { level: Pick<ReportModel["level"], "working" | "grade" | "adaptiveVersion" | "mastered" | "testedTo"> };
};

export const workResult = (correct: boolean) => (correct ? "Right answer" : "Not right");

export const fullReportPath = (id: string) => `${reportPath(id)}?view=full`;

export const retakeSentence = (name: string) => `${name} answered many questions very quickly, so please have ${name} take the test again.`;

export const levelSentence = (v: PlacementView) => {
  const level = v.model.level;
  if (level.working === null) return retakeSentence(v.childName);
  return level.adaptiveVersion === 2 ? verdictSentence(v) : `${v.childName} is working at a ${levelName(level.working)} level.`;
};

export const legacyVerdict = (v: ReportView) => v.model.level.adaptiveVersion === 2 ? "" : verdictSentence(v);

const COUNT = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

export const aboveTestedGrades = (v: Pick<PlacementView, "model">) => v.model.level.grade > comparedGrade(v.model.level);

export const rulerLevels = (v: Pick<ReportView, "model">): Level[] => {
  const { level } = v.model;
  const upperResult = level.working !== null && level.working > LEGACY_TOP_LEVEL ? level.working : 0;
  return Array.from({ length: Math.max(comparedGrade(level), UP_ROUTE_TOP, upperResult) + 1 }, (_, i) => i as Level);
};

export const gradeNineNote = (name: string) =>
  `This test checks math skills up to grade 8, so it does not show grade 9 work. In the program, ${name} starts grade 9 topics by passing level tests on the grade 8 skills each one builds on.`;

export function verdictSentence(v: PlacementView): string {
  const { working, grade, adaptiveVersion, mastered } = v.model.level;
  if (working === null) return retakeSentence(v.childName);
  if (adaptiveVersion === 2) {
    if (!mastered) return `The test suggests ${v.childName} is starting with kindergarten math.`;
    const mastery = `${v.childName} has mastered ${gradeLabel(working)} work`;
    if (working === grade) return `${mastery}, which matches their school grade.`;
    const zone = v.timeZone ?? zoneForProvince(v.province);
    const at = Date.parse(v.completedAt);
    const month = formatInZone(at, zone, { month: "long" });
    const { gradesBehind, aboveSchoolGrade } = schoolYearPlacement(grade, working, Number(localMonth(at, zone).slice(-2)));
    if (aboveSchoolGrade) return `${mastery}, which is above their school grade.`;
    if (!gradesBehind) return `${mastery} and is on track for ${gradeLabel(grade)} in ${month}.`;
    const gap = gradesBehind === 1 ? "one grade" : `${COUNT[gradesBehind] ?? gradesBehind} grades`;
    return `${mastery}, which is ${gap} below where we would expect them to be in ${month}.`;
  }
  if (aboveTestedGrades(v)) {
    const top = comparedGrade(v.model.level);
    if (working >= top) return `Grade 8 is the highest level this test checks, so that is as high as it can show.`;
    const gap = top - working;
    return `That is ${COUNT[gap] ?? gap} grade${gap === 1 ? "" : "s"} below grade 8, the highest level this test checks.`;
  }
  if (working === grade) return `That matches ${v.childName}'s school grade.`;
  const gap = Math.abs(working - grade);
  const grades = `${COUNT[gap] ?? gap} grade${gap === 1 ? "" : "s"}`;
  return `That is ${grades} ${working < grade ? "below" : "above"} ${v.childName}'s school grade (${levelName(grade)}).`;
}

export const summaryText = (v: ReportView): string | null => {
  if (!v.model.summary) return null;
  const sentences = v.model.summary.replaceAll(REPORT_TEXT_NAME, v.childName).split(/(?<=[.!?])\s+/);
  return sentences.filter((s) => !/too high/i.test(s)).join(" ").trim() || null;
};

const BAND_WORDS = { lower: "lower quarter", middle: "middle half", upper: "upper quarter" } as const;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;

export function comparisonView(v: ReportView): { title: string; text: string; note: string } | null {
  const c = v.model.comparison;
  if (v.model.helpWarning || c.stage === "scale") return null;
  const title = "Among children who took this test";
  const scope = `${c.n} ${levelName(v.model.level.grade)} children who took this test`;
  const source = "Each child counts once, using their latest completed test when this report was made. Tests with signs of help and test accounts are left out.";
  if (c.stage === "bands" && c.band) return {
    title,
    text: `${v.childName}'s result is in the ${BAND_WORDS[c.band]} of ${scope}.`,
    note: `${source} Equal results share the middle rank.`,
  };
  if (c.stage === "percentile" && c.percentile !== undefined) return {
    title,
    text: `${v.childName}'s result is at the ${ordinal(c.percentile)} percentile among ${scope}.`,
    note: `${source} The percentile is the share of results below this one, with half of equal results included.`,
  };
  return null;
}

export function levelNotes(v: ReportView): string[] {
  const { working, atCeiling, confidence } = v.model.level;
  const name = v.childName;
  if (working === null) return [];
  const notes = workbookStartNotes(v.model.workbookStart);
  if (v.model.level.adaptiveVersion === 2) {
    if (atCeiling) notes.push(`The test went up to ${levelName(working)}, and ${name} may be ready for harder work.`);
    return notes;
  }
  if (atCeiling) {
    notes.push(`The test went up to ${levelName(working)}, and ${name} got ${WORKING_LEVEL_PERCENT}% or more of those questions right. ${name} may work above this level.`);
  }
  if (confidence === "low") notes.push(`${name} got under ${WORKING_LEVEL_PERCENT}% right at every level in this test, so ${levelName(working)} is an estimate.`);
  if (aboveTestedGrades(v)) notes.push(gradeNineNote(name));
  return notes;
}

export const AREA_NOTE: Record<ReportedStrand, string> = {
  number: "Counting, place value, and adding, subtracting, multiplying and dividing.",
  fractions: "Fractions and decimals, and in the later grades ratio and percent.",
  algebra: "Patterns, rules and missing numbers.",
  shapes: "Shapes, measuring, time, graphs and chance.",
};

export const STATUS_LABEL: Record<StrandStatus, string> = {
  secure: "Secure",
  developing: "Developing",
  "needs-attention": "Needs attention",
};

export function thresholdsLine(v: ReportView): string {
  const thresholds = `Secure: ${STRAND_SECURE_PERCENT}% or more right. Developing: ${STRAND_DEVELOPING_PERCENT}-${STRAND_SECURE_PERCENT - 1}%. Needs attention: under ${STRAND_DEVELOPING_PERCENT}%.`;
  const labelled = v.model.strands.some((s) => s.certainty);
  return labelled
    ? `${thresholds} Clear: one more right or wrong answer would not change the result. Early sign: one more answer could change it.${books(v) ? " Workbook 1 checks early signs." : ""}`
    : `${thresholds} ${v.questions} questions is an early signal, not a final verdict.`;
}

const books = (v: ReportView) => v.model.callToAction === "card";

export function certaintyText(_v: ReportView, certainty: Certainty | undefined): string | null {
  if (!certainty) return null;
  return certainty === "clear" ? "Clear" : "Early sign";
}

export function earlySignNote(v: ReportView, topics: readonly { certainty: Certainty }[]): string | null {
  if (!topics.some((t) => t.certainty !== "clear")) return null;
  return `Topics not marked Clear are early signs: one more answer could change them.${books(v) ? " Workbook 1 checks them." : ""}`;
}

export function resultsCall(v: ReportView): { title: string; text: string; button: string } {
  const name = v.childName;
  const who = "A free 15-minute video call with Savar or Cedric, Unica's founders.";
  return {
    title: `Go over ${name}'s results with us`,
    text: books(v)
      ? `${who} We show you what ${name}'s first workbook will cover and why, and answer any questions you have.`
      : `${who} We go through ${name}'s report with you and answer any questions you have.`,
    button: "Book your results call",
  };
}

export function workingLevelNote(v: ReportView): string {
  const name = v.childName;
  const what = `Working level is the grade where ${name}'s answers show secure skills today.`;
  return books(v) && !v.model.workbookStart
    ? `${what} It is a starting point, not the only grade ${name}'s workbooks cover: each book also reviews earlier skills and adds harder problems.`
    : what;
}

export function leftOutLine(v: ReportView): string | null {
  const n = v.model.leftOut ?? 0;
  if (n === 0) return null;
  return n === 1
    ? `1 wrong answer from a run of very fast answers was left out of the score. It looks like a guess, not what ${v.childName} knows.`
    : `${n} wrong answers from a run of very fast answers were left out of the score. They look like guesses, not what ${v.childName} knows.`;
}

export type RetakeState = { kind: "open" } | { kind: "opens"; at: number };

const firstWholeDay = (v: ReportView, at: number) => familyDate(v, at + DAY_MS - 1);

export type RetakeWhen = { kind: "now" } | { kind: "from"; date: string } | { kind: "unknown" };

export function retakeWhen(v: ReportView, retake?: RetakeState): RetakeWhen {
  if (!retake) return { kind: "unknown" };
  return retake.kind === "open" ? { kind: "now" } : { kind: "from", date: firstWholeDay(v, retake.at) };
}

export interface ReliabilityNote {
  title: string;
  text: string;
  offer: string;
  veryFast: number;
  answers: number;
  when: RetakeWhen;
}

export function reliabilityNote(v: ReportView, retake?: RetakeState): ReliabilityNote | null {
  const r = v.model.reliability;
  if (!r) return null;
  const name = v.childName;
  const when = retakeWhen(v, retake);
  const offer = when.kind === "unknown"
    ? `${name} can take a new test, with new questions. Your account shows when it opens.`
    : when.kind === "now"
      ? `${name} can take a new test now, with new questions. There is no ${RETAKE_DAYS}-day wait.`
      : `${name} can take a new test, with new questions, from ${when.date}.`;
  return {
    title: v.model.level.working === null ? "Please retake the test" : "This result may not be reliable",
    text: v.model.level.working === null ? retakeSentence(name) : `${name} answered ${r.veryFast} of ${r.answers} questions in under ${TOO_FAST_MS / 1000} seconds. Most questions take longer than that to work out, so this report may not show what ${name} can do.`,
    offer,
    veryFast: r.veryFast,
    answers: r.answers,
    when,
  };
}

export const unreliableAreasText = (name: string) => `The last test may not show ${name}'s level reliably, so the report offers ${name} a new test with new questions.`;

export const sharePercent = (s: { correct: number; total: number }) => (s.total > 0 ? Math.round((s.correct / s.total) * 100) : 0);

const FACTS_LABEL = { secure: "Secure", quick: "Quick", "needs-practice": "Needs practice" } as const;

export interface FactsMeasure {
  value: string;
  label: string;
  big: string;
  detail: string;
}

export interface FactsView {
  scope: string;
  round: string;
  accuracy: FactsMeasure | null;
  speed: FactsMeasure | null;
  note: string | null;
  thresholds: string;
}

export function factsView(v: ReportView, { speed: withSpeed = v.model.level.grade >= FACT_SPEED_FROM_GRADE } = {}): FactsView | null {
  const f = v.model.facts ?? null;
  if (!f) return null;
  const base = {
    scope: `${f.scope}.`,
    round: `A ${f.seconds}-second round, only with facts for this grade.`,
    thresholds: `Secure: ${FACTS_SECURE_PERCENT}% or more right.${withSpeed ? ` Quick: ${FACTS_QUICK_MS / 1000} seconds or less a fact.` : ""}`,
  };
  if (f.answered === 0 || !f.accuracy || !f.speed || f.secondsPerFact === null) {
    return { ...base, accuracy: null, speed: null, note: `${v.childName} answered no facts in the ${f.seconds} seconds.` };
  }
  const right = `${f.correct} of ${f.answered} right`;
  const accuracy = { value: right, label: FACTS_LABEL[f.accuracy], big: `${Math.round((f.correct / f.answered) * 100)}%`, detail: right };
  if (!withSpeed) return { ...base, accuracy, speed: null, note: null };
  return {
    ...base,
    accuracy,
    speed: {
      value: `typically ${f.secondsPerFact} second${f.secondsPerFact === 1 ? "" : "s"} a fact`,
      label: FACTS_LABEL[f.speed],
      big: `${f.secondsPerFact} s`,
      detail: "typical time for one fact",
    },
    note: f.speed === "needs-practice" ? `Speed comes with practice. It does not change ${v.childName}'s working level.` : null,
  };
}

const familyDate = (v: ReportView, at: number) => formatInZone(at, v.timeZone ?? zoneForProvince(v.province), { dateStyle: "long" });

export const reportDate = (v: ReportView) => familyDate(v, Date.parse(v.completedAt));

const DAY_MS = 24 * 60 * 60_000;

const curriculumName = (p: Province) => (p === "BC" ? "BC" : CURRICULA[p]);

export const questionsAndMinutes = (v: ReportView) => `${v.questions} questions in ${v.minutes} minute${v.minutes === 1 ? "" : "s"}`;

export function metaLine(v: ReportView): string {
  const parts = ["Math placement", reportDate(v), questionsAndMinutes(v)];
  if (v.province !== "other") parts.push(`measured against ${curriculumName(v.province)} grade expectations`);
  return parts.join(" · ");
}

export type NextStepKey = "plan" | "waitlist";

export interface PlanOption {
  plan: PlanId;
  subject: "Math";
  price: number;
  currency?: PlanCurrency;
  label: string;
}

export const reportPlans = (currency: PlanCurrency): readonly PlanOption[] => {
  const price = PLAN_PRICES[currency].first;
  return [{ plan: "one", subject: "Math", price, currency, label: `Math, ${planMoney(price, currency)} a month` }];
};

export interface NextStep {
  kind: ReportModel["callToAction"];
  title: string;
  text: string;
  plans: readonly PlanOption[];
  email: { label: string; step: NextStepKey };
  familyTerms?: string;
}

export function cardStep(name: string, offer: FamilyPlanOffer | null): NextStep {
  const familyTerms = [paymentWords(offer), siblingWords(offer)].filter(Boolean).join(" ");
  return {
    kind: "card",
    title: w.reportHeading(name),
    text: familyTerms,
    familyTerms,
    plans: offer ? [{ plan: "one", subject: "Math", price: offer.monthly, ...(offer.currency && { currency: offer.currency }), label: `Up to ${w.monthly(offer.monthly, offer.currency)}` }] : [],
    email: { label: `Choose a plan for ${name}`, step: "plan" },
  };
}

export function nextStep(v: ReportView): NextStep {
  const name = v.childName;
  if (v.model.callToAction === "card") return cardStep(name, v.planOffer ?? null);
  return waitlistStep(name, v.province);
}

export function waitlistStep(name: string, province: Province): NextStep {
  return {
    kind: "waitlist",
    title: province === "other" ? "Books for more provinces are coming" : `Books for the ${CURRICULA[province]} curriculum are coming`,
    text: `Join the waitlist and we will email you when they are ready. ${name}'s report stays in your account.`,
    plans: [],
    email: { label: "Join the waitlist", step: "waitlist" },
  };
}

export { NEXT_STEP_ANCHOR };

export function reportReturnPath(id: string, { src, step, full = false, cancelled = false }: { src: ReportSrc; step: NextStepKey | null; full?: boolean; cancelled?: boolean }): string {
  const query = new URLSearchParams();
  if (src === "email") query.set("src", "email");
  if (step) query.set("step", step);
  if (full) query.set("view", "full");
  if (cancelled) query.set("card", "cancelled");
  const qs = query.toString();
  return `${reportPath(id)}${qs ? `?${qs}` : ""}${step ? `#${NEXT_STEP_ANCHOR}` : ""}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export const topicName = (text: string) =>
  text.replace(/\s*\([^)]*\)/g, "").replace(/,\s+(using|introducing|including|based on|concretely|both|single)\b.*$/, "").trim();

const plainTopic = (t: { code: string; text: string }) => UNIT_TITLES[t.code] ?? capital(topicName(t.text));

export interface TopicResult {
  code: string;
  title: string;
  bc: string;
  grade: string;
  level: Level;
  count: string;
  certainty: Certainty;
  sure: string;
}

const topicResult = (t: { code: string; text: string; grade: Level; correct: number; total: number; certainty: Certainty }): TopicResult => ({
  code: t.code,
  title: plainTopic(t),
  bc: capital(topicName(t.text)),
  grade: gradeLabel(t.grade),
  level: t.grade,
  count: `${t.correct} of ${t.total} right`,
  certainty: t.certainty,
  sure: t.certainty === "clear" ? "Clear" : "",
});

export const STRENGTHS_SHOWN = 6;
export const STRUGGLES_SHOWN = 3;

export const moreCount = (n: number) => `${n} more`;

export function strengthsView(v: ReportView): TopicResult[] | null {
  const strengths = v.findings?.strengths ?? [];
  return strengths.length ? strengths.map(topicResult) : null;
}

export interface StruggleView extends TopicResult {
  status: StrandStatus;
  question: string;
  answer: string;
  rightAnswer: string;
  cause: string | null;
  cover: string | null;
}

function coverOf(v: ReportView, code: string, grade: Level): string | null {
  const book = v.bookOne;
  if (!book) return null;
  if (book.covers[code] === "main") return "In workbook 1";
  if (book.covers[code] === "review") return "Review in workbook 1";
  if (book.later.includes(code) || grade > book.next.grade) return "In a later book";
  return null;
}

function struggles(v: ReportView): StruggleView[] {
  return (v.findings?.struggles ?? []).map((s) => ({
    ...topicResult(s),
    status: s.status,
    question: s.answer.prompt,
    answer: s.answer.response,
    rightAnswer: s.answer.rightAnswer,
    cause: !s.cause ? null
      : s.cause.source === "ai" ? s.cause.text.replaceAll(REPORT_TEXT_NAME, v.childName)
      : `This answer matches a common mistake, where a child ${lowerFirst(s.cause.text)}.`,
    cover: coverOf(v, s.code, s.grade),
  }));
}

export function gapsView(v: ReportView): StruggleView[] | null {
  const working = v.model.level.working;
  if (working === null) return null;
  const list = struggles(v).filter((s) => s.level <= working);
  return list.length ? list : null;
}

export function nextView(v: ReportView): StruggleView[] | null {
  const working = v.model.level.working;
  if (working === null) return null;
  const list = struggles(v).filter((s) => s.level > working);
  return list.length ? list : null;
}

export const strengthsNote = (v: ReportView) => `Topics where ${v.childName} got ${STRAND_SECURE_PERCENT}% or more right.`;
export const gapsNote = (v: ReportView) =>
  `Topics at or below ${levelName(v.model.level.working)} that ${v.childName} has not mastered, with one of ${v.childName}'s answers for each.`;
export const nextNote = (v: ReportView) => {
  const { working, grade } = v.model.level;
  if (working === null) return "";
  const span = grade - working > 1 ? `${levelName(working + 1)} to ${grade}` : levelName(grade);
  return `Topics from ${span} that ${v.childName} has not mastered yet. Later books teach them.`;
};

export interface WhereTopic {
  title: string;
  meta: string | null;
}

export interface WhereView {
  secure: WhereTopic[];
  gaps: WhereTopic[];
  next: WhereTopic[];
}

export function whereView(v: ReportView): WhereView | null {
  const { working, grade } = v.model.level;
  if (!v.findings || working === null) return null;
  const meta = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ") || null;
  const otherGrade = (level: Level) => (level === working ? null : levelName(level));
  const secure = (strengthsView(v) ?? []).map((t) => ({ title: t.title, meta: otherGrade(t.level) }));
  const gaps = (gapsView(v) ?? []).map((t) => ({ title: t.title, meta: meta(otherGrade(t.level), t.cover) }));
  const next = (nextView(v) ?? []).map((t) => ({ title: t.title, meta: grade - working > 1 ? levelName(t.level) : null }));
  return secure.length + gaps.length + next.length ? { secure, gaps, next } : null;
}

export function whereNotes(v: ReportView) {
  const name = v.childName;
  return {
    secure: { title: "Secure", note: `${name} can do these.` },
    gaps: { title: "Gaps to fix", note: `At or below ${levelName(v.model.level.working)}. ${name} should already know these.` },
    next: { title: "Next to learn", note: "For later books." },
  };
}

export interface BookOneView {
  note: string;
  main: { title: string; grade: string; skills: string[]; why: string | null };
  review: { title: string; grade: string; items: string[]; why: string | null } | null;
  challenge: { title: string; grade: string; items: string[] } | null;
  path: { title: string; text: string }[];
  footnote: string;
}

const gradeList = (grades: readonly Level[]) => {
  const unique = [...new Set(grades)].sort((a, b) => a - b).map((g) => (g === 0 ? "Kindergarten" : String(g)));
  if (unique.length === 1) return unique[0] === "Kindergarten" ? "Kindergarten" : `Grade ${unique[0]}`;
  return `Grades ${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
};
const join = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const REVIEW_SKILLS_SHOWN = 3;
const REVIEW_UNITS_SHOWN = 5;

export function bookOneView(v: ReportView): BookOneView | null {
  const book = v.bookOne;
  if (!book || !books(v)) return null;
  const name = v.childName;
  const tally = new Map((v.findings?.struggles ?? []).map((s) => [s.code, s]));
  const mainTitle = book.main.map((u) => u.title).join(" · ");
  const missed = book.main.flatMap((u) => {
    const s = tally.get(u.code);
    return s ? [`${s.correct} of ${s.total}${book.main.length > 1 ? ` in ${u.title}` : ""}`] : [];
  });
  const titles = book.review.map((u) => u.title);
  const reviewTitle = (u: BookOne["review"][number]) => (titles.indexOf(u.title) !== titles.lastIndexOf(u.title) ? `${u.title} (${levelName(u.grade)})` : u.title);
  const reviewItem = (u: BookOne["review"][number]) =>
    `${reviewTitle(u)}: ${u.skills.slice(0, REVIEW_SKILLS_SHOWN).map(lowerFirst).join("; ")}${u.skills.length > REVIEW_SKILLS_SHOWN ? "; and more" : ""}`;
  const moreReview = book.review.length - REVIEW_UNITS_SHOWN;
  const reviewMissed = book.review.some((u) => tally.has(u.code));
  const after: BookOneView["path"] = [{ title: "Workbook 1", text: mainTitle }];
  after.push(book.next.titles.length
    ? { title: "Next books", text: `${book.next.titles.join(" · ")}, then the ${levelName(book.next.grade)} level test` }
    : { title: "Next", text: `The ${levelName(book.next.grade)} level test` });
  if (book.then) {
    after.push({ title: book.then.grade === book.next.grade ? "Then" : `Then ${levelName(book.then.grade)}`, text: book.then.titles.join(" · ") });
  }
  const challenge = [
    ...(book.challenge.harder ? ["Harder questions on the main topic"] : []),
    ...(book.challenge.twoWays ? ["Solve it two ways"] : []),
    ...(book.challenge.showWhatYouKnow ? ["Last day: Show what you know"] : []),
  ];
  return {
    note: `${book.days} days${book.minutes ? `, about ${book.minutes} minutes a day` : ""}. Made from ${name}'s answers.`,
    main: {
      title: mainTitle,
      grade: `${gradeList(book.main.map((u) => u.grade))} · most of each day`,
      skills: book.main.flatMap((u) => u.skills),
      why: missed.length ? `Why: ${name} got ${join(missed)}${book.main.length > 1 ? "" : " of these"} right on the test.` : null,
    },
    review: book.review.length
      ? {
          title: "Earlier skills",
          grade: `${gradeList(book.review.map((u) => u.grade))} · a few questions most days`,
          items: [...book.review.slice(0, REVIEW_UNITS_SHOWN).map(reviewItem), ...(moreReview > 0 ? [`And ${moreReview} more earlier ${moreReview === 1 ? "topic" : "topics"}`] : [])],
          why: reviewMissed ? `Why: ${name} missed some of these on the test.` : null,
        }
      : null,
    challenge: challenge.length ? { title: "Harder problems", grade: "On the main topic", items: challenge } : null,
    path: after,
    footnote: `Each book ends with a photo check-in. What ${name} has mastered drops out, and the next book moves on. ${name} never sees a grade number on the pages.`,
  };
}
