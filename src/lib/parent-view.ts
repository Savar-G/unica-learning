import "server-only";
import { resultLate } from "@/lib/report-late";
import {
  BC_SKILL_MAP, REPORTED_STRAND_NAMES, areaLevels, skillStates, storedLevelCertainty,
  type AreaAnswer, type AreaLabel, type Attempt, type Grade, type Level, type ReportModel, type ReportedStrand, type SkillMark, type SkillTestResult, type StandardSkillState,
} from "@/lib/assessment";
import type { StageView, TabSwitches } from "@/lib/child-stage";
import { readFamily } from "@/lib/parent-view-family";
import { addDays, addMonths, childRegionFallback, familyZone, formatCalendarDate, localDateTime, localDay, localMonth, weekStartFor, type FamilyZone } from "@/lib/family-time";
import { homeStory } from "@/lib/home-highlights";
import { capitalName, plainSkillName } from "@/lib/skill-name";
import type { LearningRow } from "@/lib/learning-style";
import { firstDeliveryMonth, offeredSummaryMonth } from "@/lib/monthly-summary-offer";
import { STRUGGLING_WINDOW_DAYS, needsHelpStandards, repeatedMistakes, type HelpMark } from "@/lib/needs-help";
import { firstAnswerAt, skillSentence, type MistakeFact } from "@/lib/skill-sentences";
import { nextBook, type NextBook } from "@/lib/next-book";
import type { ParentPlan } from "@/lib/parent-plan";
import type { CurriculumId } from "@/lib/signup";
import { planDayTopic } from "@/lib/workbook-days";
import { WORKBOOK_DAYS, bookToday, dayNumber, doneStreak, earliestOpenDay, weekCircles, workbookWeek, type BookToday, type WeekDay } from "@/lib/parent-week";
import { firstBatchAt, masteredSince, progressSummary, type ProgressSummary, type StateChange } from "@/lib/progress-series";
import { skillMapView, topicBars, type TopicBarView } from "@/lib/skill-map-view";
import { confirmedWorkbookDelivery } from "@/lib/workbook-delivery-access";
import { workbookDelivery } from "@/lib/workbook-email";
import { bookLevelLabel, type CurrentWorkbookView, type ShippedBookView, type ShippedWorkbook, type WorkbookDeliveryView } from "@/lib/parent-workbook-view";
export type { CurrentWorkbookView, ShippedBookView, ShippedWorkbook, WorkbookDeliveryView } from "@/lib/parent-workbook-view";

export interface ChildRecord {
  id: string;
  firstName: string;
  grade: Grade;
  province: string | null;
  country?: string | null; subdivision?: string | null;
}
export type TestRecord = Attempt & { childId: string };
export interface ReportRecord {
  id: string;
  childId: string;
  assessmentId: string;
  curriculum: CurriculumId;
}
export interface DeliveryRecord {
  childId: string;
  workbookId: string;
  deliveredAt: string;
}
export interface DeliveryCorrectionRecord {
  workbookId: string;
  deliveredAt: string;
  auditId: number;
}
export interface DispatchRecord {
  childId: string;
  number: number;
  delivery: unknown;
}
export interface PlanRecord {
  childId: string;
  kind: ParentPlan["kind"];
}

export interface OverviewProgress {
  marks: AreaAnswer[];
  skillMarks: SkillMark[];
  helpMarks: HelpMark[];
}

