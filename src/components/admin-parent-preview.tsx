"use client";

import Link from "next/link";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { renderToStaticMarkup } from "react-dom/server.browser";
import { FeedbackFormView } from "@/components/feedback-form";
import { AdminPage } from "@/components/admin";
import { AdminFeedbackList } from "@/components/admin-feedback";
import { FEEDBACK_MESSAGES, type FeedbackError } from "@/lib/feedback";
import { ParentShell } from "@/components/parent-shell";
import { ParentCard, ParentPage } from "@/components/parent-ui";
import { ParentTestStart, ParentReport, reportStartProps } from "@/components/parent-assessment";
import { HomeNoChild, ParentHome } from "@/components/parent-home";
import { DeskButton } from "@/components/parent-desk-button";
import { ParentWorkbookAnswerKey } from "@/components/parent-workbook-answers";
import { workbookAnswerPages, type ParentWorkbookAnswers } from "@/lib/parent-workbook-answers";
import { sampleWorkbook } from "@/lib/workbook-sample";
import { storedQuestion } from "@/lib/workbook-content";
import { ParentWorkbooks } from "@/components/parent-workbooks";
import type { HistoryState } from "@/components/scan-history";
import { WorkbookDaysView } from "@/components/workbook-days";
import type { HistoryPage } from "@/lib/scan-history";
import { HISTORY_LABELS, type HistoryStatus } from "@/lib/scan-history-line";
import type { ScheduleRow } from "@/lib/parent-schedule";
import { bookDays, mainBook, type ReadySchedule } from "@/lib/workbook-days";
import { ParentProgress } from "@/components/parent-progress";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { ParentNotesList, ParentSessionView } from "@/components/parent-maya-notes";
import { AccountBilling } from "@/components/account-billing";
import { ParentAccountSettings } from "@/components/parent-account-settings";
import { CardNote, ParentPlanView } from "@/components/parent-plan-view";
import { FeedbackLayout } from "@/components/feedback-page";
import { CancelPlanView, PlanControlView, type PlanControlViewProps } from "@/components/account-plan";
import type { CardState } from "@/components/report-next";
import { AssessmentBookPicture } from "@/components/assessment-book-picture";
import { AssessmentStartView, type AssessmentStartProps } from "@/components/assessment-start";
import { AssessmentSummaryPage } from "@/components/assessment-summary";
import { PlacementReportCard } from "@/components/report-v2-card";
import { cardBookPicture, cardStartCopy, cardSummary, cardWaitlistCopy } from "@/lib/assessment-summary";
import { sampleReportCard } from "@/lib/sample-report-card";
import { ScanPages, type ScanListing } from "@/components/scan-pages";
import { ScanProblemExplanationView, type ExplanationState } from "@/components/scan-problem-explanation";
import { ScanMarkingResults } from "@/components/scan-marking-results";
import { SupportPage } from "@/components/support-page";
import type { StartState } from "@/lib/assessment";
import { SAMPLE_NOW, SAMPLE_PLANS, sampleChildren, type PreviewSelection } from "@/lib/admin-parent-dashboard";
import { parentPreviewDocument, type PreviewStyles } from "@/lib/admin-parent-preview-document";
import type { FamilyBilling } from "@/lib/billing";
import { familyZone, startWhen } from "@/lib/family-time";
import type { LearningRow } from "@/lib/learning-style";
import type { ParentNoteSession } from "@/lib/parent-maya-notes";
import type { ParentPlan } from "@/lib/parent-plan";
import type { ChildView, OverviewView, ProgressNumbers, SkillItemView, WorkbooksView } from "@/lib/parent-view";
import type { HelpMark } from "@/lib/needs-help";
import { skillSentence, type MistakeFact, type SkillGroup } from "@/lib/skill-sentences";
import { WORKBOOK_DAYS, type WeekDayState, type WeekProgress } from "@/lib/parent-week";
import { homeStory, type HomeStoryFacts } from "@/lib/home-highlights";
import { overviewDesk, tabLinks } from "@/lib/parent-shell";
import { cardStep } from "@/lib/report-view";
import { PLANS } from "@/lib/site";
import { sampleReportView } from "@/lib/sample-children";
import "@/ds/styles/base.css";
import "@/ds/styles/warm.css";
import "@/ds/styles/support.css";
import "./parent-progress.css";

const zone = familyZone({ timeZone: "America/Vancouver" });
const PREVIEW_REGION = { country: "CA", subdivision: "BC" } as const;
const PREVIEW_PARENT = { name: "Ana", email: "ana@example.com" };
const noAction = () => { throw new Error("Static preview cannot run an action"); };
// External (Next.js App Router): client components using router hooks throw during static markup rendering unless wrapped in AppRouterContext.
const staticRouter: AppRouterInstance = { bfcacheId: "static-parent-preview", back: noAction, forward: noAction, refresh: noAction, push: noAction, replace: noAction, prefetch: noAction };
const learning: LearningRow = { learning_styles: null, interests: null, learning_note: null, math_feeling: null, learning_goal: null, weekly_time: null };
const alerts = { password: false, pin: false, deskError: false, existing: false };
const chatUsage = { used: 12, left: 48, backAt: "12:00 a.m. on Friday, November 6", resetsAt: Date.parse("2026-11-06T07:00:00Z") };
let report: ReturnType<typeof sampleReportView> | undefined;
const baseReport = () => report ??= sampleReportView();

