import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/database";
import { monitorProduct } from "@/lib/product-monitoring";
import { scanChecksDecision, type Env, type MarkingDecision } from "@/lib/scan-marking-access";
import { scanAccessReads } from "@/lib/scan-pages-access";
import { photoCheckView } from "@/lib/scan-photo-check";
import { photoCheckClient } from "@/lib/scan-photo-check-store";
import { scanPhotoIsActive } from "@/lib/scan-photo-active";
import { MAX_HOLD_SECONDS } from "@/lib/scan-send";
import { photoCheckPending } from "@/lib/scan-stack";
import { byIds, stackCheck, type StackCalibration } from "@/lib/scan-stack-server";
import { adminClient } from "@/lib/supabase-auth";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import type { UnsentScans } from "@/lib/unsent-scans";

type Db = SupabaseClient<Database>;
type Child = { id: string; firstName: string };
type Decide = (parent: string, child: string) => Promise<MarkingDecision>;
type Photo = Pick<Tables<"scan_photos">, "id" | "page_id" | "workbook_id" | "state" | "created_at" | "expires_at" | "printed_revision" | "send_after" | "send_undone_at" | "photo_check">;
interface TeamPages { placed: ReadonlySet<string>; asked: ReadonlySet<string> }

const HOLD_GRACE_MS = 20 * 60_000;
const failed = () => monitorProduct("dashboard.request_failed", { step: "stack" });

function sendsItself(photo: Photo, now: number): boolean {
  if (!photo.send_after || photo.send_undone_at) return false;
  const wait = Date.parse(photo.send_after) - now;
  return wait <= MAX_HOLD_SECONDS * 1000 && wait >= -HOLD_GRACE_MS;
}

function unsentKind(photo: Photo, calibration: StackCalibration | null, photoCheckRequired: boolean, team: TeamPages, now: number): "ready" | "checking" | "look" | null {
  if (!photo.page_id || !photo.workbook_id || team.placed.has(photo.id) || !scanPhotoIsActive(photo, now)) return null;
  if (photo.state === "pending") return "checking";
  const check = stackCheck(calibration, photo.printed_revision, true), photoCheck = photoCheckView(photo.photo_check);
  if (check === "unavailable") return null;
  if (check === "refused") return team.asked.has(photo.id) || team.asked.has(photo.page_id) ? null : "look";
  if (check === "checking" || photoCheckPending({ check, sentAt: null, photoCheck, photoCheckRequired })) return "checking";
  if (photoCheck?.state === "done" && photoCheck.problem) return "look";
  return sendsItself(photo, now) ? null : "ready";
}

async function teamPages(db: Db, parent: string, now: number): Promise<TeamPages> {
  const reviews = await readCountedPages((from, to) => db.from("scan_manual_reviews").select("photo_id,placed_at,dismissed_at,until_at,retake_hint", { count: "exact" })
    .eq("parent_id", parent).not("requested_at", "is", null).order("photo_id").range(from, to));
  const waiting = new Map(reviews.filter((r) => !r.placed_at && !r.dismissed_at && Date.parse(r.until_at) > now).map((r) => [r.photo_id, r.retake_hint]));
  const candidates = await byIds([...waiting.keys()], (ids) => db.from("scan_photos").select("id,page_id,retake_of")
    .eq("parent_id", parent).eq("state", "rejected").in("id", ids));
  return {
    placed: new Set(reviews.filter((r) => r.placed_at).map((r) => r.photo_id)),
    asked: new Set(candidates.flatMap((c) => [c.page_id, c.retake_of, waiting.get(c.id)]).filter((id) => typeof id === "string")),
  };
}

export async function unsentScans(parent: string, children: readonly Child[], o: { db?: Db | null; env?: Env; now?: number; decide?: Decide } = {}): Promise<UnsentScans[]> {
  try {
    const db = o.db === undefined ? adminClient() : o.db;
    if (!children.length) return [];
    if (!db) throw new Error("unsent_scans_client");
    const now = o.now ?? Date.now(), env = o.env ?? process.env;
    const rows = await readCountedPages((from, to) => db.from("scan_photos")
      .select("id,child_id,page_id,workbook_id,state,created_at,expires_at,printed_revision,send_after,send_undone_at,photo_check", { count: "exact" })
      .eq("parent_id", parent).in("child_id", children.map((c) => c.id)).in("state", ["pending", "saved"]).is("sent_at", null)
      .gt("expires_at", new Date(now).toISOString()).order("id").range(from, to));
    if (!rows.length) return [];
    const reads = scanAccessReads(db);
    const decide = o.decide ?? ((family, child) => scanChecksDecision(db, family, env, { child }, undefined, reads));
    const [calibrations, team, open] = await Promise.all([
      byIds(rows.map((r) => r.id), (ids) => db.from("scan_calibrations")
        .select("photo_id,state,printed_revision,reason:result->>reason,sheetCheck:result->sheetCheck,retakeCause:result->details->>retakeCause,qrRead:result->details->qrRead,qrPatches:result->details->qrPatches")
        .eq("parent_id", parent).in("photo_id", ids)),
      teamPages(db, parent, now),
      Promise.all(children.filter((c) => rows.some((r) => r.child_id === c.id)).map(async (child) => {
        const decision = await decide(parent, child.id).catch((): MarkingDecision => ({ open: false, reason: "read_failed" }));
        if (decision.reason === "read_failed" || decision.reason === "child_unknown") failed();
        return decision.open ? [child] : [];
      })),
    ]);
    const calibration = new Map(calibrations.map((c) => [c.photo_id, c]));
    const photoCheckRequired = Boolean(photoCheckClient(env));
    return open.flat().map((child) => {
      const count = { childId: child.id, name: child.firstName, ready: 0, checking: 0, look: 0 };
      for (const row of rows) {
        const kind = row.child_id === child.id && unsentKind(row, calibration.get(row.id) ?? null, photoCheckRequired, team, now);
        if (kind) count[kind]++;
      }
      return count;
    }).filter((c) => c.ready + c.checking + c.look > 0);
  } catch {
    failed();
    return [];
  }
}