export interface ParentViewReader {
  children(): Promise<ChildRecord[]>;
  tests(): Promise<TestRecord[]>;
  reports(): Promise<ReportRecord[]>;
  cardsSaved(): Promise<{ childId: string }[]>;
  deliveries(): Promise<DeliveryRecord[]>;
  deliveryCorrections(): Promise<DeliveryCorrectionRecord[]>;
  sheetProgress?: (child: string) => Promise<ParentSheetProgress | null>;
  shippedWorkbooks(): Promise<ShippedWorkbook[]>;
  dispatches(): Promise<DispatchRecord[]>;
  pauseWeeks?(childId: string, number: number): Promise<number>;
  plans(): Promise<PlanRecord[]>;
  switches(): Promise<TabSwitches & { scanPlanChildren?: ReadonlySet<string>; mayaPlanChildren?: ReadonlySet<string> }>;
  family(): Promise<{ timeZone: string | null; postal: string | null }>;
  workingLevel(test: Pick<TestRecord, "id" | "childId">): Promise<Level | null>;
  testResult(assessmentId: string): Promise<TestResultRecord | null>;
  savedScans(): Promise<SavedScanRecord[]>;
  workbookPages(workbookId: string): Promise<WorkbookPageRecord[]>;
  learningCards(): Promise<LearningCardRecord[]>;
  pinSet(): Promise<boolean | null>;
  mayaCalls(childId: string, from: number, to: number): Promise<number>;
  skillTests(childId: string): Promise<SkillTestResult[]>;
  overviewProgress(childId: string): Promise<OverviewProgress | null>;
  workbookStandards(workbookId: string): Promise<string[]>;
  planTopics(childId: string, workbookId: string): Promise<{ day: number; topic: string }[] | null>;
  skillHistory(childId: string): Promise<StateChange[]>;
  recentMistakes(childId: string, since: number): Promise<MistakeRecord[]>;
}

export interface MistakeRecord extends MistakeFact {
  standard: string;
}

export interface TestResultRecord {
  level: ReportModel["level"];
  answers: AreaAnswer[] | null;
  unreliable: boolean;
}
export interface SavedScanRecord {
  workbookId: string;
  pageId: string;
  expiresAt: string;
  takenAt: string;
}
export interface WorkbookPageRecord {
  id: string;
  dayLabel: string | null;
}
export type LearningCardRecord = { childId: string } & LearningRow;

export interface ChildView extends StageView {
  id: string;
  firstName: string;
  schoolGrade: Grade;
  region?: string;
  currentWorkbook: { number: number } | null;
  reportIds: string[];
  attemptIds?: string[];
  finishedTests: { reportId: string; finishedAt: number }[];
}

export async function listChildren(reader: ParentViewReader, now: number): Promise<ChildView[]> {
  return (await readFamily(reader, now)).views;
}

export async function readChild(reader: ParentViewReader, childId: string, now: number): Promise<ChildView | null> {
  return (await listChildren(reader, now)).find((c) => c.id === childId) ?? null;
}

export interface WorkbooksView {
  child: ChildView;
  today: string;
  current: CurrentWorkbookView | null;
  next: NextBook;
  books: ShippedBookView[];
  homeScan: { bookId: string; scanned: number; total: number } | null;
}

function deliveryView(value: unknown): WorkbookDeliveryView | null {
  const d = workbookDelivery(value);
  if (!d) return null;
  return d.method === "hand" ? { method: "hand" } : { method: "mail", carrier: d.carrier, trackingNumber: d.trackingNumber, trackingUrl: d.trackingUrl || null };
}

export async function readWorkbooks(reader: ParentViewReader, childId: string, now: number): Promise<WorkbooksView | null> {
  const [{ views, children, workbooks, deliveries }, family, corrections, dispatches] = await Promise.all([
    readFamily(reader, now), reader.family(), reader.deliveryCorrections(), reader.dispatches(),
  ]);
  const child = views.find((c) => c.id === childId);
  if (!child || !child.tabs.includes("workbooks")) return null;
  const zone = familyZone({ timeZone: family.timeZone, postal: family.postal, ...childRegionFallback(children[0]) });
  const day = (at: string | null) => (at === null ? null : localDay(at, zone));
  const books = workbooks.filter((w) => w.childId === child.id).sort((a, b) => b.number - a.number);
  const newest = books[0] ?? null;
  let current: CurrentWorkbookView | null = null;
  if (newest) {
    const deliveredAt = confirmedWorkbookDelivery(deliveries, corrections, child.id, newest.id, now);
    const dispatch = dispatches.find((d) => d.childId === child.id && d.number === newest.number);
    current = {
      id: newest.id,
      number: newest.number,
      shippedOn: day(newest.shippedAt),
      deliveredOn: day(deliveredAt),
      delivery: dispatch ? deliveryView(dispatch.delivery) : null,
    };
  }
  const pausedWeeks = newest && reader.pauseWeeks ? await reader.pauseWeeks(child.id, newest.number + 1) : 0;
  const next: NextBook = current && current.shippedOn === null && !child.readOnly
    ? { kind: "none" }
    : nextBook({ shippedOn: current?.shippedOn ?? null, deliveredOn: current?.deliveredOn ?? null, today: localDay(now, zone), ended: child.readOnly, pausedWeeks });
  const shown = books.map((w) => ({
    id: w.id, number: w.number, levelLabel: bookLevelLabel(w), historyLevelLabel: bookLevelLabel(w, true), shippedOn: day(w.shippedAt),
    deliveredOn: day(confirmedWorkbookDelivery(deliveries, corrections, child.id, w.id, now)),
  }));
  const home = shown.find((b) => b.deliveredOn !== null);
  let homeScan: WorkbooksView["homeScan"] = null;
  if (home) {
    try {
      const [pages, scans] = await Promise.all([reader.workbookPages(home.id), reader.savedScans()]);
      const saved = new Set(scans.filter((s) => s.workbookId === home.id && Date.parse(s.expiresAt) > now).map((s) => s.pageId));
      const day = pages.filter((p) => dayNumber(p.dayLabel) !== null);
      homeScan = { bookId: home.id, scanned: day.filter((p) => saved.has(p.id)).length, total: day.length };
    } catch { homeScan = null; }
  }
  return { child, today: localDay(now, zone), current, next, books: shown, homeScan };
}

