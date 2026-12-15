import { AdminFrame } from "@/components/admin-frame";
import { Pills } from "@/components/admin-blocks";
import { AssessmentOverviewView } from "@/components/admin-assessment";
import { requireAdmin } from "@/lib/admin-store";
import { showTestFamilies } from "@/lib/admin-test-families-server";
import { DEMO_NOTE, demoRequested } from "@/lib/admin-demo-mode";
import { ADMIN_ASSESSMENT_PATH, ASSESSMENT_RANGES, RANGE_TEXT, assessmentOverview, parsePage, parseRange, rangeStart, type AssessmentRange } from "@/lib/admin-assessment";
import { loadAssessment } from "@/lib/admin-assessment-server";
import { demoAssessmentRows } from "@/lib/admin-assessment-demo";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: ADMIN_ASSESSMENT_PATH, title: "Admin: assessment", description: "Admin area.", index: false });

// Assessment > Overview: the new placement test's starts, finishes, times and placements, and the waitlist joins its
// reports made. Admins only (requireAdmin), one read per load (two admin-only functions), no polling, no prefetch.
// Test families follow the "Show test families" switch (D-313). ?demo=1 in local development shows made-up rows
// (src/lib/admin-demo-mode.ts). Layout: option B "Funnel first" (src/components/admin-assessment.tsx). ?recent= and ?joins=
// page the two lists.
export default async function AssessmentPage({ searchParams }: PageProps<"/admin/assessment">) {
  const query = await searchParams;
  const demo = demoRequested(query);
  const admin = demo ? null : await requireAdmin();
  const withTests = demo ? false : await showTestFamilies();
  const range = parseRange(query.range);
  const now = new Date();
  const from = rangeStart(range, now);
  const load = admin ? await loadAssessment(admin, from, withTests) : { ok: true as const, ...demoAssessmentRows(now, from), cut: false };
  const href = (r: AssessmentRange, pages: { recent?: number; joins?: number } = {}) => {
    const q = new URLSearchParams({ range: r });
    if (pages.recent && pages.recent > 1) q.set("recent", String(pages.recent));
    if (pages.joins && pages.joins > 1) q.set("joins", String(pages.joins));
    if (demo) q.set("demo", "1");
    return `${ADMIN_ASSESSMENT_PATH}?${q}`;
  };
  const recent = parsePage(query.recent);
  const joins = parsePage(query.joins);
  const pills = ASSESSMENT_RANGES.map((r) => ({ key: r, href: href(r), label: RANGE_TEXT[r], current: r === range }));
  return (
    <AdminFrame email={admin?.email ?? "demo data"} title="Assessment" lead="The new placement test: who started, who finished, how long it took and where each child placed, with the waitlist sign-ups from its reports."
      testNote={demo ? DEMO_NOTE : withTests && "Test families are showing, and on this page they are counted in the numbers."}>
      <Pills label="Range" pills={pills} />
      {!load.ok ? <p role="alert" className="adm-empty">{load.reason === "not_ready"
        ? "The assessment numbers are not ready yet: the database update they need has not been applied."
        : "The assessment numbers cannot be read right now. Try again later."}</p>
        : <>{load.cut && <p className="adm-note">This range has more tests than one page load reads, so these numbers count only its newest tests. Pick a shorter range for exact counts.</p>}
          <AssessmentOverviewView overview={assessmentOverview(load.attempts, load.waitlist, now, withTests)}
          pages={{ recent, joins, href: (p) => href(range, { recent, joins, ...p }) }} /></>}
    </AdminFrame>
  );
}
