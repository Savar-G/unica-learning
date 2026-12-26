import { SheetHelpNotice } from "./sheet-help-notice";
import Link from "next/link";
import { ProgressPanels } from "@/components/parent-progress-panels";
import { ParentCard, ParentPage } from "@/components/parent-ui";
import type { ProgressView } from "@/lib/parent-view";
import { FactLine } from "@/components/fact-line";
import "./parent-progress.css";

export function ParentProgress({ child, progress, sheets, unavailable }: ProgressView) {
  const name = child.firstName;
  if (!unavailable && !sheets && progress) return <ProgressPanels name={name} progress={progress} />;
  return (
    <ParentPage title="Progress" className="pp">
      {unavailable ? (
        <ParentCard title="Progress can't load right now." labelledBy="pp-state-h">
          <p className="pp-note" role="status">Try again in a moment.</p>
        </ParentCard>
      ) : sheets ? <>
        <ParentCard title={sheets.level} labelledBy="pp-sheets-h">
          <div className="pp-sheets">
            {sheets.topic && <p className="pp-note"><FactLine items={[sheets.topic.code, sheets.topic.title]} /></p>}
            <p className="pp-strong">{sheets.mastered} of 200 sheets mastered</p>
            <h3>Pages to practise again in the next book</h3>
            <p className="pp-note">{sheets.pages.join(", ") || "None scheduled."}</p>
          </div>
        </ParentCard>
        {sheets.notices.length > 0 && <div className="pd-legacy support-page">{sheets.notices.map(notice => <SheetHelpNotice key={notice.id} notice={notice} />)}</div>}
      </> : (
        <ParentCard title="Progress starts after the first marked pages" labelledBy="pp-state-h">
          <p className="pp-note">When {name} finishes Day 1, scan the pages. Once they&apos;re marked, this tab shows the skills {name} masters, week by week.</p>
          {child.tabs.includes("scan_pages") && <p className="pp-acts"><Link className="btn" href="/account/scan">Go to Scan</Link></p>}
        </ParentCard>
      )}
    </ParentPage>
  );
}
