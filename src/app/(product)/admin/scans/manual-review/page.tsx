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
  const rows = await db.rpc("scan_manual_review_queue", { p_with_tests: showTests });
  if (rows.error) throw new Error("scan_manual_review_queue");
  return <AdminFrame email={admin.email} title="Couldn't scan" lead="Confirm where each photo belongs by checking it against the workbook page." testNote={showTests}
    actions={<Link className="btn adm-btn ghost" href="/admin/scans">All marking</Link>}>
    {rows.data.length === 0 ? <p>No photos waiting for placement.</p> : <ul>{rows.data.map((row) => {
      const path = `/api/admin/scans/manual-review/${row.photo_id}`;
      return <li key={row.photo_id}>
        <h2>Workbook {row.book_number}, page {row.page_number}</h2>
        <p>Placement refused · Received {when(row.requested_at)}</p>
        <Image unoptimized src={path} alt="Photo submitted for placement" width={360} height={480} style={{ width: "min(360px, 100%)", height: "auto" }} />
        <form method="post" action={path}>
          <button type="submit" className="btn adm-btn">Place on page {row.page_number}</button>
        </form>
      </li>;
    })}</ul>}
  </AdminFrame>;
}