function sampleNote(child: ChildView, chat = false, missing = false): ParentNoteSession {
  return {
    child_id: child.id, call_id: "sample-session", channel: chat ? "chat" : "call", startedAt: "2026-11-04T19:00:00Z", call_ended_at: "2026-11-04T19:05:00Z",
    facts: { question: { source: "workbook", page: 4, number: 2, text: "24 + 18 = ?" }, finished: "with_help", reason: "solved", help: "hint", stuckOn: "adding the ones", paper: "child_confirmed", minutes: 5, safety: false },
    sentences: ["{child} worked on page 4, question 2.", "{child} finished with a hint about adding the ones."], warm: null,
    transcript: missing ? [] : [{ speaker: "child", text: "I need help with the ones.", second: 4 }, { speaker: "maya", text: "Add the ones first. What do you get?", second: 7 }],
  };
}

const lowerFirst = (name: string) => `${name.slice(0, 1).toLowerCase()}${name.slice(1)}`;

function sampleRow(code: string, name: string, group: SkillGroup, facts: { masteredOn?: string | null; startedOn?: string | null; marks?: HelpMark[]; mistakes?: MistakeFact[]; next?: boolean; reason?: "failed_review" | "needs_attention_on_test" | "in_workbook" | "secure_on_test" }): SkillItemView {
  const masteredOn = facts.masteredOn ?? null;
  const state = group === "mastered" ? "mastered" : group === "learning" ? "working_on" : "needs_review";
  const reason = facts.reason ?? (group === "mastered" ? "secure_on_test" : group === "learning" ? "in_workbook" : "needs_attention_on_test");
  const sentence = skillSentence({
    standard: code, group, state, reason, evidence: reason === "in_workbook" ? "workbook" : reason === "failed_review" ? "pages" : "test", evidenceAt: reason === "in_workbook" ? null : "2026-11-04T18:00:00Z",
    marks: facts.marks ?? [], mistakes: facts.mistakes ?? [], masteredOn, startedOn: facts.startedOn ?? null, inNextWorkbook: facts.next ?? false, now: SAMPLE_NOW, zone,
  });
  return { code, name, masteredOn, sentence: sentence?.text ?? null };
}
const sampleMark = (standard: string, right: boolean, at: string): HelpMark => ({ standard, right, review: false, at, blank: false });

function sampleSkillFacts(state: string): { skills: OverviewView["skills"]; newlyMastered: string[]; watch: string | null } {
  if (state === "no_skills" || state === "first_book_coming" || state === "first_scan") return { skills: null, newlyMastered: [], watch: null };
  const quiet = state === "nothing_to_say";
  const mastered = [
    { code: "2.4", name: "Multiplying by 10 and 100", masteredOn: quiet ? "Oct 28" : "today", thisWeek: !quiet },
    { code: "2.2", name: "Comparing numbers to 1 000", masteredOn: quiet ? "Oct 27" : "Wednesday", thisWeek: !quiet },
    { code: "2.1", name: "Even and odd", masteredOn: quiet ? "Oct 21" : "Oct 28", thisWeek: false },
  ];
  const next = state === "book_2_mailed" || state === "book_over";
  const needsHelp: SkillItemView[] = state === "empty" || quiet ? [] : [
    sampleRow("2.3", "Value of each digit in big numbers", "needs_help", { next, mistakes: [{ cause: "N2", at: "2026-11-03T18:00:00Z" }, { cause: "N2", at: "2026-11-04T18:00:00Z" }] }),
    sampleRow("2.7", "Subtracting across a zero", "needs_help", { next, mistakes: [{ cause: "O2", at: "2026-11-02T18:00:00Z" }, { cause: "O2", at: "2026-11-04T18:00:00Z" }] }),
  ];
  return {
    skills: {
      mastered: mastered.map(({ code, name, masteredOn }) => sampleRow(code, name, "mastered", { masteredOn })),
      learning: state === "empty" ? [] : [
        sampleRow("2.5", "Rounding to the nearest hundred", "learning", { marks: [sampleMark("2.5", false, "2026-11-02T18:00:00Z"), sampleMark("2.5", true, "2026-11-03T18:00:00Z"), sampleMark("2.5", true, "2026-11-04T18:00:00Z"), sampleMark("2.5", true, "2026-11-05T16:00:00Z")] }),
        sampleRow("2.6", "Number patterns", "learning", { startedOn: "Tuesday", marks: [sampleMark("2.6", true, "2026-11-03T18:00:00Z")] }),
      ],
      needsHelp,
    },
    newlyMastered: mastered.filter((m) => m.thisWeek).map((m) => lowerFirst(m.name)),
    watch: needsHelp.find((row) => row.code === "2.7")?.name ?? null,
  };
}