export interface AreaBarView {
  area: ReportedStrand;
  name: string;
  level: Level;
  label: AreaLabel;
  earlySign: boolean;
}

export interface LevelTileView {
  working: Level;
  earlySign: boolean;
  testedOn: string;
  unreliable: boolean;
}

export type ActionItem = "start_test" | "continue_test" | "payment_failed" | "no_pin" | "learning_card_empty";

export interface SkillItemView {
  code: string;
  name: string;
  masteredOn: string | null;
  sentence: string | null;
}

export interface HomeSkillsView {
  mastered: SkillItemView[];
  learning: SkillItemView[];
  needsHelp: SkillItemView[];
}

export interface WorkbookCardView {
  levelLabel?: string;
  number: number;
  doneDays: number;
  totalDays: number;
  today: (BookToday & { title: string | null }) | null;
}

export interface OverviewView {
  child: ChildView;
  resultPreparing: boolean;
  resultLate: boolean;
  week: WeekDay[] | null;
  workbook: WorkbookCardView | null;
  onTheWay: number | null;
  scanPrompt: { day: number; pages: number } | null;
  skills: HomeSkillsView | null;
  weekLine: { lead: string; text: string } | null;
  highlights: string[];
  summaryMonth: string | null;
  masteredThisWeek: number;
  next: NextBook | null;
}

interface BookDays {
  levelLabel?: string;
  id: string;
  number: number;
  start: string;
  pages: Map<number, string[]>;
  saved: ReadonlySet<string>;
  doneDays: ReadonlySet<number>;
}

async function readBookDays(
  reader: ParentViewReader, child: ChildView, now: number, zone: FamilyZone,
  { workbooks, deliveries, corrections, scans }: { workbooks: readonly ShippedWorkbook[]; deliveries: readonly DeliveryRecord[]; corrections: readonly DeliveryCorrectionRecord[]; scans: readonly SavedScanRecord[] },
): Promise<BookDays | null> {
  let book: ShippedWorkbook | undefined, deliveredAt: string | null = null;
  for (const w of workbooks.filter((w) => w.childId === child.id).sort((a, b) => b.number - a.number)) {
    deliveredAt = confirmedWorkbookDelivery(deliveries, corrections, child.id, w.id, now);
    if (deliveredAt !== null) { book = w; break; }
  }
  if (!book || deliveredAt === null) return null;
  const pages = new Map<number, string[]>();
  for (const page of await reader.workbookPages(book.id)) {
    const day = dayNumber(page.dayLabel);
    if (day !== null) pages.set(day, [...(pages.get(day) ?? []), page.id]);
  }
  const saved = new Set(scans.filter((s) => s.workbookId === book.id && Date.parse(s.expiresAt) > now).map((s) => s.pageId));
  const doneDays = new Set([...pages].filter(([, ids]) => ids.every((id) => saved.has(id))).map(([day]) => day));
  return { id: book.id, levelLabel: bookLevelLabel(book), number: book.number, start: localDay(deliveredAt, zone), pages, saved, doneDays };
}

