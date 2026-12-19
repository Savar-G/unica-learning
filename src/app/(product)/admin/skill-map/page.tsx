import { AdminFrame } from "@/components/admin-frame";
import { SkillMapView } from "@/components/admin-skill-map";
import { ASSESSMENT_SKILL_MAP } from "@/lib/assessment";
import { requireAdmin } from "@/lib/admin-store";
import { ADMIN_PATH } from "@/lib/admin-view";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: `${ADMIN_PATH}/skill-map`, title: "Admin: BC skill map", description: "Admin area.", index: false });

export default async function SkillMapPage({ searchParams }: PageProps<"/admin/skill-map">) {
  const demo = (await searchParams).demo === "1" && process.env.NODE_ENV === "development";
  const email = demo ? "local preview" : (await requireAdmin()).email;
  return (
    <AdminFrame email={email} title="BC skill map" lead="BC curriculum standards through Grade 9 and placement objectives for Grades 10 to 12.">
      <SkillMapView map={ASSESSMENT_SKILL_MAP} />
    </AdminFrame>
  );
}
