import { UNKNOWN_RESPONSE, helpLikely, type Flag } from "@/lib/assessment";
import { filterQuery, type AdminFilters } from "@/lib/admin-view";
import type { AssessmentStatus } from "@/lib/test-api";

export interface SummaryTest {
  parent_id: string;
  status: AssessmentStatus;
  flags: readonly Flag[] | null;
  reviews: { total: number; low: number };
}

export interface TestsSummary {
  started: number;
  finished: number;
  inProgress: number;
  expired: number;
  help: number;
  lowAi: number;
}

export function testsSummary(tests: readonly SummaryTest[], isTest: (parentId: string) => boolean = () => false): TestsSummary {
  const real = tests.filter((t) => !isTest(t.parent_id));
  return {
    started: real.length,
    finished: real.filter((t) => t.status === "completed").length,
    inProgress: real.filter((t) => t.status === "in_progress").length,
    expired: real.filter((t) => t.status === "expired").length,
    help: real.filter((t) => t.flags !== null && helpLikely(t.flags)).length,
    lowAi: real.filter((t) => t.reviews.low > 0).length,
  };
}

export function testsHref(action: string, filters: AdminFilters, change: Partial<AdminFilters>): string {
  return `${action}${filterQuery({ ...filters, ...change })}`;
}

export interface TallyLine {
  correct: boolean;
  response: string;
  leftOut: boolean;
}

export interface AnswerTally {
  total: number;
  right: number;
  wrong: number;
  leftOut: number;
  unknown: number;
  skipped: number;
}

export function answerTally(lines: readonly TallyLine[]): AnswerTally {
  const t: AnswerTally = { total: lines.length, right: 0, wrong: 0, leftOut: 0, unknown: 0, skipped: 0 };
  for (const a of lines) {
    if (a.correct) t.right++;
    else if (a.response === "") t.skipped++;
    else if (a.response === UNKNOWN_RESPONSE) t.unknown++;
    else {
      t.wrong++;
      if (a.leftOut) t.leftOut++;
    }
  }
  return t;
}
