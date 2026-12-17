import type { PlacementResult } from "@/lib/assessment-v2";
import type { PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";
import { ladderPosition, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { reportGradeLabel, reportPath, type ReportPath } from "./path";
import { reportTopicLabel } from "./topic-labels";
import { planWorkbook1, type ReportStart, type ReportTopic, type Workbook1Plan } from "./workbook-plan";

export interface CommittedStart {
  levelId: string;
  sheetId: string;
  /** R2 records whether this particular attempt wrote the start. */
  fromAttempt: boolean;
}

export interface LiveReportLevel {
  levelId: string;
  levelName: string;
  snapshotId: string;
  hash: string;
  topics: readonly (ReportTopic & { sheets: readonly string[] })[];
}

export type ReportPlanEvent = "report_plan_failed" | "report_plan_busy" | "report_start_mismatch" | "report_text_missing";

export type ReportEnrolment = "none" | "existing" | "v2-book";

export interface ReportPlanningStore {
  readSavedPlan(input: ReportPlanningInput): Promise<Workbook1Plan | null>;
  state(input: ReportPlanningInput): Promise<{ enrolment: ReportEnrolment; committed: CommittedStart | null }>;
  /** Reuse a saved plan or claim the attempt before building. A concurrent read can use the fallback while it runs. */
  planOnce(input: ReportPlanningInput, build: () => Promise<Workbook1Plan | null>, current?: (plan: Workbook1Plan) => boolean): Promise<
    { status: "ready"; plan: Workbook1Plan } | { status: "busy" | "failed" }
  >;
  /**
   * The attempt's saved plan, read only: no build and no claim. Used when the start level is not live (a level frozen for
   * the placement test only, UNI-330, or one that left live), so there is nothing to build but a saved plan stays readable.
   * A store without it falls back to planOnce with a build that plans nothing.
   */
  savedPlan?(input: ReportPlanningInput, current?: (plan: Workbook1Plan) => boolean): Promise<Workbook1Plan | null>;
  liveLevels(): Promise<readonly LiveReportLevel[]>;
  snapshot(snapshotId: string): Promise<unknown>;
  interests(input: ReportPlanningInput): Promise<readonly string[]>;
  report(event: ReportPlanEvent): void;
}

export interface ReportPlanningInput {
  attemptId: string;
  parentId: string;
  childId: string;
  result: Pick<PlacementResult, "start" | "status" | "workingLevel">;
  pins: readonly Pick<PinnedLevel, "levelId" | "levelName">[];
  topicTitles: Readonly<Record<string, string>>;
  schoolGrade: number;
  postal: string | null;
}

export interface ReportPlanning {
  enrolment: ReportEnrolment | null;
  path: ReportPath;
  workbook1: (ReportStart & { stillStarts: boolean; foundationGrade: string | null }) | null;
  plan: Workbook1Plan | null;
  /** The preview still needs to match the current render inputs. This checks the live snapshot hash only. */
  liveSnapshotMatches: boolean;
}

type PlanningMode = "full" | "saved-start" | "retain-start";

export function reportPlanningMode(floor: string | null, reportOnly: boolean, savedStartOnly = false): PlanningMode {
  if (savedStartOnly || (floor !== null && reportOnly)) return "saved-start";
  return floor === null ? "full" : "retain-start";
}

export function unresolvedFloorStart(
  floor: string | null, planning: ReportPlanning | undefined, reportOnly: boolean, mode: PlanningMode,
): string | null {
  if (reportOnly) return planning?.workbook1?.stillStarts ? null : floor;
  return !planning?.workbook1 && (mode === "saved-start" || planning?.enrolment === "none") ? floor : null;
}

/** Workbooks start at this level. */
const LOWEST_SOLD_LEVEL = 3;

/**
 * An earlier test's start in another level is not this child's once a newer test starts them below the levels sold
 * (UNI-383): no book can be made from it, so the report must not name it. Any other saved start stays.
 */
function replacedByLowerStart(committed: CommittedStart | null, start: PlacementResult["start"]): boolean {
  const level = topicCodeParts(start?.topicId)?.levelName;
  const position = level === undefined ? null : ladderPosition(level);
  return committed !== null && !committed.fromAttempt && committed.levelId !== start?.levelId
    && position !== null && position < LOWEST_SOLD_LEVEL;
}

/** Read saved starts without claiming a plan when the caller selects a read-only mode. */
export async function buildReportPlanning(
  store: ReportPlanningStore, input: ReportPlanningInput, mode: PlanningMode = "full",
): Promise<ReportPlanning> {
  const { result, pins, schoolGrade } = input;
  const workingLevelName = result.status === "clear" ? null : pins.find(({ levelId }) => result.workingLevel === levelId)?.levelName ?? null;
  let fallback: ReportStart | null = null;
  let committed: CommittedStart | null = null;
  let committedTopic: ReportStart | null = null;
  let enrolment: ReportPlanning["enrolment"] = null;
  let plan: Workbook1Plan | null = null;
  let failed = false;
  let levels: readonly LiveReportLevel[] = [];
  const attemptStart = result.start;

  try {
    ({ enrolment, committed } = await store.state(input));
    if (replacedByLowerStart(committed, attemptStart)) committed = null;
  } catch {
    store.report("report_plan_failed");
  }

  const canPlan = mode === "full" || (mode === "retain-start" && (!committed || committed.fromAttempt));

  if (result.status !== "clear") {
    const parts = topicCodeParts(attemptStart?.topicId);
    const title = attemptStart && input.topicTitles[attemptStart.topicId]?.trim();
    if (attemptStart && parts && title) {
      fallback = {
        code: attemptStart.topicId, levelId: attemptStart.levelId, levelName: parts.levelName,
        title,
        index: parts.topic, total: null,
      };
    }

    if (!canPlan && enrolment === "none" && committed) {
      try {
        const saved = await store.readSavedPlan(input);
        if (saved?.start.levelId === committed.levelId && saved.books[0]?.sheets[0]?.sheetId === committed.sheetId) {
          plan = saved;
        }
      } catch {
        store.report("report_plan_failed");
      }
    }

    try {
      if (enrolment === "none" && (canPlan || committed)) {
        const levelId = committed?.levelId ?? attemptStart?.levelId;
        // Keep an already saved plan readable when the live catalogue cannot be read.
        let liveReadOk = true;
        levels = await store.liveLevels().catch(() => {
          liveReadOk = false;
          return [];
        });
        const level = levels.find((one) => one.levelId === levelId);
        // The catalogue reads and the start level is not in it: a level frozen for the placement test only (UNI-330) is
        // not live until its full workbook freeze, and a level may have left live. Whether no level or other levels are
        // live, there is no Workbook 1 to build, which is no failure; a plan saved earlier stays readable.
        const notLive = liveReadOk && !level && levelId !== undefined;
        const index = level?.topics.findIndex((topic) => committed ? topic.sheets.includes(committed.sheetId) : topic.code === attemptStart?.topicId) ?? -1;
        const topic = level?.topics[index];
        if (level && topic) {
          fallback = {
            code: topic.code, title: committed ? topic.title : fallback?.title ?? topic.title, levelId: level.levelId, levelName: level.levelName,
            index: index + 1, total: level.topics.length,
          };
          if (committed) committedTopic = fallback;
        }

        if (canPlan) {
          const requestedStart = committed ?? attemptStart;
          if (notLive) {
            // A read error of the saved plan is still a failure (caught below).
            if (store.savedPlan) plan = await store.savedPlan(input);
            else {
              const saved = await store.planOnce(input, async () => null);
              if (saved.status === "ready") plan = saved.plan;
            }
          }
          const stored = notLive ? null : await store.planOnce(input, async () => {
            if (!level || !requestedStart) return null;
            const read = validateSnapshot(await store.snapshot(level.snapshotId));
            if (!read.ok || read.snapshot.level.id !== level.levelId) return null;
            return planWorkbook1({
              childId: input.childId, snapshot: read.snapshot, snapshotHash: level.hash,
              start: requestedStart, postal: input.postal,
              interests: read.snapshot.stories ? await store.interests(input) : [],
            });
          });
          if (stored?.status === "ready") plan = stored.plan;
          if (stored?.status === "busy") store.report("report_plan_busy");
          failed = !liveReadOk || stored?.status === "failed";
        }
      }
    } catch {
      failed = true;
    }
    if (failed) store.report("report_plan_failed");
    const comparison = committed ? committedTopic : fallback;
    if (plan && comparison && (plan.start.levelId !== comparison.levelId || plan.start.code !== comparison.code)) {
      store.report("report_start_mismatch");
    }
  }

  // Without a matching saved plan or live topic, leave the committed start unnamed.
  const selectedStart = plan?.start ?? (committed ? committedTopic : fallback);
  const start = selectedStart && { ...selectedStart, title: reportTopicLabel(selectedStart.code, selectedStart.title) };
  if (attemptStart && result.status !== "clear" && enrolment === "none" && !start) store.report("report_text_missing");
  const topicsByLevel = new Map(levels.map(({ levelName, topics }) => [
    levelName, topics.map(({ code, title }) => ({ code, title: reportTopicLabel(code, title) })),
  ]));
  const stillStarts = committed !== null && !committed.fromAttempt;
  const path = reportPath({
    schoolGrade, workingLevelName, start, topicsByLevel,
    showProjection: enrolment === "none" && plan !== null,
  });
  const knownStartLevel = start && topicCodeParts(start.code)?.levelName;
  const foundationGrade = (committed === null || committed.fromAttempt) && knownStartLevel && workingLevelName
    && (ladderPosition(knownStartLevel) ?? Infinity) < (ladderPosition(workingLevelName) ?? 0)
    ? reportGradeLabel(knownStartLevel) : null;
  return {
    enrolment,
    path,
    workbook1: start && enrolment === "none" ? { ...start, stillStarts, foundationGrade } : null,
    plan,
    liveSnapshotMatches: levels.some(({ levelId, hash }) => levelId === plan?.start.levelId && hash === plan.snapshotHash),
  };
}
