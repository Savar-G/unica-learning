import type { AttemptV2Result } from "@/lib/assessment-v2-attempt/types";
import { fillWording as fill, fixedWording as word, topicNames, type ReportState, type TopicName } from "@/lib/report-wording";
import { NEXT_STEP_ANCHOR } from "@/lib/report-anchors";
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { reportFindings, type ReportQuestion } from "./findings";
import { reportGradeLabel, reportPath, startLevelName, type ReportPath } from "./path";
import type { ReportPlanning } from "./planning";
import { earlySignLimitNote, liveFloorOf, retainedFloorRecommendation, topPassCopy, type V2ReportInput } from "./view";
import { catchUpRoad } from "./catch-up-road";
import type { ReportTopic } from "./workbook-plan";

interface TestedGrade {
  levelName: string;
  topics: readonly { code: string }[];
}

interface ReportCardInput {
  attempt: Pick<V2ReportInput, "grade" | "levels" | "liveLevels" | "higherLevelsComing" | "questionLimit" | "topicTitles"> & { result: AttemptV2Result };
  childName: string | null;
  regionLabel: string | null;
  dateLabel: string;
  schoolGrade: string;
  subdivision?: string | null;
  dashboardHref: string;
  planning?: ReportPlanning;
  curriculumPath?: ReportPath;
  /** The levels this test pinned, lowest first. They only draw later grades on the road, where the path has no topics to read. */
  testedGrades?: readonly TestedGrade[];
  questions: ReadonlyMap<string, ReportQuestion[]>;
  startPlanHref: string | null;
  callHref: string;
  /** A verified top-level Clear whose Start Plan joins the workbook waitlist: the card reads like any other report. */
  clearWaitlist?: boolean;
  onMissingTopic?: () => void;
}

export function schoolGradeLabel(grade: number, subdivision: string | null): string {
  return subdivision === "QC" && grade >= 7 && grade <= 11 ? `Secondary ${grade - 6}` : reportGradeLabel(String(grade));
}

function localizedGrade(levelName: string, subdivision: string | null | undefined): string {
  return levelName.startsWith("Calc ") ? levelName : schoolGradeLabel(Number(levelName), subdivision ?? null);
}

const APPROVED_ROUND_8_ROAD_EXAMPLE = {
  level: "6",
  steps: [
    { from: 4, through: 6, name: "Adding fractions and mixed numbers" },
    { from: 7, through: 13, name: "Order of operations with fractions" },
    { from: 14, through: 20, name: "Decimals and fractions together" },
  ],
};

function approvedExampleSteps(measured: string | undefined, steps: ReportPath["steps"]): ReportPath["steps"] {
  const example = APPROVED_ROUND_8_ROAD_EXAMPLE;
  if (measured !== example.level) return steps;
  const topics = steps.flatMap((step) => step.topics);
  const first = example.steps[0].from;
  const last = example.steps[example.steps.length - 1].through;
  // Use the authored labels only when the entire path matches the approved example.
  if (topics.length !== last - first + 1 || topics.some(({ code }, index) => code !== `${example.level}-${first + index}`)) return steps;
  return example.steps.map(({ from, through, name }) => ({
    name, topics: topics.slice(from - first, through - first + 1),
  }));
}

function roadSteps(steps: ReportPath["steps"]) {
  const stretches = steps.flatMap((step) => {
    const stretches: { name: string; grade: string | null; topics: ReportTopic[] }[] = [];
    for (const topic of step.topics) {
      const parts = topicCodeParts(topic.code);
      const grade = parts ? reportGradeLabel(parts.levelName) : null;
      const stretch = stretches.at(-1);
      if (stretch && stretch.grade === grade) stretch.topics.push(topic);
      else stretches.push({ grade, name: stretches.length === 0 ? step.name : topic.title, topics: [topic] });
    }
    return stretches;
  });
  // Splitting a mixed-grade step can add a fourth stretch. Combine neighbours in the same grade first.
  while (stretches.length > 3) {
    const adjacent = stretches.findIndex((stretch, index) => stretch.grade === stretches[index + 1]?.grade);
    const first = stretches[adjacent];
    const next = stretches[adjacent + 1];
    if (!first || !next) break;
    first.topics.push(...next.topics);
    stretches.splice(adjacent + 1, 1);
  }
  return stretches.map(({ name, grade, topics }) => {
    const size = topics.length;
    const topicCount = fill("reach.topicCount", { topics: size });
    return { name, grade, topics, size, topicCount, label: grade ? fill("reach.stepMeta", { W: grade, topics: size }) : topicCount };
  });
}