function sampleCircles(state: string, ended: boolean): readonly WeekDayState[] {
  if (state === "first_scan") return ["open", "open", "open", "today", "open"];
  if (state === "nothing_to_say") return ["today", "open", "open", "open", "open"];
  if (state === "behind") return ["done", "done", "open", "today", "open"];
  if (state === "book_over") return ["done", "done", "done", "done", "done"];
  return ["done", "done", "done", ended ? "open" : state === "today_done" ? "today_done" : "today", "open"];
}

const sampleTodayScanned = (state: string): number => state === "nothing_to_say" || state === "first_scan" || state === "day_not_started" ? 0 : state === "today_done" ? 8 : 6;

function sampleStory(child: ChildView, state: string) {
  const none: HomeStoryFacts = { name: child.firstName, week: null, scansThisWeek: 0, openDay: null, newlyMastered: [], repeatedMistake: null, streak: 0 };
  if (state === "first_book_coming" || state === "first_scan" || state === "book_over" || state === "no_skills") return homeStory(none);
  const ended = child.stage === "ended";
  const circles = sampleCircles(state, ended);
  const todayAt = circles.findIndex((c) => c === "today" || c === "today_done");
  const isDone = (c: WeekDayState) => c === "done" || c === "today_done";
  const missed = circles.flatMap((c, i) => (i < todayAt && !isDone(c) ? [i + 1] : []));
  const done = circles.filter(isDone).length;
  const week: WeekProgress | null = ended || todayAt < 0 ? null : { done, due: todayAt, missed, catchingUp: missed.length > 0 && (circles[todayAt] === "today_done" || isDone(circles[todayAt - 1] ?? "open")) };
  let streak = 0;
  if (week) for (let i = circles[todayAt] === "today_done" ? todayAt : todayAt - 1; i >= 0 && isDone(circles[i]); i--) streak++;
  const { newlyMastered, watch } = sampleSkillFacts(state);
  return homeStory({
    ...none, week, openDay: missed[0] ?? null, scansThisWeek: 8 * circles.filter((c) => c === "done").length + sampleTodayScanned(state), streak, newlyMastered,
    repeatedMistake: watch ? { name: lowerFirst(watch), days: 3 } : null,
  });
}

function overview(child: ChildView, state: string): OverviewView {
  const story = sampleStory(child, state);
  const preparing = state === "preparing" || state === "late";
  const empty = state === "first_book_coming";
  const first = state === "first_scan";
  const mailed = state === "book_2_mailed" || state === "book_over";
  const over = state === "book_over";
  const quiet = state === "nothing_to_say";
  const states = sampleCircles(state, child.readOnly);
  const day = quiet ? 1 : 4;
  const doneDays = over ? 9 : states.filter((state) => state === "done" || state === "today_done").length;
  const week: OverviewView["week"] = empty ? null : (["Mon", "Tue", "Wed", "Thu", "Fri"] as const).map((label, i) => ({ label, state: states[i] }));
  return { child, resultPreparing: preparing, resultLate: state === "late", week, onTheWay: mailed ? 2 : null,
    workbook: empty ? null : {
      number: mailed || quiet ? 1 : 3,
      doneDays,
      totalDays: WORKBOOK_DAYS,
      today: over || child.readOnly ? null : { day, label: "Today", title: SAMPLE_TOPICS[day - 1] },
    },
    scanPrompt: first ? { day: 1, pages: 8 } : null, skills: sampleSkillFacts(state).skills, weekLine: story.line, highlights: story.highlights, summaryMonth: child.stage === "active" || child.stage === "ended" ? "2026-10" : null,
    masteredThisWeek: sampleSkillFacts(state).newlyMastered.length,
    next: empty ? { kind: "none" } : child.readOnly ? null : state === "late" ? { kind: "past_estimate" } : { kind: "range", earliest: "2026-11-26", latest: "2026-12-01" } };
}

