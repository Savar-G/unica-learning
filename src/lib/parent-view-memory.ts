import type { AreaAnswer, AttemptStatus, Grade, ReportModel } from "@/lib/assessment";
import type { TabSwitches } from "@/lib/child-stage";
import type { LearningRow } from "@/lib/learning-style";
import type { MistakeRecord, OverviewProgress, ParentViewReader, PlanRecord, ShippedWorkbook } from "@/lib/parent-view";
import type { StateChange } from "@/lib/progress-series";
import type { CurriculumId } from "@/lib/signup";

interface Owned {
  parentId: string;
  childId: string;
}
export interface MemoryChild {
  id: string;
  parentId: string;
  firstName: string;
  grade: number;
  createdAt: string;
  province?: string;
  learning?: Partial<LearningRow>;
}
export interface MemoryTest extends Owned {
  id: string;
  province: CurriculumId;
  status: AttemptStatus;
  startedAt: number;
  lastAnswerAt: number | null;
  resumeUntil: number;
  completedAt: number | null;
  answeredAll?: boolean;
  unreliable?: boolean;
}
export interface MemoryReport extends Owned {
  id?: string;
  assessmentId: string;
}
export interface MemoryCard extends Owned {
  cardSavedAt: string | null;
}
export interface MemoryWorkbook extends Owned, Pick<ShippedWorkbook, "levelData"> {
  number: number;
  status: string;
  id?: string;
  shippedAt?: string | null;
  pdfPath?: string | null;
}
export interface MemoryDelivery extends Owned {
  workbookId?: string;
  deliveredAt?: string;
}
export interface MemoryCorrection extends Owned {
  workbookId: string;
  deliveredAt: string;
  auditId: number;
}
export interface MemoryDispatch extends Owned {
  number: number;
  delivery: unknown;
}
export type MemoryPlan = Owned & Pick<PlanRecord, "kind">;
export interface MemoryResult extends Owned {
  assessmentId: string;
  level: ReportModel["level"];
  answers: AreaAnswer[] | null;
  unreliable?: boolean;
}
export interface MemoryScan extends Owned {
  workbookId: string;
  pageId: string;
  state: string;
  expiresAt: string;
  takenAt?: string;
}
export interface MemoryMayaCall extends Owned {
  kind: "admin_test" | "chat";
  status: "live" | "ended";
  endedAt: string | null;
  childTurns: number | null;
}
export interface MemoryPage {
  parentId: string;
  workbookId: string;
  id: string;
  dayLabel: string | null;
}
export interface MemorySkillTest extends Owned {
  standard: string;
  correct: number;
  total: number;
  at: string;
  assessmentId: string;
}
export interface MemoryWorkbookQuestion {
  parentId: string;
  workbookId: string;
  standard: string | null;
  pageId?: string;
}
export interface MemoryPlanTopic {
  parentId: string;
  childId: string;
  workbookId: string;
  day: number;
  topic: string;
}
export type MemorySkillChange = Owned & StateChange;
export type MemoryMistake = Owned & MistakeRecord & { childId: string };

const TABLES = ["children", "tests", "reports", "cards", "deliveries", "workbooks", "plans", "switches", "corrections", "dispatches", "family", "results", "scans", "pages", "learning", "pin", "maya", "skillTests", "questions", "planTopics", "overviewProgress", "history", "mistakes"] as const;
type Table = (typeof TABLES)[number];

export interface MemoryParentViewTables {
  children: MemoryChild[];
  tests?: MemoryTest[];
  reports?: MemoryReport[];
  cards?: MemoryCard[];
  deliveries?: MemoryDelivery[];
  corrections?: MemoryCorrection[];
  workbooks?: MemoryWorkbook[];
  dispatches?: MemoryDispatch[];
  plans?: MemoryPlan[];
  family?: { timeZone: string | null; postal: string | null };
  switches?: TabSwitches & { scanPlanChildren?: ReadonlySet<string>; mayaPlanChildren?: ReadonlySet<string> };
  results?: MemoryResult[];
  scans?: MemoryScan[];
  pages?: MemoryPage[];
  pinSet?: boolean | null;
  maya?: MemoryMayaCall[];
  skillTests?: MemorySkillTest[];
  questions?: MemoryWorkbookQuestion[];
  planTopics?: MemoryPlanTopic[];
  overviewProgress?: (Owned & Omit<OverviewProgress, "helpMarks"> & { helpMarks?: OverviewProgress["helpMarks"] })[];
  history?: MemorySkillChange[];
  mistakes?: MemoryMistake[];
  fail?: Table[];
}

