import type { SkillEvidence, SkillState, SkillStateReason } from "@/lib/assessment/skill-state";
import { addDays, localDay, type FamilyZone } from "@/lib/family-time";
import { STRUGGLING_WINDOW_DAYS, repeatedMistakes, type HelpMark } from "@/lib/needs-help";
import { PARENT_MISTAKE_TEXT } from "@/lib/skill-sentence-causes";

export interface MistakeFact {
  cause: string;
  at: string;
}

export type SkillGroup = "mastered" | "learning" | "needs_help";

export const MISTAKE_MIN = 2;
export const MISTAKE_FIT = 80;
export const STEADY_RUN = 3;

export interface SkillSentenceFacts {
  standard: string;
  group: SkillGroup;
  state: SkillState;
  reason: SkillStateReason;
  evidence: SkillEvidence;
  evidenceAt: string | null;
  marks: readonly HelpMark[];
  mistakes: readonly MistakeFact[];
  masteredOn: string | null;
  startedOn: string | null;
  inNextWorkbook: boolean;
  now: number;
  zone: FamilyZone;
}

export type SentenceBasis =
  | { kind: "mastered"; masteredOn: string }
  | { kind: "started"; startedOn: string }
  | { kind: "steadier"; run: number }
  | { kind: "right_so_far"; answers: number }
  | { kind: "mistake"; cause: string; times: number; next: boolean }
  | { kind: "tricky_days"; days: number; next: boolean }
  | { kind: "failed_review" | "test_weak" | "struggling"; next: boolean };

export interface SkillSentence {
  text: string;
  basis: SentenceBasis;
}

function mistakeText(cause: string): string | null {
  if (!Object.hasOwn(PARENT_MISTAKE_TEXT, cause)) return null;
  const text = PARENT_MISTAKE_TEXT[cause].trim();
  return text.length > 0 && text.length <= MISTAKE_FIT ? text : null;
}

function repeatedCause(mistakes: readonly MistakeFact[], now: number, zone: FamilyZone): { cause: string; text: string; times: number } | null {
  const today = localDay(now, zone);
  const first = addDays(today, -(STRUGGLING_WINDOW_DAYS - 1));
  const by = new Map<string, { times: number; lastAt: number }>();
  for (const mistake of mistakes) {
    const at = Date.parse(mistake.at);
    if (!Number.isFinite(at)) continue;
    const day = localDay(at, zone);
    if (day < first || day > today) continue;
    const own = by.get(mistake.cause) ?? { times: 0, lastAt: -Infinity };
    by.set(mistake.cause, { times: own.times + 1, lastAt: Math.max(own.lastAt, at) });
  }
  const ranked = [...by]
    .filter(([cause, { times }]) => times >= MISTAKE_MIN && mistakeText(cause) !== null)
    .sort((a, b) => b[1].times - a[1].times || b[1].lastAt - a[1].lastAt || a[0].localeCompare(b[0]));
  const best = ranked[0];
  return best ? { cause: best[0], text: mistakeText(best[0])!, times: best[1].times } : null;
}

const NEXT = " Back in the next workbook.";

function slippedForReal(f: SkillSentenceFacts): boolean {
  if (f.evidence === "test") return true;
  const since = f.evidenceAt === null ? NaN : Date.parse(f.evidenceAt);
  if (!Number.isFinite(since)) return false;
  return f.marks.some((m) => !m.blank && !m.right && Date.parse(m.at) >= since);
}

function needsHelpSentence(f: SkillSentenceFacts): SkillSentence | null {
  const next = f.inNextWorkbook;
  const tail = next ? NEXT : "";
  const cause = repeatedCause(f.mistakes, f.now, f.zone);
  if (cause) return { text: `${cause.text}${tail}`, basis: { kind: "mistake", cause: cause.cause, times: cause.times, next } };
  const days = repeatedMistakes(new Set([f.standard]), f.marks, f.now, f.zone)[0]?.days ?? 0;
  if (days > 0) return { text: `Tricky on ${days} workbook days in the last two weeks.${tail}`, basis: { kind: "tricky_days", days, next } };
  if (f.state === "needs_review") {
    if (f.reason === "failed_review") {
      return slippedForReal(f) ? { text: `Was right before, then slipped on a later answer.${tail}`, basis: { kind: "failed_review", next } } : null;
    }
    return { text: `Came up tricky on the test.${tail}`, basis: { kind: "test_weak", next } };
  }
  return { text: `Has been tricky on recent pages.${tail}`, basis: { kind: "struggling", next } };
}

export function firstAnswerAt(marks: readonly HelpMark[]): number | null {
  let first: number | null = null;
  for (const m of marks) {
    if (m.blank) continue;
    const at = Date.parse(m.at);
    if (Number.isFinite(at) && (first === null || at < first)) first = at;
  }
  return first;
}

function learningSentence(f: SkillSentenceFacts): SkillSentence | null {
  const groups = new Map<number, { right: number; wrong: number }>();
  for (const m of f.marks) {
    if (m.blank) continue;
    const at = Date.parse(m.at);
    if (!Number.isFinite(at)) continue;
    const own = groups.get(at) ?? { right: 0, wrong: 0 };
    if (m.right) own.right += 1;
    else own.wrong += 1;
    groups.set(at, own);
  }
  const ordered = [...groups].sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  let run = 0;
  let i = ordered.length - 1;
  for (; i >= 0 && ordered[i].wrong === 0; i--) run += ordered[i].right;
  if (run >= STEADY_RUN) {
    if (i < 0) return { text: "Right every time on the pages so far", basis: { kind: "right_so_far", answers: run } };
    return { text: `Getting steadier: right the last ${run} times`, basis: { kind: "steadier", run } };
  }
  return f.startedOn ? { text: `Started ${f.startedOn}`, basis: { kind: "started", startedOn: f.startedOn } } : null;
}

export function skillSentence(f: SkillSentenceFacts): SkillSentence | null {
  if (f.group === "mastered") return f.masteredOn ? { text: `Mastered ${f.masteredOn}`, basis: { kind: "mastered", masteredOn: f.masteredOn } } : null;
  if (f.group === "needs_help") return needsHelpSentence(f);
  return learningSentence(f);
}