function sampleProgress(state: string): ProgressNumbers {
  const week = state !== "long";
  const point = (label: string, value: number) => ({ label, value });
  const weeks = week ? [point("Nov 2", 0), point("Nov 9", 6)] : [point("Oct 5", 0), point("Oct 12", 1), point("Oct 19", 2), point("Oct 26", 4), point("Nov 2", 5), point("Nov 9", 6)];
  const months = week ? [point("Oct", 0), point("Nov", 6)] : [point("Jun", 0), point("Jul", 1), point("Aug", 2), point("Sep", 4), point("Oct", 5), point("Nov", 6)];
  const summary = (period: "week" | "month" | "all", since: string, points: typeof weeks) => ({ period, since, gain: period === "week" ? 3 : 6, movedUp: period === "week" ? 4 : 9, points });
  return { summary: { mastered: 6, needsHelp: 2, week: summary("week", "2026-11-09", weeks), month: summary("month", "2026-11-01", months), all: summary("all", "2026-11-07", months) },
    weekDaysDone: 3, bookDaysDone: 4, workbookNumber: 3, startedOn: "Nov 7", monthName: "November",
    topics: [{ name: "Number and operations", word: "Getting there", share: 0.4 }, { name: "Fractions and decimals", word: "Strong", share: 1 }, { name: "Patterns and algebra", word: "Needs help", share: 0 }, { name: "Shapes, measurement and data", word: "Getting there", share: 0.5 }], skills: sampleSkillFacts("active").skills! };
}

const SAMPLE_TODAY = "2026-11-04";
const SAMPLE_TOPICS = ["Hundreds, tens and ones", "Comparing numbers", "Adding with regrouping", "Subtracting across a zero", "Review", "Rounding", "Word problems", "Patterns", "Even and odd", "Review"];

function workbooks(child: ChildView, state: string): WorkbooksView {
  const mailed = state === "mail" || state === "hand";
  const deliveredOn = (number: number) => number === 3 ? "2026-11-01" : number === 2 ? "2026-10-18" : "2026-10-04";
  return { child, today: state === "not_started" ? "2026-11-02" : SAMPLE_TODAY, current: state === "first_book_coming" ? null : { id: "sample-book-3", number: 3, shippedOn: "2026-10-28", deliveredOn: mailed ? null : "2026-11-01", delivery: state === "hand" ? { method: "hand" } : { method: "mail", carrier: "Canada Post", trackingNumber: "SAMPLE 000 000", trackingUrl: "https://example.invalid/track" } },
    next: child.readOnly || state === "first_book_coming" ? { kind: "none" } : state === "late" ? { kind: "past_estimate" } : { kind: "range", earliest: state === "paused" ? "2026-12-10" : "2026-11-26", latest: state === "paused" ? "2026-12-15" : "2026-12-01" },
    books: state === "first_book_coming" ? [] : [3, 2, 1].map(number => ({ id: `sample-book-${number}`, number, shippedOn: "2026-10-28", deliveredOn: number === 3 && mailed ? null : deliveredOn(number) })), homeScan: null };
}

function samplePlan(book: { id: string; number: number }, child: ChildView, state: string): ReadySchedule {
  const all = ["all_scanned", "ended", "mail", "hand"].includes(state);
  const scan = (day: number, first: number): ScheduleRow["scan"] => {
    if (all || (state !== "not_started" && day <= 2)) return { kind: "known", accepted: 8, required: 8, missing: [] };
    if (state === "partial_day" && day === 3) return { kind: "known", accepted: 3, required: 8, missing: Array.from({ length: 5 }, (_, k) => first + 3 + k) };
    return { kind: "unknown" };
  };
  return { kind: "ready", child: { id: child.id, parentId: "sample-parent", firstName: child.firstName }, book, dailyTime: "about 19 minutes", minutes: { min: 19, max: 19 }, scansUnknown: state === "scans_unknown",
    rows: SAMPLE_TOPICS.map((topic, i): ScheduleRow => {
      const first = 3 + i * 8;
      return { day: i + 1, topic, second: "", pages: [first, first + 7], requiredMinutes: 19, extra: false, requiredPages: Array.from({ length: 8 }, (_, k) => first + k), scan: scan(i + 1, first), marks: { kind: "none", marked: 0, total: 8 } };
    }) };
}

function workbookHistory(child: ChildView, state: string): { state: HistoryState; pages: HistoryPage[] } {
  const status: HistoryState = state === "history_loading" ? "loading" : state === "history_error" ? "failed" : state === "history_unavailable" ? "unavailable" : "ready";
  const states: HistoryStatus[] = state === "history_empty" || state === "first_book_coming" || !state.startsWith("history_") ? []
    : state === "history_review" ? ["review"] : state === "history_pending" ? ["pending"] : state === "history_failed" ? ["failed"]
      : state === "history_expired" || state === "history_missing_photo" ? ["ready"] : ["ready", "review", "pending", "failed", "blank", "unscored", "never-scanned"];
  const pages: HistoryPage[] = states.map((pageStatus, index) => ({
    id: `${child.id}-page-${index}`, childId: child.id, childName: child.firstName, workbookId: "sample-book-3",
    book: 3, revision: "synthetic-frozen", day: "Day 1", pageNumber: index + 3,
    status: pageStatus, label: HISTORY_LABELS[pageStatus], photo: pageStatus === "never-scanned" || state === "history_missing_photo" ? null : `${child.id}-photo-${index}`,
    photoAvailable: state !== "history_expired", failedJob: pageStatus === "failed",
    counts: { scored: pageStatus === "ready" ? 3 : pageStatus === "blank" ? 1 : 0, unscored: pageStatus === "unscored" ? 1 : 0, teamChecks: pageStatus === "review" ? 1 : 0, pending: pageStatus === "pending" ? 1 : 0 },
    right: pageStatus === "ready" ? 2 : 0, wrong: pageStatus === "ready" ? 1 : 0, blank: pageStatus === "blank" ? 1 : 0,
  }));
  return { state: status, pages };
}

