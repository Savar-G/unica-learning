// Loads the parent's report of one v2 attempt (UNI-323), with the secret key. Only a completed attempt that this parent
// claimed for one of their children is shown: any other id (another family's, unclaimed, unfinished) is not_found, the
// same as an id that does not exist. A read that fails is unavailable, never not_found, so the page never shows a false
// 404. Topic titles come from the snapshots the attempt pinned, so a later freeze never changes an old report; only the
// snapshots of the levels the result names (its start and gap topics) are read, and on Supabase only their topic rows,
// in one query. The team-only flags are never read into the view.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlacementResult } from "@/lib/assessment-v2";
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
import { supabaseReportClaimStore, type OpenPendingClaim } from "@/lib/assessment-v2-attempt/report-claim-store";
import { verifyAttemptToken } from "@/lib/assessment-v2-attempt/token";
import { attemptPurchase, purchaseCurrency, type V2Purchase } from "./purchase";
import { childNameOf, v2ReportView, type V2ReportView } from "./view";

/** The child and family facts the report needs, read for this parent only. */
export interface V2ReportChild {
  /** Trimmed; null when the stored name is missing or blank (the report still loads and says "your child"). */
  firstName: string | null;
  province: string | null;
  country: string | null;
  subdivision: string | null;
  postal: string | null;
  timeZone: string | null;
}

export type V2ChildReader = (parentId: string, childId: string) => Promise<V2ReportChild | null>;

/** Topic code to title from the pinned snapshots `snapshotIds`. A snapshot that cannot be read, or has no topics, throws. */
export type V2TopicTitleReader = (snapshotIds: readonly string[]) => Promise<Record<string, string>>;

export interface V2ReportDeps {
  attemptStore: Pick<AssessmentV2Store, "readAttempt">;
  bankStore: BankStore;
  /** The title reader; whole snapshots from `bankStore` by default. */
  readTopicTitles?: V2TopicTitleReader;
  childReader: V2ChildReader;
  parentId: string;
  attemptId: string;
}

/**
 * `purchase`: whether the report offers Workbook 1 (UNI-324). `province`: the child's v1 province, which the card step
 * names. `regionKnown`: the child's country is known (the purchase step's rule, R6); when it is not, the report asks
 * where the child lives, whatever the purchase step (UNI-346).
 */
export interface LoadedV2Report { view: V2ReportView; childId: string; attemptId: string; purchase: V2Purchase; province: string | null; regionKnown: boolean }
/** The report, or why there is none: not_found for an id this parent may not see, unavailable when a read failed. */
export type V2ReportLoad = { status: "found"; report: LoadedV2Report } | { status: "not_found" } | { status: "unavailable" };
const NOT_FOUND = { status: "not_found" } as const;

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

/**
 * The region a parent recognises: the subdivision of its country by name, else the v1 province by name, else the
 * country. Null when the country is not known (no country and province "other", from Add child before UNI-346): the
 * report then names no region, as its next step asks where the child lives (the purchase step's rule, R6).
 */
export function regionLabelOf(child: Pick<V2ReportChild, "province" | "country" | "subdivision">): string | null {
  const subdivision = regionSubdivisionLabel(child.country, child.subdivision);
  if (subdivision) return subdivision;
  if (child.country === "US") return "United States";
  const province = child.province;
  if (province && province !== "other" && Object.hasOwn(CURRICULA, province)) return CURRICULA[province as keyof typeof CURRICULA];
  return child.country === "CA" ? "Canada" : null;
}

/** The pinned snapshots of the levels the result names a topic of (its start, each gap and what a gap explains). */
export function titledSnapshotIds(result: PlacementResult, pins: readonly PinnedLevel[]): string[] {
  const levels = new Set([result.start, ...result.gapTopics.flatMap((gap) => (gap.source === "builds-on" ? [gap, gap.explains] : [gap]))].flatMap((topic) => (topic ? [topic.levelId] : [])));
  return pins.filter((pin) => levels.has(pin.levelId)).map((pin) => pin.snapshotId);
}

const addTitle = (titles: Record<string, string>, topic: unknown) => {
  const [code, title] = isRec(topic) ? [textOf(topic.code), textOf(topic.title)] : [null, null];
  if (code && title) titles[code] = title;
};

