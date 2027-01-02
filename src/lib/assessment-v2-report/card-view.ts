import type { AttemptV2Result } from "@/lib/assessment-v2-attempt/types";
import { fillWording as fill, fixedWording as word, topicNames, type ReportState, type TopicName } from "@/lib/report-wording";
import { NEXT_STEP_ANCHOR } from "@/lib/report-anchors";
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { reportFindings, type ReportQuestion } from "./findings";
import { reportGradeLabel, reportPath, startLevelName, stopsBeforeGoal, type ReportPath } from "./path";
import type { ReportPlanning } from "./planning";
import { liveFloorOf, retainedFloorRecommendation, topPassCopy, type V2ReportInput } from "./view";
import { catchUpRoad } from "./catch-up-road";
import type { ReportTopic } from "./workbook-plan";

interface ReportCardInput {
  attempt: Pick<V2ReportInput, "grade" | "levels" | "liveLevels" | "higherLevelsComing" | "topicTitles"> & { result: AttemptV2Result };
  childName: string | null;
  regionLabel: string | null;
  dateLabel: string;
  schoolGrade: string;
  subdivision?: string | null;
  dashboardHref: string;
  planning?: ReportPlanning;
  curriculumPath?: ReportPath;
  questions: ReadonlyMap<string, ReportQuestion[]>;
  startPlanHref: string | null;
  callHref: string;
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
  if (topics.length !== last - first + 1 || topics.some(({ code }, index) => code !== `${example.level}-${first + index}`)) return steps;
  return example.steps.map(({ from, through, name }) => ({
    name, topics: topics.slice(from - first, through - first + 1),
  }));
}

