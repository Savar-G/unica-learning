import Link from "next/link";
import { ASSESSMENT_ELIGIBILITY } from "@/lib/site";
import { ReportCard } from "@/components/report";
import { StartLink, StartNote } from "@/components/start-link";
import { START_LABEL } from "@/components/sections";
import { SupportPage } from "@/components/support-page";
import { pageMetadata } from "@/lib/metadata";
import { JsonLd } from "@/components/json-ld";
import { pageJsonLd } from "@/lib/structured-data";
import { SAMPLE_CHILDREN } from "@/lib/sample-children";
import { sampleReportWithBook } from "@/lib/sample-book-one";
import { progressPreview } from "@/lib/progress-preview";
import "@/ds/styles/personalization.css";

const PAGE = {
  path: "/sample-report",
  title: "Sample math report",
  description: "See the report from the free online math assessment, for a sample Grade 3 child.",
};
export const metadata = pageMetadata(PAGE);

export const revalidate = 86400;

function sampleProgressForToday(view: ReturnType<typeof sampleReportWithBook>) {
  return progressPreview({ ...view, completedAt: new Date().toISOString() });
}

export default function SampleReportPage() {
  const view = sampleReportWithBook();
  const name = SAMPLE_CHILDREN.a.name;
  const progress = sampleProgressForToday(view);
  return (
    <SupportPage label="" title="" wide>
      <JsonLd data={pageJsonLd(PAGE)} />
      <aside className="sample-note" aria-label="About this sample">
        <div>
          <p className="eyebrow">Sample report</p>
          <p>
            {name} is a fictional Grade 3 student. Your report uses your own child&apos;s answers. <Link href="/resources/math-workbook-placement">See how to choose a workbook from these results.</Link> {ASSESSMENT_ELIGIBILITY}
          </p>
        </div>
        <div>
          <StartLink src="sample-report">{START_LABEL} <span className="arr" aria-hidden="true">→</span></StartLink>
          <StartNote />
        </div>
      </aside>
      <ReportCard
        view={view}
        sample
        readOnly
        progress={progress}
        nextSlot={<div><StartLink src="sample-report-end">{START_LABEL} <span className="arr" aria-hidden="true">→</span></StartLink><StartNote /></div>}
      />
    </SupportPage>
  );
}
