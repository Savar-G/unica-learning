import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import { keepLevelNumber } from "@/lib/assessment-v2-report/headline";
import { strengthRows } from "@/lib/assessment-v2-report/strength-rows";
import { cancelWords, deliveryWords, familyPlanWords as w, firstPaymentWords, paymentWords, siblingWords, type FamilyPlanOffer } from "@/lib/family-plan-words";
import {
  STATUS_LABEL,
  certaintyText,
  gapsView,
  legacyVerdict,
  levelName,
  levelNotes,
  levelSentence,
  reportDate,
  rulerLevels,
  strengthsView,
  type ReportView,
} from "@/lib/report-view";
import { fillWording, fixedWording } from "@/lib/report-wording";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { TRIAL_DAYS, planMoney } from "@/lib/site";
import { levelLabel, levelNumber } from "@/lib/workbook-v2-bank/level-names";

export const SUMMARY_ROWS = 3;

export interface SummaryRow {
  id: string;
  title: string;
  meta: string | null;
}

export interface SummaryGroup {
  title: string;
  count: string | null;
  rows: SummaryRow[];
}

export interface SummaryScale {
  levels: { value: number; label: string }[];
  working: number;
  school: number | null;
  workingText: string;
  schoolText: string;
}

export interface AssessmentSummary {
  childName: string;
  headline: string;
  comparison: string | null;
  sure: string | null;
  notes: string[];
  scale: SummaryScale | null;
  well: SummaryGroup | null;
  gaps: SummaryGroup | null;
  done: string;
}

const skills = (n: number) => `${n} skill${n === 1 ? "" : "s"}`;
const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(", ") || null;

function group(title: string, count: string | null, rows: SummaryRow[]): SummaryGroup | null {
  return rows.length > 0 ? { title, count, rows: rows.slice(0, SUMMARY_ROWS) } : null;
}

export function reportSummary(view: ReportView): AssessmentSummary {
  const { working, grade, certainty } = view.model.level;
  const strengths = strengthsView(view);
  const gaps = gapsView(view);
  const areas = view.model.strands.map((s) => ({
    secure: s.status === "secure",
    row: { id: s.strand, title: s.name, meta: `${STATUS_LABEL[s.status]}: ${s.correct} of ${s.total} right` },
  }));
  const topicRows = (topics: NonNullable<typeof strengths>) => topics.map((t) => ({ id: t.code, title: t.title, meta: joined(t.grade, t.count) }));
  const levels = rulerLevels(view);
  const onScale = grade <= levels[levels.length - 1];
  return {
    childName: view.childName,
    headline: levelSentence(view),
    comparison: legacyVerdict(view) || null,
    sure: certainty && certainty !== "clear" ? `${certaintyText(view, certainty)}: one more answer could change this result.` : null,
    notes: levelNotes({ ...view, model: { ...view.model, workbookStart: undefined } }),
    scale: working === null ? null : {
      levels: levels.map((value) => ({ value, label: value === 0 ? "K" : String(value) })),
      working,
      school: onScale ? grade : null,
      workingText: `Working level: ${levelName(working)}`,
      schoolText: `School grade: ${levelName(grade)}`,
    },
    well: view.findings
      ? group("Going well", strengths && skills(strengths.length), topicRows(strengths ?? []))
      : group("Going well", null, areas.filter((a) => a.secure).map((a) => a.row)),
    gaps: view.findings
      ? group("Gaps to fix", gaps && skills(gaps.length), topicRows(gaps ?? []))
      : group("Areas to work on", null, areas.filter((a) => !a.secure).map((a) => a.row)),
    done: `${view.questions} questions, finished ${reportDate(view)}`,
  };
}

const SCALE_SHOWN = 8;
const SCALE_TOP = 12;

function cardScale(scale: ReportCardView["scale"]): SummaryScale | null {
  if (!scale || scale.level < 1 || scale.level > SCALE_TOP || scale.grade > SCALE_TOP) return null;
  const last = Math.max(SCALE_SHOWN, scale.level, scale.grade);
  const first = Math.max(1, Math.min(scale.level, scale.grade, last - SCALE_SHOWN + 1));
  return {
    levels: Array.from({ length: last - first + 1 }, (_, i) => ({ value: first + i, label: String(first + i) })),
    working: scale.level,
    school: scale.grade >= first ? scale.grade : null,
    workingText: `${scale.passed ? "Passed" : "Starts at"}: ${scale.levelLabel}`,
    schoolText: `School grade: ${scale.gradeLabel}`,
  };
}