const standardPhrase = new Map(BC_SKILL_MAP.standards.map((s) => [s.code, plainSkillName(s.text)]));
const standardText = new Map([...standardPhrase].map(([code, name]) => [code, capitalName(name)]));

function dayWords(day: string, today: string): string {
  if (day >= today) return "today";
  return day > addDays(today, -7) ? formatCalendarDate(day, { weekday: "long" }) : formatCalendarDate(day, { month: "short", day: "numeric" });
}

async function readSkillStates(reader: ParentViewReader, child: ChildView, book: { id: string } | undefined, marks: readonly SkillMark[] | Promise<readonly SkillMark[] | null>): Promise<{ states: StandardSkillState[]; history: StateChange[]; historyFailed: boolean; tests: SkillTestResult[]; workbookStandards: string[] } | null> {
  let historyFailed = false;
  const [workbookStandards, results, history, known] = await Promise.all([
    book ? reader.workbookStandards(book.id).catch(() => null) : [],
    reader.skillTests(child.id).catch(() => null),
    reader.skillHistory(child.id).catch((e) => {
      historyFailed = true;
      console.error("[parent-view] skill history read failed", e instanceof Error ? e.message : "failed");
      return [] as StateChange[];
    }),
    marks,
  ]);
  if (!workbookStandards || !results || !known) return null;
  const tests = tallies(results);
  return { states: skillStates({ schoolGrade: child.schoolGrade, workbookStandards, tests, marks: known }), history, historyFailed, tests, workbookStandards };
}

