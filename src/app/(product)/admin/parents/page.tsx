import Link from "next/link";
import { AdminFrame } from "@/components/admin-frame";
import { FamiliesBoard, FamiliesList, FamiliesToolbar, StageFilter } from "@/components/admin-families";
import { familiesHref, familyMatches, pickStageFilter, prepareBoard } from "@/lib/admin-families-board";
import { loadDashboardData } from "@/lib/admin-dashboard-load";
import { LIST_MAX } from "@/lib/admin-store";
import { listOffset } from "@/lib/admin-view";
import { pageMetadata } from "@/lib/metadata";

const PATH = "/admin/parents";
export const metadata = pageMetadata({ path: PATH, title: "Admin: families", description: "Admin area.", index: false });

export default async function ParentsPage({ searchParams }: PageProps<"/admin/parents">) {
  const query = await searchParams;
  const { who, d, loadProgress } = await loadDashboardData(query);
  const view = query.view === "list" ? "list" : "board";
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const found = d.families.filter((f) => familyMatches(f, q));
  const matches = found.filter((f) => !f.test).length;
  const selection = prepareBoard(found, d, view === "list" ? 0 : undefined);
  const board = selection.build(await loadProgress(selection.testIds));

  const stage = view === "list" ? pickStageFilter(query.stage) : null;
  const listed = view === "board" ? [] : found.filter((f) => !stage || stage.stages.includes(f.stage)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const offset = Math.min(listOffset(query, LIST_MAX), Math.max(0, Math.floor((listed.length - 1) / LIST_MAX) * LIST_MAX));
  const rows = listed.slice(offset, offset + LIST_MAX);
  const page = Math.floor(offset / LIST_MAX) + 1;
  const pager = listed.length > LIST_MAX && <nav className="adm-row" aria-label="List pages">
    <span className="adm-note">Page {page}. Up to {LIST_MAX} families per page.</span>
    {page > 1 && <Link href={familiesHref(PATH, query, { page: String(page - 1) })} prefetch={false}>Newer</Link>}
    {listed.length > offset + LIST_MAX && <Link href={familiesHref(PATH, query, { page: String(page + 1) })} prefetch={false}>Older</Link>}
  </nav>;

  return <AdminFrame email={who} title="Families" lead="Every family, by how far they got." testNote={d.tests.shown}
    actions={<Link className="btn ghost adm-btn" href="/admin/children" prefetch={false}>Every child</Link>}>
    {query.deleted === "1" && <p className="fam-flash" role="status">Family deleted.</p>}
    {d.stripeNote && <p className="adm-note">{d.stripeNote}</p>}
    <FamiliesToolbar path={PATH} query={query} view={view} />
    {q && <p className="adm-row fam-found" role="status">
      <span>{found.length === 0 ? `No family matches "${q}".` : matches === 0 ? `Only test families match "${q}".` : `${matches} ${matches === 1 ? "family matches" : "families match"} "${q}".`}</span>
      <Link href={familiesHref(PATH, query, { q: null, page: null })} prefetch={false}>Show every family</Link>
    </p>}
    {view === "board"
      ? <FamiliesBoard board={board} path={PATH} query={query} />
      : <>
        <StageFilter board={board} path={PATH} query={query} current={stage?.key ?? null} />
        <FamiliesList rows={rows} now={d.now} pager={pager} empty={stage ? `No families in ${stage.label}.` : q ? "No family matches." : "No families."} />
      </>}
  </AdminFrame>;
}
