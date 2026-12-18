import type { SkillState } from "@/lib/assessment/skill-state";
import { addDays, addMonths, formatCalendarDate, localDateTime, localDay, weekStartFor, type FamilyZone } from "@/lib/family-time";

export const WEEK_POINTS = 6;
export const MONTH_POINTS = 6;

export interface StateChange {
  standard: string;
  state: SkillState;
  changedAt: string;
}

const RANK: Record<SkillState, number> = { needs_review: 0, not_started: 1, working_on: 2, mastered: 3 };

export const movedUpBetween = (from: SkillState, to: SkillState): boolean => RANK[to] > RANK[from] && to !== "working_on";

export function firstBatchAt(history: readonly StateChange[]): number | null {
  let first: number | null = null;
  for (const row of history) {
    const at = Date.parse(row.changedAt);
    if (Number.isFinite(at) && (first === null || at < first)) first = at;
  }
  return first;
}

export type Period = "week" | "month" | "all";

export interface ChartPoint {
  label: string;
  value: number;
}

export interface PeriodSummary {
  period: Period;
  since: string;
  gain: number;
  movedUp: number;
  points: ChartPoint[];
}

export interface ProgressSummary {
  mastered: number;
  needsHelp: number;
  week: PeriodSummary;
  month: PeriodSummary;
  all: PeriodSummary;
}

export interface ProgressSeriesInput {
  now: number;
  zone: FamilyZone;
  current: ReadonlyMap<string, SkillState>;
  history: readonly StateChange[];
  startDay: string | null;
  needsHelp?: ReadonlySet<string>;
}

function historyAt(rows: readonly (StateChange & { at: number })[] | undefined, instant: number): SkillState {
  let state: SkillState = "not_started";
  for (const row of rows ?? []) {
    if (row.at >= instant) break;
    state = row.state;
  }
  return state;
}

const monthLabel = (month: string, withYear: boolean) =>
  formatCalendarDate(`${month}-01`, withYear ? { month: "short", year: "2-digit" } : { month: "short" });

function monthsBetween(first: string, last: string): string[] {
  const months: string[] = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) months.push(m);
  return months;
}

export function progressSummary({ now, zone, current, history, startDay, needsHelp }: ProgressSeriesInput): ProgressSummary {
  const byStandard = new Map<string, (StateChange & { at: number })[]>();
  for (const row of history) {
    const at = Date.parse(row.changedAt);
    if (!Number.isFinite(at)) continue;
    const own = byStandard.get(row.standard);
    if (own) own.push({ ...row, at });
    else byStandard.set(row.standard, [{ ...row, at }]);
  }
  for (const rows of byStandard.values()) rows.sort((a, b) => a.at - b.at);
  const standards = [...new Set([...current.keys(), ...byStandard.keys()])];

  const stateAt = (standard: string, instant: number): SkillState =>
    instant > now ? current.get(standard) ?? "not_started" : historyAt(byStandard.get(standard), instant);
  const masteredAt = (instant: number) => standards.filter((s) => stateAt(s, instant) === "mastered").length;
  const today = localDay(now, zone);
  const startOf = (day: string) => localDateTime(day, zone);

  const batch = firstBatchAt(history);
  const startedAt = Math.max(startDay === null ? -Infinity : startOf(addDays(startDay, 1)), batch === null ? -Infinity : batch + 1);

  const summary = (period: Period, since: string, began: number, points: ChartPoint[]): PeriodSummary => {
    const from = Math.max(began, startedAt);
    return {
      period,
      since,
      gain: Math.max(0, masteredAt(now + 1) - masteredAt(from)),
      movedUp: standards.filter((s) => movedUpBetween(stateAt(s, from), stateAt(s, now + 1))).length,
      points,
    };
  };

  const thisMonday = weekStartFor(today);
  const startMonday = startDay === null ? thisMonday : weekStartFor(startDay);
  const firstMonday = [startMonday, addDays(thisMonday, -7)].reduce((a, b) => (a < b ? a : b));
  const earliest = addDays(thisMonday, -7 * (WEEK_POINTS - 1));
  const weeks: string[] = [];
  for (let m = firstMonday < earliest ? earliest : firstMonday; m <= thisMonday; m = addDays(m, 7)) weeks.push(m);
  const weekPoints = weeks.map((monday): ChartPoint => ({
    label: formatCalendarDate(monday, { month: "short", day: "numeric" }),
    value: masteredAt(monday === thisMonday ? now + 1 : startOf(addDays(monday, 7))),
  }));

  const thisMonth = today.slice(0, 7);
  const startMonth = startDay === null ? thisMonth : startDay.slice(0, 7);
  const firstMonth = [startMonth, addMonths(thisMonth, -1)].reduce((a, b) => (a < b ? a : b));
  const monthPoints = (from: string): ChartPoint[] => {
    const months = monthsBetween(from, thisMonth);
    const withYear = months[0].slice(0, 4) !== thisMonth.slice(0, 4);
    return months.map((month): ChartPoint => ({
      label: monthLabel(month, withYear),
      value: masteredAt(month === thisMonth ? now + 1 : startOf(`${addMonths(month, 1)}-01`)),
    }));
  };
  const recent = addMonths(thisMonth, -(MONTH_POINTS - 1));

  return {
    mastered: standards.filter((s) => stateAt(s, now + 1) === "mastered").length,
    needsHelp: standards.filter((s) => (needsHelp ? needsHelp.has(s) : stateAt(s, now + 1) === "needs_review")).length,
    week: summary("week", thisMonday, startOf(thisMonday), weekPoints),
    month: summary("month", `${thisMonth}-01`, startOf(`${thisMonth}-01`), monthPoints(firstMonth < recent ? recent : firstMonth)),
    all: summary("all", startDay ?? `${thisMonth}-01`, startOf(startDay ?? `${thisMonth}-01`), monthPoints(firstMonth)),
  };
}

export function masteredSince({ now, zone, current, history, startDay, since }: Omit<ProgressSeriesInput, "needsHelp"> & { since: string }): string[] {
  const byStandard = new Map<string, (StateChange & { at: number })[]>();
  for (const row of history) {
    const at = Date.parse(row.changedAt);
    if (!Number.isFinite(at)) continue;
    const own = byStandard.get(row.standard);
    if (own) own.push({ ...row, at });
    else byStandard.set(row.standard, [{ ...row, at }]);
  }
  for (const rows of byStandard.values()) rows.sort((a, b) => a.at - b.at);
  const batch = firstBatchAt(history);
  const from = Math.max(
    localDateTime(since, zone),
    startDay === null ? -Infinity : localDateTime(addDays(startDay, 1), zone),
    batch === null ? -Infinity : batch + 1,
  );
  const recorded = (standard: string) => { const rows = byStandard.get(standard); return rows?.[rows.length - 1].state === "mastered"; };
  return [...current].filter(([standard, state]) => state === "mastered" && from <= now && recorded(standard) && historyAt(byStandard.get(standard), from) !== "mastered").map(([standard]) => standard);
}
