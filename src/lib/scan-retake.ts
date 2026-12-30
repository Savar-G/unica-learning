import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { scanChecksAccess } from "@/lib/scan-marking-access";
import { scanCropStore } from "@/lib/scan-crops-store";
import type { RetakeCause } from "@/lib/scan-retake-cause";
import { runScanCrops, type StoredScanCalibration } from "@/lib/scan-crops";

type ScanDb = SupabaseClient<Database>;

export async function retakeCandidate(
  db: ScanDb, parent: string, token: string, childOpen: (child: string) => Promise<boolean>, explicit: string | null,
) {
  const page = await db.from("workbook_pages").select("id,workbook_id,page_number,book:workbooks!inner(number)").eq("parent_id", parent).eq("qr_token", token).maybeSingle();
  if (page.error || !page.data) return null;
  const held = await db.from("scan_photos").select("id,child_id,printed_revision,sent_at")
    .eq("parent_id", parent).eq("page_id", page.data.id).eq("state", "saved").maybeSingle();
  const old = held.data;
  if (held.error || !old || !await childOpen(old.child_id)) return null;
  const { id: pageId, workbook_id: workbookId, page_number: pageNumber, book: { number: book } } = page.data;
  const found = { id: old.id, child: old.child_id, page: pageId, workbookId, pageNumber, book };

  if (old.sent_at) {
    const job = await db.from("scan_marking_jobs").select("state,blocked_reason")
      .eq("parent_id", parent).eq("photo_id", old.id).maybeSingle();
    return !job.error && job.data?.state === "finished" && job.data.blocked_reason === "unfinished"
      ? { ...found, kind: "unfinished" as const }
      : null;
  }

  const check = await db.from("scan_calibrations").select("state,printed_revision")
    .eq("parent_id", parent).eq("photo_id", old.id).maybeSingle();
  if (check.error || !check.data || check.data.printed_revision !== old.printed_revision) return null;
  if (check.data.state === "running" || (check.data.state === "ready" && old.id !== explicit)) return null;
  return { ...found, kind: check.data.state };
}

export async function retakePlacement(
  db: ScanDb, parent: string, old: NonNullable<Awaited<ReturnType<typeof retakeCandidate>>>, photo: string, bytes: Uint8Array,
): Promise<{ status: "accepted" | "unavailable" } | { status: "flat"; retakeCause?: RetakeCause }> {
  if (!await scanChecksAccess(db, parent, process.env, { child: old.child })) return { status: "accepted" };
  const store = scanCropStore(db);
  let frame: ReturnType<typeof store.frame> | undefined;
  let calibration: StoredScanCalibration | null = null;
  let replacesRefusal = false;
  const preview = await runScanCrops({
    ...store,
    begin: async () => ({ status: "started", previous: null }),
    releaseTimeout: async () => true,
    frame: () => frame ??= store.frame({ parent, photo: old.id }),
    photoBytes: async () => bytes,
    calibration: async () => calibration,
    put: async () => true,
    clearLease: async () => {},
    clearAll: async () => {},
    finish: async ({ token, state, result }) => {
      calibration = { state, token, result, revision: (await frame)?.photo.printedRevision ?? "" };
      replacesRefusal = old.kind === "refused" && result.review === "retake";
      return state;
    },
  }, { parent, photo }, randomUUID());
  if (preview.status === "ready" && preview.original && !replacesRefusal) return { status: "flat" };
  if (preview.status === "ready" || (preview.status === "unavailable" && preview.reason === "no-contract")) return { status: "accepted" };
  return preview.status === "refused" && preview.reason !== "check-timeout"
    ? { status: "flat", retakeCause: preview.retakeCause }
    : { status: "unavailable" };
}
