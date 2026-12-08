import type { AttemptRow, WaitlistRow } from "@/lib/admin-assessment";

// Made-up rows for ?demo=1 in local development (D-099: no sign-in, no family data). Fixed names and numbers, placed
// relative to `now`, so every part of the page shows: each grade, a floor start, a Clear, rushed, in progress, abandoned,
// unsaved reports and waitlist joins (one of them inferred, as a join from before joins kept their attempt). `from`: the
// range start, so the demo honours the range switch as the real read does.
const NAMES = ["Ava", "Liam", "Maya", "Noah", "Zara", "Ethan", "Leah", "Omar", "Ivy", "Kai", "Nora", "Theo", "Aria", "Ben", "Lena", "Sam"];
const PARENTS = ["R. Singh", "J. Chen", "M. Lopez", "A. Okafor", "S. Patel", "D. Nguyen", "K. Brown", "F. Haddad"];
// grade, status, hours ago, start topic (or "clear"), active min, wall min, rushed, saved, waitlist
type Seed = [number, AttemptRow["status"] | "open", number, string | null, number, number, boolean, boolean, boolean];
const SEEDS: Seed[] = [
  [3, "completed", 3, "3-1", 17, 21, false, true, true],
  [3, "completed", 20, "3-6", 19, 24, false, true, true],
  [3, "completed", 52, "3-1", 15, 18, false, true, false],
  [3, "open", 1, null, 0, 0, false, false, false],
  [4, "completed", 6, "4-3", 22, 27, false, true, true],
  [4, "completed", 30, "3-12", 18, 23, false, true, false],
  [4, "completed", 75, "4-9", 25, 41, false, false, false],
  [4, "expired", 140, null, 0, 0, false, false, false],
  [4, "completed", 160, "4-1", 4, 5, true, true, false],
  [5, "completed", 9, "5-4", 24, 29, false, true, true],
  [5, "completed", 44, "4-15", 21, 26, false, true, true],
  [5, "completed", 98, "clear", 27, 33, false, true, false],
  [5, "open", 300, null, 0, 0, false, false, false],
  [6, "completed", 12, "6-2", 26, 31, false, true, true],
  [6, "completed", 66, "5-18", 23, 35, false, true, false],
  [6, "completed", 220, "clear", 29, 36, false, true, false],
  [6, "expired", 400, null, 0, 0, false, false, false],
];

const id = (n: number, kind: string) => `00000000-0000-4000-8000-${kind}${String(n).padStart(12 - kind.length, "0")}`;

export function demoAssessmentRows(now: Date, from: Date | null = null): { attempts: AttemptRow[]; waitlist: WaitlistRow[] } {
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const attempts: AttemptRow[] = SEEDS.map(([grade, state, hours, start, active, wall, rushed, saved, joined], i) => {
    const completed = state === "completed";
    const clear = start === "clear";
    const topic = completed && !clear ? start : null;
    const startedAt = ago(hours + wall / 60);
    return {
      id: id(i + 1, "a"), grade, status: state === "open" ? "in_progress" : state, startedAt,
      completedAt: completed ? ago(hours) : null,
      resumeUntil: state === "open" ? ago(-24) : ago(hours - 24),
      parentId: saved ? id((i % PARENTS.length) + 1, "p") : null, childId: saved ? id(i + 1, "c") : null,
      parentName: saved ? PARENTS[i % PARENTS.length] : null, childName: saved ? NAMES[i % NAMES.length] : null,
      isTest: false, reportOnly: false,
      resultStatus: completed ? (clear ? "clear" : "placed") : null,
      startLevelId: topic ? `level-${topic.split("-")[0]}` : null, startTopicId: topic, liveLower: completed ? 3 : null,
      questionCount: completed ? 24 + (i % 9) : 6, activeMs: completed ? active * 60_000 : null, wallMs: completed ? wall * 60_000 : null,
      rushed, waitlistAt: completed && joined ? ago(hours - 0.2) : null, waitlistInferred: completed && joined && i === 1,
    };
  });
  const waitlist: WaitlistRow[] = attempts.filter((a) => a.waitlistAt).map((a, i) => ({
    id: id(i + 1, "w"), createdAt: a.waitlistAt!, parentId: a.parentId!, childId: a.childId!, parentName: a.parentName, childName: a.childName,
    province: i % 3 === 0 ? "ON" : i % 3 === 1 ? "AB" : "other", isTest: false, attemptId: a.id, inferred: a.waitlistInferred, grade: a.grade,
    resultStatus: a.resultStatus, startLevelId: a.startLevelId, startTopicId: a.startTopicId, liveLower: a.liveLower,
  }));
  const since = from?.toISOString() ?? "";
  return { attempts: attempts.filter((a) => a.startedAt >= since), waitlist: waitlist.filter((w) => w.createdAt >= since) };
}
