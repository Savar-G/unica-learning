import { isPublicFactsResult } from "@/lib/assessment-v2/facts";
import type { V2PreviewInput } from "@/lib/assessment-v2-report/view";
import { isPlainObject as record } from "@/lib/input-validation";
import { normalizeTimeZone } from "@/lib/supported-time-zones";
import { isAttemptId } from "./http";
import { BOX_NAMES, type AnswerForm } from "./test-screen";
import { isV2Grade, type AttemptV2View, type PublicAttemptV2Result, type PublicQuestionV2 } from "./types";

export const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
export const isText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
export const isTimestamp = (v: unknown): v is string => isText(v) && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const bool = (v: unknown) => typeof v === "boolean";
const rows = (v: unknown, valid: (row: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every(row => record(row) && valid(row));
const topic = (v: unknown) => record(v) && isText(v.levelId) && isText(v.topicId);
const form = (v: unknown): v is AnswerForm => isText(v) && Object.hasOwn(BOX_NAMES, v);

function isQuestion(q: unknown): q is PublicQuestionV2 {
  return record(q) && topic(q) && form(q.form) && q.boxesCount === BOX_NAMES[q.form].length && bool(q.lowestTerms)
    && (q.presentation === undefined || q.presentation === "story" && q.form === "solution_pair")
    && record(q.question) && isText(q.question.id) && isText(q.question.prompt);
}

function isResult(r: unknown): r is PublicAttemptV2Result {
  if (!record(r) || !isText(r.rulesVersion)) return false;
  if (r.status === "clear" ? r.start !== null : !((r.status === "placed" || r.status === "early-sign") && topic(r.start))) return false;
  return (r.workingLevel == null || isText(r.workingLevel))
    && (r.cutStep === null || r.cutStep === 2 || r.cutStep === 3 || r.cutStep === 4)
    && (r.rootCauseStatus === "checked" || r.rootCauseStatus === "not-checked" || r.rootCauseStatus === "not-needed" || r.rootCauseStatus === "skipped")
    && rows(r.gapTopics, t => topic(t) && (t.source === "hole" || (t.source === "builds-on" && topic(t.explains))))
    && rows(r.levelEvidence, l => isText(l.levelId) && isText(l.state)
      && ["not-asked", "not-assessed", "checked", "mastered", "not-passed", "not-finished", "not-reached"].includes(l.state))
    && rows(r.topicStates, t => topic(t) && isText(t.state)
      && ["passed-test-questions", "not-passed", "checked-in-probe", "answered", "not-finished"].includes(t.state)
      && Array.isArray(t.answers) && t.answers.every(bool) && (t.verdict === null || bool(t.verdict)))
    && rows(r.levels, l => isText(l.levelId) && bool(l.passed) && (l.by === "probe" || l.by === "jump" || l.by === "key-topics"))
    && rows(r.answers, a => topic(a) && isText(a.questionId) && bool(a.right))
    && (r.facts == null || isPublicFactsResult(r.facts));
}

export function isAttemptView(v: unknown): v is AttemptV2View {
  if (!record(v) || !isText(v.attemptId) || !isAttemptId(v.attemptId) || !isV2Grade(v.grade) || !isCount(v.answeredCount)) return false;
  if (v.status === "expired") return true;
  if (v.status === "completed") return isTimestamp(v.completedAt) && isResult(v.result);
  return v.status === "in_progress" && isTimestamp(v.resumeUntil) && isCount(v.twoBoxAnswered)
    && v.twoBoxAnswered <= v.answeredCount && isQuestion(v.question);
}

export function isPreview(v: unknown): v is V2PreviewInput {
  if (!record(v) || !isText(v.attemptId) || !isAttemptId(v.attemptId) || !isV2Grade(v.grade) || !isTimestamp(v.completedAt)) return false;
  const { liveLevels, timeZone } = v;
  return isCount(v.answeredCount) && isCount(v.minutes) && v.minutes > 0 && bool(v.reportOnly) && isResult(v.result)
    && (v.regionLabel === null || isText(v.regionLabel)) && (v.schoolGrade === undefined || isText(v.schoolGrade))
    && (v.higherLevelsComing === undefined || bool(v.higherLevelsComing))
    && (v.questionLimit === undefined || (isCount(v.questionLimit) && v.questionLimit > 0))
    && (timeZone === undefined || normalizeTimeZone(timeZone) !== null
      || (record(timeZone) && timeZone.override === false && normalizeTimeZone(timeZone.zone) !== null))
    && (liveLevels === undefined || (record(liveLevels) && isCount(liveLevels.lower) && isCount(liveLevels.upper) && liveLevels.lower <= liveLevels.upper))
    && rows(v.levels, l => isText(l.levelId) && isText(l.levelName)) && record(v.topicTitles) && Object.values(v.topicTitles).every(isText);
}
