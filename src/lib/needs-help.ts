import type { SkillMark, SkillState, StandardSkillState } from "@/lib/assessment/skill-state";
import { addDays, localDay, type FamilyZone } from "@/lib/family-time";

export interface HelpMark extends SkillMark {
  blank: boolean;
  day?: string | null;
}

export const STRUGGLING_BELOW_PERCENT = 60;
export const STRUGGLING_MIN_ANSWERS = 4;
export const STRUGGLING_WINDOW_DAYS = 14;

export function isStruggling(marks: readonly HelpMark[], now: number, zone: FamilyZone): boolean {
  const today = localDay(now, zone);
  const first = addDays(today, -(STRUGGLING_WINDOW_DAYS - 1));
  let total = 0;
  let right = 0;
  for (const mark of marks) {
    if (mark.blank) continue;
    const at = Date.parse(mark.at);
    if (!Number.isFinite(at)) continue;
    const day = localDay(at, zone);
    if (day < first || day > today) continue;
    total += 1;
    if (mark.right) right += 1;
  }
  return total >= STRUGGLING_MIN_ANSWERS && right * 100 < STRUGGLING_BELOW_PERCENT * total;
}

export const countsAsNeedsHelp = (state: SkillState, marks: readonly HelpMark[], now: number, zone: FamilyZone): boolean =>
  state === "needs_review" || (state === "working_on" && isStruggling(marks, now, zone));

export function needsHelpStandards(states: readonly StandardSkillState[], marks: readonly HelpMark[], now: number, zone: FamilyZone): Set<string> {
  const byStandard = new Map<string, HelpMark[]>();
  for (const mark of marks) {
    const own = byStandard.get(mark.standard);
    if (own) own.push(mark);
    else byStandard.set(mark.standard, [mark]);
  }
  return new Set(states.filter((s) => countsAsNeedsHelp(s.state, byStandard.get(s.standard) ?? [], now, zone)).map((s) => s.standard));
}

export interface RepeatedMistake {
  standard: string;
  days: number;
  lastAt: number;
}

export const REPEATED_MISTAKE_DAYS = 2;

export function repeatedMistakes(help: ReadonlySet<string>, marks: readonly HelpMark[], now: number, zone: FamilyZone): RepeatedMistake[] {
  const today = localDay(now, zone);
  const first = addDays(today, -(STRUGGLING_WINDOW_DAYS - 1));
  const byStandard = new Map<string, { days: Set<string>; lastAt: number }>();
  for (const mark of marks) {
    if (mark.blank || mark.right || !mark.day || !help.has(mark.standard)) continue;
    const at = Date.parse(mark.at);
    if (!Number.isFinite(at)) continue;
    const day = localDay(at, zone);
    if (day < first || day > today) continue;
    const own = byStandard.get(mark.standard) ?? { days: new Set<string>(), lastAt: -Infinity };
    own.days.add(mark.day);
    own.lastAt = Math.max(own.lastAt, at);
    byStandard.set(mark.standard, own);
  }
  return [...byStandard]
    .map(([standard, { days, lastAt }]): RepeatedMistake => ({ standard, days: days.size, lastAt }))
    .filter((m) => m.days >= REPEATED_MISTAKE_DAYS)
    .sort((a, b) => b.days - a.days || b.lastAt - a.lastAt || a.standard.localeCompare(b.standard));
}