function workbooksPage(child: ChildView, state: string) {
  const view = workbooks(child, state);
  const main = mainBook(view.books);
  const days = main ? bookDays(samplePlan(main, child, state), main.deliveredOn ? { start: main.deliveredOn, today: view.today, ended: child.readOnly } : null) : null;
  const history = workbookHistory(child, state);
  const list = days && main && <WorkbookDaysView book={main.id} weeks={days.weeks} openDay={state.startsWith("history_") ? 1 : null} checking={history.pages.filter(p => p.status === "review").length} state={history.state} pages={history.pages.map(p => ({ ...p, workbookId: main.id }))} />;
  return <ParentWorkbooks view={view} days={days} list={list} scanOpen />;
}

function answerKey(child: ChildView, state: string): ParentWorkbookAnswers {
  const draft = sampleWorkbook({ workbookId: "sample-book", childId: child.id, parentId: "sample-parent", qrTokens: ["sample-page-token-0001", "sample-page-token-0002", "sample-page-token-0003"] });
  const pages = workbookAnswerPages({ id: draft.id, pages: draft.pages.map(page => ({ ...page, printContract: null,
    questions: page.questions.map(q => storedQuestion({ number: q.number, box: q.box, schemaVersion: 2, package: q.package }, { source: "workbook", workbookId: draft.id, page: page.number, question: q.number })) })) }) ?? [];
  if (state === "empty") return { childId: child.id, childName: child.firstName, workbookId: draft.id, number: 1, pages: [] };
  if (state === "mixed" && pages[0]) pages[0].questions = [
    { number: 1, kind: "fixed", answers: [{ part: 1, value: "+", alternatives: [] }, { part: 2, value: "425", alternatives: [] }], hasOpenWork: true },
    { number: 2, kind: "example", answers: [{ part: 1, value: "3", alternatives: [] }, { part: 2, value: "9", alternatives: [] }], hasOpenWork: false },
    { number: 3, kind: "open", answers: [], hasOpenWork: true },
    { number: 4, kind: "unavailable", answers: [], hasOpenWork: false },
  ];
  return { childId: child.id, childName: child.firstName, workbookId: draft.id, number: 1, pages };
}

function billing(kids: ChildView[], state: string): FamilyBilling {
  if (state === "unavailable") return { state: "unavailable" };
  return { state: "loaded", plans: state === "empty" ? [] : kids.map(child => ({ childId: child.id, firstName: child.firstName, cardId: `sample-card-${child.id}`, plan: SAMPLE_PLANS.paying })),
    invoices: state === "invoices_unavailable" ? { state: "unavailable" } : { state: "loaded", invoices: state === "empty" ? [] : kids.flatMap(child => (["paid", "no_charge", "due"] as const).map((status, i) => ({ id: `sample-invoice-${child.id}-${i}`, childId: child.id, childName: child.firstName, at: "2026-11-01T20:00:00Z", cents: i === 1 ? 0 : 9900, currency: "cad", status, receiptUrl: "https://example.invalid/receipt" }))) } };
}

function planControl(name: string, state: string, cardId: string) {
  const restart = state.startsWith("restart");
  const pending = state.endsWith("pending");
  const preview = state === "pause_review" || state === "pause_late";
  const props: PlanControlViewProps = { name, mode: restart ? "restart" : "pause", pending, open: true, busy: false, weeks: 2,
    preview: preview ? { token: "sample-token", weeks: 2, remaining: 6, year: 2026, late: state === "pause_late", targetNumber: 5, charge: "December 10, 2026", earliest: state === "pause_late" ? null : "December 10", latest: state === "pause_late" ? null : "December 15" } : null,
    restart: state === "restart_review" ? { price: PLANS.one.price, token: "sample-token", notice: { id: "sample-notice", version: MAYA_NOTICE_VERSION } } : null,
    error: pending ? "We cannot confirm this change yet. Check again before you make another change or delete the account." : state === "restart_declined" ? "Your payment did not go through. Please update your card. Then return here to restart the plan." : null,
    done: state === "pause_saved" ? "pause" : state === "restart_started" ? "restart" : null, onOpen: noAction, setWeeks: noAction, setPreview: noAction, send: noAction, close: noAction, cardId };
  return <PlanControlView {...props} />;
}

