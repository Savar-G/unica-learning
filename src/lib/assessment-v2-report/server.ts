import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { reportReturnPath } from "@/lib/report-view";
import type { Database } from "@/lib/database";
import { fillWording, topicNames } from "@/lib/report-wording";
import { familyZone } from "@/lib/family-time";
import type { ReportSrc } from "@/lib/next-step";
import { monitorProduct } from "@/lib/product-monitoring";
import { CURRICULA } from "@/lib/signup";
import { regionSubdivisionLabel } from "@/lib/assessment-v2-attempt/regions";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import { V2_UNCLAIMED_RETENTION_DAYS, type AssessmentV2Store } from "@/lib/assessment-v2-attempt/types";
import { isCurrentPlacementRange } from "@/lib/assessment-v2-attempt/live-levels";
import { verifyAttemptToken } from "@/lib/assessment-v2-attempt/token";
import type { PlacementResult } from "@/lib/assessment-v2";
import { readLadderAtVersions } from "@/lib/workbook-v2-bank/ladder-reader";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { ladderPosition } from "@/lib/workbook-v2-bank/level-names";
import { lowerPlacement } from "@/lib/lower-placement";
import { supabaseV2ChildReader, type V2ChildReader, type V2ReportChild } from "./child-reader";
import { buildReportPlanning, reportPlanningMode, unresolvedFloorStart, type ReportPlanning, type ReportPlanningStore } from "./planning";
import { supabaseReportPlanningStore } from "./planning-store";
import { attemptPurchase, opensCardPage, purchaseCurrency, type V2Purchase } from "./purchase";
import { floorRecommendation, liveFloorOf, retainedFloorRecommendation, v2ReportView, type V2PreviewInput, type V2ReportView } from "./view";
import { childSwitchPath } from "@/lib/parent-shell";
import { reportCardView, schoolGradeLabel, type ReportCardView } from "./card-view";
import { reportQuestions } from "./findings";
import { measuredReportPath, startLevelName } from "./path";
import { readReportRetake } from "./rush-server";
import { bankTopicTitles, supabaseTopicTitles, titledSnapshotIds, type V2TopicTitleReader } from "./topic-titles";
export { bankTopicTitles, supabaseTopicTitles, titledSnapshotIds } from "./topic-titles";

export interface V2ReportDeps {
  attemptStore: Pick<AssessmentV2Store, "readAttempt">;
  bankStore: BankStore;
  readTopicTitles?: V2TopicTitleReader;
  childReader: V2ChildReader;
  parentId: string;
  attemptId: string;
  planningStore?: ReportPlanningStore;
  savedStartOnly?: boolean;
  isLatestResult?: () => Promise<boolean>;
  placedLower?: (childId: string) => Promise<boolean>;
  card?: { src: ReportSrc };
}

export interface LoadedV2Report {
  view: V2ReportView;
  childId: string;
  attemptId: string;
  purchase: V2Purchase;
  province: string | null;
  regionKnown: boolean;
  planning?: ReportPlanning;
  card?: ReportCardView;
}
export type V2ReportLoad = { status: "found"; report: LoadedV2Report } | { status: "not_found" } | { status: "unavailable" };
const NOT_FOUND = { status: "not_found" } as const;

export function regionLabelOf(child: Pick<V2ReportChild, "province" | "country" | "subdivision">): string | null {
  const subdivision = regionSubdivisionLabel(child.country, child.subdivision);
  if (subdivision) return subdivision;
  if (child.country === "US") return "United States";
  const province = child.province;
  if (province && province !== "other" && Object.hasOwn(CURRICULA, province)) return CURRICULA[province as keyof typeof CURRICULA];
  return child.country === "CA" ? "Canada" : null;
}

type StoredAttempt = NonNullable<Awaited<ReturnType<AssessmentV2Store["readAttempt"]>>>;

