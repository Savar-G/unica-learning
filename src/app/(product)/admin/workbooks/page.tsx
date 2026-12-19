import { connection } from "next/server";
import { getWorkbookWorker, listProduction, requireAdmin } from "@/lib/admin-store";
import { buildBooks, isStage } from "@/lib/admin-production";
import { booksWithStartChecks } from "@/lib/admin-start-check-server";
import { loadTestFamilies } from "@/lib/admin-test-families-server";
import { pageMetadata } from "@/lib/metadata";
import { workbookRunner } from "@/lib/workbook-ai";
import { AdminFrame } from "@/components/admin-frame";
import { ProductionBoard } from "@/components/admin-production";
import { WorkerLine } from "@/components/admin-workbook-runs";

export const metadata = pageMetadata({ path: "/admin/workbooks", title: "Admin: production", description: "Admin area.", index: false });

export default async function WorkbooksPage({ searchParams }: PageProps<"/admin/workbooks">) {
  const admin = await requireAdmin();
  await connection();
  const query = await searchParams;
  const stage = isStage(query.stage) ? query.stage : null;
  const view = await loadTestFamilies(admin);
  const runner = workbookRunner();
  const now = new Date();
  const [data, worker] = await Promise.all([listProduction(admin, view, now), runner === "mac" ? getWorkbookWorker(admin) : null]);
  const books = buildBooks({ ...data, tests: { show: view.show, isTest: view.isTest } }, now);
  const checked = stage && stage !== "none" ? { books, startChecksTimedOut: false } : await booksWithStartChecks(books);
  return <AdminFrame email={admin.email} title="Production" lead="Every workbook, from the first draft to the family's door." testNote={view.show}
    actions={runner === "mac" ? <WorkerLine worker={worker} /> : undefined}>
    <ProductionBoard {...checked} now={now} stage={stage} showOlder={query.older === "1"} worker={runner === "mac" ? worker : undefined} runner={runner} incomplete={data.incomplete} />
  </AdminFrame>;
}
