// Loads the parent's report of one v2 attempt (UNI-323), with the secret key. Only a completed attempt that this parent
// claimed for one of their children is shown: any other id (another family's, unclaimed, unfinished) gives null, the
// same as an id that does not exist. Topic titles come from the snapshots the attempt pinned, so a later freeze never
// changes an old report. The team-only flags are never read into the view.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { familyZone } from "@/lib/family-time";
import { CURRICULA } from "@/lib/signup";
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

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

/** The region a parent recognises: the stored subdivision or province by name, else the country. */
export function regionLabelOf(child: Pick<V2ReportChild, "province" | "country" | "subdivision">): string {
  const named = (code: string | null) => (code && code !== "other" && Object.hasOwn(CURRICULA, code) ? CURRICULA[code as keyof typeof CURRICULA] : null);
  if (child.subdivision) return named(child.subdivision) ?? child.subdivision;
  if (child.country === "US") return "United States";
  return named(child.province) ?? "Canada";
}

/** Topic code to title, from each pinned snapshot; a snapshot that cannot be read leaves its titles out. */
export async function pinnedTopicTitles(bankStore: BankStore, pins: readonly PinnedLevel[]): Promise<Record<string, string>> {
  const titles: Record<string, string> = {};
  const reads = await Promise.all(pins.map((pin) => readSnapshot(bankStore, pin.snapshotId)));
  for (const read of reads) {
    if (!read.ok || !Array.isArray(read.snapshot.topics)) continue;
    for (const topic of read.snapshot.topics) {
      const [code, title] = isRec(topic) ? [textOf(topic.code), textOf(topic.title)] : [null, null];
      if (code && title) titles[code] = title;
    }
  }
  return titles;
}

export async function buildV2ReportFromStore({ attemptStore, bankStore, childReader, parentId, attemptId }: V2ReportDeps): Promise<LoadedV2Report | null> {
  const stored = await attemptStore.readAttempt(attemptId);
  if (!stored) return null;
  const { attempt, answers } = stored;
  if (attempt.parentId !== parentId || attempt.childId === null || attempt.status !== "completed" || attempt.result === null || attempt.completedAt === null) return null;
  const child = await childReader(parentId, attempt.childId);
  if (!child) return null;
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
  return { view, childId: attempt.childId, attemptId: attempt.id };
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

/** The report of a v2 attempt this parent owns, or null (also when the read fails, so an unknown id stays a 404). */
export async function loadV2ReportView(admin: SupabaseClient<Database> | null, parentId: string, attemptId: string): Promise<LoadedV2Report | null> {
  if (!admin) return null;
  try {
    return await buildV2ReportFromStore({
      attemptStore: supabaseAssessmentV2Store(admin),
      bankStore: supabaseBankStore(admin),
      childReader: supabaseV2ChildReader(admin),
      parentId,
      attemptId,
    });
  } catch (error) {
    console.error("v2 report could not be read", error);
    return null;
  }
}