export async function readOverview(reader: ParentViewReader, childId: string, now: number): Promise<OverviewView | null> {
  const [{ views, children, tests, reports, workbooks, deliveries }, family, scans, corrections] = await Promise.all([
    readFamily(reader, now), reader.family(), reader.savedScans(), reader.deliveryCorrections(),
  ]);
  const child = views.find((c) => c.id === childId);
  if (!child || !child.tabs.includes("overview")) return null;
  const zone = familyZone({ timeZone: family.timeZone, postal: family.postal, ...childRegionFallback(children[0]) });
  const today = localDay(now, zone);

  const latest = tests
    .filter((t) => t.childId === child.id && t.status === "completed" && t.completedAt !== null)
    .reduce<TestRecord | null>((best, t) => (!best || t.completedAt! > best.completedAt! ? t : best), null);
  const resultPreparing = latest !== null && !reports.some((r) => r.assessmentId === latest.id);
  const late = resultPreparing && resultLate(latest!.completedAt!, now);

  const newest = workbooks.filter((w) => w.childId === child.id).sort((a, b) => b.number - a.number)[0];
  const bookDays = readBookDays(reader, child, now, zone, { workbooks, deliveries, corrections, scans });
  const rowOf = (book: BookDays | null) => book && bookToday(book.start, today, { ended: child.readOnly });
  const marking = reader.overviewProgress(child.id).catch(progressReadFailed);
  const [days, plan, progress, read, recent, next] = await Promise.all([
    bookDays,
    bookDays.then((book) => (book && rowOf(book) ? reader.planTopics(child.id, book.id).catch(() => null) : null)),
    marking,
    readSkillStates(reader, child, newest, marking.then((m) => m?.skillMarks ?? null)),
    reader.recentMistakes(child.id, now - (STRUGGLING_WINDOW_DAYS + 1) * 86_400_000).catch((e) => {
      console.error("[parent-view] recent mistakes read failed", e instanceof Error ? e.message : "failed");
      return [] as MistakeRecord[];
    }),
    homeNextBook(reader, child, newest, { today, ended: child.readOnly, deliveredOn: newest ? confirmedWorkbookDelivery(deliveries, corrections, child.id, newest.id, now) : null, zone }),
  ]);
  const week = days ? workbookWeek(today, days.start, days.doneDays, { ended: child.readOnly }) : null;
  let workbook: OverviewView["workbook"] = null;
  let scanPrompt: OverviewView["scanPrompt"] = null;
  const onTheWay = newest && newest.id !== days?.id ? newest.number : null;
  const row = rowOf(days);
  if (days) {
    workbook = {
      number: days.number,
      ...(days.levelLabel ? { levelLabel: days.levelLabel } : {}),
      doneDays: [...days.doneDays].filter((day) => day >= 1 && day <= WORKBOOK_DAYS).length,
      totalDays: WORKBOOK_DAYS,
      today: row && { ...row, title: planDayTopic(plan, row.day)?.trim() || null },
    };
    if (row && scans.length === 0 && child.tabs.includes("scan_pages")) {
      scanPrompt = { day: row.day, pages: days.pages.get(row.day)?.length ?? 0 };
    }
  }

  let skills: OverviewView["skills"] = null;
  let newlyMastered: string[] = [];
  let repeatedMistake: { name: string; days: number } | null = null;
  {
    const nextStandards: ReadonlySet<string> = read && days !== null && onTheWay !== null && !child.readOnly ? new Set(read.workbookStandards) : new Set();
    if (read) skills = homeSkills(read.states, progress!.helpMarks, read.historyFailed ? [] : read.history, { now, zone, mistakes: recent, nextStandards });
    if (read && progress) {
      if (!read.historyFailed) {
        const firstTest = tests.filter((t) => t.childId === child.id && t.status === "completed" && t.completedAt !== null).reduce<number | null>((best, t) => (best === null || t.completedAt! < best ? t.completedAt! : best), null);
        newlyMastered = masteredSince({
          now, zone, current: new Map(read.states.map((s) => [s.standard, s.state])), history: read.history,
          startDay: firstTest === null ? null : localDay(firstTest, zone), since: weekStartFor(today),
        }).flatMap((code) => standardPhrase.get(code) ?? []);
      }
      const worst = repeatedMistakes(needsHelpStandards(read.states, progress.helpMarks, now, zone), progress.helpMarks, now, zone)[0];
      const phrase = worst && standardPhrase.get(worst.standard);
      if (worst && phrase) repeatedMistake = { name: phrase, days: worst.days };
    }
  }
  const monday = weekStartFor(today);
  const childBooks = new Set(workbooks.filter((w) => w.childId === child.id).map((w) => w.id));
  const scanning = child.tabs.includes("scan_pages") && scanPrompt === null;
  const story = homeStory({
    name: child.firstName,
    week: scanning ? week?.progress ?? null : null,
    scansThisWeek: scans.filter((s) => childBooks.has(s.workbookId) && Date.parse(s.expiresAt) > now && localDay(s.takenAt, zone) >= monday && localDay(s.takenAt, zone) <= today).length,
    openDay: days ? earliestOpenDay(days.start, today, days.pages, days.saved, { ended: child.readOnly }) : null,
    newlyMastered, repeatedMistake,
    streak: days ? doneStreak(today, days.start, days.doneDays, { ended: child.readOnly }) : 0,
  });

  const summaryMonth = offeredSummaryMonth(firstDeliveryMonth(deliveries, corrections, child.id, zone), now, zone);
  return { child, resultPreparing, resultLate: late, week: week?.circles ?? null, workbook, onTheWay, scanPrompt, skills, weekLine: story.line, highlights: story.highlights, summaryMonth, masteredThisWeek: newlyMastered.length, next };
}

async function homeNextBook(
  reader: ParentViewReader, child: ChildView, newest: ShippedWorkbook | undefined,
  { today, ended, deliveredOn, zone }: { today: string; ended: boolean; deliveredOn: string | null; zone: FamilyZone },
): Promise<NextBook | null> {
  if (!newest) return null;
  const shippedOn = newest.shippedAt === null ? null : localDay(newest.shippedAt, zone);
  if (shippedOn === null && !ended) return { kind: "none" };
  try {
    const pausedWeeks = reader.pauseWeeks ? await reader.pauseWeeks(child.id, newest.number + 1) : 0;
    return nextBook({ shippedOn, deliveredOn: deliveredOn === null ? null : localDay(deliveredOn, zone), today, ended, pausedWeeks });
  } catch (e) {
    console.error("[parent-view] next workbook read failed", e instanceof Error ? e.message : "failed");
    return null;
  }
}