/**
 * Topic code to title, from whole pinned snapshots. A topic with no title is left out (the view names it by its level
 * and number). A pinned snapshot that is missing, damaged or has no topic list throws: the report is then unavailable,
 * never shown with titles quietly missing.
 */
export function bankTopicTitles(bankStore: BankStore): V2TopicTitleReader {
  return async (snapshotIds) => {
    const titles: Record<string, string> = {};
    const reads = await Promise.all(snapshotIds.map((id) => readSnapshot(bankStore, id)));
    for (const [i, read] of reads.entries()) {
      if (!read.ok) throw new Error(`v2 report: pinned snapshot ${snapshotIds[i]} could not be read: ${read.problem}`);
      if (!Array.isArray(read.snapshot.topics)) throw new Error(`v2 report: pinned snapshot ${snapshotIds[i]} has no topic list`);
      for (const topic of read.snapshot.topics) addTitle(titles, topic);
    }
    return titles;
  };
}

/** A level has at most 20 topics, so the topic rows of the few titled snapshots stay far below PostgREST's 1,000-row cap. */
const TOPIC_ROWS_MAX = 1000;

/**
 * Topic code to title from only the topic rows of the pinned snapshots, in one query. A failed query, a page at the row
 * cap, or a snapshot with no topic rows throws, as bankTopicTitles does.
 */
export function supabaseTopicTitles(db: Pick<SupabaseClient, "from">): V2TopicTitleReader {
  return async (snapshotIds) => {
    if (snapshotIds.length === 0) return {};
    const { data, error } = await db.from("bank_snapshot_items").select("snapshot_id, code:content->>code, title:content->>title")
      .in("snapshot_id", [...snapshotIds]).eq("kind", "topic").order("snapshot_id").order("position").range(0, TOPIC_ROWS_MAX - 1);
    if (error) throw new Error(`v2 report topic titles: ${error.message}`);
    const rows: unknown[] = Array.isArray(data) ? data : [];
    if (rows.length >= TOPIC_ROWS_MAX) throw new Error("v2 report topic titles: too many topic rows");
    const titles: Record<string, string> = {};
    const seen = new Set<unknown>();
    for (const row of rows) {
      if (!isRec(row)) throw new Error("v2 report topic titles: a row is malformed");
      seen.add(row.snapshot_id);
      addTitle(titles, row);
    }
    const missing = snapshotIds.filter((id) => !seen.has(id));
    if (missing.length > 0) throw new Error(`v2 report: pinned snapshot ${missing.join(", ")} has no topic list`);
    return titles;
  };
}

type StoredAttempt = NonNullable<Awaited<ReturnType<AssessmentV2Store["readAttempt"]>>>;

/** The view of a completed attempt with its result, for one child's facts. */
async function viewOf({ attempt, answers }: StoredAttempt, result: PlacementResult, completedAt: string, child: V2ReportChild, readTopicTitles: V2TopicTitleReader, reportOnly: boolean): Promise<V2ReportView> {
  const pins = [...attempt.ladderVersions].sort((a, b) => a.position - b.position);
  const totalTimeMs = answers.reduce((sum, answer) => sum + answer.timeMs, 0);
  return v2ReportView({
    attemptId: attempt.id,
    childName: child.firstName,
    grade: attempt.grade,
    regionLabel: regionLabelOf(child),
    completedAt,
    timeZone: familyZone({ timeZone: child.timeZone, postal: child.postal, province: child.province }),
    answeredCount: answers.length,
    minutes: Math.max(1, Math.round(totalTimeMs / 60_000)),
    reportOnly,
    result,
    levels: pins.map(({ levelId, levelName }) => ({ levelId, levelName })),
    topicTitles: await readTopicTitles(titledSnapshotIds(result, pins)),
    questionLimit: attempt.rules.safetyNetQuestions,
  });
}

