import "server-only";
import { scanPhotoIsActive } from "@/lib/scan-photo-active";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { sessionClient, adminClient } from "@/lib/supabase-auth";
import { notFound } from "next/navigation";
import { scanAccessReads, scanChildAccess, scanPagesAccess, type ScanAccessReads } from "@/lib/scan-pages-access";

export const SCAN_BUCKET = "scan-photos";
export const scanPath = (parent: string, id: string) => `${parent}/${id}/photo.jpg`;
export const SCAN_HEADERS = { "Cache-Control": "private, no-store, max-age=0", "Vary": "Cookie", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

/**
 * The signed-in parent, or null, without ending the request (scanSession answers notFound). Only for a route that must
 * tell the photo's owner something before scanSession runs (#710: a closed plan); every other read still goes through scanSession.
 */
export async function signedInParent(): Promise<{ parent: string; admin: SupabaseClient<Database> } | null> {
  const db = await sessionClient();
  const [{ data, error }, claims] = await Promise.all([db.auth.getUser(), db.auth.getClaims()]);
  const admin = adminClient();
  const sessionId = claims.data?.claims.session_id;
  if (error || !data.user || !admin || claims.error || claims.data?.claims.sub !== data.user.id || typeof sessionId !== "string") return null;
  const active = await admin.rpc("scan_session_active", { p_user: data.user.id, p_session: sessionId });
  if (active.error || active.data !== true) return null;
  return { parent: data.user.id, admin };
}

/**
 * The signed-in parent's scan session, or the site's 404. `shareReads`: the family's marked and plan answers are read once
 * for this request and reused by its checks (`reads`, scanAccessReads), for a route whose checks all run at its start (the
 * scan stack poll). Without it, as for every route that checks `active` again after long work, each check reads again.
 */
export async function scanSession({ shareReads = false }: { shareReads?: boolean } = {}) {
  const db = await sessionClient();
  // getUser checks Auth on every request, including after sign-out/revocation.
  const [{ data, error }, claims] = await Promise.all([db.auth.getUser(), db.auth.getClaims()]);
  const admin = adminClient();
  if (error || !data.user || !admin) notFound();
  const sessionId = claims.data?.claims.session_id;
  if (claims.error || typeof sessionId !== "string" || claims.data?.claims.sub !== data.user.id) notFound();
  const parent = data.user.id;
  const reads: ScanAccessReads | undefined = shareReads ? scanAccessReads(admin) : undefined;
  const active = async () => {
    const [result, released] = await Promise.all([
      admin.rpc("scan_session_active", { p_user: parent, p_session: sessionId }),
      reads ? scanPagesAccess(parent, admin, undefined, reads) : scanPagesAccess(parent, admin),
    ]);
    return !result.error && result.data === true && released;
  };
  if (!await active()) notFound();
  // The family's way in is `active`. A plan opens only its own child, so a route that names a child, or a photo of one, asks here too.
  const childOpen = (child: string) => (reads ? scanChildAccess(parent, child, admin, undefined, reads) : scanChildAccess(parent, child, admin));
  /** An unknown photo answers true: the route's own read then gives its usual refusal. A failed read is closed. */
  const photoOpen = async (id: string) => {
    const { data, error } = await admin.from("scan_photos").select("child_id").eq("id", id).eq("parent_id", parent).maybeSingle();
    if (error) return false;
    return !data || childOpen(data.child_id);
  };
  return { db, admin, parent, active, childOpen, photoOpen, reads };
}

export function scanJson(data: unknown, status = 200) { return Response.json(data, { status, headers: SCAN_HEADERS }); }

/** Exact server-only reads, with an explicit family scope even when using the secret key. */
export async function scanView(db: SupabaseClient<Database>, parent: string, id: string) {
  const { data: photo, error } = await db.from("scan_photos").select("id,child_id,page_id,workbook_id,state,created_at,expires_at,width,height")
    .eq("id", id).eq("parent_id", parent).maybeSingle();
  if (error) throw new Error("scan_read");
  if (!photo) return null;
  const [{ data: page }, { data: book }, { data: child }] = await Promise.all([
    photo.page_id ? db.from("workbook_pages").select("page_number,day_label").eq("id", photo.page_id).eq("parent_id", parent).maybeSingle() : { data: null },
    photo.workbook_id ? db.from("workbooks").select("number").eq("id", photo.workbook_id).eq("parent_id", parent).maybeSingle() : { data: null },
    db.from("children").select("first_name").eq("id", photo.child_id).eq("parent_id", parent).maybeSingle(),
  ]);
  const live = photo.state === "saved" || photo.state === "pending";
  const active = scanPhotoIsActive(photo, Date.now());
  return { ...photo, state: live && !active ? "expired" : photo.state, child: child?.first_name, book: book?.number, day: page?.day_label, page: page?.page_number };
}

/** Removes the photo and every file derived from it. A listing failure stays retryable: reconcile refuses while any file remains. */
export async function cleanupScanPhoto(db: SupabaseClient<Database>, parent: string, id: string) {
  const bucket = db.storage.from(SCAN_BUCKET);
  const listed = await bucket.list(`${parent}/${id}`, { limit: 1000 });
  if (listed.error) return false;
  const files = new Set([scanPath(parent, id), ...listed.data.map((o) => `${parent}/${id}/${o.name}`)]);
  const { error } = await bucket.remove([...files]);
  if (error) return false;
  const result = await db.rpc("reconcile_scan_cleanup", { p_id: id });
  return !result.error && result.data;
}

/** Stable keyset paging, so physical cleanup retries do not skip rows. No image data enters family copies. */
export async function cleanupScanPhotos(db: SupabaseClient<Database>, deadline: number) {
  const expired = await db.rpc("expire_scan_photos");
  if (expired.error) throw new Error("scan_expiry");
  let after = "00000000-0000-0000-0000-000000000000";
  let removed = 0;
  let retentionFailed = false;
  while (Date.now() < deadline) {
    const { data, error } = await db.from("scan_photos").select("id,parent_id,state").in("state", ["deleted", "expired", "rejected"])
      .or("stored_bytes.gt.0,reserved_bytes.gt.0").gt("id", after).order("id").limit(50);
    if (error) throw new Error("scan_cleanup");
    if (!data.length) break;
    const rejected = data.filter(row => row.state === "rejected").map(row => row.id);
    const retained = rejected.length ? await db.rpc("retained_scan_manual_reviews", { p_ids: rejected }) : null;
    // A missing or unavailable retention decision protects rejected photos for this sweep.
    // Deleted and expired rows are terminal and can still be cleaned up.
    if (retained?.error) retentionFailed = true;
    const keep = new Set(retained?.error ? rejected : retained?.data ?? []);
    for (const row of data) {
      if (Date.now() >= deadline) break;
      if (!keep.has(row.id) && await cleanupScanPhoto(db, row.parent_id, row.id)) removed++;
      after = row.id;
    }
  }
  if (retentionFailed) throw new Error("scan_review_retention");
  return removed;
}