function homeSkills(
  states: readonly StandardSkillState[], marks: readonly HelpMark[], history: readonly StateChange[],
  { now, zone, mistakes, nextStandards }: { now: number; zone: FamilyZone; mistakes: readonly MistakeRecord[]; nextStandards: ReadonlySet<string> },
): HomeSkillsView {
  const today = localDay(now, zone);
  const help = needsHelpStandards(states, marks, now, zone);
  const first = firstBatchAt(history);
  const lastRow = new Map<string, StateChange & { at: number }>();
  for (const row of history) {
    const at = Date.parse(row.changedAt);
    if (Number.isFinite(at) && at >= (lastRow.get(row.standard)?.at ?? -Infinity)) lastRow.set(row.standard, { ...row, at });
  }
  const marksOf = new Map<string, HelpMark[]>();
  for (const mark of marks) marksOf.set(mark.standard, [...(marksOf.get(mark.standard) ?? []), mark]);
  const mistakesOf = new Map<string, MistakeFact[]>();
  for (const { standard, cause, at } of mistakes) mistakesOf.set(standard, [...(mistakesOf.get(standard) ?? []), { cause, at }]);
  const sentenceOf = (s: StandardSkillState, group: "mastered" | "learning" | "needs_help", masteredOn: string | null): string | null => {
    const marksOfStandard = marksOf.get(s.standard) ?? [];
    const startedAt = firstAnswerAt(marksOfStandard);
    return skillSentence({
      standard: s.standard, group, state: s.state, reason: s.reason, evidence: s.evidence, evidenceAt: s.evidenceAt,
      marks: marksOfStandard, mistakes: mistakesOf.get(s.standard) ?? [],
      masteredOn, startedOn: startedAt === null ? null : dayWords(localDay(startedAt, zone), today),
      inNextWorkbook: nextStandards.has(s.standard), now, zone,
    })?.text ?? null;
  };
  const item = (s: StandardSkillState, group: "mastered" | "learning" | "needs_help"): SkillItemView & { at: number } => {
    const row = group === "mastered" ? lastRow.get(s.standard) : undefined;
    const recorded = row?.state === "mastered" && row.at !== first ? row : undefined;
    const masteredOn = recorded ? dayWords(localDay(recorded.at, zone), today) : null;
    return { code: s.standard, name: standardText.get(s.standard) ?? s.standard, masteredOn, sentence: sentenceOf(s, group, masteredOn), at: recorded?.at ?? 0 };
  };
  const plain = ({ code, name, masteredOn, sentence }: SkillItemView): SkillItemView => ({ code, name, masteredOn, sentence });
  return {
    mastered: states.filter((s) => s.state === "mastered").map((s) => item(s, "mastered")).sort((a, b) => b.at - a.at).map(plain),
    learning: states.filter((s) => s.state === "working_on" && !help.has(s.standard)).map((s) => plain(item(s, "learning"))),
    needsHelp: states.filter((s) => help.has(s.standard)).map((s) => plain(item(s, "needs_help"))),
  };
}

async function testLevel(reader: ParentViewReader, test: TestRecord, schoolGrade: Grade, zone: FamilyZone, marks: readonly AreaAnswer[] = []): Promise<{ level: LevelTileView | null; areas: AreaBarView[] }> {
  const result = await reader.testResult(test.id);
  if (!result || result.level.working === null) return { level: null, areas: [] };
  const unreliable = result.unreliable;
  const level: LevelTileView = {
    working: result.level.working,
    earlySign: result.level.confidence === "low" || storedLevelCertainty(result.level) === "early-sign",
    testedOn: localDay(test.completedAt!, zone),
    unreliable,
  };
  const areas: AreaBarView[] = result.answers && !unreliable
    ? areaLevels({ answers: [...result.answers, ...marks], schoolGrade, workingLevel: result.level.working })
      .map((a) => ({ area: a.area, name: REPORTED_STRAND_NAMES[a.area], level: a.level, label: a.label, earlySign: a.certainty !== "clear" }))
    : [];
  return { level, areas };
}