/** The report, or not_found when this parent may not see one. A failed read throws. */
export async function buildV2ReportFromStore({ attemptStore, bankStore, readTopicTitles = bankTopicTitles(bankStore), childReader, parentId, attemptId }: V2ReportDeps): Promise<Exclude<V2ReportLoad, { status: "unavailable" }>> {
  const stored = await attemptStore.readAttempt(attemptId);
  if (!stored) return NOT_FOUND;
  const { attempt } = stored;
  if (attempt.parentId !== parentId || attempt.childId === null || attempt.status !== "completed" || attempt.result === null || attempt.completedAt === null) return NOT_FOUND;
  const child = await childReader(parentId, attempt.childId);
  if (!child) return NOT_FOUND;
  const view = await viewOf(stored, attempt.result, attempt.completedAt, child, readTopicTitles, attempt.reportOnly);
  const purchase = attemptPurchase({ result: attempt.result, reportOnly: attempt.reportOnly }, child);
  return { status: "found", report: { view, childId: attempt.childId, attemptId: attempt.id, purchase, province: child.province, regionKnown: purchaseCurrency(child) !== null } };
}

/**
 * UNI-345: the report before any account, for the holder of the attempt token. Only a completed, unclaimed attempt with
 * an open pending claim is shown, with the child's facts from that row (no postal code, no time zone: the date reads in
 * Pacific time). A claimed attempt answers `saved`. A completed attempt with no open row answers `needs_send`.
 * A wrong token or an unfinished test answers `not_found`. The view never holds the flags.
 */
/** The child's facts the token view shows. */
export type V2TokenChildFacts = Pick<OpenPendingClaim, "firstName" | "province" | "country" | "subdivision">;

export type V2TokenReportLoad = { status: "found"; view: V2ReportView } | { status: "saved" | "needs_send" | "not_found" } | { status: "unavailable" };

export interface V2TokenReportDeps {
  attemptStore: Pick<AssessmentV2Store, "readAttempt">;
  bankStore: BankStore;
  readTopicTitles?: V2TopicTitleReader;
  /** The child's facts: the open pending row's (the GET), or the values a report send just recorded (its answer). */
  pendingReader: (attemptId: string) => Promise<V2TokenChildFacts | null>;
  attemptId: string;
  token: string | null;
}

export async function buildV2TokenReport({ attemptStore, bankStore, readTopicTitles = bankTopicTitles(bankStore), pendingReader, attemptId, token }: V2TokenReportDeps): Promise<Exclude<V2TokenReportLoad, { status: "unavailable" }>> {
  const stored = token ? await attemptStore.readAttempt(attemptId) : null;
  if (!stored || !verifyAttemptToken(token ?? "", stored.attempt.accessTokenHash)) return NOT_FOUND;
  const { attempt } = stored;
  if (attempt.status !== "completed" || attempt.result === null || attempt.completedAt === null) return NOT_FOUND;
  if (attempt.parentId !== null) return { status: "saved" };
  const pending = await pendingReader(attempt.id);
  if (!pending) return { status: "needs_send" };
  const child: V2ReportChild = { firstName: childNameOf(pending.firstName), province: pending.province, country: pending.country, subdivision: pending.subdivision, postal: null, timeZone: null };
  return { status: "found", view: await viewOf(stored, attempt.result, attempt.completedAt, child, readTopicTitles, false) };
}

/**
 * The token view with Supabase; unavailable when the secret key is missing or a read fails. `child`: a report send's own
 * values (UNI-345 review: never a reread of a row an overlapping send may have replaced); without it, the open row's.
 */
export async function loadV2TokenReport(admin: SupabaseClient<Database> | null, attemptId: string, token: string | null, child?: V2TokenChildFacts): Promise<V2TokenReportLoad> {
  if (!admin) return { status: "unavailable" };
  try {
    return await buildV2TokenReport({
      attemptStore: supabaseAssessmentV2Store(admin),
      bankStore: supabaseBankStore(admin),
      readTopicTitles: supabaseTopicTitles(admin),
      pendingReader: child ? async () => child : (id) => supabaseReportClaimStore(admin).openClaim(id),
      attemptId,
      token,
    });
  } catch (error) {
    console.error("[v2 report] token view could not be read:", error instanceof Error ? error.message : String(error));
    return { status: "unavailable" };
  }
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
    if (!isRec(row)) return null;
    return {
      firstName: childNameOf(row.first_name), province: textOf(row.province), country: textOf(row.country), subdivision: textOf(row.subdivision),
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
      readTopicTitles: supabaseTopicTitles(admin),
      childReader: supabaseV2ChildReader(admin),
      parentId,
      attemptId,
    });
  } catch (error) {
    console.error("[v2 report] could not be read:", error instanceof Error ? error.message : String(error));
    return { status: "unavailable" };
  }
}
