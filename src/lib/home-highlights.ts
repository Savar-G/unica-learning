import { fitsInSentence } from "@/lib/skill-name";
import type { WeekProgress } from "@/lib/parent-week";

const days = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;

export interface HomeStoryFacts {
  name: string;
  week: WeekProgress | null;
  scansThisWeek: number;
  openDay: number | null;
  newlyMastered: readonly string[];
  repeatedMistake: { name: string; days: number } | null;
  streak: number;
}

export interface WeekLine {
  lead: string;
  text: string;
}

export interface HomeStory {
  line: WeekLine | null;
  highlights: string[];
}

export const HIGHLIGHT_MAX = 2;
export const STREAK_MIN = 3;

export function weekLine({ name, week, scansThisWeek, openDay, newlyMastered }: HomeStoryFacts): WeekLine | null {
  if (!week || (week.due === 0 && week.done === 0)) return null;
  const mastered = newlyMastered.length > 0 ? `, and ${newlyMastered.length} new ${newlyMastered.length === 1 ? "skill" : "skills"} mastered since Monday` : "";
  const ready = week.missed.length > 0 ? ` Day ${openDay ?? week.missed[0]} is ready when ${name} is.` : "";
  if (week.missed.length === 0) return { lead: "On track this week.", text: `${days(week.done)} done${mastered}.` };
  if (week.done === 0) {
    return { lead: "A quiet week so far.", text: `${scansThisWeek === 0 ? "Nothing scanned yet." : "No full day done yet."}${ready}` };
  }
  if (week.catchingUp) return { lead: "Catching up this week.", text: `${days(week.done)} done${mastered}.${ready}` };
  return { lead: "A quieter week.", text: `${days(week.done)} done${mastered}.${ready}` };
}

export function highlights({ name, newlyMastered, repeatedMistake, streak }: HomeStoryFacts): string[] {
  const out: string[] = [];
  if (newlyMastered.length === 1) {
    out.push(fitsInSentence(newlyMastered[0]) ? `${name} mastered ${newlyMastered[0]} this week.` : `${name} mastered 1 new skill this week.`);
  } else if (newlyMastered.length > 1) out.push(`${name} mastered ${newlyMastered.length} skills this week.`);
  if (repeatedMistake && fitsInSentence(repeatedMistake.name)) {
    out.push(`The one to watch is ${repeatedMistake.name}: it was tricky on ${repeatedMistake.days} workbook days in the last two weeks.`);
  }
  if (streak >= STREAK_MIN) out.push(`${name} has done ${streak} workbook days in a row.`);
  return out.slice(0, HIGHLIGHT_MAX);
}

export const homeStory = (facts: HomeStoryFacts): HomeStory => ({ line: weekLine(facts), highlights: highlights(facts) });
