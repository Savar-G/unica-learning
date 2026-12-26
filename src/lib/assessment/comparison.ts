import { COMPARISON_BANDS_FROM, COMPARISON_PERCENTILE_FROM } from "./constants";
import { helpLikely } from "./flags";
import type { Placement } from "./types";

export type Comparison =
  | { stage: "scale"; n?: number }
  | { stage: "bands"; n: number; band?: "lower" | "middle" | "upper" }
  | { stage: "percentile"; n: number; percentile?: number };

export interface ComparisonTest {
  id: string;
  childId: string;
  status: string;
  completedAt: string | null;
  email: string;
  placement: Placement | null;
}

export interface ComparisonInput {
  assessmentId: string;
  tests: readonly ComparisonTest[];
  excludedEmails?: readonly string[];
}

type ComparisonPlacement = Pick<Placement, "grade" | "workingLevel" | "levels" | "flags">;
type ComparisonRow = Omit<ComparisonTest, "placement"> & { placement: ComparisonPlacement | null };
export type ReportComparisonInput = Omit<ComparisonInput, "tests"> & { tests: readonly ComparisonRow[] };

function compare(a: ComparisonPlacement, b: ComparisonPlacement): number {
  if (a.workingLevel === null || b.workingLevel === null) return 0;
  if (a.workingLevel !== b.workingLevel) return a.workingLevel - b.workingLevel;
  const x = a.levels.find((l) => l.level === a.workingLevel && l.total > 0);
  const y = b.levels.find((l) => l.level === b.workingLevel && l.total > 0);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  return x.correct * y.total - y.correct * x.total;
}

export function comparisonFor({ assessmentId, tests, excludedEmails = [] }: ReportComparisonInput): Comparison {
  const latest = new Map<string, ComparisonRow>();
  for (const t of tests) {
    if (t.status !== "completed" || !t.completedAt || !t.placement) continue;
    const previous = latest.get(t.childId);
    if (!previous || Date.parse(t.completedAt) > Date.parse(previous.completedAt ?? "") ||
      (Date.parse(t.completedAt) === Date.parse(previous.completedAt ?? "") && t.id > previous.id)) latest.set(t.childId, t);
  }
  const subject = tests.find((t) => t.id === assessmentId)?.placement;
  const excluded = new Set(excludedEmails.map((email) => email.trim().toLowerCase()));
  const cohort = [...latest.values()].filter((t) => {
    const email = t.email.trim().toLowerCase();
    const domain = email.slice(email.lastIndexOf("@") + 1);
    return t.placement?.workingLevel != null && t.placement.grade === subject?.grade && !helpLikely(t.placement?.flags) &&
      !/^(?:.*\.)?(?:example\.com|resend\.dev)$/.test(domain) && !excluded.has(email);
  });
  const n = cohort.length;
  if (!subject || !cohort.some((t) => t.id === assessmentId) || n < COMPARISON_BANDS_FROM) return { stage: "scale", n };
  let lower = 0;
  let equal = 0;
  for (const t of cohort) {
    if (!t.placement) continue;
    const order = compare(t.placement, subject);
    if (order < 0) lower++;
    if (order === 0) equal++;
  }
  const percent = 100 * (lower + equal / 2) / n;
  if (n >= COMPARISON_PERCENTILE_FROM) return { stage: "percentile", n, percentile: Math.round(percent) };
  return { stage: "bands", n, band: percent < 25 ? "lower" : percent < 75 ? "middle" : "upper" };
}
