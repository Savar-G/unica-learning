import { notFound } from "next/navigation";
import { getProfile, requireAdmin } from "@/lib/admin-store";
import { AdminProfile } from "@/components/admin-profile";

export default async function AdminProfilePage({ params }: PageProps<"/admin/assessments/[id]/profile">) {
  const admin = await requireAdmin();
  const detail = await getProfile(admin, (await params).id);
  if (!detail) notFound();
  return <AdminProfile email={admin.email} detail={detail} />;
}
