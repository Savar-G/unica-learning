// Loads the parent's report of one v2 attempt (UNI-323), with the secret key. Only a completed attempt that this parent
// claimed for one of their children is shown: any other id (another family's, unclaimed, unfinished) is not_found, the
// same as an id that does not exist. A read that fails is unavailable, never not_found, so the page never shows a false
// 404. Topic titles come from the snapshots the attempt pinned, so a later freeze never changes an old report; only the
// snapshots of the levels the result names (its start and gap topics) are read, and on Supabase only their topic rows,
// in one query. The team-only flags are never read into the view.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { reportReturnPath } from "@/lib/report-view";
import type { Database } from "@/lib/database";
import { familyZone } from "@/lib/family-time";
import type { ReportSrc } from "@/lib/next-step";
import { monitorProduct } from "@/lib/product-monitoring";
import { CURRICULA } from "@/lib/signup";
import { regionSubdivisionLabel } from "@/lib/assessment-v2-attempt/regions";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import type { AssessmentV2Store } from "@/lib/assessment-v2-attempt/types";
import { readLadderAtVersions } from "@/lib/workbook-v2-bank/ladder-reader";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { supabaseV2ChildReader, type V2ChildReader, type V2ReportChild } from "./child-reader";
import { buildReportPlanning, type ReportPlanning, type ReportPlanningStore } from "./planning";
import { supabaseReportPlanningStore } from "./planning-store";
import { attemptPurchase, opensCardPage, purchaseCurrency, type V2Purchase } from "./purchase";
import { v2ReportView, type V2ReportView } from "./view";
import { childSwitchPath } from "@/lib/parent-shell";
import { reportCardView, schoolGradeLabel, type ReportCardView } from "./card-view";
import { reportQuestions } from "./findings";

import { bankTopicTitles, supabaseTopicTitles, titledSnapshotIds } from "./topic-titles";
export { bankTopicTitles, supabaseTopicTitles, titledSnapshotIds } from "./topic-titles";

export interface V2ReportDeps {
  attemptStore: Pick<AssessmentV2Store, "readAttempt">;
  bankStore: BankStore;
  /** The title reader; whole snapshots from `bankStore` by default. */
  readTopicTitles?: ReturnType<typeof supabaseTopicTitles>;
  childReader: V2ChildReader;
  parentId: string;
  attemptId: string;
  planningStore?: ReportPlanningStore;
  card?: { src: ReportSrc };
}

/**
 * `purchase`: whether the report offers Workbook 1 (UNI-324). `province`: the child's v1 province, which the card step
 * names. `regionKnown`: the child's country is known (the purchase step's rule, R6); when it is not, the report asks
 * where the child lives, whatever the purchase step (UNI-346).
 */
export interface LoadedV2Report {
  view: V2ReportView;
  childId: string;
  attemptId: string;
  purchase: V2Purchase;
  province: string | null;
  regionKnown: boolean;
  missingText?: true;
  planning?: ReportPlanning;
  card?: ReportCardView;
}
/** The report, or why there is none: not_found for an id this parent may not see, unavailable when a read failed. */
export type V2ReportLoad = { status: "found"; report: LoadedV2Report } | { status: "not_found" } | { status: "unavailable" };
const NOT_FOUND = { status: "not_found" } as const;

/**
 * The region a parent recognises: the subdivision of its country by name, else the v1 province by name, else the
 * country. Null when the country is not known (no country and province "other", from Add child before UNI-346): the
 * report then names no region, as its next step asks where the child lives (the purchase step's rule, R6).
 */
export function regionLabelOf(child: Pick<V2ReportChild, "province" | "country" | "subdivision">): string | null {
  const subdivision = regionSubdivisionLabel(child.country, child.subdivision);
  if (subdivision) return subdivision;
  if (child.country === "US") return "United States";
  const province = child.province;
  if (province && province !== "other" && Object.hasOwn(CURRICULA, province)) return CURRICULA[province as keyof typeof CURRICULA];
  return child.country === "CA" ? "Canada" : null;
}