function scanListing(state: string): ScanListing | null {
  if (state === "loading" || state === "unavailable") return null;
  return { checks: true, marking: true, pages: [{ id: "sample-page", workbookId: "sample-book", book: 3, pageNumber: 4, day: "Day 1", pageOfDay: 1, pagesInDay: 2, name: "Warm-up" }],
    photos: state === "empty" ? [] : [{ id: "sample-photo", pageId: "sample-page", workbookId: "sample-book", book: 3, pageNumber: 4, state: "saved", check: state === "refused" ? "refused" : "ready", reason: state === "refused" ? "marks-missing" : null, sentAt: state === "sent" ? "2026-11-05T20:00:00Z" : null, createdAt: "2026-11-05T19:00:00Z" }] };
}

function scanResult(state: string): Parameters<typeof ScanMarkingResults>[0]["result"] {
  const pending = state === "pending" || state === "budget";
  const uncertain = state === "uncertain";
  const unscored = state === "unscored";
  return { photoAvailable: state !== "expired", budgetHeld: state === "budget", solutionsAvailable: !pending && !uncertain && !unscored,
    completion: { total: pending ? 0 : 1, status: pending ? "no-items" : uncertain ? "incomplete" : "complete", finished: pending || uncertain ? 0 : 1, items: pending ? [] : [{ itemId: "sample-question", number: 1, progress: uncertain ? "pending" : "finished" }] },
    counts: { scored: pending || uncertain || unscored ? 0 : 1, unscored: unscored ? 1 : 0, teamChecks: uncertain ? 1 : 0, pending: pending ? 1 : 0 },
    items: pending ? [] : [{ number: 1, itemId: "sample-question", version: 1, state: uncertain ? "pending" : unscored ? "unscored" : "scored", result: uncertain || unscored ? null : state.startsWith("explain_") ? "wrong" : "right", readAnswerText: uncertain ? "4?" : state.startsWith("explain_") ? "41" : "42",
      canChange: !unscored && !uncertain, actor: "system", at: "2026-11-05T20:00:00Z", evidencePhoto: "sample-photo", photoAvailable: state !== "expired",
      label: uncertain ? "Our team is checking this answer." : unscored ? "Not scored" : state.startsWith("explain_") ? "Wrong" : "Right" }] };
}

const BILLING_SCENARIOS: readonly string[] = ["loading", "unavailable", "invoices_unavailable", "updated", "unchanged", "unconfirmed", "failed"];
const billingScenario = (selection: PreviewSelection) => selection.view === "account" && BILLING_SCENARIOS.includes(selection.scenario);

function accountBilling(state: string, kids: ChildView[]) {
  return <ParentPlanView zone={zone} controls plans={kids.map(k => ({ cardId: `sample-card-${k.id}`, childName: k.firstName, plan: SAMPLE_PLANS.paying }))}
    notice={<CardNote card={state} retryCard={state === "unconfirmed" ? "/api/account/card-update/return?session_id=cs_test_sample" : null} />}
    billing={state === "loading" ? <p role="status">Loading billing...</p> : <AccountBilling billing={billing(kids, state)} zone={zone} />} />;
}

