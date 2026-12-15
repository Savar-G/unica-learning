import { markingEvent } from "@/lib/scan-observation";
import type { LearningEvent } from "@/lib/learning-events";
import type { SkillMark } from "@/lib/assessment/skill-state";
import type { HelpMark } from "@/lib/needs-help";
import type { EffectiveMark } from "@/lib/scan-marking";

// The effective facts of a page's marks (moved from scan-marking.ts, which re-exports them).
/** One effective event per eligible canonical original. Raw events remain append-only. No reading text enters this set. */
export function effectiveMarkingEvents(raw: readonly LearningEvent[], marks: readonly EffectiveMark[]): LearningEvent[] {
  const others = raw.filter((e) => e.source !== "marking");
  return [...others, ...marks.flatMap((m) => {
    const d = markingEvent(m.expected, m.observation);
    return d.publish && m.originalEvent && m.eventId ? [{ ...m.originalEvent, id: m.eventId, result: d.result,
      // A person's mark (parent or team) cannot carry an old or inferred mistake cause into the effective facts.
      mistake: m.observation.actor === "system" ? m.originalEvent.mistake : null,
      stuckStep: m.observation.actor === "system" ? m.originalEvent.stuckStep : null,
      // #1145: the teaching evidence counts a marked answer as the child's own only when nobody helped with the math.
      markedHelp: m.observation.help }] : [];
  })];
}
// Corrections replace a result at its original time; evidence_at records the edit, not new practice.
export function effectiveSkillMarks(marks: readonly EffectiveMark[]): SkillMark[] {
  // The same items as `effectiveHelpMarks`, without its flag: the skill state rule reads a blank as not right, as before.
  return effectiveHelpMarks(marks).map(({ standard, right, review, at }) => ({ standard, right, review, at }));
}
/**
 * The same marks as `effectiveSkillMarks`, each with whether the answer was blank. Only the parent dashboard's Needs help
 * rule reads it (`src/lib/needs-help.ts`): an unfinished page is not a struggling child. The skill state rule never does.
 * `dayOf` names the workbook day of an item's page (`<workbook id>:<N>` from the page's "Day N" label), for the repeated-mistake count.
 */
export function effectiveHelpMarks(marks: readonly EffectiveMark[], dayOf?: (workbookId: string, pageId: string) => string | null): HelpMark[] {
  return marks.flatMap((m) => {
    const d = markingEvent(m.expected, m.observation);
    const id = m.expected.identity;
    return d.publish && m.originalEvent && m.eventId ? [{ standard: m.originalEvent.skill.standard, right: d.result === "right", review: ["friday-5", "mixed-set", "show-what-you-know"].includes(m.expected.teaching?.part ?? ""), at: m.originalEvent.occurredAt, blank: d.result === "blank", day: dayOf?.(id.workbookId, id.pageId) ?? null }] : [];
  });
}