/** The report, or not_found when this parent may not see one. A failed read throws. */
export async function buildV2ReportFromStore({ attemptStore, bankStore, readTopicTitles = bankTopicTitles(bankStore), childReader, parentId, attemptId, planningStore, card }: V2ReportDeps): Promise<Exclude<V2ReportLoad, { status: "unavailable" }>> {
  const stored = await attemptStore.readAttempt(attemptId);
  if (!stored) return NOT_FOUND;
  const { attempt, answers } = stored;
  if (attempt.parentId !== parentId || attempt.childId === null || attempt.status !== "completed" || attempt.result === null || attempt.completedAt === null) return NOT_FOUND;
  const child = await childReader(parentId, attempt.childId);
  if (!child) return NOT_FOUND;
  const pins = [...attempt.ladderVersions].sort((a, b) => a.position - b.position);
  const totalTimeMs = answers.reduce((sum, answer) => sum + answer.timeMs, 0);
  const baselineSnapshots = titledSnapshotIds(attempt.result, pins);
  const topicTitles = await readTopicTitles(baselineSnapshots);
  const shownTopics = attempt.result.status !== "clear" && attempt.result.start
    ? [attempt.result.start, ...attempt.result.gapTopics.flatMap((gap) => gap.source === "hole" ? [gap] : [gap, gap.explains])]
    : [];
  const missingText = shownTopics.some((topic) => !topicTitles[topic.topicId]?.trim());
  const view = v2ReportView({
    attemptId: attempt.id,
    childName: child.firstName,
    grade: attempt.grade,
    regionLabel: regionLabelOf(child),
    completedAt: attempt.completedAt,
    timeZone: familyZone({ timeZone: child.timeZone, postal: child.postal, province: child.province }),
    answeredCount: answers.length,
    minutes: Math.max(1, Math.round(totalTimeMs / 60_000)),
    reportOnly: attempt.reportOnly,
    result: attempt.result,
    levels: pins.map(({ levelId, levelName }) => ({ levelId, levelName })),
    topicTitles,
    questionLimit: attempt.rules.safetyNetQuestions,
  }, () => monitorProduct("report_text_missing"));
  const planning = planningStore && await buildReportPlanning(planningStore, {
    attemptId: attempt.id, parentId, childId: attempt.childId, result: attempt.result, pins, topicTitles,
    schoolGrade: attempt.grade, postal: child.postal,
  });
  // The existing card step also respects enrolment that happened after this test finished.
  const enrolled = planning?.enrolment === "existing" || planning?.enrolment === "v2-book";
  const purchase = attemptPurchase({ result: attempt.result, reportOnly: attempt.reportOnly || enrolled }, child);
  const regionKnown = purchaseCurrency(child) !== null;
  let redesigned: ReportCardView | undefined;
  // A planning read that failed leaves no enrolment to go on: the card step keeps the earlier report.
  if (card && regionKnown && planning && planning.enrolment !== null) {
    try {
      const findingsSnapshots = titledSnapshotIds(attempt.result, pins, true).filter((id) => !baselineSnapshots.includes(id));
      const [read, findingsTitles] = await Promise.all([
        readLadderAtVersions(bankStore, pins),
        findingsSnapshots.length > 0 ? readTopicTitles(findingsSnapshots) : {},
      ]);
      if (!read.ok) throw new Error("The report's pinned questions could not be read.");
      redesigned = reportCardView({
        attempt: { result: attempt.result, grade: attempt.grade, levels: pins, topicTitles: { ...topicTitles, ...findingsTitles } },
        planning, questions: reportQuestions(read, answers), childName: view.childName,
        regionLabel: view.regionLabel, dateLabel: view.dateLabel, schoolGrade: schoolGradeLabel(attempt.grade, child.subdivision),
        subdivision: child.subdivision, dashboardHref: childSwitchPath(attempt.childId),
        startPlanHref: opensCardPage(purchase)
          ? reportReturnPath(attempt.id, { src: card.src, step: "plan" }) : null,
        callHref: safeBookingUrl(BOOKING_URL),
        onMissingTopic: () => monitorProduct("report_text_missing"),
      }) ?? undefined;
    } catch {
      monitorProduct("report_text_missing");
    }
  }
  return { status: "found", report: { view, childId: attempt.childId, attemptId: attempt.id, purchase, province: child.province,
    regionKnown, planning, card: redesigned, ...(missingText && { missingText: true }) } };
}

/**
 * The stores of one report load. `plan: false` leaves out the planning store, so nothing is planned or stored: the
 * report page uses it behind the rushed retake card, where the attempt may still be retaken.
 */
export function v2ReportDeps(
  admin: SupabaseClient<Database>, parentId: string, attemptId: string, card?: V2ReportDeps["card"], options: { plan?: boolean } = {},
): V2ReportDeps {
  const bankStore = supabaseBankStore(admin);
  return {
    attemptStore: supabaseAssessmentV2Store(admin),
    bankStore,
    ...(options.plan !== false && { planningStore: supabaseReportPlanningStore(admin, bankStore) }),
    readTopicTitles: supabaseTopicTitles(admin),
    childReader: supabaseV2ChildReader(admin),
    parentId,
    attemptId,
    card,
  };
}

/** The report of a v2 attempt this parent owns; unavailable when the secret key is missing or a read fails. */
export async function loadV2ReportView(
  admin: SupabaseClient<Database> | null, parentId: string, attemptId: string, card?: V2ReportDeps["card"], options: { plan?: boolean } = {},
): Promise<V2ReportLoad> {
  if (!admin) return { status: "unavailable" };
  try {
    return await buildV2ReportFromStore(v2ReportDeps(admin, parentId, attemptId, card, options));
  } catch (error) {
    console.error("[v2 report] could not be read:", error instanceof Error ? error.message : String(error));
    return { status: "unavailable" };
  }
}
