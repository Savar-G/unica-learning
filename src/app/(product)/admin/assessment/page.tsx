import { AdminFrame } from "@/components/admin-frame";
import { Pills, Tiles } from "@/components/admin-blocks";
import { requireAdmin } from "@/lib/admin-store";
import { showTestFamilies } from "@/lib/admin-test-families-server";
import { DEMO_NOTE, demoRequested } from "@/lib/admin-demo-mode";
import { ADMIN_ASSESSMENT_PATH, ASSESSMENT_RANGES, RANGE_TEXT, assessmentOverview, minutes, parseRange, rangeStart } from "@/lib/admin-assessment";
import { loadAssessment } from "@/lib/admin-assessment-server";
import { demoAssessmentRows } from "@/lib/admin-assessment-demo";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: ADMIN_ASSESSMENT_PATH, title: "Admin: assessment", description: "Admin area.", index: false });

// Assessment > Overview: the new placement test's starts, finishes, times and placements, and the waitlist joins its
// reports made. Admins only (requireAdmin), one read per load (two admin-only functions), no polling, no prefetch.
// Test families follow the "Show test families" switch (D-313). ?demo=1 in local development shows made-up rows
// (src/lib/admin-demo-mode.ts). The full layout comes after the founders pick a design; this is the data placeholder.
export default async function AssessmentPage({ searchParams }: PageProps<"/admin/assessment">) {
  const query = await searchParams;
  const demo = demoRequested(query);
  const admin = demo ? null : await requireAdmin();
  const withTests = demo ? false : await showTestFamilies();
  const range = parseRange(query.range);
  const now = new Date();
  const load = admin ? await loadAssessment(admin, rangeStart(range, now), withTests) : { ok: true as const, ...demoAssessmentRows(now), cut: false };
  const pills = ASSESSMENT_RANGES.map((r) => ({ key: r, href: `${ADMIN_ASSESSMENT_PATH}?range=${r}${demo ? "&demo=1" : ""}`, label: RANGE_TEXT[r], current: r === range }));
  return (
    <AdminFrame email={admin?.email ?? "demo data"} title="Assessment" lead="The new placement test: who started, who finished, how long it took and where each child placed, with the waitlist sign-ups from its reports."
      testNote={demo ? DEMO_NOTE : withTests && "Test families are showing, and on this page they are counted in the numbers."}>
      <Pills label="Range" pills={pills} />
      {!load.ok ? <p role="alert" className="adm-empty">{load.reason === "not_ready"
        ? "The assessment numbers are not ready yet: the database update they need has not been applied."
        : "The assessment numbers cannot be read right now. Try again later."}</p>
        : <AssessmentPlaceholder overview={assessmentOverview(load.attempts, load.waitlist, now, withTests)} />}
    </AdminFrame>
  );
}

function AssessmentPlaceholder({ overview: o }: { overview: ReturnType<typeof assessmentOverview> }) {
  if (o.started === 0 && o.waitlist === 0) return <p className="adm-empty">No tests in this range.</p>;
  const n = (v: number) => v.toLocaleString("en-CA");
  return <Tiles label="Assessment summary" tiles={[
    { key: "started", label: "Tests started", value: n(o.started) },
    { key: "completed", label: "Tests completed", value: n(o.completed) },
    { key: "rate", label: "Completion rate", value: o.completionRate === null ? "-" : `${o.completionRate}%` },
    { key: "open", label: "In progress / abandoned", value: `${n(o.inProgress)} / ${n(o.abandoned)}` },
    { key: "waitlist", label: "Waitlist sign-ups", value: n(o.waitlist) },
    { key: "time", label: "Median time", value: minutes(o.time.medianActiveMs), sub: `Wall clock ${minutes(o.time.medianWallMs)}` },
  ]} />;
}