const STEP_TOPICS = 5;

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
  while (stretches.length > 3) {
    const adjacent = stretches.findIndex((stretch, index) => stretch.grade === stretches[index + 1]?.grade);
    const first = stretches[adjacent];
    const next = stretches[adjacent + 1];
    if (!first || !next) break;
    first.topics.push(...next.topics);
    stretches.splice(adjacent + 1, 1);
  }
  const severalGrades = new Set(stretches.map(({ grade }) => grade)).size > 1;
  return stretches.map(({ name, grade, topics }, index) => {
    const shown = topics.length > STEP_TOPICS ? topics.slice(0, STEP_TOPICS - 1) : topics;
    const more = topics.length - shown.length;
    return {
      name, grade, topics, shown,
      heading: fill("reach.step", { i: index + 1 }),
      label: severalGrades && grade ? fill("reach.stepMeta", { W: grade, topics: topics.length }) : null,
      more: more > 0 ? fill("reach.moreTopics", { n: more }) : null,
    };
  });
}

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
  const clearWaitlist = clear && input.clearWaitlist === true && measured !== undefined;
  const starting = clear ? clearWaitlist : enrolment === "none";
  const enrolled = enrolment === "existing" || enrolment === "v2-book";
  const nextGrade = clearWaitlist ? String((ladderPosition(measured) ?? Number(measured)) + 1) : null;
  const G = nextGrade ? localizedGrade(nextGrade, input.subdivision)
    : !clear && goal ? localizedGrade(goal.levelName, input.subdivision) : null;
  const onMissingTopic = input.onMissingTopic ?? (() => {});
  const start = planning?.workbook1 ?? null;
  const floorRecommendation = retainedFloorRecommendation(floor, result, start);
  const levelLine = clear ? null
    : floorRecommendation ? floorRecommendation
    : level.startsWith("Calc ") ? fill("where.startCalc", { level, child })
    : fill("where.startWork", { level, W }, { onMissing: onMissingTopic });
  const names = topicNames(topicTitles, { testData: false });
  const findings = reportFindings(result, names, questions, onMissingTopic);
  const startName = start ? topicNames({ [start.code]: start.title }, { testData: false }).name(start.code) : null;
  const assessed = result.start ? names.name(result.start.topicId) : null;
  const shownGaps = result.gapTopics.slice(0, 2);
  const gaps = shownGaps.map((gap) => names.name(gap.topicId));
  const namedGaps = gaps.filter((name): name is TopicName => name !== null);
  if (namedGaps.length !== gaps.length) onMissingTopic();
  const allNamed = namedGaps.length === gaps.length;
  const causes = namedGaps.filter((_, index) => shownGaps[index].source === "builds-on");
  const others = namedGaps.filter((_, index) => shownGaps[index].source === "hole");
  const cause = !allNamed ? null
    : causes.length === 2 ? fill("found.causeTwo", { gaps: causes })
    : causes.length === 1 ? fill("found.causeOne", { gaps: causes })
    : !clear && !others.length && result.rootCauseStatus === "checked" ? fill("found.causeChecked", { start: assessed }) : null;
  const alsoPractise = allNamed && others.length ? fill("found.alsoPractise", { gaps: others }) : null;
  const catchUp = difference < -1 && G ? catchUpRoad(path, grade, start) : null;
  const catchUpView = catchUp && G ? {
    ...catchUp,
    grades: catchUp.grades.map((stretch) => ({ ...stretch, label: localizedGrade(stretch.levelName, input.subdivision) })),
    goal: G,
    estimate: `${child} reaches ${G} after about Workbook ${catchUp.lastBook}, if each topic is mastered the first time. When a topic needs more practice, the next workbook gives it.`,
  } : null;
  const steps = roadSteps(approvedExampleSteps(measured, path.steps));
  const roadTopics = new Set(steps.flatMap(({ topics }) => topics.map(({ code }) => code)));
  const otherTowardGoalTopics = path.towardGoal.flatMap(({ topics }) => topics.filter(({ code }) => !roadTopics.has(code)));
  const afterGoalTopics = path.afterGoal.flatMap(({ topics }) => topics);
  const topicCount = steps.reduce((sum, step) => sum + step.topics.length, 0);
  const showReach = !clear && !enrolled && (starting && start !== null || topicCount > 0 || catchUpView !== null);
  const roadTopicCount = catchUpView ? catchUpView.grades.reduce((sum, { topics }) => sum + topics.length, 0) : topicCount;
  const reachesGoal = catchUpView !== null || (otherTowardGoalTopics.length === 0 && !stopsBeforeGoal(path));
  const goalTiming = !G ? null
    : showReach && reachesGoal && roadTopicCount > 0 ? fill("where.goalDistance", { G, topics: roadTopicCount, child })
    : fill("where.goalTimingPace", { child, G });
  const afterGoal = difference < 0 && grade < 12
    ? fill("reach.thenBehind", { child, afterS: localizedGrade(String(grade + 1), input.subdivision) })
    : catchUpView ? `Then keep going at ${child}'s own pace.` : fill("reach.then", { child });
  const goalCard = G ? {
    grade: G,
    lines: [fill(difference < 0 ? "reach.goalSchool" : "reach.goalAhead", { child }), afterGoal].filter((line) => line !== null),
  } : null;
  const startLabel = clear ? null : fill("next.start", { child }) ?? fill("next.start", { child: "your child" });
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
    child,
    schoolGrade: input.regionLabel ? fill("header.schoolGrade", { S, region: input.regionLabel }) : null,
    date: fill("header.resultsFrom", { testDate: dateLabel }),
    scale: measured && ladderPosition(measured) !== null
      ? { level: ladderPosition(measured)!, levelLabel: level, grade, gradeLabel: S, passed: clear } : null,
    placement: {
      title: fill("where.title", { child }),
      level: placementLevel,
      headline: clear ? placementLevel : floorRecommendation ? fill("where.recommends", { level }) : fill("where.starts", { child, level }),
      levelLine,
      clearLine,
      goal: G ? fill("where.goal", { G }) : null,
      goalLine: G ? fill("where.goalLine", { G }) : null,
      goalTiming,
    },
    found: {
      ...findings,
      title: word("found.title"),
      strongTitle: fill("found.strong", { child }),
      workTitle: fill("found.work", { child }),
      emptyWork: word("found.emptyWork"),
      cause,
      causeHasGap: namedGaps.length > 0,
      alsoPractise,
    },
    reach: showReach ? {
      title: fill("reach.title", { child }),
      heading: catchUpView ? `${child}'s road to ${catchUpView.goal}: ${catchUpView.grades.length} grades.`
        : reachesGoal && topicCount > 0 ? fill("reach.head", { child, G, topics: topicCount }) : null,
      catchUp: catchUpView,
      child,
      steps,
      goalCard,
      afterGoal,
      start: !start ? null : start.stillStarts ? fill("reach.workbookStill", { start: startName })
        : start.index && start.total ? fill("reach.workbookStart", { start: startName, i: start.index, N: start.total, W: reportGradeLabel(start.levelName) })
        : fill("reach.workbookFallback", { start: startName }),
      topicGroups: catchUpView ? [
        ...catchUpView.grades.map(({ label, topics, firstTopic }) => ({
          label: `${label}: ${fill("reach.topicCount", { topics: topics.length })}`, topics, firstTopic,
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
      start: !starting || !start ? null
        : fill(start.stillStarts ? "reach.workbookStill" : "reach.workbookFallback", { start: startName }),
      plan: starting && startLabel && startPlanHref ? { label: startLabel, href: startPlanHref } : null,
      call: starting && callHref ? { ask: word("next.callAsk"), label: word("next.callLink"), href: callHref } : null,
      clearCall: clear && !clearWaitlist && callHref
        ? { heading: fill("next.clearHead", { child }), label: word("next.clearButton"), href: callHref } : null,
      dashboard: (clear ? enrolment === "v2-book" : enrolled)
        ? { label: fill("next.dashboard", { child }), href: input.dashboardHref } : null,
    },
    included: starting ? {
      title: word("included.title"),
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
      squares: word("full.squares"),
      laterTopics: word("full.laterTopics"),
      laterShort: findings.later.size > 0 ? fill("full.laterShort", { child }) : null,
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
      like: word("found.like"),
      seeMultiplication: word("found.seeMultiplication"),
      seeMany: word("found.seeQuestions"),
      label: word("found.question"), wrote: fill("found.wrote", { child }), answer: word("found.answer"),
      right: word("full.right"), incorrect: word("full.incorrect"),
    },
    footer: fill("footer.line", { year: Number(dateLabel.slice(-4)) }),
  };
}

export type ReportCardView = NonNullable<ReturnType<typeof reportCardView>>;
