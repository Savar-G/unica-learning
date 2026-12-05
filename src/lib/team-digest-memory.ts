import type { TeamDigestRows } from "@/lib/team-digest";
import type { TeamDigestStore } from "@/lib/team-digest-send";

/** No rows at all: the start of every test's data. */
export const emptyDigestRows = (): TeamDigestRows => ({
  testFamilies: [], signups: [], finishedTests: [], feedback: [], emailProblems: [], safetyAlerts: [], planStates: [], planStarts: [],
  workbookRuns: [], book1Pending: [], adVisits: [], adSteps: [], aiUsage: [], clearTests: [], scanWaiting: 0, capped: [],
});

/**
 * The store in memory, for tests: the reader filters by time as the database reader does (rows from `from` up to `to`; the plan
 * states, open plan starts and the scan count are current), and one row per digest day is claimed once, as the primary key does.
 * The Clear queue has no window (R7): every test not marked told, oldest first, at most `clearLimit` (then named in `capped`).
 * `rows` may be changed between runs (a test finished later); `told` holds the marked ids, `marks` each mark call.
 */
export function memoryTeamDigestStore(rows: TeamDigestRows = emptyDigestRows(), { clearLimit = Infinity } = {}) {
  const days = new Map<string, { state: "claimed" | "sent"; weekly: boolean; emailId: string | null; error: string | null }>();
  const reads: { from: number; to: number }[] = [];
  const told = new Set<string>();
  const marks: string[][] = [];
  const store: TeamDigestStore = {
    async read(from, to) {
      reads.push({ from, to });
      const within = <T extends { at: string }>(list: T[]) => list.filter((r) => Date.parse(r.at) >= from && Date.parse(r.at) < to);
      const queued = rows.clearTests.filter((c) => !told.has(c.attemptId)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.attemptId.localeCompare(b.attemptId));
      return {
        ...rows,
        signups: within(rows.signups), finishedTests: within(rows.finishedTests), feedback: within(rows.feedback),
        emailProblems: within(rows.emailProblems), safetyAlerts: within(rows.safetyAlerts), workbookRuns: within(rows.workbookRuns),
        book1Pending: within(rows.book1Pending), adVisits: within(rows.adVisits), adSteps: within(rows.adSteps), aiUsage: within(rows.aiUsage),
        clearTests: queued.slice(0, clearLimit),
        capped: queued.length > clearLimit ? [...rows.capped, "Clear tests"] : rows.capped,
        planStarts: rows.planStarts.filter((s) => s.state === "open" || (s.finishedAt !== null && Date.parse(s.finishedAt) >= from && Date.parse(s.finishedAt) < to)),
      };
    },
    async dayTaken(day) { return days.has(day); },
    async claimDay(day, weekly) {
      if (days.has(day)) return false;
      days.set(day, { state: "claimed", weekly, emailId: null, error: null });
      return true;
    },
    async sent(day, emailId) { Object.assign(days.get(day)!, { state: "sent", emailId, error: null }); },
    async released(day) { if (days.get(day)?.state === "claimed") days.delete(day); return true; },
    async unknown(day, error) { days.get(day)!.error = error; },
    async markClearTold(ids) { marks.push([...ids]); for (const id of ids) told.add(id); },
  };
  return { store, days, reads, told, marks };
}