function inputOf({ attempt, answers }: StoredAttempt, result: PlacementResult, completedAt: string, child: Omit<V2ReportChild, "firstName">, topicTitles: Record<string, string>, reportOnly: boolean): V2PreviewInput & { schoolGrade: string } {
  const totalTimeMs = answers.reduce((sum, answer) => sum + answer.timeMs, 0);
  return {
    attemptId: attempt.id,
    grade: attempt.grade,
    schoolGrade: schoolGradeLabel(attempt.grade, child.subdivision),
    regionLabel: regionLabelOf(child),
    completedAt,
    timeZone: familyZone({ timeZone: child.timeZone, postal: child.postal, country: child.country, subdivision: child.subdivision, province: child.province }),
    answeredCount: answers.length,
    minutes: Math.max(1, Math.round(totalTimeMs / 60_000)),
    reportOnly,
    result,
    liveLevels: attempt.rules.liveLevels,
    levels: [...attempt.ladderVersions].sort((a, b) => a.position - b.position).map(({ levelId, levelName }) => ({ levelId, levelName })),
    topicTitles,
    questionLimit: attempt.rules.safetyNetQuestions,
  };
}

export async function buildV2ReportFromStore({ attemptStore, bankStore, readTopicTitles = bankTopicTitles(bankStore), childReader, parentId, attemptId, planningStore, savedStartOnly = false, isLatestResult, placedLower, card }: V2ReportDeps): Promise<Exclude<V2ReportLoad, { status: "unavailable" }>> {
  const stored = await attemptStore.readAttempt(attemptId);
  if (!stored) return NOT_FOUND;
  const { attempt, answers } = stored;
  if (attempt.parentId !== parentId || attempt.childId === null || attempt.status !== "completed" || attempt.result === null || attempt.completedAt === null) return NOT_FOUND;
  const child = await childReader(parentId, attempt.childId);
  if (!child) return NOT_FOUND;
  const pins = [...attempt.ladderVersions].sort((a, b) => a.position - b.position);
  const baselineSnapshots = titledSnapshotIds(attempt.result, pins);
  const topicTitles = await readTopicTitles(baselineSnapshots);
  const firstTopic = liveFloorOf(attempt.result.start, attempt.rules.liveLevels);
  const floor = attempt.rules.liveLevels?.lower === 2 ? null : firstTopic;
  const mode = reportPlanningMode(floor, attempt.reportOnly, savedStartOnly);
  const planning = planningStore && (mode !== "saved-start" || floor !== null) ? await buildReportPlanning(planningStore, {
    attemptId: attempt.id, parentId, childId: attempt.childId, result: attempt.result, pins, topicTitles,
    schoolGrade: attempt.grade, postal: child.postal,
  }, mode) : undefined;
  const workbook = planning?.workbook1;
  const unresolvedFloor = unresolvedFloorStart(floor, planning, attempt.reportOnly, mode);
  const recommendation = retainedFloorRecommendation(firstTopic, attempt.result, workbook);
  const retainedFloor = recommendation && workbook ? {
    recommendation,
    workbookStart: fillWording("reach.workbookStill", {
      start: topicNames({ [workbook.code]: workbook.title }, { testData: false }).name(workbook.code),
    }) ?? "Workbook 1 keeps its earlier starting point.",
  } : firstTopic && planning?.retainedStartUnavailable ? {
    recommendation: floorRecommendation(firstTopic, attempt.result.status), workbookStart: null,
  } : undefined;
  const reportInput = {
    ...inputOf(stored, attempt.result, attempt.completedAt, child, topicTitles, attempt.reportOnly),
    childName: child.firstName,
    higherLevelsComing: attempt.result.status === "clear" && isCurrentPlacementRange(attempt.rules.liveLevels)
      && (await isLatestResult?.() ?? false),
  };
  const view = v2ReportView(reportInput, () => monitorProduct("report_text_missing"), retainedFloor);
  const enrolled = planning?.enrolment === "existing" || planning?.enrolment === "v2-book";
  const own = attemptPurchase({ ...attempt, result: attempt.result, reportOnly: attempt.reportOnly || enrolled }, child);
  const purchase: V2Purchase = own.kind === "purchase" && await placedLower?.(attempt.childId) ? { kind: "waitlist" } : own;
  const offer = purchase.kind === "waitlist" && planning?.enrolment !== "none" ? { kind: "none", reason: "report-only" } as const : purchase;
  const regionKnown = purchaseCurrency(child) !== null;
  let redesigned: ReportCardView | undefined;
  const fallbackFloor = floor && workbook && workbook.total === null && !workbook.stillStarts && !planning?.plan;
  const cardPlanning = planning?.enrolment == null || (planning.enrolment === "none" && (unresolvedFloor || fallbackFloor))
    ? undefined : planning;
  if (card && regionKnown) {
    try {
      const working = startLevelName(attempt.result, pins);
      const stop = planning?.path.stopsAt;
      const assessed = pins.find(({ levelId }) => levelId === reportInput.result.workingLevel)?.levelName;
      const continuationLevel = assessed ?? working;
      const missingMeasuredTopics = stop && continuationLevel
        && (ladderPosition(stop) ?? Infinity) <= (ladderPosition(continuationLevel) ?? -Infinity);
      const measuredGrade = working ? ladderPosition(working) : null;
      const missingCatchUpTopics = stop && measuredGrade !== null && attempt.grade - measuredGrade > 1
        && (ladderPosition(stop) ?? Infinity) < attempt.grade;
      const roadPlanning = attempt.result.status !== "clear" && attempt.result.start && planning?.enrolment === "none"
        && (!planning.path.steps.length || missingMeasuredTopics || missingCatchUpTopics) ? planning : null;
      const cardSnapshots = (roadPlanning ? pins.map(({ snapshotId }) => snapshotId) : titledSnapshotIds(attempt.result, pins, true))
        .filter((id) => !baselineSnapshots.includes(id));
      const [read, cardTitles] = await Promise.all([
        readLadderAtVersions(bankStore, pins),
        cardSnapshots.length > 0 ? readTopicTitles(cardSnapshots) : {},
      ]);
      if (!read.ok) throw new Error("The report's pinned questions could not be read.");
      const titles = { ...topicTitles, ...cardTitles };
      const start = cardPlanning?.workbook1;
      const pinnedTopics = start?.total === null
        ? read.ladder.find(({ id, name }) => id === start.levelId && name === start.levelName)?.groups.flatMap(({ topics }) => topics)
        : undefined;
      const pinnedIndex = pinnedTopics?.findIndex(({ id }) => id === start?.code) ?? -1;
      redesigned = reportCardView({
        attempt: { ...reportInput, topicTitles: titles },
        planning: cardPlanning && start && pinnedTopics && pinnedIndex >= 0
          ? { ...cardPlanning, workbook1: { ...start, index: pinnedIndex + 1, total: pinnedTopics.length } }
          : cardPlanning,
        curriculumPath: roadPlanning
          ? measuredReportPath(attempt.result, read.ladder, titles, attempt.grade, roadPlanning)
          : undefined,
        questions: reportQuestions(read, answers), childName: view.childName,
        regionLabel: view.regionLabel, dateLabel: view.dateLabel, schoolGrade: reportInput.schoolGrade,
        subdivision: child.subdivision, dashboardHref: childSwitchPath(attempt.childId),
        startPlanHref: cardPlanning && opensCardPage(offer)
          ? reportReturnPath(attempt.id, { src: card.src, step: "plan" }) : null,
        callHref: cardPlanning ? safeBookingUrl(BOOKING_URL) : "",
        clearWaitlist: offer.kind === "waitlist" && attempt.result.status === "clear",
        onMissingTopic: () => monitorProduct("report_text_missing"),
      }) ?? undefined;
    } catch {
      monitorProduct("report_text_missing");
    }
  }
  return { status: "found", report: { view, childId: attempt.childId, attemptId: attempt.id, purchase: offer, province: child.province, regionKnown, planning, card: redesigned } };
}