async function readFirstDeliveryMonth(reader: ParentViewReader, childId: string, zone: FamilyZone): Promise<string | null> {
  const [deliveries, corrections] = await Promise.all([reader.deliveries(), reader.deliveryCorrections()]);
  return firstDeliveryMonth(deliveries, corrections, childId, zone);
}

export interface ParentSheetProgress {
  level: string;
  topic?: { code: string; title: string };
  pages: string[];
  mastered: number;
  notices: { id: string; skill: string; child: { first_name: string } }[];
}

export interface ProgressView {
  sheets?: ParentSheetProgress;
  child: ChildView;
  progress: ProgressNumbers | null;
  unavailable: boolean;
}

export interface ProgressNumbers {
  summary: ProgressSummary;
  weekDaysDone: number | null;
  bookDaysDone: number | null;
  workbookNumber: number | null;
  startedOn: string | null;
  monthName: string;
  topics: TopicBarView[];
  skills: HomeSkillsView;
}

const progressReadFailed = (e: unknown, source: "marking" | "sheet progress" = "marking") => {
  console.error(`[parent-view] ${source} read failed`, e instanceof Error ? e.message : "failed");
  return null;
};

const tallies = (results: readonly SkillTestResult[]): SkillTestResult[] =>
  results.map((r) => ({ standard: r.standard, correct: r.correct, total: r.total, at: r.at, unreliable: r.unreliable }));

export async function readProgress(reader: ParentViewReader, childId: string, now: number): Promise<ProgressView | null> {
  const { views, children, tests, reports, workbooks, deliveries } = await readFamily(reader, now);
  const child = views.find((c) => c.id === childId);
  if (!child || !child.tabs.includes("progress")) return null;
  if (reader.sheetProgress) {
    try {
      const sheets = await reader.sheetProgress(child.id);
      if (sheets) return { child, sheets, progress: null, unavailable: false };
    } catch (error) {
      return { child, progress: progressReadFailed(error, "sheet progress"), unavailable: true };
    }
  }
  let markingFailed = false;
  const [family, marking, scans, corrections] = await Promise.all([
    reader.family(), reader.overviewProgress(child.id).catch((e) => { markingFailed = true; return progressReadFailed(e); }),
    reader.savedScans(), reader.deliveryCorrections(),
  ]);
  if (markingFailed) return { child, progress: null, unavailable: true };
  if (!marking || marking.skillMarks.length === 0) return { child, progress: null, unavailable: false };
  const zone = familyZone({ timeZone: family.timeZone, postal: family.postal, ...childRegionFallback(children[0]) });
  const own = tests.filter((t) => t.childId === child.id && t.status === "completed" && t.completedAt !== null);
  const latest = own.reduce<TestRecord | null>((best, t) => (!best || t.completedAt! > best.completedAt! ? t : best), null);
  const first = own.reduce<TestRecord | null>((best, t) => (!best || t.completedAt! < best.completedAt! ? t : best), null);
  const workingLevel = latest && reports.some((r) => r.childId === child.id && r.assessmentId === latest.id)
    ? await reader.workingLevel(latest)
    : null;
  const book = workbooks.filter((w) => w.childId === child.id).sort((a, b) => b.number - a.number)[0];
  const read = await readSkillStates(reader, child, book, marking.skillMarks);
  if (!read) throw new Error("progress: skill inputs unavailable");
  if (read.historyFailed) return { child, progress: null, unavailable: true };
  const startDay = first ? localDay(first.completedAt!, zone) : null;
  const help = needsHelpStandards(read.states, marking.helpMarks, now, zone);
  const summary = progressSummary({
    now, zone, current: new Map(read.states.map((s) => [s.standard, s.state])), history: read.history, startDay,
    needsHelp: help,
  });
  const days = await readBookDays(reader, child, now, zone, { workbooks, deliveries, corrections, scans });
  const areas = skillMapView({
    firstName: child.firstName, schoolGrade: child.schoolGrade, workingLevel, tests: read.tests,
    workbookStandards: read.workbookStandards, workbookNumber: book?.number ?? null, marks: marking.skillMarks, day: (at) => localDay(at, zone),
  });
  return {
    child,
    unavailable: false,
    progress: {
      summary,
      weekDaysDone: days ? weekCircles(localDay(now, zone), days.start, days.doneDays, { ended: child.readOnly }).filter((d) => d.state === "done" || d.state === "today_done").length : null,
      bookDaysDone: days ? [...days.doneDays].filter((d) => d >= 1 && d <= WORKBOOK_DAYS).length : null,
      workbookNumber: days?.number ?? null,
      startedOn: startDay ? formatCalendarDate(startDay, { month: "short", day: "numeric" }) : null,
      monthName: formatCalendarDate(`${localMonth(now, zone)}-01`, { month: "long" }),
      topics: topicBars(areas, help),
      skills: homeSkills(read.states, marking.helpMarks, read.history, { now, zone, mistakes: [], nextStandards: new Set() }),
    },
  };
}