export function memoryParentViewReaders(tables: MemoryParentViewTables) {
  const reads = Object.fromEntries(TABLES.map((t) => [t, 0])) as Record<Table, number>;
  const read = (table: Table) => {
    reads[table]++;
    if (tables.fail?.includes(table)) throw new Error(`${table} read failed`);
  };

  const parent = (parentId: string): ParentViewReader => {
    const own = <T extends { parentId: string }>(rows: T[] | undefined) => (rows ?? []).filter((r) => r.parentId === parentId);
    return {
      async children() {
        read("children");
        return own(tables.children)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .map((c) => ({ ...c, grade: c.grade as Grade, province: c.province ?? "BC" }));
      },
      async tests() {
        read("tests");
        return own(tables.tests);
      },
      async reports() {
        read("reports");
        const tests = own(tables.tests);
        return own(tables.reports).flatMap((r) => {
          const test = tests.find((t) => t.id === r.assessmentId);
          return test ? [{ ...r, id: r.id ?? `report-${r.assessmentId}`, curriculum: test.province }] : [];
        });
      },
      async cardsSaved() {
        read("cards");
        return own(tables.cards).filter((c) => c.cardSavedAt !== null);
      },
      async deliveries() {
        read("deliveries");
        return own(tables.deliveries).map((d) => ({ ...d, workbookId: d.workbookId ?? "no-workbook", deliveredAt: d.deliveredAt ?? "2026-01-01T00:00:00Z" }));
      },
      async deliveryCorrections() {
        read("corrections");
        return own(tables.corrections);
      },
      async shippedWorkbooks() {
        read("workbooks");
        return own(tables.workbooks).filter((w) => w.status === "shipped")
          .map((w) => ({ ...w, id: w.id ?? `wb-${w.childId}-${w.number}`, shippedAt: w.shippedAt ?? null }));
      },
      async dispatches() {
        read("dispatches");
        return own(tables.dispatches);
      },
      async family() {
        read("family");
        return tables.family ?? { timeZone: null, postal: null };
      },
      async plans() {
        read("plans");
        return own(tables.plans);
      },
      async switches() {
        read("switches");
        return tables.switches ?? { progress: false, maya: false, scanPages: false };
      },
      async workingLevel({ id, childId }) {
        read("results");
        const completed = own(tables.tests).some((t) => t.id === id && t.childId === childId && t.status === "completed");
        const reported = own(tables.reports).some((r) => r.assessmentId === id && r.childId === childId);
        if (!completed || !reported) return null;
        return own(tables.results).find((r) => r.assessmentId === id && r.childId === childId)?.level.working ?? null;
      },
      async testResult(assessmentId) {
        read("results");
        const reported = own(tables.reports).some((r) => r.assessmentId === assessmentId);
        const row = own(tables.results).find((r) => r.assessmentId === assessmentId);
        return reported && row ? { level: row.level, answers: row.answers, unreliable: row.unreliable ?? false } : null;
      },
      async savedScans() {
        read("scans");
        return own(tables.scans).filter((s) => s.state === "saved").map((s) => ({ ...s, takenAt: s.takenAt ?? "2026-01-01T00:00:00Z" }));
      },
      async workbookPages(workbookId) {
        read("pages");
        const shipped = own(tables.workbooks).some((w) => (w.id ?? `wb-${w.childId}-${w.number}`) === workbookId && w.status === "shipped");
        return shipped ? own(tables.pages).filter((p) => p.workbookId === workbookId) : [];
      },
      async learningCards() {
        read("learning");
        return own(tables.children).map((c) => ({
          ...c, childId: c.id, learning_styles: null, interests: null, learning_note: null, math_feeling: null, learning_goal: null, weekly_time: null, ...c.learning,
        }));
      },
      async mayaCalls(childId, from, to) {
        read("maya");
        return own(tables.maya).filter((c) => c.kind === "chat" && c.childId === childId && c.status === "ended" && (c.childTurns ?? 0) > 0
          && c.endedAt !== null && Date.parse(c.endedAt) >= from && Date.parse(c.endedAt) < to).length;
      },
      async skillTests(childId) {
        read("skillTests");
        const reported = new Set(own(tables.reports).map((r) => r.assessmentId));
        const unreliable = new Set(own(tables.results).filter((r) => r.unreliable).map((r) => r.assessmentId));
        return own(tables.skillTests).filter((t) => t.childId === childId && reported.has(t.assessmentId)).map((t) => ({ ...t, unreliable: unreliable.has(t.assessmentId) }));
      },
      async overviewProgress(childId) {
        read("overviewProgress");
        if (!own(tables.children).some((c) => c.id === childId)) return null;
        const row = own(tables.overviewProgress).find((r) => r.childId === childId);
        if (!row) return { marks: [], skillMarks: [], helpMarks: [] };
        return { ...row, helpMarks: row.helpMarks ?? row.skillMarks.map((m) => ({ ...m, blank: false })) };
      },
      async workbookStandards(workbookId) {
        read("questions");
        const shipped = own(tables.workbooks).some((w) => (w.id ?? `wb-${w.childId}-${w.number}`) === workbookId && w.status === "shipped");
        if (!shipped) return [];
        return [...new Set(own(tables.questions).filter((q) => q.workbookId === workbookId).flatMap((q) => q.standard ?? []))];
      },
      async planTopics(childId, workbookId) {
        read("planTopics");
        const rows = own(tables.planTopics).filter((r) => r.childId === childId && r.workbookId === workbookId);
        return rows.length ? rows.map(({ day, topic }) => ({ day, topic })) : null;
      },
      async skillHistory(childId) {
        read("history");
        return own(tables.history).filter((r) => r.childId === childId).map((r) => ({ standard: r.standard, state: r.state, changedAt: r.changedAt }));
      },
      async recentMistakes(childId, since) {
        read("mistakes");
        return own(tables.mistakes).filter((r) => r.childId === childId && Date.parse(r.at) >= since).map(({ standard, cause, at }) => ({ standard, cause, at }));
      },
      async pinSet() {
        reads.pin++;
        if (tables.fail?.includes("pin")) return null;
        return tables.pinSet === undefined ? true : tables.pinSet;
      },
    };
  };
  return { parent, reads };
}