export type V2TokenChildFacts = Pick<V2ReportChild, "province" | "country" | "subdivision">;
export type V2TokenReportLoad = { status: "found"; input: V2PreviewInput } | { status: "saved" | "not_found" | "unavailable" };

export interface V2TokenReportDeps {
  attemptStore: Pick<AssessmentV2Store, "readAttempt">;
  bankStore: BankStore;
  readTopicTitles?: V2TopicTitleReader;
  child: V2TokenChildFacts;
  attemptId: string;
  token: string | null;
  now: () => number;
}

export async function buildV2TokenReport({ attemptStore, bankStore, readTopicTitles = bankTopicTitles(bankStore), child, attemptId, token, now }: V2TokenReportDeps): Promise<V2TokenReportLoad> {
  const stored = token ? await attemptStore.readAttempt(attemptId) : null;
  if (!stored || !verifyAttemptToken(token ?? "", stored.attempt.accessTokenHash)) return NOT_FOUND;
  const { attempt } = stored;
  if (attempt.status !== "completed" || attempt.result === null || attempt.completedAt === null) return NOT_FOUND;
  if (attempt.parentId !== null) return { status: "saved" };
  if (now() >= Date.parse(attempt.startedAt) + V2_UNCLAIMED_RETENTION_DAYS * 86_400_000) return NOT_FOUND;
  const pins = [...attempt.ladderVersions].sort((a, b) => a.position - b.position);
  const topicTitles = await readTopicTitles(titledSnapshotIds(attempt.result, pins));
  return { status: "found", input: {
    ...inputOf(stored, attempt.result, attempt.completedAt, { ...child, postal: null, timeZone: null }, topicTitles, false),
    ...(attempt.result.status === "clear" && { higherLevelsComing: isCurrentPlacementRange(attempt.rules.liveLevels) }),
  } };
}

