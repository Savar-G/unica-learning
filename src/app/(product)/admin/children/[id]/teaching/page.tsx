import { memoryAvailable } from "@/lib/maya-memory-settings";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminFrame } from "@/components/admin-frame";
import { AdminMayaOutcomes } from "@/components/admin-maya-outcomes";
import { getChild, requireAdmin } from "@/lib/admin-store";
import { teachingReport } from "@/lib/maya-memory-server";
import { adminClient } from "@/lib/supabase-auth";

export default async function TeachingPage({ params }: PageProps<"/admin/children/[id]/teaching">) {
  const admin = await requireAdmin();
  if (!memoryAvailable(process.env.MAYA_MEMORY)) notFound();
  const { id } = await params;
  const record = await getChild(admin, id);
  if (!record || record.child.grade < 3) notFound();
  const { child } = record;
  const report = await teachingReport(adminClient(), child.parent_id, child.id);
  return <AdminFrame email={admin.email} title={`How ${child.first_name} is learning with Maya`}
    actions={<Link href={`/admin/children/${id}`} className="btn ghost adm-btn" prefetch={false}>Back to {child.first_name}</Link>}>
    <AdminMayaOutcomes report={report} />
  </AdminFrame>;
}