export interface MonthlySummaryView {
  firstName: string;
  schoolGrade: Grade;
  month: string;
  madeOn: string;
  level: LevelTileView | null;
  areas: AreaBarView[];
  mailed: { number: number; shippedOn: string }[];
  daysScanned: number;
  mayaCalls: number;
  next: { earliest: string; latest: string } | null;
}

export async function readMonthlySummary(reader: ParentViewReader, childId: string, month: string, now: number): Promise<MonthlySummaryView | null> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [child, children, family] = await Promise.all([readChild(reader, childId, now), reader.children(), reader.family()]);
  if (!child || !child.tabs.includes("overview")) return null;
  const zone = familyZone({ timeZone: family.timeZone, postal: family.postal, ...childRegionFallback(children[0]) });
  const first = await readFirstDeliveryMonth(reader, child.id, zone);
  if (first === null || month < first || month >= localMonth(now, zone)) return null;
  const inMonth = (at: string | number) => localMonth(at, zone) === month;

  const [tests, reports, workbooks, scans, mayaCalls, books] = await Promise.all([
    reader.tests(), reader.reports(), reader.shippedWorkbooks(), reader.savedScans(),
    reader.mayaCalls(child.id, localDateTime(`${month}-01`, zone), localDateTime(`${addMonths(month, 1)}-01`, zone)),
    readWorkbooks(reader, child.id, now),
  ]);
  const latest = tests
    .filter((t) => t.childId === child.id && t.status === "completed" && t.completedAt !== null && localMonth(t.completedAt, zone) <= month)
    .reduce<TestRecord | null>((best, t) => (!best || t.completedAt! > best.completedAt! ? t : best), null);
  const { level, areas } = latest && reports.some((r) => r.assessmentId === latest.id)
    ? await testLevel(reader, latest, child.schoolGrade, zone)
    : { level: null, areas: [] };

  const own = workbooks.filter((w) => w.childId === child.id);
  const mailed = own.filter((w) => w.shippedAt !== null && inMonth(w.shippedAt)).sort((a, b) => a.number - b.number)
    .map((w) => ({ number: w.number, shippedOn: localDay(w.shippedAt!, zone) }));

  let daysScanned = 0;
  const bookIds = new Set(scans.filter((s) => own.some((w) => w.id === s.workbookId)).map((s) => s.workbookId));
  for (const id of bookIds) {
    const firstPhoto = new Map<string, number>();
    for (const s of scans) {
      if (s.workbookId !== id) continue;
      const at = Date.parse(s.takenAt);
      if (Number.isFinite(at)) firstPhoto.set(s.pageId, Math.min(firstPhoto.get(s.pageId) ?? Infinity, at));
    }
    const days = new Map<string, number | null>();
    for (const p of await reader.workbookPages(id)) {
      if (p.dayLabel === null) continue;
      const at = firstPhoto.get(p.id) ?? null;
      const so = days.has(p.dayLabel) ? days.get(p.dayLabel)! : 0;
      days.set(p.dayLabel, so === null || at === null ? null : Math.max(so, at));
    }
    daysScanned += [...days.values()].filter((at) => at !== null && inMonth(at)).length;
  }

  const next = books?.next.kind === "range" ? { earliest: books.next.earliest, latest: books.next.latest } : null;
  return { firstName: child.firstName, schoolGrade: child.schoolGrade, month, madeOn: localDay(now, zone), level, areas, mailed, daysScanned, mayaCalls, next };
}
