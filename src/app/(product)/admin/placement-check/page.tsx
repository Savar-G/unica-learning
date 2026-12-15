import { AdminFrame } from "@/components/admin-frame";
import { PlacementCheckView } from "@/components/admin-placement-check";
import { requireAdmin } from "@/lib/admin-store";
import { loadPlacementCheck } from "@/lib/admin-placement-check-server";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: "/admin/placement-check", title: "Admin: placement check", description: "Admin area.", index: false });

// Assessment > Placement check (UNI-334): the start each v2 placement test chose against the child's first tries on the
// first week of Workbook 1 (src/lib/admin-placement-check.ts holds the bands). Admins only: everyone else gets the site's
// 404 (requireAdmin). One read per page load, no polling. Test and team families are never counted or listed.
export default async function PlacementCheckPage() {
  const admin = await requireAdmin();
  const load = await loadPlacementCheck(admin);
  return <AdminFrame email={admin.email} title="Placement check"
    lead="Did the placement test start each child in the right place? Each child's start against their first tries on Workbook 1's first week. Test and team families are left out.">
    {load.ok ? <PlacementCheckView check={load.check} />
      : load.reason === "exclusions_unverified"
        ? <p role="alert" className="adm-empty">The placement check is not shown: the list of team families could not be checked, so team families might be counted. Try again later.</p>
        : <p role="alert" className="adm-empty">The placement check cannot be read right now. Try again later.</p>}
  </AdminFrame>;
}