function previewContent(selection: PreviewSelection, child: ChildView | undefined, kids: ChildView[]) {
  const state = selection.scenario;
  if (!child && selection.view === "account") return billingScenario(selection) ? accountBilling(state, []) : <ParentAccountSettings kids={[]} region={PREVIEW_REGION} snapshot="preview" email={PREVIEW_PARENT.email} />;
  if (!child && selection.view === "plan") return <ParentPlanView plans={[]} zone={zone} controls billing={<AccountBilling billing={billing([], "empty")} zone={zone} />} />;
  if (!child && selection.view === "scan") return <ParentPage title="Scan pages" className="pd-scan"><ScanPages childrenList={[]} parent="sample-parent" noticeAcknowledged initial={{ listing: scanListing("empty") }} /></ParentPage>;
  if (selection.view === "feedback") {
    if (state === "admin_rows") return <div className="look-root adm-root" data-look="warm"><AdminPage title="Feedback"><AdminFeedbackList product={null} rows={[
      { id: "sample-1", parent_id: "sample-parent-1", child_id: null, product: "workbook", text: "The space for the written answer was helpful.\nCould you add more room for working?", source: "/account/workbooks", created_at: "2026-11-05T19:00:00Z", status: "new" },
      { id: "sample-2", parent_id: "sample-parent-2", child_id: null, product: "parent_dashboard", text: "I found the report quickly on my phone.", source: "/account", created_at: "2026-11-05T18:00:00Z", status: "read" },
    ]} /></AdminPage></div>;
    const error = Object.hasOwn(FEEDBACK_MESSAGES, state) ? state as FeedbackError : null;
    return <FeedbackLayout>
      <FeedbackFormView product={state === "form" || state === "no_product" || state.startsWith("stage_") ? "" : "workbook"} text={state === "too_long" ? "Thank you for the workbook. ".repeat(193) : state === "unavailable" || state === "no_product" ? "Could you add more room for working?" : ""}
        busy={false} result={state === "sent" ? { ok: true } : error ? { ok: false, error } : null} />
    </FeedbackLayout>;
  }
  if (!child && selection.view === "overview") return <HomeNoChild now={SAMPLE_NOW} zone={zone} parentName={PREVIEW_PARENT.name} />;
  if (!child) return <SupportPage label="Your account" title="Your account"><p className="lead">Add a child on the <Link href="/account/settings">Account</Link> page to start.</p></SupportPage>;
  switch (selection.view) {
    case "assessment": {
      const start: StartState = state === "test_running" ? { kind: "resume", attemptId: "sample-test", resumeUntil: SAMPLE_NOW + 3600000 }
        : state === "finish" ? { kind: "finish", attemptId: "sample-test" } : state === "expired" ? { kind: "expired", attemptId: "sample-test" }
          : state === "report_pending" || state === "wait" ? { kind: "wait", completedAt: SAMPLE_NOW - 86400000, opensAt: SAMPLE_NOW + 29 * 86400000 } : { kind: "start", retake: false };
      return <ParentTestStart childId={child.id} name={child.firstName} state={start} when={startWhen(start, zone)} report={state === "wait" ? "/account/report/sample-report" : undefined} phone={selection.size === "phone"} sent={false} parentEmail="parent@example.invalid" alerts={alerts} learning={null} />;
    }
    case "report": {
      const base = baseReport();
      const view = { ...base, planOffer: { monthly: PLANS.one.price, window: "none" as const }, id: "sample-report", childName: child.firstName, province: child.stage === "report_ready_waitlist" ? "ON" as const : "BC" as const,
        completedAt: "2026-11-04T20:00:00Z", timeZone: zone, findings: child.stage === "report_ready_waitlist" ? null : base.findings, model: { ...base.model, ...(state === "unreliable" || state === "quick" ? { reliability: { veryFast: 18, answers: 20 } } : {}), callToAction: child.stage === "report_ready_waitlist" ? "waitlist" as const : "card" as const } };
      const start = { saved: state === "saved" ? "one" as const : null, joined: state === "joined", cancelled: state === "cancelled" };
      const card: CardState = ["checking", "unknown", "error", "later", "saved"].includes(state) ? state as CardState : "choose";
      const next = { src: "account" as const, asked: false, start };
      const flow = {
        card, wait: state === "joined" || state === "new_joined" ? "joined" as const : state === "waitlist_error" ? "error" as const : "join" as const,
        busy: state === "busy_card" ? "one" as const : state === "busy_waitlist" ? "waitlist" as const : null,
        announce: "", panel: null, setPanel: noAction, choose: noAction, join: noAction, checkAgain: noAction,
      };
      if (state.startsWith("new_")) {
        const paying = state === "new_choose";
        const sample = sampleReportCard(child.firstName, paying ? "plan" : "waitlist");
        const waitlist = { reportId: view.id, childName: child.firstName, province: view.province, src: next.src, joined: false };
        if (state === "new_full") {
          return <ParentPage title="Full report" parent={{ label: "Assessment", href: "/account/report/sample-report" }} className="prp"><div className="pd-legacy support-page prp-report"><PlacementReportCard view={sample} waitlist={waitlist} /></div></ParentPage>;
        }
        const props: AssessmentStartProps = {
          ...waitlist, kind: paying ? "card" : "waitlist", asked: false, start, callHref: sample.next.call?.href ?? null,
          plan: paying ? cardStep(child.firstName, view.planOffer).plans[0] : null,
          copy: paying ? cardStartCopy(sample, child.firstName, view.planOffer) : cardWaitlistCopy(sample, child.firstName),
          picture: <AssessmentBookPicture {...cardBookPicture(sample, child.firstName)} />,
        };
        return <AssessmentSummaryPage summary={cardSummary({ card: sample, childName: child.firstName, earlySign: null, questions: "24 questions answered · about 18 min", date: "November 4, 2026" })}
          fullHref="/account/report/sample-report?view=full" start={<AssessmentStartView {...props} {...flow} />} />;
      }
      return <ParentReport view={view} child={child} next={next} newTest={state === "unreliable" || state === "quick" ? { state: { kind: "open" }, href: `/account/start/${child.id}`, label: "Start a new test" } : null} learning={null} alerts={alerts} tracked={false} src="account"
        full={state === "full"} start={<AssessmentStartView {...reportStartProps(view, next)} {...flow} />} />;
    }
    case "overview": {
      const pinSet = state !== "no_pin";
      return <ParentHome overview={overview(child, state)} parentName={PREVIEW_PARENT.name} now={SAMPLE_NOW} zone={zone} pinSet={pinSet} learning={null}
        desk={overviewDesk("/account", child) ? <DeskButton child={child} pinSet={pinSet} /> : null} />;
    }
    case "workbook_answers": return <ParentWorkbookAnswerKey answerKey={answerKey(child, state)} />;
    case "workbooks": return workbooksPage(child, state);
    case "progress": return <ParentProgress child={child} progress={state === "empty" || state === "unavailable" ? null : sampleProgress(state)} unavailable={state === "unavailable"} />;
    case "maya": {
      const note = sampleNote(child, state === "chat", state === "missing");
      if (["session", "chat", "missing"].includes(state)) return <ParentSessionView note={note} name={child.firstName} zone={zone} parent={{ label: "Maya notes", href: `/account/notes/${child.id}` }} />;
      return <ParentNotesList title="Maya notes" name={child.firstName} notes={state === "empty" ? [] : [note, sampleNote(child, true)]} zone={zone}
        chat={child.stage !== "ended" && state !== "closed" ? state === "used" ? { ...chatUsage, used: 60, left: 0 } : chatUsage : null} empty="There are no notes from Maya yet." />;
    }
    case "account": return billingScenario(selection) ? accountBilling(state, kids)
      : <ParentAccountSettings region={PREVIEW_REGION} snapshot="preview" email={PREVIEW_PARENT.email} kids={kids.map(k => ({ id: k.id, first_name: k.firstName, grade: k.schoolGrade, province: "BC", ...PREVIEW_REGION, ...learning }))} />;
    case "plan": {
      const control = state.startsWith("pause") && state !== "paused" || state.startsWith("restart");
      const plan: ParentPlan = Object.hasOwn(SAMPLE_PLANS, state) ? SAMPLE_PLANS[state as keyof typeof SAMPLE_PLANS] : state.startsWith("restart") ? SAMPLE_PLANS.ended : SAMPLE_PLANS.paying;
      return <ParentPlanView zone={zone} controls plans={state === "unavailable" ? null : state === "none" ? [] : kids.map(k => ({ cardId: `sample-card-${k.id}`, childName: k.firstName, plan }))} control={control ? row => planControl(row.childName, state, row.cardId) : undefined}
        billing={<AccountBilling billing={billing(kids, state === "none" ? "empty" : "loaded")} zone={zone} />}
        cancellation={state.startsWith("cancel_") ? row => <CancelPlanView name={row.childName} consequence="The plan ends on November 26, 2026. We will not charge your card again." asking busy={false} failed={state === "cancel_pending"} cancel={noAction} keep={noAction} ask={noAction} /> : undefined} />;
    }
    case "scan": return <ParentPage title="Scan pages" className="pd-scan"><ScanPages childrenList={[child, ...kids.filter(k => k.id !== child.id)].map(k => ({ id: k.id, first_name: k.firstName }))} parent="sample-parent" noticeAcknowledged mode={selection.size === "desktop" ? "desktop" : "phone"} initial={{ listing: scanListing(state), loadFailed: state === "unavailable" }} /></ParentPage>;
    case "scan_results": return <ParentPage title="Page results" parent={{ label: "Scan pages", href: "/account/scan" }}><ParentCard title="Answers" labelledBy="spr-answers-h"><div className="scan-pages"><ScanMarkingResults result={scanResult(state)} showHeading={false} itemExplanation={state.startsWith("explain_") ? item => <ScanProblemExplanationView number={item.number} state={state.slice(8) as ExplanationState} result={state === "explain_ready" ? { status: "ready", context: "synthetic", correctAnswer: "42", explanation: { steps: ["Add the ones: 4 plus 8 is 12. Write 2 and carry 1 ten.", "Add the tens and the carried ten: 2 plus 1 plus 1 is 4."], say: "Let us add one column at a time." } } : undefined} /> : undefined} /></div></ParentCard></ParentPage>;
  }
}

