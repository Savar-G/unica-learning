import type { AttemptV2Result } from "@/lib/assessment-v2-attempt/types";
import { fillWording as fill, fixedWording as word, topicNames, type ReportState, type TopicName } from "@/lib/report-wording";
import { NEXT_STEP_ANCHOR } from "@/lib/report-anchors";
import { ladderPosition, levelLabel, topicCodeParts } from "@/lib/workbook-v2-bank/level-names";
import { reportFindings, type ReportQuestion } from "./findings";
import { goalMonthsOf, reportGradeLabel, reportPath, type ReportPath } from "./path";
import type { ReportPlanning } from "./planning";
import { floorPlacement, liveFloorOf, retainedFloorRecommendation, topPassCopy, type V2ReportInput, type V2ReportView } from "./view";

interface ReportCardInput {
  attempt: Pick<V2ReportInput, "grade" | "levels" | "liveLevels" | "higherLevelsComing" | "topicTitles"> & { result: AttemptV2Result };
  childName: string | null;
  regionLabel: string | null;
  dateLabel: string;
  schoolGrade: string;
  subdivision?: string | null;
  dashboardHref: string;
  planning?: ReportPlanning;
  questions: ReadonlyMap<string, ReportQuestion[]>;
  startPlanHref: string | null;
  callHref: string;
  onMissingTopic?: () => void;
}

export function schoolGradeLabel(grade: number, subdivision: string | null): string {
  return subdivision === "QC" && grade >= 7 && grade <= 11 ? `Secondary ${grade - 6}` : reportGradeLabel(String(grade));
}

function localizedGrade(levelName: string, subdivision: string | null | undefined): string {
  return levelName.startsWith("Calc ") ? levelName : schoolGradeLabel(Number(levelName), subdivision ?? null);
}

function roadSteps(steps: ReportPath["steps"]) {
  const stretches = steps.flatMap((step) => {
    const stretches: { name: string; grade: string | null; size: number }[] = [];
    for (const topic of step.topics) {
      const parts = topicCodeParts(topic.code);
      const grade = parts ? reportGradeLabel(parts.levelName) : null;
      const stretch = stretches.at(-1);
      if (stretch && stretch.grade === grade) stretch.size++;
      else stretches.push({ grade, name: stretches.length === 0 ? step.name : topic.title, size: 1 });
    }
    return stretches;
  });
  // Splitting a mixed-grade step can add a fourth stretch. Combine neighbours in the same grade first.
  while (stretches.length > 3) {
    const adjacent = stretches.findIndex((stretch, index) => stretch.grade === stretches[index + 1]?.grade);
    const first = stretches[adjacent];
    const next = stretches[adjacent + 1];
    if (!first || !next) break;
    first.size += next.size;
    stretches.splice(adjacent + 1, 1);
  }
  return stretches.map(({ name, grade, size }) => ({
    name, grade, size, label: grade ? fill("reach.stepMeta", { W: grade, topics: size }) : fill("reach.topicCount", { topics: size }),
  }));
}

