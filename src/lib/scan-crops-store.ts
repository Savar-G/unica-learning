import "server-only";
import { scanPhotoIsActive } from "@/lib/scan-photo-active";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import { scanPath, SCAN_BUCKET } from "@/lib/scan-photo-server";
import { isFenceRefusal, SCAN_LEASE_MS, scanPartPath, type BeginAnswer, type FinishAnswer, type PhotoRef, type ScanCropStore } from "@/lib/scan-crops";
import { storedQuestion, WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";
import { selectLookAlikePaths } from "@/lib/scan-look-alikes";
import { sheetWriting } from "@/lib/scan-sheet-writing";
import { storedScanPrintContract } from "@/lib/workbook-print-contract";

const OTHER_PAGES_READ = 500;
export function scanCropStore(db: SupabaseClient<Database>): ScanCropStore {
  const bucket = () => db.storage.from(SCAN_BUCKET);
  const removeDerived = async (parent: string, photo: string, wanted: (name: string) => boolean) => {
    const listed = await bucket().list(`${parent}/${photo}`, { limit: 1000 });
    if (listed.error) throw new Error("scan crops: list");
    const names = listed.data.map((o) => o.name).filter((n) => n !== "photo.jpg" && wanted(n));
    if (names.length) {
      const removed = await bucket().remove(names.map((n) => `${parent}/${photo}/${n}`));
      if (removed.error) throw new Error("scan crops: clear");
    }
  };
  interface OtherPage { id: string; workbook_id: string; page_type: string; image_path: string | null; image_width: number | null; image_height: number | null }
  const childPages = async (parent: string, child: string, page: string): Promise<OtherPage[]> => {
    const books = await db.from("workbooks").select("id").eq("parent_id", parent).eq("child_id", child).not("printed_revision", "is", null);
    if (books.error) throw new Error("scan crops: books");
    const ids = (books.data ?? []).map((b) => b.id), pages: OtherPage[] = [];
    if (!ids.length) return pages;
    for (let after: string | null = null; ;) {
      const rows = db.from("workbook_pages").select("id,workbook_id,page_type,image_path,image_width,image_height").eq("parent_id", parent).in("workbook_id", ids)
        .neq("id", page).not("image_path", "is", null);
      const read: { data: OtherPage[] | null; error: unknown } = await (after ? rows.gt("id", after) : rows).order("id").limit(OTHER_PAGES_READ);
      if (read.error) throw new Error("scan crops: other pages");
      if (!read.data?.length) return pages;
      pages.push(...read.data);
      after = read.data[read.data.length - 1].id;
    }
  };
  const readPhoto = async ({ parent, photo }: PhotoRef) => {
    const row = await db.from("scan_photos").select("id,state,created_at,expires_at,printed_revision,page_id,workbook_id,child_id,sent_at").eq("id", photo).eq("parent_id", parent).maybeSingle();
    if (row.error) throw new Error("scan crops: photo");
    const p = row.data;
    if (!p) return null;
    return {
      photo: { id: p.id, printedRevision: p.printed_revision, active: scanPhotoIsActive(p, Date.now()), sent: Boolean(p.sent_at) },
      binding: p.page_id && p.workbook_id ? { parent, pageId: p.page_id, workbookId: p.workbook_id, childId: p.child_id } : null,
    };
  };
  const readPage = async ({ parent, pageId, workbookId }: { parent: string; pageId: string; workbookId: string }) => {
    const [book, page] = await Promise.all([
      db.from("workbooks").select("printed_revision,child_id,generator").eq("id", workbookId).eq("parent_id", parent).maybeSingle(),
      db.from("workbook_pages").select("id,workbook_id,page_number,page_type,image_path,image_width,image_height,print_contract,qr_token").eq("id", pageId).eq("workbook_id", workbookId).eq("parent_id", parent).maybeSingle(),
    ]);
    if (book.error || page.error) throw new Error("scan crops: page");
    const pg = page.data;
    const image = pg?.image_width && pg.image_height ? { width: pg.image_width, height: pg.image_height } : null;
    const contract = pg ? storedScanPrintContract(pg.print_contract, { workbookId, page: pg.page_number, image }, book.data?.generator) : null;
    return { book: book.data, pg, image, contract: contract === "unsupported" ? null : contract };
  };
  return {
    async begin({ parent, photo, token }) {
      const { data, error } = await db.rpc("begin_scan_calibration", { p_parent: parent, p_id: photo, p_token: token, p_lease_seconds: SCAN_LEASE_MS / 1000 });
      if (error) {
        if (error.message.includes("family_unavailable")) return { status: "terminal" };
        throw new Error("scan crops: begin");
      }
      return data as unknown as BeginAnswer;
    },
    async reopenRefusal({ parent, photo, token, revision }) {
      const { error } = await db.from("scan_calibrations").update({ state: "running", result: null, lease_until: new Date(0).toISOString(), attempts: 1 })
        .eq("parent_id", parent).eq("photo_id", photo).eq("state", "refused")
        .eq("printed_revision", revision).eq("lease_token", token).eq("result->>reason", "retake");
      if (error && !error.message.includes("family_unavailable")) throw new Error("scan crops: reopen refusal");
    },
    async reopen({ parent, photo, token, sheetCheck }) {
      const { data, error } = await db.rpc("reopen_scan_calibration_v2", { p_parent: parent, p_id: photo, p_token: token, p_sheet_check: sheetCheck });
      if (error) {
        if (error.message.includes("family_unavailable")) return { status: "terminal" };
        throw new Error("scan crops: reopen");
      }
      return data as unknown as BeginAnswer;
    },
    async releaseTimeout({ parent, photo, token }) {
      const { data, error } = await db.rpc("release_scan_calibration_timeout", { p_parent: parent, p_id: photo, p_token: token });
      if (error) throw new Error("scan crops: release timeout");
      return data === true;
    },
    async previewFrame(ref) {
      const row = await readPhoto(ref);
      if (!row) return null;
      const page = row.binding ? await readPage(row.binding) : null;
      return { photo: row.photo, book: { printedRevision: page?.book?.printed_revision ?? null }, page: { printContract: page?.contract ?? null } };
    },
    async frame(ref) {
      const row = await readPhoto(ref);
      if (!row) return null;
      if (!row.binding) return { photo: row.photo, book: { printedRevision: null }, page: { printContract: null, imagePath: null, qrToken: null, questions: [], others: [] } };
      const { parent, pageId, childId } = row.binding;
      const pages = childPages(parent, childId, pageId);
      pages.catch(() => undefined);
      const [{ book, pg, image, contract }, questions, list] = await Promise.all([
        readPage(row.binding),
        db.from("workbook_questions").select("question_number,schema_version,package,box_x,box_y,box_width,box_height,regions,teaching").eq("page_id", pageId).eq("parent_id", parent).order("question_number"),
        db.from("scan_page_look_alikes").select("printed_revision,comparison_key,look_alike_ids,workbook_pages!inner(parent_id)")
          .eq("page_id", pageId).eq("workbook_pages.parent_id", parent).maybeSingle(),
      ]);
      if (questions.error) throw new Error("scan crops: page");
      const kin = !pg || !book ? [] : await (book.child_id === childId ? pages : childPages(parent, book.child_id, pageId));
      const candidates = kin.filter((k) => pg && k.image_path && k.page_type === pg.page_type && k.image_width === pg.image_width && k.image_height === pg.image_height);
      const cropQuestions = (questions.data ?? []).flatMap((q) => {
        if (!pg) return [];
        const read = storedQuestion({
          number: q.question_number, schemaVersion: q.schema_version, package: q.package, regions: q.regions, teaching: q.teaching,
          box: { x: q.box_x, y: q.box_y, width: q.box_width, height: q.box_height },
        }, { source: "workbook", workbookId: pg.workbook_id, page: pg.page_number, question: q.question_number }, image);
        return [{ number: read.number, package: read.content.status === "found" ? read.content.package : null, regions: read.regions, box: read.box }];
      });
      let others = candidates.flatMap((k) => k.image_path ? [k.image_path] : []);
      if (pg && contract && list.data && list.data.printed_revision === book?.printed_revision) {
        others = selectLookAlikePaths(candidates, pg, contract, sheetWriting(cropQuestions, contract), list.data);
      }
      return {
        photo: row.photo,
        book: { printedRevision: book?.printed_revision ?? null },
        page: {
          printContract: contract,
          imagePath: pg?.image_path ?? null,
          qrToken: pg?.qr_token ?? null,
          others,
          questions: cropQuestions,
        },
      };
    },
    async calibration({ parent, photo }) {
      const { data, error } = await db.from("scan_calibrations").select("state,lease_token,printed_revision,result").eq("photo_id", photo).eq("parent_id", parent).maybeSingle();
      if (error) throw new Error("scan crops: calibration");
      return data ? { state: data.state, token: data.lease_token, revision: data.printed_revision, result: data.result } : null;
    },
    async photoBytes({ parent, photo }) {
      const { data, error } = await bucket().download(scanPath(parent, photo));
      if (error) throw new Error("scan crops: photo bytes");
      return new Uint8Array(await data.arrayBuffer());
    },
    async printedBytes(path) {
      const { data, error } = await db.storage.from(WORKBOOK_FILES_BUCKET).download(path);
      if (!error) return new Uint8Array(await data.arrayBuffer());
      const { status, statusCode } = error as { status?: number; statusCode?: string };
      if (status === 404 || statusCode === "404") return null;
      throw new Error("scan crops: printed page");
    },
    async put({ parent, photo, token, part, bytes }) {
      const { error } = await bucket().upload(scanPartPath(parent, photo, token, part), bytes, { contentType: "image/jpeg", upsert: false, cacheControl: "0" });
      if (!error) return true;
      if (isFenceRefusal(error.message)) return false;
      throw new Error("scan crops: upload");
    },
    clearLease: ({ parent, photo, token }) => removeDerived(parent, photo, (n) => n.startsWith(`${token}-`)),
    clearAll: ({ parent, photo }) => removeDerived(parent, photo, () => true),
    async finish({ parent, photo, token, state, result, bytes }) {
      const { data, error } = await db.rpc("finish_scan_calibration", { p_parent: parent, p_id: photo, p_token: token, p_state: state, p_result: result as unknown as Json, p_bytes: bytes });
      if (error) {
        if (error.message.includes("family_unavailable")) return "terminal";
        throw new Error("scan crops: finish");
      }
      return data as FinishAnswer;
    },
  };
}