export async function loadV2TokenReport(admin: SupabaseClient<Database> | null, attemptId: string, token: string | null, child: V2TokenChildFacts): Promise<V2TokenReportLoad> {
  if (!admin) return { status: "unavailable" };
  try {
    return await buildV2TokenReport({
      attemptStore: supabaseAssessmentV2Store(admin), bankStore: supabaseBankStore(admin),
      readTopicTitles: supabaseTopicTitles(admin), attemptId, token, child, now: Date.now,
    });
  } catch (error) {
    console.error("[assessment v2] report preview failed", attemptId, error instanceof Error ? error.name : "unknown");
    return { status: "unavailable" };
  }
}

type ReportLoadOptions = { plan?: boolean | "saved-start" };

export function v2ReportDeps(
  admin: SupabaseClient<Database>, parentId: string, attemptId: string, card?: V2ReportDeps["card"], options: ReportLoadOptions = {},
): V2ReportDeps & Required<Pick<V2ReportDeps, "placedLower">> {
  const bankStore = supabaseBankStore(admin);
  return {
    attemptStore: supabaseAssessmentV2Store(admin),
    bankStore,
    ...(options.plan === "saved-start" && { savedStartOnly: true }),
    ...(options.plan !== false && { planningStore: supabaseReportPlanningStore(admin, bankStore) }),
    readTopicTitles: supabaseTopicTitles(admin),
    childReader: supabaseV2ChildReader(admin),
    isLatestResult: async () => (await readReportRetake(admin, parentId, attemptId).catch(() => null))?.latest === attemptId,
    placedLower: async (childId) => await lowerPlacement(admin, childId) !== null,
    parentId,
    attemptId,
    card,
  };
}

export async function loadV2ReportView(
  admin: SupabaseClient<Database> | null, parentId: string, attemptId: string, card?: V2ReportDeps["card"], options: ReportLoadOptions = {},
): Promise<V2ReportLoad> {
  if (!admin) return { status: "unavailable" };
  try {
    return await buildV2ReportFromStore(v2ReportDeps(admin, parentId, attemptId, card, options));
  } catch (error) {
    console.error("[v2 report] could not be read:", error instanceof Error ? error.message : String(error));
    return { status: "unavailable" };
  }
}
