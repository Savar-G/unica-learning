// Loads the parent's report of one v2 attempt (UNI-323), with the secret key. Only a completed attempt that this parent
// claimed for one of their children is shown: any other id (another family's, unclaimed, unfinished) is not_found, the
// same as an id that does not exist. A read that fails is unavailable, never not_found, so the page never shows a false
// 404. Topic titles come from the snapshots the attempt pinned, so a later freeze never changes an old report; only the
// snapshots of the levels the result names (its start and gap topics) are read, and on Supabase only their topic rows,
// in one query. The team-only flags are never read into the view.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlacementResult } from "@/lib/assessment-v2";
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
import { readLadderAtVersions, type PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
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

/** Topic code to title from the pinned snapshots `snapshotIds`. A snapshot that cannot be read, or has no topics, throws. */
export type V2TopicTitleReader = (snapshotIds: readonly string[]) => Promise<Record<string, string>>;

export interface V2ReportDeps {
  attemptStore: Pick<AssessmentV2Store, "readAttempt">;
  bankStore: BankStore;
  /** The title reader; whole snapshots from `bankStore` by default. */
  readTopicTitles?: V2TopicTitleReader;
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
  planning?: ReportPlanning;
  card?: ReportCardView;
}
/** The report, or why there is none: not_found for an id this parent may not see, unavailable when a read failed. */
export type V2ReportLoad = { status: "found"; report: LoadedV2Report } | { status: "not_found" } | { status: "unavailable" };
const NOT_FOUND = { status: "not_found" } as const;

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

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

/** Pinned snapshots for the start and gaps, plus checked topics on the redesigned report. */
export function titledSnapshotIds(result: PlacementResult, pins: readonly PinnedLevel[], allAsked = false): string[] {
  const levels = new Set([result.start, ...result.gapTopics.flatMap((gap) => (gap.source === "builds-on" ? [gap, gap.explains] : [gap]))].flatMap((topic) => (topic ? [topic.levelId] : [])));
  if (allAsked) for (const topic of result.topicStates) levels.add(topic.levelId);
  return pins.filter((pin) => levels.has(pin.levelId)).map((pin) => pin.snapshotId);
}

const addTitle = (titles: Record<string, string>, topic: unknown) => {
  const [code, title] = isRec(topic) ? [textOf(topic.code), textOf(topic.title)] : [null, null];
  if (code && title) titles[code] = title;
};

/**
 * Topic code to title, from whole pinned snapshots. A topic with no title is left out so the view can omit its sentence.
 * A pinned snapshot that is missing, damaged or has no topic list makes the report unavailable.
 */
export function bankTopicTitles(bankStore: BankStore): V2TopicTitleReader {
  return async (snapshotIds) => {
    const titles: Record<string, string> = {};
    const reads = await Promise.all(snapshotIds.map((id) => readSnapshot(bankStore, id)));
    for (const [i, read] of reads.entries()) {
      if (!read.ok) throw new Error(`v2 report: pinned snapshot ${snapshotIds[i]} could not be read: ${read.problem}`);
      if (!Array.isArray(read.snapshot.topics)) throw new Error(`v2 report: pinned snapshot ${snapshotIds[i]} has no topic list`);
      for (const topic of read.snapshot.topics) addTitle(titles, topic);
    }
    return titles;
  };
}

/** A level has at most 20 topics, so the topic rows of the few titled snapshots stay far below PostgREST's 1,000-row cap. */
const TOPIC_ROWS_MAX = 1000;

/**
 * Topic code to title from only the topic rows of the pinned snapshots, in one query. A failed query, a page at the row
 * cap, or a snapshot with no topic rows throws, as bankTopicTitles does.
 */
export function supabaseTopicTitles(db: SupabaseClient<Database>): V2TopicTitleReader {
  return async (snapshotIds) => {
    if (snapshotIds.length === 0) return {};
    const { data, error } = await db.from("bank_snapshot_items").select("snapshot_id, code:content->>code, title:content->>title")
      .in("snapshot_id", [...snapshotIds]).eq("kind", "topic").order("snapshot_id").order("position").range(0, TOPIC_ROWS_MAX - 1);
    if (error) throw new Error(`v2 report topic titles: ${error.message}`);
    const rows: unknown[] = Array.isArray(data) ? data : [];
    if (rows.length >= TOPIC_ROWS_MAX) throw new Error("v2 report topic titles: too many topic rows");
    const titles: Record<string, string> = {};
    const seen = new Set<unknown>();
    for (const row of rows) {
      if (!isRec(row)) throw new Error("v2 report topic titles: a row is malformed");
      seen.add(row.snapshot_id);
      addTitle(titles, row);
    }
    const missing = snapshotIds.filter((id) => !seen.has(id));
    if (missing.length > 0) throw new Error(`v2 report: pinned snapshot ${missing.join(", ")} has no topic list`);
    return titles;
  };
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
  return { status: "found", report: { view, childId: attempt.childId, attemptId: attempt.id, purchase, province: child.province, regionKnown, planning, card: redesigned } };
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