/** The redesigned card uses the measured level and the separately resolved Workbook 1 start. */
export function reportCardView(input: ReportCardInput) {
  const { attempt, planning, questions, startPlanHref, schoolGrade, dateLabel } = input;
  const { result, grade, levels, topicTitles } = attempt;
  const clear = result.status === "clear";
  const measured = (clear ? levels.at(-1) : levels.find(({ levelId }) => levelId === result.workingLevel))?.levelName;
  if (!measured && !clear) return null;
  const child = input.childName ?? "your child";
  const level = measured ? levelLabel(measured) : "";
  const floor = clear ? null : liveFloorOf(result.start, attempt.liveLevels);
  const W = measured ? reportGradeLabel(measured) : "";
  const S = schoolGrade;
  const difference = measured ? (ladderPosition(measured) ?? grade) - grade : 0;
  const path = planning?.path ?? reportPath({
    workingLevelName: measured ?? null, schoolGrade: grade, start: null, showProjection: false, topicsByLevel: new Map(),
  });
  const goal = path.goal;
  const enrolment = planning?.enrolment;
  const starting = !clear && enrolment === "none";
  const enrolled = enrolment === "existing" || enrolment === "v2-book";
  const G = !clear && goal ? localizedGrade(goal.levelName, input.subdivision) : null;
  const catchUp = difference < 0 && G === S;
  const onMissingTopic = input.onMissingTopic ?? (() => {});
  const start = planning?.workbook1 ?? null;
  const floorRecommendation = retainedFloorRecommendation(floor, result, start);
  const months = !starting ? null : floor && !floorRecommendation ? goalMonthsOf(path, start) : path.months;
  const floorCopy = floor && !floorRecommendation ? floorPlacement(floor, child, schoolGrade, result.status) : null;
  const subline = clear ? null
    : floorRecommendation ? floorRecommendation
    : floorCopy ? floorCopy.headline
    : level.startsWith("Calc ") ? fill("where.startCalc", { child })
    : difference === 0 ? fill("where.startAt", { child, W, S })
    : fill("where.startDifferent", { W, S });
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
  const topicCount = path.steps.reduce((sum, step) => sum + step.topics.length, 0);
  const { callHref } = input;

  const state: ReportState = {
    status: clear ? "clear" : result.status === "early-sign" ? "early" : "placed",
    fit: clear ? null : difference < 0 ? "behind" : difference > 0 ? "ahead" : "at",
    start: enrolled ? "hasPlan" : start?.stillStarts ? "written" : "new",
    rush: "none",
  };
  const topPass = clear ? topPassCopy(attempt, input.childName, onMissingTopic) : null;
  const clearLine = topPass ? [topPass.line, topPass.higherLevels].filter(Boolean).join(" ") || null : null;
  const emailComparison = topPass ? topPass.line
    : floor ? subline
    : level.startsWith("Calc ") ? fill("where.aheadCalc", { child, level })
    : difference < 0 ? fill("where.behind", { child, level, W, S })
    : difference === 0 ? fill("where.at", { child, level, W, S })
    : difference === 1 ? fill("where.ahead", { child, level, W, S })
    : fill("where.aheadMore", { child, level, W, S, k: difference });

  const placementLevel = topPass?.headline ?? floor ?? fill("where.level", { level });
  const emailHeadline = clear ? placementLevel : floor ? null : fill("email.headline", { child, level: placementLevel });

  return {
    state, emailHeadline, emailComparison,
    emailPlacementDetails: topPass ? [topPass.gapLine, topPass.higherLevels] : [floorCopy?.schoolLine ?? null],
    title: fill("header.title", { child }),
    topTitle: fill("header.topReport", { child }),
    help: word("header.topHelp"),
    schoolGrade: input.regionLabel ? fill("header.schoolGrade", { S, region: input.regionLabel }) : null,
    date: fill("header.resultsFrom", { testDate: dateLabel }),
    placement: {
      title: fill("where.title", { child }),
      label: clear ? word("where.label") : floorRecommendation ? "Test recommendation" : word("where.startLabel"),
      level: placementLevel,
      subline,
      schoolLine: floorCopy?.schoolLine ?? null,
      clearLine,
      foundations: starting && start && result.status === "early-sign" ? word("where.early") : null,
      goalLabel: word("where.goalLabel"),
      goal: G ? fill("where.goal", { G }) : null,
      timing: !G ? null : months === null ? word("where.goalTimingPace") : fill("where.goalTiming", { months }),
    },
    found: {
      ...findings,
      title: word("found.title"),
      strongTitle: fill("found.strong", { child }),
      workTitle: fill("found.work", { child }),
      emptyWork: word("found.emptyWork"),
      cause,
      causeDetail,
    },
    reach: starting && (start || topicCount > 0) ? {
      title: fill("reach.title", { child }),
      heading: topicCount > 0 ? fill("reach.head", { child, G, topics: topicCount }) : null,
      goalLine: !G ? null : months === null
        ? fill(catchUp ? "reach.goalCatchUpPace" : "reach.goalPace", { child, W, G })
        : fill(catchUp ? "reach.goalCatchUpMonths" : "reach.goalMonths", { child, W, G, months }),
      steps: roadSteps(path.steps),
      startMarker: fill("reach.startsHere", { child }),
      // The label sits on the child's own school grade, whatever level was measured.
      schoolGrade: { grade: reportGradeLabel(String(grade)), label: fill("reach.schoolGrade", { child }) },
      aheadOfSchool: word("reach.aheadOfSchool"),
      goalMarker: word("reach.goal"),
      // The next grade after Grade 12 is Calc, which the school-grade slot never takes: that child gets the plain line.
      afterGoal: difference < 0 && grade < 12
        ? fill("reach.thenBehind", { child, afterS: localizedGrade(String(grade + 1), input.subdivision) })
        : fill("reach.then", { child }),
      start: !start ? null : start.stillStarts ? fill("reach.workbookStill", { start: startName })
        : start.index && start.total ? fill("reach.workbookStart", { start: startName, i: start.index, N: start.total, W: reportGradeLabel(start.levelName) })
        : fill("reach.workbookFallback", { start: startName }),
      below: start?.foundationGrade ? fill("reach.workbookBelow", { L: start.foundationGrade }) : null,
      topics: [...path.towardGoal, ...path.afterGoal],
      seeEvery: word("reach.seeEvery"),
      nextLevel: path.stopsAt ? word("reach.nextLevel") : null,
      curriculum: word("reach.curriculum"),
    } : null,
    next: {
      id: NEXT_STEP_ANCHOR, title: word("next.band"), heading: fill("next.head", { child }),
      plan: starting && startPlanHref ? { label: fill("next.start", { child }), href: startPlanHref } : null,
      call: starting && callHref ? { ask: word("next.callAsk"), label: word("next.callLink"), href: callHref } : null,
      clearCall: clear && callHref
        ? { heading: fill("next.clearHead", { child }), label: word("next.clearButton"), href: callHref } : null,
      dashboard: (clear ? enrolment === "v2-book" : enrolled)
        ? { label: fill("next.dashboard", { child }), href: input.dashboardHref } : null,
    },
    included: starting ? {
      title: word("included.title"),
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
      seeOne: word("found.seeQuestion"), seeMany: word("found.seeQuestions"),
      label: word("found.question"), wrote: fill("found.wrote", { child }), answer: word("found.answer"),
      right: word("full.right"), incorrect: word("full.incorrect"),
    },
    footer: fill("footer.line", { year: Number(dateLabel.slice(-4)) }),
  };
}

export type ReportCardView = NonNullable<ReturnType<typeof reportCardView>>;

/** Only questions served to this completed attempt. No account, plan, links, or preview media. */
export type ReportPreviewEvidence = readonly (readonly [topic: string, questions: ReportQuestion[]])[];

export function reportPreviewCard(input: V2ReportInput, view: V2ReportView, evidence: ReportPreviewEvidence, subdivision: string) {
  if (!Array.isArray(evidence) || !evidence.every((pair) => Array.isArray(pair) && typeof pair[0] === "string"
      && Array.isArray(pair[1]) && pair[1].every((question) => question && typeof question.id === "string"
        && typeof question.prompt === "string" && typeof question.wrote === "string" && typeof question.answer === "string"
        && typeof question.right === "boolean" && (question.note === null || typeof question.note === "string")))) return null;
  return reportCardView({
    attempt: input, childName: view.childName, regionLabel: view.regionLabel, dateLabel: view.dateLabel,
    schoolGrade: input.schoolGrade ?? schoolGradeLabel(input.grade, subdivision), subdivision,
    questions: new Map(evidence), startPlanHref: null, callHref: "", dashboardHref: "",
  });
}