export function renderParentPreview(selection: PreviewSelection, styles: PreviewStyles): string {
  const kids = sampleChildren(selection);
  const child = kids[selection.child === "second" ? 1 : 0];
  const tab = selection.view === "report" ? "assessment" : selection.view === "scan" || selection.view === "scan_results" ? "scan_pages" : selection.view === "account" ? (billingScenario(selection) ? "plan" : "settings") : selection.view === "workbook_answers" ? "workbooks" : selection.view;
  const pathname = selection.view === "feedback" ? "/account/feedback" : tabLinks(child).find(l => l.tab === tab)?.href.split("?")[0] ?? "/account/settings";
  const content = previewContent(selection, child, kids);
  const isAdminFeedback = selection.view === "feedback" && selection.scenario === "admin_rows";
  const markup = renderToStaticMarkup(<AppRouterContext.Provider value={staticRouter}><PathnameContext.Provider value={pathname}><SearchParamsContext.Provider value={new URLSearchParams(child ? { child: child.id } : {})}>
    {isAdminFeedback ? content : <ParentShell kids={kids} remembered={child?.id ?? null} pinSet={selection.scenario !== "no_pin"} timeZoneSaved parent={PREVIEW_PARENT}>{content}</ParentShell>}
  </SearchParamsContext.Provider></PathnameContext.Provider></AppRouterContext.Provider>);
  return parentPreviewDocument(markup, styles);
}
