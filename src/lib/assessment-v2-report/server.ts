// Loads the parent's report of one v2 attempt (UNI-323), with the secret key. Only a completed attempt that this parent
// claimed for one of their children is shown: any other id (another family's, unclaimed, unfinished) is not_found, the
// same as an id that does not exist. A read that fails is unavailable, never not_found, so the page never shows a false
// 404. Topic titles come from the snapshots the attempt pinned, so a later freeze never changes an old report. The
// team-only flags are never read into the view.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { familyZone } from "@/lib/family-time";
import { CURRICULA } from "@/lib/signup";
import { regionSubdivisionLabel } from "@/lib/assessment-v2-attempt/regions";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";
import type { AssessmentV2Store } from "@/lib/assessment-v2-attempt/types";
import type { PinnedLevel } from "@/lib/workbook-v2-bank/ladder-reader";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { v2ReportView, type V2ReportView } from "./view";

/** The child and family facts the report needs, read for this parent only. */
export interface V2ReportChild {
  firstName: string;
  province: string | null;
  country: string | null;
  subdivision: string | null;
  postal: string | null;
  timeZone: string | null;
}

export type V2ChildReader = (parentId: string, childId: string) => Promise<V2ReportChild | null>;

export interface V2ReportDeps {
  attemptStore: Pick<AssessmentV2Store, "readAttempt">;
  bankStore: BankStore;
  childReader: V2ChildReader;
  parentId: string;
  attemptId: string;
}

export interface LoadedV2Report { view: V2ReportView; childId: string; attemptId: string }
/** The report, or why there is none: not_found for an id this parent may not see, unavailable when a read failed. */
export type V2ReportLoad = { status: "found"; report: LoadedV2Report } | { status: "not_found" } | { status: "unavailable" };
const NOT_FOUND = { status: "not_found" } as const;

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

/** The region a parent recognises: the subdivision of its country by name, else the v1 province by name, else the country. */
export function regionLabelOf(child: Pick<V2ReportChild, "province" | "country" | "subdivision">): string {
  const subdivision = regionSubdivisionLabel(child.country, child.subdivision);
  if (subdivision) return subdivision;
  if (child.country === "US") return "United States";
  const province = child.province;
  return province && province !== "other" && Object.hasOwn(CURRICULA, province) ? CURRICULA[province as keyof typeof CURRICULA] : "Canada";
}

/**
 * Topic code to title, from each pinned snapshot. A topic with no title is left out (the view names it by its level and
 * number). A pinned snapshot that is missing, damaged or has no topic list throws: the report is then unavailable, never
 * shown with titles quietly missing.
 */
export async function pinnedTopicTitles(bankStore: BankStore, pins: readonly PinnedLevel[]): Promise<Record<string, string>> {
  const titles: Record<string, string> = {};
  const reads = await Promise.all(pins.map((pin) => readSnapshot(bankStore, pin.snapshotId)));
  for (const [i, read] of reads.entries()) {
    if (!read.ok) throw new Error(`v2 report: pinned snapshot ${pins[i].snapshotId} could not be read: ${read.problem}`);
    if (!Array.isArray(read.snapshot.topics)) throw new Error(`v2 report: pinned snapshot ${pins[i].snapshotId} has no topic list`);
    for (const topic of read.snapshot.topics) {
      const [code, title] = isRec(topic) ? [textOf(topic.code), textOf(topic.title)] : [null, null];
      if (code && title) titles[code] = title;
    }
  }
  return titles;
}

/** The report, or not_found when this parent may not see one. A failed read throws. */
export async function buildV2ReportFromStore({ attemptStore, bankStore, childReader, parentId, attemptId }: V2ReportDeps): Promise<Exclude<V2ReportLoad, { status: "unavailable" }>> {
  const stored = await attemptStore.readAttempt(attemptId);
  if (!stored) return NOT_FOUND;
  const { attempt, answers } = stored;
  if (attempt.parentId !== parentId || attempt.childId === null || attempt.status !== "completed" || attempt.result === null || attempt.completedAt === null) return NOT_FOUND;
  const child = await childReader(parentId, attempt.childId);
  if (!child) return NOT_FOUND;
  const pins = [...attempt.ladderVersions].sort((a, b) => a.position - b.position);
  const totalTimeMs = answers.reduce((sum, answer) => sum + answer.timeMs, 0);
  const view = v2ReportView({
    attemptId: attempt.id,
    childName: child.firstName,
    grade: attempt.grade,
    regionLabel: regionLabelOf(child),
    completedAt: attempt.completedAt,
    timeZone: familyZone({ timeZone: child.timeZone, postal: child.postal, province: child.province }),
    answeredCount: answers.length,
    minutes: Math.max(1, Math.round(totalTimeMs / 60_000)),
    reportOnly: attempt.reportOnly,
    result: attempt.result,
    levels: pins.map(({ levelId, levelName }) => ({ levelId, levelName })),
    topicTitles: await pinnedTopicTitles(bankStore, pins),
    questionLimit: attempt.rules.safetyNetQuestions,
  });
  return { status: "found", report: { view, childId: attempt.childId, attemptId: attempt.id } };
}

/** Reads the child (filtered on this parent) and the parent's postal code and time zone. */
export function supabaseV2ChildReader(db: Pick<SupabaseClient, "from">): V2ChildReader {
  return async (parentId, childId) => {
    const [child, parent] = await Promise.all([
      db.from("children").select("first_name, province, country, subdivision").eq("id", childId).eq("parent_id", parentId).maybeSingle(),
      db.from("parents").select("postal, time_zone").eq("id", parentId).maybeSingle(),
    ]);
    if (child.error) throw new Error(`v2 report child: ${child.error.message}`);
    if (parent.error) throw new Error(`v2 report parent: ${parent.error.message}`);
    const row: unknown = child.data;
    const family: unknown = parent.data;
    if (!isRec(row) || !textOf(row.first_name)) return null;
    return {
      firstName: String(row.first_name), province: textOf(row.province), country: textOf(row.country), subdivision: textOf(row.subdivision),
      postal: isRec(family) ? textOf(family.postal) : null, timeZone: isRec(family) ? textOf(family.time_zone) : null,
    };
  };
}

/** The report of a v2 attempt this parent owns; unavailable when the secret key is missing or a read fails. */
export async function loadV2ReportView(admin: SupabaseClient<Database> | null, parentId: string, attemptId: string): Promise<V2ReportLoad> {
  if (!admin) return { status: "unavailable" };
  try {
    return await buildV2ReportFromStore({
      attemptStore: supabaseAssessmentV2Store(admin),
      bankStore: supabaseBankStore(admin),
      childReader: supabaseV2ChildReader(admin),
      parentId,
      attemptId,
    });
  } catch (error) {
    console.error("[v2 report] could not be read:", error instanceof Error ? error.message : String(error));
    return { status: "unavailable" };
  }
}