export function cardSummary({ card, childName, earlySign, questions, date }: {
  card: ReportCardView;
  childName: string | null;
  earlySign: string | null;
  questions: string;
  date: string;
}): AssessmentSummary {
  const rows = (found: ReportCardView["found"]["strong"]) => found.map((row) => ({ id: row.id, title: row.title, meta: joined(row.grade, row.caption) }));
  const { strong, work } = card.found;
  return {
    childName: childName ?? "Your child",
    headline: keepLevelNumber(card.emailHeadline ?? card.placement.level ?? ""),
    comparison: [card.placement.clearLine ?? card.emailComparison].filter(Boolean).map((line) => keepLevelNumber(line!))[0] ?? null,
    sure: earlySign,
    notes: [],
    scale: cardScale(card.scale),
    well: group("Going well", skills(strong.length), rows(strengthRows(strong))),
    gaps: group("Gaps to fix", skills(work.length), rows(work)),
    done: `${questions}, finished ${date}`,
  };
}

export interface StartCopy {
  title: string;
  lead: string;
  button: string;
  price: { lead: string | null; text: string } | null;
  details: string[];
  done: { title: string; text: string };
}

export function priceWords(offer: FamilyPlanOffer): { lead: string; text: string } {
  const price = `${planMoney(offer.monthly, offer.currency)} a month, until you cancel.`;
  switch (offer.window) {
    case "new": return { lead: "Your family has one free month.", text: `It starts when your family's first workbook arrives. After that, it's ${price}` };
    case "own": return { lead: `The first ${TRIAL_DAYS} days are free.`, text: `They start when Workbook 1 arrives. After that, it's ${price}` };
    case "open": return { lead: `Your free month ends on ${offer.endsOn}.`, text: `You pay then, or when Workbook 1 arrives if that is later. ${price}` };
    case "none":
    case "ended": return { lead: "You pay after it arrives.", text: price };
  }
}

const planDetails = (offer: FamilyPlanOffer | null) => [
  paymentWords(offer, "plain"),
  siblingWords(offer),
  cancelWords(offer),
  `You add your card and shipping address on a secure payment page. We use the address to mail the workbooks. ${deliveryWords(offer)}`,
].filter(Boolean);

function planCopy(childName: string, offer: FamilyPlanOffer | null, starts: string): StartCopy {
  return {
    title: w.reportHeading(childName),
    lead: `We make Workbook 1 from this report and mail it to your home. ${starts}`,
    button: w.reportButton,
    price: offer && priceWords(offer),
    details: planDetails(offer),
    done: { title: "Card saved", text: `${firstPaymentWords(offer, "plain")} To change the plan, email ${SUPPORT_EMAIL}.` },
  };
}

export function reportStartCopy(view: ReportView): StartCopy {
  const { level, strands, workbookStart } = view.model;
  const practice = !workbookStart && strands.some((s) => s.status !== "secure") ? ", with extra practice on the gaps" : "";
  const start = workbookStart ? levelLabel(String(workbookStart.level)) : `${levelName(level.working)} work`;
  return planCopy(view.childName, view.planOffer ?? null, `It starts at ${start}${practice}.`);
}

const cardStartsAt = (card: ReportCardView) => {
  const level = card.included?.sampleLevel;
  return level ? `It starts at ${levelLabel(level)}.` : "";
};

export const cardStartCopy = (card: ReportCardView, childName: string, offer: FamilyPlanOffer | null) =>
  planCopy(childName, offer, cardStartsAt(card));

export function waitlistCopy(childName: string, card?: ReportCardView): StartCopy {
  const when = fillWording("next.waitlistAvailability", { child: childName }) ?? fillWording("next.waitlistAvailability", { child: "your child" }) ?? "";
  return {
    title: card?.next.heading ?? fillWording("next.head", { child: childName }) ?? w.reportHeading(childName),
    lead: card ? `We make Workbook 1 from this report. ${cardStartsAt(card)}`.trim() : `We make Workbook 1 for ${childName} and mail it to your home.`,
    button: fixedWording("next.waitlistJoin"),
    price: { lead: null, text: when },
    details: [],
    done: { title: fixedWording("next.waitlistJoined"), text: when },
  };
}

export interface BookPicture {
  childName: string;
  level: string | null;
  page: 2 | 3 | 4 | 7;
  earlierStart?: boolean;
}

function pageFor(level: number): BookPicture["page"] {
  if (level <= 2) return 2;
  if (level === 3) return 3;
  return level < 7 ? 4 : 7;
}

export function reportBookPicture(view: ReportView): BookPicture {
  const level = view.model.workbookStart?.level ?? view.model.level.working ?? 0;
  return { childName: view.childName, level: level > 0 ? String(level) : null, page: pageFor(level) };
}

export function cardBookPicture(card: ReportCardView, childName: string | null): BookPicture {
  const level = card.included?.sampleLevel || null;
  return { childName: childName ?? "your child", level, page: level ? pageFor(levelNumber(level) ?? SCALE_TOP) : 3, earlierStart: card.state.start === "written" };
}
