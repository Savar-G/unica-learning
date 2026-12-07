import Link from "next/link";
import { AdminFrame } from "@/components/admin-frame";
import { Table, TestTag } from "@/components/admin";
import { CardAlertResolve } from "@/components/admin-card-alert-resolve";
import { requireAdmin } from "@/lib/admin-store";
import { loadTestFamilies } from "@/lib/admin-test-families-server";
import { adminParentPath, when } from "@/lib/admin-view";
import { alertReasonText } from "@/lib/card-alerts";
import { loadCardAlerts } from "@/lib/card-alerts-server";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: "/admin/card-alerts", title: "Admin: card alerts", description: "Admin area.", index: false });

// Card alerts (UNI-360): a parent added a card after the report stopped offering a plan, so the site did not record it
// and no plan starts from it. Open alerts first, then those resolved in the last 30 days. One admin-only call per load,
// no polling. Test families follow the "Show test families" switch (D-313).
export default async function CardAlertsPage() {
  const admin = await requireAdmin();
  const view = await loadTestFamilies(admin);
  const alerts = await loadCardAlerts(admin, view.show);
  return <AdminFrame email={admin.email} title="Card alerts" lead="Cards a parent added after the report stopped offering a plan. We did not record these cards, and no plan started. Contact the family, then mark the alert resolved." testNote={view.show}>
    <Table label="Card alerts" head={["When", "Family", "What happened", "Status", "Technical details"]} empty="No card alerts. Every card added from a report was recorded.">
      {alerts.map((a) => <tr key={a.id}>
        <td><time dateTime={a.at}>{when(a.at)}</time></td>
        <td><Link prefetch={false} href={adminParentPath(a.parentId)}>{a.parentName}</Link> / {a.childName}<TestTag test={view.show ? view.isTest(a.parentId) : false} /></td>
        <td>{alertReasonText(a.detail)}</td>
        <td>{a.resolvedAt ? <>Resolved {when(a.resolvedAt)}</> : <CardAlertResolve id={a.id} />}</td>
        <td><details className="adm-tech"><summary>Technical details</summary>
          <p>Checkout Session: {a.session}</p>
          {a.setupIntent && <p>SetupIntent: {a.setupIntent}</p>}
          <p>Card setup: {a.cardId}</p>
          <p>Reason: {a.reason}{a.detail ? ` (${a.detail})` : ""}</p>
        </details></td>
      </tr>)}
    </Table>
  </AdminFrame>;
}
