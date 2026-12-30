import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { monitorProduct } from "@/lib/product-monitoring";
import { scanChecksDecision, type Env, type MarkingDecision } from "@/lib/scan-marking-access";
import { scanAccessReads } from "@/lib/scan-pages-access";
import { photoCheckView } from "@/lib/scan-photo-check";
import { photoCheckClient } from "@/lib/scan-photo-check-store";
import { scanPhotoIsActive } from "@/lib/scan-photo-active";
import { MAX_HOLD_SECONDS } from "@/lib/scan-send";
import { photoCheckPending, type StackPhoto } from "@/lib/scan-stack";
import { stackCheck } from "@/lib/scan-stack-server";
import { adminClient } from "@/lib/supabase-auth";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import type { UnsentScans } from "@/lib/unsent-scans";

type Db = SupabaseClient<Database>;
type Child = { id: string; firstName: string };
export type UnsentDecide = (parent: string, child: string) => Promise<MarkingDecision>;

interface UnsentPhoto extends Pick<StackPhoto, "check" | "photoCheck" | "photoCheckRequired"> {
  id: string;
  childId: string;
  pageId: string | null;
  workbookId: string | null;
  state: string;
  createdAt: string;
  expiresAt: string;
  sentAt: string | null;
  sendAfter: string | null;
  undoneAt: string | null;
}

interface TeamPages { placed: ReadonlySet<string>; asked: ReadonlySet<string> }

const HOLD_GRACE_MS = 20 * 60_000;

function sendsItself(photo: UnsentPhoto, now: number): boolean {
  if (!photo.sendAfter || photo.undoneAt) return false;
  const wait = Date.parse(photo.sendAfter) - now;
  return wait <= MAX_HOLD_SECONDS * 1000 && wait >= -HOLD_GRACE_MS;
}

export function unsentKind(photo: UnsentPhoto, team: TeamPages, now: number): "ready" | "checking" | "look" | null {
  if (photo.sentAt || !photo.pageId || !photo.workbookId || team.placed.has(photo.id)) return null;
  if (!scanPhotoIsActive({ state: photo.state, created_at: photo.createdAt, expires_at: photo.expiresAt }, now)) return null;
  if (photo.state === "pending") return "checking";
  if (photo.check === "none" || photo.check === "unavailable") return null;
  if (photo.check === "refused") return team.asked.has(photo.id) || team.asked.has(photo.pageId) ? null : "look";
  if (photo.check === "checking" || photoCheckPending(photo)) return "checking";
  if (photo.photoCheck?.state === "done" && photo.photoCheck.problem) return "look";
  return sendsItself(photo, now) ? null : "ready";
}

export function countUnsent(children: readonly { id: string; firstName: string }[], photos: readonly UnsentPhoto[], team: TeamPages, now: number): UnsentScans[] {
  const counts = new Map(children.map((c) => [c.id, { childId: c.id, name: c.firstName, ready: 0, checking: 0, look: 0 }]));
  for (const photo of photos) {
    const kind = unsentKind(photo, team, now);
    const count = counts.get(photo.childId);
    if (kind && count) count[kind]++;
  }
  return [...counts.values()].filter((c) => c.ready + c.checking + c.look > 0);
}

const CHUNK = 100;
const failed = () => monitorProduct("dashboard.request_failed", { step: "stack" });

async function byIds<T>(ids: readonly string[], read: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK));
  const answers = await Promise.all(chunks.map((chunk) => read(chunk)));
  return answers.flatMap(({ data, error }) => {
    if (error || !data) throw new Error("unsent_scans_read");
    return data;
  });
}

async function teamPages(db: Db, parent: string, now: number): Promise<TeamPages> {
  const reviews = await readCountedPages((from, to) => db.from("scan_manual_reviews").select("photo_id,placed_at,dismissed_at,until_at,retake_hint", { count: "exact" })
    .eq("parent_id", parent).not("requested_at", "is", null).order("photo_id").range(from, to));
  const waiting = reviews.filter((r) => !r.placed_at && !r.dismissed_at && Date.parse(r.until_at) > now);
  const candidates = await byIds(waiting.map((r) => r.photo_id), (ids) => db.from("scan_photos").select("page_id,retake_of")
    .eq("parent_id", parent).eq("state", "rejected").in("id", ids));
  return {
    placed: new Set(reviews.filter((r) => r.placed_at).map((r) => r.photo_id)),
    asked: new Set([...waiting.map((r) => r.retake_hint), ...candidates.flatMap((c) => [c.page_id, c.retake_of])].filter((id) => id !== null)),
  };
}

export async function unsentScans(parent: string, children: readonly Child[], o: { db?: Db | null; env?: Env; now?: number; decide?: UnsentDecide } = {}): Promise<UnsentScans[]> {
  try {
    const db = o.db === undefined ? adminClient() : o.db;
    if (!children.length) return [];
    if (!db) throw new Error("unsent_scans_client");
    const now = o.now ?? Date.now(), env = o.env ?? process.env;
    const rows = await readCountedPages((from, to) => db.from("scan_photos")
      .select("id,child_id,page_id,workbook_id,state,created_at,expires_at,printed_revision,sent_at,send_after,send_undone_at,photo_check", { count: "exact" })
      .eq("parent_id", parent).in("child_id", children.map((c) => c.id)).in("state", ["pending", "saved"]).is("sent_at", null)
      .gt("expires_at", new Date(now).toISOString()).order("id").range(from, to));
    if (!rows.length) return [];
    const reads = scanAccessReads(db);
    const decide = o.decide ?? ((family, child) => scanChecksDecision(db, family, env, { child }, undefined, reads));
    const waiting = children.filter((c) => rows.some((r) => r.child_id === c.id));
    const [calibrations, team, open] = await Promise.all([
      byIds(rows.map((r) => r.id), (ids) => db.from("scan_calibrations")
        .select("photo_id,state,printed_revision,reason:result->>reason,sheetCheck:result->sheetCheck,retakeCause:result->details->>retakeCause,qrRead:result->details->qrRead,qrPatches:result->details->qrPatches")
        .eq("parent_id", parent).in("photo_id", ids)),
      teamPages(db, parent, now),
      Promise.all(waiting.map(async (child) => {
        const decision = await decide(parent, child.id).catch((): MarkingDecision => ({ open: false, reason: "read_failed" }));
        if (decision.reason === "read_failed" || decision.reason === "child_unknown") failed();
        return decision.open ? [child] : [];
      })),
    ]);
    const calibration = new Map(calibrations.map((c) => [c.photo_id, c]));
    const photoCheckRequired = Boolean(photoCheckClient(env));
    return countUnsent(open.flat(), rows.map((p) => ({
      id: p.id, childId: p.child_id, pageId: p.page_id, workbookId: p.workbook_id, state: p.state, createdAt: p.created_at, expiresAt: p.expires_at,
      sentAt: p.sent_at, sendAfter: p.send_after, undoneAt: p.send_undone_at,
      check: stackCheck(calibration.get(p.id) ?? null, p.printed_revision, true), photoCheck: photoCheckView(p.photo_check), photoCheckRequired,
    })), team, now);
  } catch {
    failed();
    return [];
  }
}
