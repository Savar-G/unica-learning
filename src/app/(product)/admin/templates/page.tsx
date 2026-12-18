import { AdminFrame } from "@/components/admin-frame";
import { TemplateTableView } from "@/components/admin-templates";
import { BANKS } from "@/lib/assessment";
import { requireAdmin, templateStats } from "@/lib/admin-store";
import { showTestFamilies } from "@/lib/admin-test-families-server";
import { ADMIN_TEMPLATES_PATH, parseTemplateFilters, templateStats as countAnswers, templateTable } from "@/lib/admin-templates";
import { demoAnswers } from "@/lib/admin-templates-demo";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: ADMIN_TEMPLATES_PATH, title: "Admin: question templates", description: "Admin area.", index: false });

export default async function TemplatesPage({ searchParams }: PageProps<"/admin/templates">) {
  const query = await searchParams;
  const demo = query.demo === "1" && process.env.NODE_ENV === "development";
  const admin = demo ? null : await requireAdmin();
  const filters = { ...parseTemplateFilters(query), withTests: await showTestFamilies() };
  const stats = admin ? await templateStats(admin, filters) : countAnswers(demoAnswers(), filters);
  return (
    <AdminFrame email={admin?.email ?? "demo data"} title="Question templates" lead="How children answer each question type." testNote={filters.withTests && "Test families are showing, and on this page they are counted in the numbers."}>
      <TemplateTableView table={templateTable(stats, Object.values(BANKS).flat())} filters={filters} demo={demo} />
    </AdminFrame>
  );
}
