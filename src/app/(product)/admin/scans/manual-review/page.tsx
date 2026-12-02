import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminFrame } from "@/components/admin-frame";
import { showTestFamilies } from "@/lib/admin-test-families-server";
import { requireAdmin } from "@/lib/admin-store";
import { when } from "@/lib/admin-view";
import { scanManualReviewEnabled } from "@/lib/scan-manual-review";
import { adminClient } from "@/lib/supabase-auth";

export default async function ScanManualReviewQueue() {
  if (!scanManualReviewEnabled()) notFound();
  const admin = await requireAdmin();
  const db = adminClient();
  if (!db) notFound();
  const showTests = await showTestFamilies();
  const rows = await db.rpc("scan_review_admin_items", { p_with_tests: showTests });
  if (rows.error) throw new Error("scan_manual_review_queue");
  return <AdminFrame email={admin.email} title="Couldn't scan" lead="Confirm where each photo belongs by checking it against the workbook page." testNote={showTests}
    actions={<Link className="btn adm-btn ghost" href="/admin/scans">All marking</Link>}>
    {rows.data.length === 0 ? <p>No photos waiting for placement.</p> : <ul>{rows.data.map((row) => {
      const path = `/api/admin/scans/manual-review/${row.photo_id}`;
      return <li key={row.photo_id}>
        <h2>{row.page_number === null ? "Unmatched photo" : `Workbook ${row.book_number}, page ${row.page_number}`}</h2>
        <p>{row.child_name} · {row.reason === "qr" ? "Unreadable page code" : row.reason === "page" ? "Unmatched page code" : row.placed ? "Placed" : "Placement refused"}</p>
        <p>Uploaded {when(row.created_at)} · Received {when(row.requested_at)}</p>
        <a href={path}><Image unoptimized loading="lazy" src={`${path}?size=thumbnail`} alt="Photo submitted for placement" width={360} height={480} style={{ width: "min(360px, 100%)", height: "auto" }} /></a>
        <form method="post" action={path}>
          <label>Workbook number <input type="number" name="book" min="1" required readOnly={row.placed} defaultValue={row.book_number ?? ""} /></label>
          <label>Page number <input type="number" name="page" min="1" required readOnly={row.placed} defaultValue={row.page_number ?? ""} /></label>
          <button type="submit" className="btn adm-btn">{row.placed ? "Retry marking" : "Place and mark"}</button>
          {!row.placed && <button type="submit" formNoValidate formAction={`${path}?action=dismiss`} className="btn adm-btn ghost">Dismiss and delete photo</button>}
        </form>
      </li>;
    })}</ul>}
  </AdminFrame>;
}