/** Every topic in a whole later grade, or null when some could not be read: the road draws each grade by its topic count. */
function wholeGradeTopics({ levelName, topics }: TestedGrade): number | null {
  const complete = topics.every(({ code }, index) => {
    const parts = topicCodeParts(code);
    return parts?.levelName === levelName && parts.topic === index + 1;
  });
  return complete && topics.length > 0 ? topics.length : null;
}

/** The report of a paused account: the results only, with no next step, plan contents or call offer. */
export function pausedReportCard(view: ReportCardView): ReportCardView {
  return { ...view, next: { ...view.next, plan: null, call: null, clearCall: null, dashboard: null }, included: null };
}

/** The redesigned card uses the level the child starts in and the separately resolved Workbook 1 start. */
export function reportCardView(input: ReportCardInput) {
  const { attempt, planning, questions, startPlanHref, schoolGrade, dateLabel } = input;
  const { result, grade, levels, topicTitles } = attempt;
  const clear = result.status === "clear";
  const measured = clear ? levels.at(-1)?.levelName : startLevelName(result, levels) ?? undefined;
  if (!measured && !clear) return null;
  const child = input.childName ?? "your child";
  const level = measured ? levelLabel(measured) : "";
  const floor = clear ? null : liveFloorOf(result.start, attempt.liveLevels);
  const W = measured ? reportGradeLabel(measured) : "";
  const S = schoolGrade;
  const difference = measured ? (ladderPosition(measured) ?? grade) - grade : 0;
  const path = input.curriculumPath ?? planning?.path ?? reportPath({
    workingLevelName: measured ?? null, schoolGrade: grade, start: null, showProjection: false, topicsByLevel: new Map(),
  });
  const goal = path.goal;
  const enrolment = planning?.enrolment;
  // A Clear with the waitlist aims at the next grade, the way every other report shows its goal (decision 2026-12-12).
  const clearWaitlist = clear && input.clearWaitlist === true && measured !== undefined;
  const starting = clear ? clearWaitlist : enrolment === "none";
  const enrolled = enrolment === "existing" || enrolment === "v2-book";
  const nextGrade = clearWaitlist ? String((ladderPosition(measured) ?? Number(measured)) + 1) : null;
  const G = nextGrade ? localizedGrade(nextGrade, input.subdivision)
    : !clear && goal ? localizedGrade(goal.levelName, input.subdivision) : null;
  const onMissingTopic = input.onMissingTopic ?? (() => {});
  const start = planning?.workbook1 ?? null;
  const floorRecommendation = retainedFloorRecommendation(floor, result, start);
  const subline = clear ? null
    : floorRecommendation ? floorRecommendation
    : level.startsWith("Calc ") ? fill("where.startCalc", { child })
    : fill("where.startWork", { level, W }, { onMissing: onMissingTopic });
  const names = topicNames(topicTitles, { testData: false });
  const findings = reportFindings(result, names, questions, onMissingTopic);
  const startName = start ? topicNames({ [start.code]: start.title }, { testData: false }).name(start.code) : null;
  const assessed = result.start ? names.name(result.start.topicId) : null;
  // The cause line names at most two gaps (lowest first); the wording has no form for more.
  const shownGaps = result.gapTopics.slice(0, 2);
  const gaps = shownGaps.map((gap) => names.name(gap.topicId));
  const namedGaps = gaps.filter((name): name is TopicName => name !== null);
  if (namedGaps.length !== gaps.length) onMissingTopic();
  const cause = namedGaps.length !== gaps.length || (clear && !namedGaps.length)
    ? null
    : namedGaps.length === 2 ? fill("found.causeTwo", { gaps: namedGaps })
    : namedGaps.length === 1 ? fill("found.causeOne", { gaps: namedGaps })
    : result.rootCauseStatus === "checked" ? fill("found.causeChecked", { start: assessed })
    : result.rootCauseStatus === "not-checked" ? word("found.causeNotChecked") : null;
  const weak = start && starting && shownGaps.every((gap) => gap.source === "builds-on" && gap.explains.topicId === start.code)
    && namedGaps.length === gaps.length && startName ? [startName] : null;
  const causeDetail = result.rootCauseStatus === "not-checked" && namedGaps.length
    ? word("found.causeNotCheckedRest")
    : weak && namedGaps.length === 2 ? fill("found.causeWorkbookTwo", { weak })
    : weak && namedGaps.length === 1 ? fill("found.causeWorkbookOne", { weak }) : null;
  const catchUp = difference < -1 && G ? catchUpRoad(path, grade, start) : null;
  const catchUpView = catchUp && G ? {
    ...catchUp,
    grades: catchUp.grades.map((stretch) => ({ ...stretch, label: localizedGrade(stretch.levelName, input.subdivision) })),
    goal: G,
    estimate: `${child} reaches ${G} after about Workbook ${catchUp.lastBook}, if each topic is mastered the first time. When a topic needs more practice, the next workbook gives it.`,
  } : null;
  const steps = roadSteps(approvedExampleSteps(measured, path.steps));
  const stepGrades = new Set(steps.map(({ grade }) => grade));
  // The path ends at the first grade without a live workbook. The road can still name and size the grades the test pinned.
  const tested = input.testedGrades ?? [];
  const beyond = path.stopsAt === null ? -1 : tested.findIndex(({ levelName }) => levelName === path.stopsAt);
  const pinned = beyond < 0 ? [] : tested.slice(beyond).map(({ levelName, topics }) => ({ levelName, topics, label: reportGradeLabel(levelName), fromTest: true }));
  const laterGrades = [...[...path.towardGoal, ...path.afterGoal].map((row) => ({ ...row, fromTest: false })), ...pinned].filter(({ label }) => !stepGrades.has(label)).slice(0, 2)
    .map((row) => ({ ...row, size: wholeGradeTopics(row) }));
  // A grade that cannot be counted cannot be drawn to scale, and nothing can follow it.
  const unread = laterGrades.findIndex(({ size }) => size === null);
  const continuation = unread < 0 ? laterGrades : laterGrades.slice(0, unread);
  const firstAhead = continuation.findIndex(({ levelName }) => (ladderPosition(levelName) ?? 0) > grade);
  const roadTopics = new Set(steps.flatMap(({ topics }) => topics.map(({ code }) => code)));
  const otherTowardGoalTopics = path.towardGoal.flatMap(({ topics }) => topics.filter(({ code }) => !roadTopics.has(code)));
  const afterGoalTopics = path.afterGoal.flatMap(({ topics }) => topics);
  const topicCount = steps.reduce((sum, step) => sum + step.size, 0);
  const showReach = !clear && !enrolled && (starting && start !== null || topicCount > 0 || catchUpView !== null);
  const startLabel = clear && !clearWaitlist ? null : fill("next.start", { child }) ?? fill("next.start", { child: "your child" });
  const { callHref } = input;

  const state: ReportState = {
    status: clear ? "clear" : result.status === "early-sign" ? "early" : "placed",
    fit: clear ? null : difference < 0 ? "behind" : difference > 0 ? "ahead" : "at",
    start: enrolled ? "hasPlan" : start?.stillStarts ? "written" : "new",
    rush: "none",
    ...(clearWaitlist ? { clearWaitlist: true } : {}),
  };
  const topPass = clear ? topPassCopy(attempt, input.childName, onMissingTopic) : null;
  const clearLine = topPass ? [topPass.line, topPass.higherLevels].filter(Boolean).join(" ") || null : null;
  const emailComparison = topPass ? topPass.line
    : level.startsWith("Calc ") ? fill("where.aheadCalc", { child, level })
    : difference < 0 ? fill("where.behind", { child, level, W, S })
    : difference === 0 ? fill("where.at", { child, level, W, S })
    : difference === 1 ? fill("where.ahead", { child, level, W, S })
    : fill("where.aheadMore", { child, level, W, S, k: difference });

  const placementLevel = topPass?.headline ?? fill("where.level", { level });
  const emailHeadline = clear ? placementLevel : fill("email.headline", { child, level: placementLevel });

  return {
    state, emailHeadline, emailComparison,
    emailPlacementDetails: topPass ? [topPass.gapLine, topPass.higherLevels] : [],
    title: fill("header.title", { child }),
    help: word("header.topHelp"),
    schoolGrade: input.regionLabel ? fill("header.schoolGrade", { S, region: input.regionLabel }) : fill("header.schoolGradeOnly", { S }),
    date: fill("header.resultsFrom", { testDate: dateLabel }),
    placement: {
      title: fill("where.title", { child }),
      label: clear ? word("where.label") : floorRecommendation ? "Test recommendation" : word("where.startLabel"),
      level: placementLevel,
      subline,
      clearLine,
      earlySign: !floor && result.status === "early-sign" ? earlySignLimitNote(attempt.questionLimit) : null,
      foundations: starting && start && result.status === "early-sign" ? word("where.early") : null,
      goalLabel: word("where.goalLabel"),
      goal: G ? fill("where.goal", { G }) : null,
      timing: G ? word("where.goalTimingPace") : null,
    },
    found: {
      ...findings,
      title: word("found.title"),
      strongTitle: fill("found.strong", { child }),
      workTitle: fill("found.work", { child }),
      emptyWork: word("found.emptyWork"),
      cause,
      causeHasGap: namedGaps.length > 0,
      causeDetail,
    },
    reach: showReach ? {
      title: fill("reach.title", { child }),
      heading: catchUpView ? `${child}'s road to ${catchUpView.goal}: ${catchUpView.grades.length} grades.`
        : topicCount > 0 ? fill("reach.head", { child, G, topics: topicCount }) : null,
      catchUp: catchUpView,
      child,
      steps,
      startMarker: fill("reach.startsHere", { child }),
      schoolGrade: { grade: reportGradeLabel(String(grade)), label: fill("reach.schoolGrade", { child }) },
      continuation: continuation.map(({ levelName, label, size, fromTest }, index) => {
        const position = ladderPosition(levelName);
        const relation = position === grade ? "school" : position !== null && position > grade ? "ahead" : null;
        return {
          grade: label, levelName, relation, size: size ?? 0,
          /** Known only from the test, not from a live workbook. The phone road leaves these out. */
          fromTest,
          annotation: relation === "school" ? fill("reach.schoolGrade", { child })
            : index === firstAhead ? word("reach.aheadOfSchool") : null,
        };
      }),
      goalMarker: word("reach.goal"),
      // The next grade after Grade 12 is Calc, which the school-grade slot never takes: that child gets the plain line.
      afterGoal: difference < 0 && grade < 12
        ? fill("reach.thenBehind", { child, afterS: localizedGrade(String(grade + 1), input.subdivision) })
        : catchUpView ? `Then keep going at ${child}'s own pace.` : fill("reach.then", { child }),
      start: !start ? null : start.stillStarts ? fill("reach.workbookStill", { start: startName })
        : start.index && start.total ? fill("reach.workbookStart", { start: startName, i: start.index, N: start.total, W: reportGradeLabel(start.levelName) })
        : fill("reach.workbookFallback", { start: startName }),
      topicGroups: catchUpView ? [
        ...catchUpView.grades.map(({ label, topics, firstTopic }) => ({
          label: `${label} · ${fill("reach.topicCount", { topics: topics.length })}`, topics, firstTopic,
        })),
      ] : [
        ...steps.map(({ name, topics }, index) => ({ label: `Step ${index + 1}: ${name}`, topics })),
        ...(otherTowardGoalTopics.length ? [{ label: word("reach.moreBeforeGoal"), topics: otherTowardGoalTopics }] : []),
        ...(afterGoalTopics.length ? [{ label: word("reach.moreAfterGoal"), topics: afterGoalTopics }] : []),
      ],
      seeEvery: word("reach.seeEvery"),
      nextLevel: !catchUpView && path.stopsAt ? word("reach.nextLevel") : null,
      curriculum: word("reach.curriculum"),
    } : null,
    next: {
      id: NEXT_STEP_ANCHOR, title: word("next.band"), heading: fill("next.head", { child }),
      startLabel,
      plan: starting && startLabel && startPlanHref ? { label: startLabel, href: startPlanHref } : null,
      call: starting && callHref ? { ask: word("next.callAsk"), label: word("next.callLink"), href: callHref } : null,
      clearCall: clear && !clearWaitlist && callHref
        ? { heading: fill("next.clearHead", { child }), label: word("next.clearButton"), href: callHref } : null,
      dashboard: (clear ? enrolment === "v2-book" : enrolled)
        ? { label: fill("next.dashboard", { child }), href: input.dashboardHref } : null,
    },
    included: starting ? {
      title: word("included.title"),
      // The sample pages follow where the workbooks start: a Clear's next level, Workbook 1's level, or the measured level.
      sampleLevel: nextGrade ?? start?.levelName ?? measured ?? "",
      previewLabel: fill("included.workbooksLink", { child }),
      close: word("included.viewerClose"),
      previous: word("included.viewerBack"),
      next: word("included.viewerNext"),
      items: [
        { id: "workbook", title: word("included.workbooks"), description: word("included.workbooksText") },
        { id: "marking", title: word("included.marking"), description: word("included.markingText") },
        { id: "maya", title: word("included.maya"), description: fill("included.mayaText", { child }) },
        { id: "dashboard", title: word("included.dashboard"), description: fill("included.dashboardText", { child }) },
      ],
    } : null,
    full: {
      title: fill("full.title", { child }),
      lead: fill("full.lead", { child }),
      open: fill("full.open", { child }),
      hide: word("full.close"),
      prompt: word("full.question"),
      yourAnswer: fill("full.yourAnswer", { child }),
      resultLabel: word("full.resultStatus"),
      answer: word("full.answer"),
      right: word("full.right"),
      incorrect: word("full.incorrect"),
      adapts: fill("full.adapts", { child }),
      groups: [
        { id: "facts", title: word("full.facts"), rows: findings.full.filter((row) => row.levelId === null) },
        ...levels.map(({ levelId, levelName }) => ({
          id: levelId, title: levelName.startsWith("Calc")
            ? fill("full.levelCalc", { level: levelLabel(levelName) })
            : fill("full.level", { level: levelLabel(levelName), W: reportGradeLabel(levelName) }),
          rows: findings.full.filter((row) => row.levelId === levelId),
        })),
      ].filter(({ rows }) => rows.length > 0),
      laterGroups: levels.flatMap(({ levelId, levelName }) => {
        const rows = findings.later.get(levelId);
        return rows?.length ? [{ id: levelId, title: fill("full.later", { W: reportGradeLabel(levelName) }), rows }] : [];
      }),
      laterNote: fill("full.laterNote", { child }),
    },
    question: {
      seeMultiplication: word("found.seeMultiplication"),
      seeOne: word("found.seeQuestion"), seeMany: word("found.seeQuestions"),
      label: word("found.question"), wrote: fill("found.wrote", { child }), answer: word("found.answer"),
      right: word("full.right"), incorrect: word("full.incorrect"),
    },
    footer: fill("footer.line", { year: Number(dateLabel.slice(-4)) }),
  };
}

export type ReportCardView = NonNullable<ReturnType<typeof reportCardView>>;
